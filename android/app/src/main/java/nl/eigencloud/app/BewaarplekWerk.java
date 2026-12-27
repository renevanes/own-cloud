package nl.eigencloud.app;

import android.app.job.JobInfo;
import android.app.job.JobParameters;
import android.app.job.JobScheduler;
import android.app.job.JobService;
import android.content.ComponentName;
import android.content.ContentResolver;
import android.content.Context;
import android.net.ConnectivityManager;
import android.net.Uri;
import android.os.Handler;
import android.os.Looper;
import android.provider.DocumentsContract;

import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.io.RandomAccessFile;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.function.BooleanSupplier;

import nl.eigencloud.core.Bytes;
import nl.eigencloud.core.Http;
import nl.eigencloud.core.Json;

/**
 * Het verkeer tussen de {@link Bewaarplek} en de cloud (src/appbackups): nieuwe bestanden versturen in delen van 4 MB, namen en
 * opruimen doorgeven, en de lijst bijhouden. Eerst alles versturen en dan pas opruimen, zodat er nooit even niets staat.
 */
public final class BewaarplekWerk extends JobService {
    static final String FOUT = "bewaarplek.fout";
    private static final String VAN = "bewaarplek.van", LIJST = "bewaarplek.lijst", GEMELD = "bewaarplek.gemeld", GEZIEN = "bewaarplek.gezien";
    private static final int TAAK = 7110, DEEL = 4 * 1024 * 1024;
    private static final long UUR = 3_600_000L, DAG = 24 * UUR, KLEIN = 20L * 1024 * 1024;
    private static final ExecutorService POOL = Executors.newSingleThreadExecutor();
    /** VERSTUREN: één tegelijk. KIJKEN: de lijst overnemen gaat nooit samen met opruimen of hernoemen in de cloud. */
    private static final Object VERSTUREN = new Object(), KIJKEN = new Object();
    /** Bewaakt loopt en nogeens: wat er tijdens een ronde bij komt, mag nooit blijven liggen. */
    private static final Object PLAN = new Object();
    private static final Handler ZELF = new Handler(Looper.getMainLooper());
    private static final AtomicBoolean KIJKT = new AtomicBoolean();
    private static volatile boolean loopt, nogeens;
    private static volatile long gepland;
    private volatile boolean stopped;

    /** Android kent één Eigen Cloud als bewaarplek; bij welke cloud die hoort, staat hier. */
    private static final String PLEK = "clouds.bewaarplek";

    static Context plek(Context c) { return Clouds.in(c, (int) Prefs.num(c, PLEK)); }

    static boolean hoortBij(Context c) { return Clouds.nr(plek(c)) == Clouds.nr(c); }

    static boolean aan(Context c) { return Prefs.flag(c, Prefs.BEWAARPLEK); }

    static boolean opgehaald(Context c) { return Prefs.num(c, LIJST) > 0; }

    /** Voor het scherm "Back-ups van andere apps" (web/features/appbackups.js). */
    static Map<String, Object> stand(Context c) {
        boolean aan = aan(c);
        return Json.obj("aan", aan, "wifi", Prefs.flag(c, Prefs.BEWAARPLEK_WIFI), "telefoon", Bewaarplek.telefoon(), "wacht", aan ? BewaarplekLijst.van(c).wachtend().size() : 0,
                "bezig", loopt || KIJKT.get(), "fout", Prefs.str(c, FOUT), "laatst", Prefs.num(c, LIJST));
    }

    static void zetAan(Context c, boolean aan) {
        if (aan == aan(c)) return;
        Context nu = plek(c);
        if (aan && Clouds.nr(nu) != Clouds.nr(c)) {
            // Wat daar nog wacht, mag niet verloren gaan of in deze cloud terechtkomen.
            if (aan(nu)) { Prefs.setStr(c, FOUT, Taal.t(c, "De bewaarplek staat al aan bij " + Clouds.naam(nu) + ". Zet hem daar eerst uit.")); return; }
            Prefs.setNum(c, PLEK, Clouds.nr(c));
        }
        Prefs.setFlag(c, Prefs.BEWAARPLEK, aan);
        vergeet(c);
        if (aan) { BewaarplekLijst.van(c).zorgVoorMap(Bewaarplek.telefoon()); ververs(c); }
        Bewaarplek.rootsVeranderd(c);
    }

