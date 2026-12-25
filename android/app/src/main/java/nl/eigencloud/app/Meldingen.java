package nl.eigencloud.app;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationChannelGroup;
import android.app.NotificationManager;
import android.content.Context;
import android.content.Intent;
import android.provider.Settings;
import android.service.notification.StatusBarNotification;

import java.io.IOException;
import java.util.HashSet;
import java.util.List;
import java.util.Set;

import nl.eigencloud.core.Json;

/**
 * Meldingen van alle onderdelen van je cloud. Wat je wilt zien, hoe en wanneer kies je in de cloud (Instellingen,
 * Meldingen); de telefoon haalt op wat hij nog niet liet zien. Elke soort heeft hier zijn eigen kanaal, zodat je in Android
 * per soort een geluid kunt kiezen. Herinneringen op een vast moment doet {@link Herinneringen}, met een eigen wekker.
 */
final class Meldingen {
    private Meldingen() {}

    private static final String NA = "meldingen.na", NIEUW = "meldingen.cloud", OVER = "meldingen.overgezet";

    /** Heeft de cloud deze meldingen al? Zo niet, dan kijkt de app zelf naar mail en gezondheid ({@link Watch}). */
    static boolean nieuw(Context c) { return Prefs.num(c, NIEUW) == 1; }

    /** Ophalen en tonen wat er te melden is, en weghalen wat je intussen elders al zag. Niet op de UI-thread. */
    static synchronized void sync(Context context, CloudApi api) throws IOException {
        Context c = Clouds.vast(context);
        boolean aan = Prefs.flag(c, Prefs.NOTIFY);
        String na = Prefs.str(c, NA);
        // Zonder "na" (nieuw op deze telefoon, of meldingen staan hier uit) alleen onthouden waar we zijn: niet alles van vroeger melden.
        Object r = api.getOrNull("/api/meldingen/telefoon" + (na == null || !aan ? "" : "?na=" + na));
        Bereikbaar.goed(c, r);
        if (r == null) {
            zet(c, false);
            Watch.mail(c, api);
            Watch.health(c, api);
            return;
        }
        zet(c, true);
        Number laatste = Json.num(r, "laatste");
        if (aan) {
            opruimen(c, Json.listAt(r, "open"));
            List<Object> nieuw = Json.listAt(r, "nieuw");
            for (int i = 0; i < nieuw.size(); i++) toon(c, nieuw.get(i), i);
            bundel(c, nieuw);
        } else opruimen(c, null);
        if (laatste != null) Prefs.setStr(c, NA, String.valueOf(laatste.longValue()));
        overzetten(c, api);
    }

    /** Alles bijwerken na een wijziging in de app. */
    static void ververs(Context context) {
        Context c = Clouds.vast(context);
        new Thread(() -> {
            try {
                CloudApi api = CloudApi.fromApp(c);
                if (api == null) return;
                sync(c, api);
                Herinneringen.sync(c, api);
            } catch (IOException | RuntimeException e) { SyncJob.runNow(c); }
        }, "eigen-meldingen").start();
    }

    /** Uitgelogd of losgekoppeld: niets van die cloud meer in beeld, en bij een volgende opnieuw beginnen. */
    static synchronized void forget(Context context) {
        Context c = Clouds.vast(context);
        opruimen(c, null);
        Bereikbaar.weer(c);
        Prefs.setStr(c, NA, null);
        zet(c, false);
        if (!Clouds.merk(c).isEmpty()) c.getSystemService(NotificationManager.class).deleteNotificationChannelGroup(Clouds.merk(c)); // met de kanalen erin
    }

    private static void zet(Context c, boolean nieuw) {
        if (nieuw(c) == nieuw) return;
        Prefs.setNum(c, NIEUW, nieuw ? 1 : 0);
        if (nieuw) { Notify.cancel(c, Notify.ID_MAIL); Notify.cancel(c, Notify.ID_STATUS); }
        Notify.channels(c);
    }

    /** Eenmalig: wat je op deze telefoon eerder uitzette, wordt je keuze in de cloud. */
    private static void overzetten(Context c, CloudApi api) throws IOException {
        if (Prefs.num(c, OVER) == 1) return;
        String[][] oud = {{Prefs.NOTIFY_MAIL, "mail.nieuw"}, {Prefs.NOTIFY_HEALTH, "cloud.gezondheid"}, {Prefs.NOTIFY_TASKS, "taken.herinnering"}};
        for (String[] o : oud) if (!Prefs.flag(c, o[0])) {
            try { api.sendJson("PUT", "/api/meldingen/instellingen", Json.obj("soort", Json.obj("id", o[1], "telefoon", false))); }
            catch (CloudApi.Refused e) { if (!e.definitief()) throw e; } // bestaat niet voor deze gebruiker (gezondheid is voor de eigenaar)
        }
        Prefs.setNum(c, OVER, 1);
    }

    // ───────── Tonen ─────────

    /** Het kanaal van een soort, bij het gekozen belang. Android laat het belang van een bestaand kanaal niet wijzigen; het vorige gaat dus weg. */
    static String kanaal(Context context, String soort, String belang, String naam) {
        Context c = Clouds.vast(context);
        NotificationManager nm = c.getSystemService(NotificationManager.class);
        String voor = voor(c) + soort + ".", id = voor + belang;
        for (NotificationChannel k : nm.getNotificationChannels())
            if (k.getId().startsWith(voor) && !k.getId().equals(id)) nm.deleteNotificationChannel(k.getId());
        NotificationChannel nieuw = new NotificationChannel(id, naam, "stil".equals(belang) ? NotificationManager.IMPORTANCE_LOW
                : "dringend".equals(belang) ? NotificationManager.IMPORTANCE_HIGH : NotificationManager.IMPORTANCE_DEFAULT);
        if (!Clouds.merk(c).isEmpty()) { // onder een eigen kop, want deze soorten staan er al voor je eerste cloud
            nm.createNotificationChannelGroup(new NotificationChannelGroup(Clouds.merk(c), Clouds.naam(c)));
            nieuw.setGroup(Clouds.merk(c));
        }
        nm.createNotificationChannel(nieuw);
        return id;
    }

