package nl.eigencloud.app;

import android.content.Context;
import android.content.ContextWrapper;
import android.content.SharedPreferences;
import android.net.Uri;
import android.webkit.CookieManager;
import android.webkit.WebStorage;
import java.util.ArrayList;
import java.util.List;
import nl.eigencloud.core.Json;

/**
 * De clouds waarmee deze telefoon verbonden is, bijvoorbeeld die van jezelf en die van je werk. Eén is er open; op de achtergrond
 * lopen foto's, agenda, contacten en meldingen voor allemaal door ({@link SyncJob}), elk met de keuzes die je in die cloud maakte.
 *
 * Welke cloud bedoeld is, zit in de Context: {@link #in} geeft er een die bij één cloud hoort, en {@link Prefs}, {@link CloudApi},
 * {@link Notify} en de rest kijken daarnaar. Met een gewone Context gaat het over de cloud die nu open is. Werk op de achtergrond
 * legt dat eerst vast ({@link #vast}), anders komt het ergens anders terecht als je intussen wisselt.
 *
 * Een nummer wordt nooit opnieuw gebruikt: wat na het loskoppelen nog loopt, kan zo niets in een volgende cloud zetten.
 */
final class Clouds {
    private Clouds() {}

    private static final String ACTIEF = "clouds.actief", TELLER = "clouds.teller", REKENING = "cloud.rekening", WIE = "cloud.wie";

    private static final class In extends ContextWrapper {
        final int nr;

        In(Context app, int nr) { super(app); this.nr = nr; }

        @Override public Context getApplicationContext() { return this; } // blijft bij deze cloud, ook dieper in de code
    }

    // ───────── Over welke cloud gaat het ─────────

    static Context in(Context c, int nr) { return new In(telefoon(c).getApplicationContext(), nr); }

    /** Vastleggen op de cloud van nu, voor werk dat doorloopt. */
    static Context vast(Context c) { return c instanceof In ? c : in(c, nr(c)); }

    /** Los van een cloud: de telefoon zelf, of wat er nu open is. */
    static Context telefoon(Context c) { return c instanceof In ? ((In) c).getBaseContext() : c; }

    static int nr(Context c) { return c instanceof In ? ((In) c).nr : actief(c); }

    static int actief(Context c) { return (int) Prefs.num(c, ACTIEF); }

    /** Losgekoppeld terwijl er op de achtergrond nog iets liep: dat mag niets meer bewaren. */
    static boolean weg(Context c) { return c instanceof In && ((In) c).nr != actief(c) && Prefs.cloudUrl(c) == null; }

    static boolean bestaat(Context c, int nr) { return nr >= 0 && Prefs.cloudUrl(in(c, nr)) != null; }

    /** Alle verbonden clouds, in de volgorde waarin ze erbij kwamen. */
    static List<Integer> alle(Context c) {
        List<Integer> uit = new ArrayList<>();
        long laatste = Prefs.num(c, TELLER);
        for (int nr = 0; nr <= laatste; nr++) if (bestaat(c, nr)) uit.add(nr);
        return uit;
    }

    static boolean meer(Context c) { return alle(c).size() > 1; }

    /** "cloud.jansen.nl": zo heet een cloud op de telefoon. */
    static String naam(Context c) {
        String url = Prefs.cloudUrl(c);
        if (url != null && Kastje.is(c)) return Taal.t(c, "Kastje thuis");
        return url == null ? "" : url.replaceFirst("^https?://", "");
    }

    /** Hoort voor de naam van een melding van deze cloud; leeg bij de eerste, en voor wat van de telefoon zelf is. */
    static String merk(Context c) { return c instanceof In && ((In) c).nr > 0 ? "c" + ((In) c).nr + "." : ""; }

    /** Achter de naam van een sleutel in de beveiligde hardware. */
    static String achter(Context c) { int nr = nr(c); return nr == 0 ? "" : "-c" + nr; }

    /** Het account in de agenda- en contacten-app van de telefoon: voor elke cloud een eigen. */
    static String rekening(Context c) { String s = Prefs.str(c, REKENING); return s == null ? "Eigen Cloud" : s; }

    static boolean onzeRekening(String s) { return "Eigen Cloud".equals(s) || s != null && s.startsWith("Eigen Cloud ("); }

    static List<Object> lijst(Context c) {
        List<Object> uit = new ArrayList<>();
        for (int nr : alle(c)) {
            Context hier = in(c, nr);
            uit.add(Json.obj("nr", nr, "naam", naam(hier), "wie", Prefs.str(hier, WIE), "open", nr == actief(c), "ingelogd", CloudApi.sessionToken(Prefs.cloudUrl(hier)) != null));
        }
        return uit;
    }

    static void wie(Context c, String naam) { Prefs.setStr(c, WIE, naam); }

    // ───────── Erbij, wisselen en weg ─────────

    /** Een cloud erbij; geeft zijn nummer. Kennen we hem al, dan blijft hij wat hij was. */
    static synchronized int erbij(Context c, String url) {
        String host = Uri.parse(url).getHost();
        List<Integer> alle = alle(c);
        // Op het adres zonder poort: het inloggen (de cookie) maakt daar ook geen verschil tussen.
        for (int nr : alle) if (String.valueOf(host).equals(Uri.parse(Prefs.cloudUrl(in(c, nr))).getHost())) return nr;
        int nr = vrij(c);
        zetErbij(c, nr, url, host);
        return nr;
    }