    static void zetWifi(Context c, boolean alleen) {
        Prefs.setFlag(c, Prefs.BEWAARPLEK_WIFI, alleen);
        opnieuw(c);
    }

    /** Losgekoppeld van deze cloud, of iemand anders logt in: niets van de vorige bewaren, en opnieuw laten kiezen. */
    static void uit(Context c) {
        Prefs.setFlag(c, Prefs.BEWAARPLEK, false); // ook als de instellingen net gewist zijn: de bestanden moeten weg
        vergeet(c);
        Bewaarplek.rootsVeranderd(c);
    }

    private static void vergeet(Context c) {
        c.getSystemService(JobScheduler.class).cancel(TAAK);
        BewaarplekLijst.van(c).leeg();
        File[] l = tussen(c).listFiles();
        if (l != null) for (File f : l) f.delete();
        for (String s : new String[]{FOUT, VAN}) Prefs.setStr(c, s, null);
        for (String s : new String[]{LIJST, GEMELD, GEZIEN}) Prefs.setNum(c, s, 0);
    }

    /** Opgehaalde bestanden, en kleine die net verstuurd zijn: een app leest zijn eigen lijstje de volgende keer weer. */
    static File tussen(Context c) {
        File d = new File(c.getCacheDir(), "bewaarplek");
        d.mkdirs();
        return d;
    }

    // ───────── Inplannen ─────────

    /** Er is iets veranderd: zo meteen versturen. Een halve minuut wachten, want een back-up bestaat uit meer bestanden. */
    static void plan(Context c) {
        synchronized (PLAN) { if (loopt) { nogeens = true; return; } } // opnieuw inplannen zou de lopende ronde afbreken
        long nu = System.currentTimeMillis();
        if (nu - gepland < 10_000 && c.getSystemService(JobScheduler.class).getPendingJob(TAAK) != null) return; // Android telt mee hoe vaak je dit vraagt
        gepland = nu;
        opnieuw(c, 30_000);
        ZELF.removeCallbacksAndMessages(null);
        ZELF.postDelayed(() -> zelf(c), 32_000);
    }

    /** Knop "Nu versturen", of een andere keuze voor wifi. */
    static void opnieuw(Context c) { opnieuw(c, 0); }

    private static void opnieuw(Context c, long over) {
        if (!aan(c)) return;
        c.getSystemService(JobScheduler.class).schedule(new JobInfo.Builder(TAAK, new ComponentName(c, BewaarplekWerk.class))
                .setRequiredNetworkType(Prefs.flag(c, Prefs.BEWAARPLEK_WIFI) ? JobInfo.NETWORK_TYPE_UNMETERED : JobInfo.NETWORK_TYPE_ANY)
                .setMinimumLatency(over).setPersisted(true).build());
    }

    @Override
    public boolean onStartJob(JobParameters params) {
        Context c = plek(getApplicationContext());
        stopped = false;
        synchronized (PLAN) { loopt = true; nogeens = false; }
        POOL.execute(() -> {
            boolean klaar = false;
            try { klaar = rondes(c, () -> stopped); } finally { jobFinished(params, !klaar && !stopped); }
        });
        return true;
    }

