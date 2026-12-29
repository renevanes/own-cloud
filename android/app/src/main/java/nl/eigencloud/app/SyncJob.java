package nl.eigencloud.app;

import android.app.job.JobInfo;
import android.app.job.JobParameters;
import android.app.job.JobScheduler;
import android.app.job.JobService;
import android.content.ClipData;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.os.PersistableBundle;
import android.provider.MediaStore;

import java.io.IOException;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * Alles wat op de achtergrond gebeurt, in één taak: foto-back-up, agenda bijwerken, mail- en
 * gezondheidsmeldingen en kijken of er een nieuwe versie is. Android plant hem zuinig in (elk kwartier,
 * en meteen als er een nieuwe foto bij komt). Ben je met meer clouds verbonden, dan komen ze allemaal aan de beurt ({@link Clouds}).
 */
public final class SyncJob extends JobService {
    static final int PERIODIC = 1, MEDIA = 2, NOW = 3, PUSH = 4, VINK = 5, UPDATE = 6, SHARE_BASE = 100;
    /** Tot wanneer agenda en contacten het laatst helemaal zijn langsgeweest ({@link Zelfcontrole}). */
    static final String KLAAR = "sync.klaar";
    private static final ExecutorService POOL = Executors.newSingleThreadExecutor();
    private volatile boolean stopped, updateStop;