    /** Het nummer voor de volgende cloud. */
    static int vrij(Context c) { return alle(c).isEmpty() ? actief(c) : (int) Prefs.num(c, TELLER) + 1; }

    /** {@code naam} komt achter het account in de agenda- en contacten-app, als daar al een van een andere cloud staat. */
    static synchronized void zetErbij(Context c, int nr, String url, String naam) {
        Context hier = in(c, nr);
        String rekening = "Eigen Cloud";
        for (int ander : alle(c)) if (rekening(in(c, ander)).equals(rekening)) { rekening = "Eigen Cloud (" + naam + ")"; break; }
        Prefs.get(c).edit().putLong(TELLER, Math.max(nr, Prefs.num(c, TELLER)))
                .putString(CloudSleutel.van(nr, REKENING), rekening).putString(CloudSleutel.van(nr, Prefs.CLOUD_URL), url).apply();
        Notify.channels(hier);
    }

    /** De app begint opnieuw, maar met nummers die nog niet gebruikt zijn. */
    static void beginBij(Context c, long nr) { Prefs.get(c).edit().putLong(TELLER, nr).putLong(ACTIEF, nr).apply(); }

    /** Deze cloud openen. De widgets op het beginscherm gaan mee. */
    static void kies(Context c, int nr) {
        if (nr == actief(c)) return;
        Prefs.setNum(c, ACTIEF, nr);
        Widgets.gewisseld(c);
        Stopwatch.teken(telefoon(c));
    }

    /**
     * Loskoppelen: alles van deze cloud van de telefoon. De cloud zelf, en je andere clouds, blijven zoals ze zijn. Daarna is een van
     * de andere open, of geen. Op de UI-thread; wat langer duurt gaat op de achtergrond verder.
     */
    static void koppelLos(Context c, int nr) { koppelLos(c, nr, () -> {}); }

    /** {@code klaar} komt als echt alles weg is, op een andere thread. */
    static synchronized void koppelLos(Context c, int nr, Runnable klaar) {
        Context hier = in(c, nr);
        String url = Prefs.cloudUrl(hier), rekening = rekening(hier);
        boolean bewaarplek = BewaarplekWerk.hoortBij(hier);
        for (String f : new String[]{Prefs.BACKUP_PHOTOS, Prefs.CALENDAR, Prefs.CALENDAR_IN, Prefs.CONTACTS, Prefs.CONTACTS_IN, Prefs.PUSH, Prefs.BEWAARPLEK}) Prefs.setFlag(hier, f, false);
        Biometrics.forget(hier, Biometrics.KLUIS);
        KluisWekker.forget(hier);
        FactuurSites.vergeetAlles(hier);
        Goedkeuren.vergeet(hier);
        ScheidsDienst.vergeet(hier);
        Kopie.vergeet(hier, false); // versleuteld, zonder sleutel, nog dertig dagen
        CloudLogin.forget(hier);
        OfflineSleutel.vergeet(hier);
        Push.forgetLocal(hier);
        Herinneringen.forget(hier);
        Meldingen.forget(hier);
        Widgets.forget(hier);
        Stopwatch.forget(hier);
        if (url != null) vergeetInloggen(url);
        SharedPreferences.Editor e = Prefs.get(c).edit().remove(CloudSleutel.van(nr, Prefs.CLOUD_URL));
        List<Integer> over = alle(c);
        over.remove((Integer) nr);
        if (over.isEmpty()) {
            long volgende = Prefs.num(c, TELLER) + 1;
            e.putLong(TELLER, volgende).putLong(ACTIEF, volgende);
        } else if (nr == actief(c)) e.putLong(ACTIEF, over.get(0));
        e.apply();
        Widgets.gewisseld(c);
        Stopwatch.teken(telefoon(c));
        new Thread(() -> {
            CalendarSync.remove(hier, rekening);
            ContactsSync.remove(hier, rekening);
            if (bewaarplek) BewaarplekWerk.uit(hier);
            OnPhoneStorage.forgetCloud(hier);
            wis(Prefs.get(hier), nr);
            wis(OnPhonePrefs.get(hier), nr);
            klaar.run();
            Kastje.weg(nr);
        }, "eigen-loskoppelen").start();
    }

    private static void wis(SharedPreferences p, int nr) {
        SharedPreferences.Editor e = p.edit();
        for (String k : p.getAll().keySet()) if (CloudSleutel.bij(nr, k)) e.remove(k);
        e.apply();
    }

    /** De sessie en wat de pagina's van deze cloud op de telefoon bewaarden; die van een andere cloud blijven staan. */
    private static void vergeetInloggen(String url) {
        CookieManager cm = CookieManager.getInstance();
        String koekjes = cm.getCookie(url);
        if (koekjes != null) for (String k : koekjes.split(";")) cm.setCookie(url, k.trim().split("=", 2)[0] + "=; Path=/; Max-Age=0" + (url.startsWith("https://") ? "; Secure" : ""));
        cm.flush();
        WebStorage.getInstance().deleteOrigin(url);
    }
}