    /** Versturen tot er niets meer wacht. true = klaar, false = later opnieuw. */
    private static boolean rondes(Context c, BooleanSupplier stop) {
        long tot = System.currentTimeMillis() + 8 * 60_000L; // JobScheduler geeft ongeveer 10 minuten
        try {
            // Kwam er tijdens het versturen iets bij, dan in dezelfde taak nog een ronde. Een nieuwe taak inplannen terwijl deze nog
            // aan het afsluiten is, raakt op Android 17 soms zoek.
            while (true) {
                boolean goed = ronde(c, stop, tot);
                synchronized (PLAN) {
                    boolean meer = nogeens || aan(c) && !BewaarplekLijst.van(c).wachtend().isEmpty();
                    nogeens = false;
                    if (goed && !meer) { loopt = false; return true; }
                    if (!goed || stop.getAsBoolean() || System.currentTimeMillis() > tot) return false;
                }
                Thread.sleep(1000); // een back-up bestaat uit meer bestanden
            }
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
        } catch (RuntimeException e) {
            Foutlogboek.draad(c, e);
        } finally {
            loopt = false;
        }
        return false;
    }

    /**
     * De app die net iets neerzette, houdt ons ook wakker. Dan versturen we zelf, want Android 17 laat de ingeplande taak soms minuten liggen.
     * Is de app intussen gestopt, dan doet die taak het alsnog.
     */
    private static void zelf(Context c) {
        synchronized (PLAN) {
            if (loopt || !aan(c) || BewaarplekLijst.van(c).wachtend().isEmpty()) return;
            ConnectivityManager net = c.getSystemService(ConnectivityManager.class);
            if (net.getActiveNetwork() == null || Prefs.flag(c, Prefs.BEWAARPLEK_WIFI) && net.isActiveNetworkMetered()) return; // de taak wacht op het goede net
            loopt = true;
            nogeens = false;
        }
        POOL.execute(() -> rondes(c, () -> false));
    }

    @Override
    public boolean onStopJob(JobParameters params) {
        stopped = true;
        return true; // verder zodra het weer kan
    }

    /** Eén ronde. true = gelukt (of er valt nu niets aan te doen); false = later vanzelf opnieuw. */
    private static boolean ronde(Context c, BooleanSupplier stop, long tot) {
        if (!aan(c)) return true;
        try {
            CloudApi api = api(c);
            String eerste = null;
            kijk(c, api);
            synchronized (VERSTUREN) {
                for (BewaarplekLijst.Doc d : BewaarplekLijst.van(c).wachtend()) {
                    if (stop.getAsBoolean() || System.currentTimeMillis() > tot) return true;
                    try { stuur(c, api, d, () -> stop.getAsBoolean() || System.currentTimeMillis() > tot); } catch (CloudApi.Refused e) {
                        if (e.status == 507 || !e.definitief()) throw e;
                        eerste = eerste != null ? eerste : e.getMessage(); // deze kan niet; de rest wel
                    }
                }
                werkBij(c, api);
            }
            ruimOp(c);
            Prefs.setStr(c, FOUT, eerste);
            Prefs.setNum(c, GEZIEN, 0);
            return eerste == null;
        } catch (CloudApi.NotLoggedIn e) {
            mis(c, "Log opnieuw in in de app. Daarna gaan je back-ups vanzelf verder.");
        } catch (CloudApi.Refused e) {
            mis(c, e.getMessage());
        } catch (IOException e) {
            mis(c, "Je cloud was niet bereikbaar. Het versturen gaat later vanzelf verder.");
        }
        return false;
    }

    /** Lukt het dagen niet, dan mag dat niet stil blijven: iemand denkt een back-up te hebben. */
    private static void mis(Context c, String fout) {
        Prefs.setStr(c, FOUT, fout);
        long nu = System.currentTimeMillis(), sinds = Prefs.num(c, GEZIEN);
        if (sinds == 0) Prefs.setNum(c, GEZIEN, nu);
        else if (nu - sinds > 3 * DAG && nu - Prefs.num(c, GEMELD) > 7 * DAG && !BewaarplekLijst.van(c).wachtend().isEmpty()) {
            Prefs.setNum(c, GEMELD, nu);
            Notify.show(c, Notify.ID_BEWAARPLEK, Notify.builder(c, Notify.STATUS).setContentTitle(Taal.t(c, "Back-ups van andere apps komen niet aan")).setContentText(Taal.t(c, fout))
                    .setContentIntent(Notify.openApp(c, "#instellingen/appbackups", 6)).setAutoCancel(true).build());
        }
    }