    static void schedule(Context c) {
        JobScheduler js = c.getSystemService(JobScheduler.class);
        ComponentName me = new ComponentName(c, SyncJob.class);
        if (js.getPendingJob(PERIODIC) == null) {
            js.schedule(new JobInfo.Builder(PERIODIC, me)
                    .setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY)
                    .setPeriodic(15 * 60_000L)
                    .setPersisted(true)
                    .build());
        }
        scheduleMediaTrigger(c);
    }

    /** Eenmalige taak die start zodra er een foto of video bij komt (moet na elke keer opnieuw worden ingepland). */
    static void scheduleMediaTrigger(Context c) {
        boolean ergens = false;
        for (int nr : Clouds.alle(c)) ergens |= Prefs.flag(Clouds.in(c, nr), Prefs.BACKUP_PHOTOS);
        if (!ergens) return;
        JobScheduler js = c.getSystemService(JobScheduler.class);
        js.schedule(new JobInfo.Builder(MEDIA, new ComponentName(c, SyncJob.class))
                .addTriggerContentUri(new JobInfo.TriggerContentUri(MediaStore.Images.Media.EXTERNAL_CONTENT_URI, JobInfo.TriggerContentUri.FLAG_NOTIFY_FOR_DESCENDANTS))
                .addTriggerContentUri(new JobInfo.TriggerContentUri(MediaStore.Video.Media.EXTERNAL_CONTENT_URI, JobInfo.TriggerContentUri.FLAG_NOTIFY_FOR_DESCENDANTS))
                .setTriggerContentUpdateDelay(10_000)
                .setTriggerContentMaxDelay(120_000)
                .setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY)
                .build());
    }

    /** Nu meteen (knop "Nu bijwerken"). */
    static void runNow(Context c) {
        c.getSystemService(JobScheduler.class).schedule(new JobInfo.Builder(NOW, new ComponentName(c, SyncJob.class))
                .setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY)
                .setOverrideDeadline(1_000)
                .build());
    }

    /**
     * Seintje van je cloud (directe melding): alleen even de meldingen ophalen. Als spoedtaak, want een gewone taak laat
     * Android wachten zolang de telefoon stilligt met het scherm uit.
     */
    static void runPush(Context c) {
        JobInfo.Builder b = new JobInfo.Builder(PUSH, new ComponentName(c, SyncJob.class)).setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY);
        if (android.os.Build.VERSION.SDK_INT >= 31) b.setExpedited(true);
        else b.setOverrideDeadline(1_000);
        c.getSystemService(JobScheduler.class).schedule(b.build());
    }

    /** Je verliet de app terwijl er een nieuwe versie klaarstaat: die gaat er zo op, tenzij je dan alweer terug bent ({@link UpdateCheck}). */
    static void naSluiten(Context c) {
        c.getSystemService(JobScheduler.class).schedule(new JobInfo.Builder(UPDATE, new ComponentName(c, SyncJob.class))
                .setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY)
                .setMinimumLatency(UpdateRegel.NA_SLUITEN)
                .build());
    }

    /** Vangnet voor een taak die op de widget is afgevinkt: zodra er verbinding is, en na de bedenktijd. */
    static void naVink(Context c) {
        c.getSystemService(JobScheduler.class).schedule(new JobInfo.Builder(VINK, new ComponentName(c, SyncJob.class))
                .setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY)
                .setMinimumLatency(3 * Widgets.BEDENKTIJD)
                .build());
    }

    /** Gedeelde foto's of bestanden uploaden naar de cloud van deze Context; de leesrechten op de bestanden gaan via ClipData mee naar de taak. */
    static void share(Context c, ClipData clip, boolean files) {
        PersistableBundle extras = new PersistableBundle();
        extras.putBoolean("share", true);
        extras.putBoolean("files", files);
        extras.putInt("cloud", Clouds.nr(c));
        int id = SHARE_BASE + (int) (System.currentTimeMillis() % 100_000);
        c.getSystemService(JobScheduler.class).schedule(new JobInfo.Builder(id, new ComponentName(c, SyncJob.class))
                .setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY)
                .setClipData(clip, Intent.FLAG_GRANT_READ_URI_PERMISSION)
                .setExtras(extras)
                .build());
    }

    /** Een gedeelde link naar Later lezen in de cloud van deze Context. Zonder verbinding gaat hij zodra die er weer is, ook na opnieuw opstarten. */
    static void shareLink(Context c, GedeeldeLink link) {
        PersistableBundle extras = new PersistableBundle();
        extras.putString("link", link.url);
        extras.putString("titel", link.titel);
        extras.putInt("cloud", Clouds.nr(c));
        int id = SHARE_BASE + (int) (System.currentTimeMillis() % 100_000);
        c.getSystemService(JobScheduler.class).schedule(new JobInfo.Builder(id, new ComponentName(c, SyncJob.class))
                .setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY)
                .setPersisted(true)
                .setExtras(extras)
                .build());
    }

    @Override
    public boolean onStartJob(JobParameters params) {
        Context c = getApplicationContext();
        if (params.getJobId() == PERIODIC) Zelfcontrole.ronde(c);
        if (params.getJobId() == PUSH || params.getJobId() == VINK) { // niet achter een lange foto-back-up aansluiten
            new Thread(() -> {
                try {
                    for (int nr : Clouds.alle(c)) seintje(Clouds.in(c, nr));
                } finally {
                    jobFinished(params, false);
                }
            }, "eigen-seintje").start();
            return true;
        }
        if (params.getJobId() == UPDATE) { // ook niet, en een lange back-up gaat na het bijwerken verder
            updateStop = false;
            new Thread(() -> {
                try {
                    Updater.periodic(c, () -> updateStop);
                } finally {
                    jobFinished(params, false);
                }
            }, "eigen-update").start();
            return true;
        }
        if (params.getExtras().containsKey("link")) { // klein werk: niet achter een lange foto-back-up aansluiten
            new Thread(() -> {
                boolean again = true;
                try {
                    again = bewaarLink(Clouds.in(c, params.getExtras().getInt("cloud", 0)), params.getExtras().getString("link"), params.getExtras().getString("titel"));
                } finally {
                    jobFinished(params, again);
                }
            }, "eigen-link").start();
            return true;
        }
        stopped = false;
        POOL.execute(() -> {
            boolean again = false;
            try {
                if (params.getExtras().getBoolean("share")) again = shareUpload(Clouds.in(c, params.getExtras().getInt("cloud", 0)), params.getClipData(), params.getExtras().getBoolean("files"));
                else again = runAll(c, params.getJobId() != PERIODIC);
            } finally {
                if (params.getJobId() == MEDIA) scheduleMediaTrigger(c);
                jobFinished(params, again && !stopped);
            }
        });
        return true;
    }

    @Override
    public boolean onStopJob(JobParameters params) {
        if (params.getJobId() == PUSH || params.getJobId() == VINK) return false;
        if (params.getJobId() == UPDATE) { updateStop = true; return false; } // de gewone ronde pakt het op
        if (params.getExtras().containsKey("link")) return true;
        stopped = true;
        return true; // later opnieuw
    }

    private static void seintje(Context c) {
        try {
            CloudApi api = CloudApi.fromApp(c);
            if (api != null) { Meldingen.sync(c, api); Herinneringen.sync(c, api); Widgets.sync(c, api); Stopwatch.sync(c, api); }
        } catch (CloudApi.NotLoggedIn e) {
            Toestel.afgesloten(c);
        } catch (IOException | RuntimeException e) {
            // de gewone ronde (elk kwartier) kijkt ook
        }
    }

    /** Geeft true als het werk nog niet af is (wordt dan later herhaald). */
    private boolean runAll(Context telefoon, boolean eager) {
        long eind = System.currentTimeMillis() + 8 * 60_000; // JobScheduler geeft ongeveer 10 minuten
        Updater.periodic(telefoon, () -> stopped);
        Toestel.meld(telefoon);
        // Eerst wat snel klaar is, voor elke cloud; dan pas de foto's, want die kunnen lang duren.
        java.util.Map<Context, CloudApi> fotos = new java.util.LinkedHashMap<>();
        for (int nr : Clouds.alle(telefoon)) {
            Context c = Clouds.in(telefoon, nr);
            CloudApi api = stopped ? null : bijwerken(c, eager);
            if (api != null) fotos.put(c, api);
        }
        boolean later = false;
        int nog = 0;
        for (Context c : fotos.keySet()) if (PhotoBackup.blocker(c) == null) nog++;
        for (java.util.Map.Entry<Context, CloudApi> f : fotos.entrySet()) {
            Context c = f.getKey();
            long nu = System.currentTimeMillis();
            // Een eerlijk deel van de tijd: een grote eerste back-up naar de ene cloud houdt de andere niet op.
            boolean mag = PhotoBackup.blocker(c) == null;
            PhotoBackup.Result r = PhotoBackup.run(c, f.getValue(), () -> stopped, nu + Math.max(0, eind - nu) / Math.max(1, nog));
            if (mag) nog--;
            Prefs.setStr(c, "backup.state", r.stopped);
            later |= "later verder".equals(r.stopped) || "verbinding weg".equals(r.stopped);
        }
        return later;
    }

    /** Eén cloud bijwerken, op de foto's na. Geeft null als dat niet kon omdat je er niet bent ingelogd. */
    private static CloudApi bijwerken(Context c, boolean eager) {
        Prefs.setNum(c, "sync.last", System.currentTimeMillis());
        // Een cloud die niet open is, verlengt zijn sessie niet zelf: is die verlopen, dan logt de app weer in met het bewaarde wachtwoord.
        // Een sessie die je zelf introk telt niet als verlopen; dan moet je de app eerst openen.
        if (Clouds.nr(c) != Clouds.actief(c)) CloudLogin.ensure(c, Prefs.cloudUrl(c));
        CloudApi api = CloudApi.fromApp(c);
        if (api == null) { if (!Toestel.afgesloten(c)) Prefs.setStr(c, "sync.error", "Log in in de app om op de achtergrond bij te werken"); return null; }
        Prefs.setStr(c, "sync.error", null);
        try {
            Meldingen.sync(c, api);
        } catch (CloudApi.NotLoggedIn e) {
            if (!Toestel.afgesloten(c)) Prefs.setStr(c, "sync.error", "Log opnieuw in in de app");
            return null;
        } catch (IOException | RuntimeException e) {
            Prefs.setStr(c, "sync.error", "Je cloud was niet bereikbaar (" + e.getMessage() + ")");
            Bereikbaar.mis(c, api.base);
        }
        try {
            Herinneringen.sync(c, api);
        } catch (IOException | RuntimeException e) {
            Herinneringen.plan(c); // zonder verbinding (of met een oudere cloud) geldt wat al op de telefoon staat
        }
        try {
            Widgets.sync(c, api);
            Stopwatch.sync(c, api);
        } catch (IOException | RuntimeException e) {
            Widgets.teken(c); // laat zien van wanneer het is
        }
        if (Clouds.alle(c).indexOf(Clouds.nr(c)) == 0) Foutlogboek.stuur(c, api); // gaat over de telefoon: naar één cloud, de eerste
        try {
            // Eerst ophalen: de agenda Eigen Cloud op de telefoon laat daarna weg wat er al staat.
            if (eager || System.currentTimeMillis() - Prefs.num(c, "calendarIn.last") > 14 * 60_000L) TelefoonAgenda.run(c, api);
        } catch (IOException | RuntimeException e) {
            Prefs.setStr(c, "calendarIn.error", e.getMessage());
        }
        try {
            if (eager || System.currentTimeMillis() - Prefs.num(c, "calendar.last") > 14 * 60_000L) CalendarSync.run(c, api);
        } catch (IOException | RuntimeException e) {
            Prefs.setStr(c, "calendar.error", e.getMessage());
        }
        try {
            if (eager || System.currentTimeMillis() - Prefs.num(c, "contactsIn.last") > 14 * 60_000L) TelefoonContacten.run(c, api);
        } catch (IOException | RuntimeException e) {
            Prefs.setStr(c, "contactsIn.error", e.getMessage());
        }
        try {
            if (eager || System.currentTimeMillis() - Prefs.num(c, "contacts.last") > 14 * 60_000L) ContactsSync.run(c, api);
        } catch (IOException | RuntimeException e) {
            Prefs.setStr(c, "contacts.error", e.getMessage());
        }
        Prefs.setNum(c, KLAAR, System.currentTimeMillis());
        return api;
    }

    /** Geeft true als het later nog eens moet. Lukt het, dan volstaat de tekst die je bij het delen zag; lukt het niet, dan zeggen we waarom. */
    private static boolean bewaarLink(Context c, String url, String titel) {
        if (Clouds.weg(c)) return false;
        String uitleg, naar = "";
        CloudApi api = CloudApi.fromApp(c);
        if (api == null) uitleg = Taal.t(c, "Open eerst Eigen Cloud en log in");
        else try {
            api.sendJson("POST", "/api/later-lezen", nl.eigencloud.core.Json.obj("url", url, "titel", titel == null ? "" : titel));
            return false;
        } catch (CloudApi.NotLoggedIn e) {
            uitleg = Taal.t(c, "Open eerst Eigen Cloud en log in");
        } catch (CloudApi.Refused e) {
            if (!e.definitief()) return true;
            uitleg = e.getMessage();
            if (e.status == 404) naar = "#instellingen/uitbreidingen"; // het onderdeel staat uit
        } catch (IOException e) {
            return true;
        }
        Notify.show(c, Notify.ID_LINK, Notify.builder(c, Notify.STATUS).setContentTitle(Taal.t(c, "De link is niet bewaard in Later lezen")).setContentText(uitleg)
                .setStyle(new android.app.Notification.BigTextStyle().bigText(uitleg + "\n" + url)).setContentIntent(Notify.openApp(c, naar, 6)).setAutoCancel(true).build());
        return false;
    }

    private boolean shareUpload(Context c, ClipData clip, boolean files) {
        CloudApi api = CloudApi.fromApp(c);
        if (api == null || clip == null) return false;
        int ok = 0, total = clip.getItemCount();
        for (int i = 0; i < total && !stopped; i++) {
            Uri u = clip.getItemAt(i).getUri();
            if (u == null) continue;
            String mime = c.getContentResolver().getType(u);
            String name = ShareActivity.displayName(c, u);
            Notify.show(c, Notify.ID_SHARE, Notify.builder(c, Notify.BACKUP).setContentTitle(Taal.t(c, "Delen met je eigen cloud"))
                    .setContentText(Taal.t(c, (i + 1) + " van " + total)).setProgress(total, i, false).setOngoing(true).build());
            try (java.io.InputStream in = c.getContentResolver().openInputStream(u)) {
                if (in == null) continue;
                java.util.Map<String, Object> res = files
                        ? api.uploadFile(name, mime, System.currentTimeMillis(), in)
                        : api.upload(null, PhotoBackup.fileName(name, mime, i), mime, System.currentTimeMillis(), in, -1);
                if (res.get("error") == null && res.get("fout") == null) ok++;
            } catch (IOException | SecurityException e) {
                // volgende
            }
        }
        Notify.show(c, Notify.ID_SHARE, Notify.builder(c, Notify.BACKUP).setContentTitle(Taal.t(c, ok == total ? "Gedeeld met je eigen cloud" : ok + " van " + total + " gedeeld"))
                .setContentText(Taal.t(c, ok == total ? files ? total == 1 ? "Het bestand staat in Bestanden" : total + " bestanden staan in Bestanden"
                        : total == 1 ? "De foto of video staat in Foto's" : total + " foto's en video's staan in Foto's" : "Probeer de rest later opnieuw"))
                .setContentIntent(Notify.openApp(c, files ? "#bestanden" : "#fotos", files ? 5 : 4)).setAutoCancel(true).build());
        return false;
    }
}