    /** Zo beginnen de kanalen van deze cloud: elke cloud heeft zijn eigen keuzes. */
    private static String voor(Context c) { return Clouds.merk(c).isEmpty() ? "m1." : "m1" + Clouds.merk(c); }

    /** Titel, tekst en wat er op het vergrendelscherm mag staan, voor een melding of een herinnering uit de cloud. */
    static Notification.Builder bouw(Context c, Object m) {
        String soort = Json.str(m, "soort"), belang = Json.str(m, "belang"), naam = Json.str(m, "naam"), tekst = Json.str(m, "tekst"), verborgen = Json.str(m, "verborgen");
        String k = kanaal(c, soort, belang == null ? "gewoon" : belang, naam == null ? Taal.t(c, "Meldingen") : naam);
        Notification.Builder b = Notify.builder(c, k).setContentTitle(Json.str(m, "titel")).setContentText(tekst)
                .setStyle(new Notification.BigTextStyle().bigText(tekst)).setAutoCancel(true).setOnlyAlertOnce(true).setShowWhen(true);
        if (verborgen != null) b.setVisibility(Notification.VISIBILITY_PRIVATE).setPublicVersion(Notify.builder(c, k).setContentTitle(verborgen).build());
        return b;
    }

    private static void toon(Context c, Object m, int beurt) {
        Number id = Json.num(m, "id"), gemaakt = Json.num(m, "gemaakt");
        String soort = Json.str(m, "soort"), link = Json.str(m, "link");
        if (id == null || soort == null || link == null || !Notify.allowed(c)) return;
        Notification.Builder b = bouw(c, m).setWhen(gemaakt == null ? System.currentTimeMillis() : gemaakt.longValue())
                .setContentIntent(Notify.openApp(c, "#" + link, 2_000_000 + (int) (id.longValue() % 1_000_000)));
        // Van meer meldingen tegelijk geeft alleen de eerste geluid.
        if (beurt > 0) b.setGroupAlertBehavior(Notification.GROUP_ALERT_SUMMARY);
        if ("mail.nieuw".equals(soort)) b.setGroup(Clouds.merk(c) + "mail");
        else if (beurt > 0) b.setGroup(Clouds.merk(c) + "los");
        c.getSystemService(NotificationManager.class).notify(Clouds.merk(c) + "m" + id.longValue(), Notify.ID_FEED, b.build());
    }

    /** Meer mails bij elkaar onder één kop. */
    private static void bundel(Context c, List<Object> nieuw) {
        NotificationManager nm = c.getSystemService(NotificationManager.class);
        Set<String> mail = new HashSet<>(); // wat net getoond is, staat soms nog niet bij de actieve meldingen
        String k = null, merk = Clouds.merk(c);
        for (Object m : nieuw) if ("mail.nieuw".equals(Json.str(m, "soort"))) { mail.add(merk + "m" + Json.num(m, "id").longValue()); k = voor(c) + "mail.nieuw." + Json.str(m, "belang"); }
        for (StatusBarNotification s : nm.getActiveNotifications()) if (s.getId() == Notify.ID_FEED && (merk + "mail").equals(s.getNotification().getGroup())) { mail.add(s.getTag()); if (k == null) k = s.getNotification().getChannelId(); }
        if (mail.size() < 2 || !Notify.allowed(c)) { Notify.cancel(c, Notify.ID_FEED_MAIL); return; }
        Notify.show(c, Notify.ID_FEED_MAIL, Notify.builder(c, k).setContentTitle(Taal.t(c, mail.size() + " nieuwe berichten")).setGroup(merk + "mail").setGroupSummary(true)
                .setGroupAlertBehavior(Notification.GROUP_ALERT_CHILDREN).setOnlyAlertOnce(true).setAutoCancel(true).setContentIntent(Notify.openApp(c, "#mail", 1)).build());
    }

    /** Alleen wat in de cloud nog openstaat mag blijven staan; null = alles weg. */
    private static void opruimen(Context c, List<Object> open) {
        Set<String> blijft = new HashSet<>();
        String merk = Clouds.merk(c) + "m";
        if (open != null) for (Object id : open) if (id instanceof Number) blijft.add(merk + ((Number) id).longValue());
        NotificationManager nm = c.getSystemService(NotificationManager.class);
        for (StatusBarNotification s : nm.getActiveNotifications()) if (s.getId() == Notify.ID_FEED && s.getTag() != null && s.getTag().startsWith(merk) && !blijft.contains(s.getTag())) nm.cancel(s.getTag(), Notify.ID_FEED);
        if (open == null) Notify.cancel(c, Notify.ID_FEED_MAIL);
    }

    /** Geluid en trillen van één soort: dat regelt Android zelf, op het scherm van dat kanaal. */
    static Intent geluid(Context c, String soort, String belang, String naam) {
        return new Intent(Settings.ACTION_CHANNEL_NOTIFICATION_SETTINGS).putExtra(Settings.EXTRA_APP_PACKAGE, c.getPackageName())
                .putExtra(Settings.EXTRA_CHANNEL_ID, kanaal(c, soort, belang, naam));
    }
}