    // ───────── Met de cloud ─────────

    /** Ingelogd, en nog steeds bij dezelfde persoon in dezelfde cloud. Anders gaat alles hier weg en staat het uit. */
    private static CloudApi api(Context c) throws IOException {
        String base = Prefs.cloudUrl(c);
        if (!CloudLogin.ensure(c, base)) throw new CloudApi.NotLoggedIn();
        CloudApi api = CloudApi.fromApp(c);
        if (api == null) throw new CloudApi.NotLoggedIn();
        Object ik;
        try { ik = api.getJson("/api/me"); } catch (CloudApi.NotLoggedIn e) {
            if (!CloudLogin.again(c, base) || (api = CloudApi.fromApp(c)) == null) throw e;
            ik = api.getJson("/api/me");
        }
        Number nr = Json.num(ik, "user", "id");
        if (nr == null) throw new IOException("Onverwacht antwoord van je cloud");
        String wie = base + "#" + nr.longValue(), was = Prefs.str(c, VAN);
        if (was == null) Prefs.setStr(c, VAN, wie);
        else if (!was.equals(wie)) { uit(c); throw new CloudApi.NotLoggedIn(); }
        return api;
    }

    /** De lijst uit de cloud overnemen. */
    private static void kijk(Context c, CloudApi api) throws IOException {
        BewaarplekLijst l = BewaarplekLijst.van(c);
        synchronized (KIJKEN) {
            Set<String> eerder = l.inCloud();
            List<BewaarplekLijst.Doc> uit = new ArrayList<>();
            String na = null;
            do {
                Object r = api.getOrNull("/api/appbackups/items" + (na == null ? "" : "?na=" + na));
                if (r == null) throw new CloudApi.Refused(503, "Je cloud is nog niet bijgewerkt. Daarna gaan je back-ups vanzelf verder.");
                List<Object> items = Json.listAt(r, "items");
                if (items == null) throw new IOException("Onverwacht antwoord van je cloud");
                for (Object o : items) {
                    if (Json.path(o, "weg") != null) continue;
                    BewaarplekLijst.Doc d = new BewaarplekLijst.Doc();
                    String pad = Json.str(o, "pad");
                    d.cloud = Json.str(o, "id");
                    d.map = BewaarplekRegels.ouder(pad);
                    d.naam = BewaarplekRegels.laatste(pad);
                    d.grootte = Json.num(o, "grootte").longValue();
                    d.gewijzigd = Json.num(o, "gewijzigd").longValue();
                    uit.add(d);
                }
                na = Json.str(r, "verder");
            } while (na != null);
            if (!aan(c)) return;
            l.overnemen(uit, eerder);
            l.zorgVoorMap(Bewaarplek.telefoon());
        }
        Prefs.setNum(c, LIJST, System.currentTimeMillis());
        for (String m : l.mappen()) Bewaarplek.veranderd(c, m);
        Bewaarplek.veranderd(c, "");
    }

    private static void stuur(Context c, CloudApi api, BewaarplekLijst.Doc d, BooleanSupplier stop) throws IOException {
        BewaarplekLijst l = BewaarplekLijst.van(c);
        File f = l.bestand(d.cloud);
        String url = "/api/appbackups/items/" + d.cloud, pad = d.pad();
        try (RandomAccessFile in = new RandomAccessFile(f, "r")) {
            Object kop = api.sendJson("PUT", url, Json.obj("pad", pad, "grootte", d.grootte, "gewijzigd", d.gewijzigd));
            boolean klaar = Boolean.TRUE.equals(Json.path(kop, "klaar"));
            for (int n = d.deel; !klaar && (long) n * DEEL < d.grootte; n++) {
                if (stop.getAsBoolean()) return;
                byte[] b = new byte[(int) Math.min(DEEL, d.grootte - (long) n * DEEL)];
                in.seek((long) n * DEEL);
                in.readFully(b);
                klaar = Boolean.TRUE.equals(Json.path(deel(api, url + "/delen/" + n, b), "klaar"));
                l.deelKlaar(d, n + 1);
            }
            if (!klaar) { l.deelKlaar(d, 0); throw new IOException("niet alle delen kwamen aan"); } // volgende keer van voren af aan
        } catch (java.io.FileNotFoundException e) {
            if (l.doc(d.id) == null || !d.cloud.equals(l.doc(d.id).cloud)) return; // de app gooide het net weg, of schreef iets nieuws
            throw e;
        }
        l.verstuurd(d, pad);
        if (d.grootte > KLEIN || !f.renameTo(new File(tussen(c), d.cloud))) f.delete();
    }

    private static Object deel(CloudApi api, String url, byte[] b) throws IOException {
        Http.Response r = Http.request("PUT", api.base + url, Http.headers("authorization", "Bearer " + api.token(), "accept", "application/json", "content-type", "application/octet-stream", "x-sha256", Bytes.sha256Hex(b)), b, 120_000);
        if (r.status == 401) throw new CloudApi.NotLoggedIn();
        Object res = null;
        try { res = Json.parse(r.text()); } catch (RuntimeException e) { /* foutpagina van de webserver */ }
        if (!r.ok()) { String e = Json.str(res, "error"); throw new CloudApi.Refused(r.status, e != null ? e : url + " → " + r.status); }
        return res;
    }

    /** Andere namen en opruimen doorgeven. */
    private static void werkBij(Context c, CloudApi api) throws IOException {
        BewaarplekLijst l = BewaarplekLijst.van(c);
        synchronized (KIJKEN) {
            for (BewaarplekLijst.Doc d : l.hernoemd()) {
                String pad = d.pad();
                try { api.sendJson("PUT", "/api/appbackups/items/" + d.cloud, Json.obj("pad", pad, "grootte", d.grootte, "gewijzigd", d.gewijzigd)); } catch (CloudApi.Refused e) { if (!e.definitief()) throw e; }
                l.hernoemdKlaar(d, pad);
            }
            for (String cloud : l.weg()) {
                try { api.sendJson("DELETE", "/api/appbackups/items/" + cloud, null); } catch (CloudApi.Refused e) { if (!e.definitief()) throw e; } // bestond al niet meer
                l.wegKlaar(cloud);
            }
        }
    }

    private static void ruimOp(Context c) {
        BewaarplekLijst.van(c).ruimOp(Bewaarplek.klad());
        File[] l = tussen(c).listFiles();
        if (l != null) for (File f : l) if (System.currentTimeMillis() - f.lastModified() > 2 * DAG) f.delete();
    }

    /** De inhoud ophalen uit de cloud. Blokkeert; de app die leest wacht erop. */
    static File haal(Context c, BewaarplekLijst.Doc d, BooleanSupplier stop) throws IOException {
        File klaar = new File(tussen(c), d.cloud);
        if (klaar.exists() && klaar.length() == d.grootte) { klaar.setLastModified(System.currentTimeMillis()); return klaar; }
        CloudApi api = api(c);
        File half = File.createTempFile("haal", ".half", tussen(c));
        HttpURLConnection h = (HttpURLConnection) new URL(api.base + "/api/appbackups/items/" + d.cloud + "/inhoud").openConnection();
        try {
            h.setConnectTimeout(20_000);
            h.setReadTimeout(60_000);
            h.setRequestProperty("authorization", "Bearer " + api.token());
            h.setRequestProperty("accept-encoding", "identity");
            if (h.getResponseCode() != 200) throw new CloudApi.Refused(h.getResponseCode(), Taal.t(c, "Dit bestand is nu niet uit je cloud te halen"));
            try (InputStream in = h.getInputStream(); OutputStream uit = new FileOutputStream(half)) {
                byte[] buf = new byte[256 * 1024];
                int n;
                while ((n = in.read(buf)) > 0) {
                    if (stop.getAsBoolean()) throw new IOException("gestopt");
                    uit.write(buf, 0, n);
                }
            }
            if (half.length() != d.grootte || !half.renameTo(klaar)) throw new IOException(Taal.t(c, "Het ophalen uit je cloud werd onderbroken"));
            return klaar;
        } finally {
            half.delete();
            h.disconnect();
        }
    }

    /** De lijst op de achtergrond bijwerken. */
    static void ververs(Context c) {
        if (!aan(c) || !KIJKT.compareAndSet(false, true)) return;
        new Thread(() -> {
            try {
                kijk(c, api(c));
                Prefs.setStr(c, FOUT, null);
            } catch (CloudApi.NotLoggedIn e) {
                Prefs.setStr(c, FOUT, "Log opnieuw in in de app. Daarna gaan je back-ups vanzelf verder.");
            } catch (CloudApi.Refused e) {
                Prefs.setStr(c, FOUT, e.getMessage());
            } catch (IOException | RuntimeException e) {
                Prefs.setStr(c, FOUT, "Je cloud was niet bereikbaar. Het versturen gaat later vanzelf verder.");
            } finally {
                KIJKT.set(false);
                Bewaarplek.veranderd(c, "");
            }
        }, "eigen-bewaarplek-lijst").start();
    }

    private static volatile long verversd;

    /** Een app kijkt in de map. true = de lijst is er nog niet, dus "bezig met laden" tonen. */
    static boolean verversAlsNodig(Context c) {
        long nu = System.currentTimeMillis();
        if (nu - Prefs.num(c, LIJST) > UUR && nu - verversd > 60_000) { verversd = nu; ververs(c); }
        return !opgehaald(c) && KIJKT.get();
    }

    // ───────── Proef ─────────

    /** Doet na wat een andere app doet: bewaren onder een tijdelijke naam, hernoemen, versturen, teruglezen uit de cloud, opruimen. */
    static String proef(Context c) {
        if (!aan(c)) return "Zet eerst Deze telefoon als bewaarplek aan";
        ContentResolver cr = c.getContentResolver();
        Uri u = null;
        try {
            CloudApi api = api(c);
            kijk(c, api);
            byte[] data = Bytes.random(DEEL + 1000);
            u = DocumentsContract.createDocument(cr, Bewaarplek.mapUri(Bewaarplek.telefoon()), "application/octet-stream", "proef.bin.rt-tmp");
            try (OutputStream uit = cr.openOutputStream(u, "w")) { uit.write(data); }
            Uri nieuw = DocumentsContract.renameDocument(cr, u, "proef.bin");
            if (nieuw != null) u = nieuw;
            long id = Long.parseLong(DocumentsContract.getDocumentId(u).substring(2));
            BewaarplekLijst l = BewaarplekLijst.van(c);
            synchronized (VERSTUREN) {
                BewaarplekLijst.Doc d = l.doc(id);
                if (d.grootte != data.length) throw new IOException("niet alles kwam op de telefoon aan");
                if (d.stand == BewaarplekLijst.WACHT) stuur(c, api, d, () -> false);
                new File(tussen(c), l.doc(id).cloud).delete(); // echt uit de cloud lezen
            }
            try (InputStream in = cr.openInputStream(u)) { if (!Bytes.equal(Bytes.readAll(in), data)) throw new IOException("de inhoud klopt niet"); }
            DocumentsContract.deleteDocument(cr, u);
            u = null;
            synchronized (VERSTUREN) { werkBij(c, api); }
            return null;
        } catch (IOException | RuntimeException e) {
            return "De proef is niet gelukt: " + e.getMessage();
        } finally {
            if (u != null) try { DocumentsContract.deleteDocument(cr, u); } catch (IOException | RuntimeException e) { /* staat er al niet meer */ }
        }
    }
}
