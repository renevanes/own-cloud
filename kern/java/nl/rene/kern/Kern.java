package nl.rene.kern;

import android.content.Context;

/**
 * De gedeelde kern van Tools (en later andere apps): updates, regio, opslag, lijsten in pagina's.
 * Eigen versie (semver) naast die van de app; gelijk aan kern/VERSION (tests/kern/controle.py en KernTest bewaken dat).
 * Zie kern/LEESMIJ.md.
 */
public final class Kern {
    /** Versie van de kern: hoofd.minor.patch. Hoofd omhoog = een app moet iets aanpassen. */
    public static final String VERSIE = "2.10.0";

    private static volatile String naam;

    /** De naam van de app voor wat de kern zelf laat zien (een slotscherm, een logcat-label). Zonder: die van de omgeving. */
    public static void naam(String n) { naam = n == null || n.trim().isEmpty() ? null : n.trim(); }

    /** De naam van de app: die de app gaf, anders die van de omgeving ({@link Omgeving#naam}), anders "App". */
    public static String naam() {
        String n = naam;
        if (n != null) return n;
        Omgeving o = omgeving;
        if (o != null) try { String on = o.naam(); if (on != null && !on.trim().isEmpty()) return on.trim(); } catch (Throwable ignored) { }
        return "App";
    }

    /** Het logboek van de app (Tools: App.log). Zonder: de kern logt niets. Alleen vaste woorden, nooit gegevens. */
    public interface Logboek { void log(android.content.Context c, String soort, String tekst); }
    private static volatile Logboek logboek;

    /** De app geeft haar logboek bij het starten (vóór iets anders). */
    public static void logboek(Logboek l) { logboek = l; }

    public static void log(android.content.Context c, String soort, String tekst) {
        Logboek l = logboek;
        if (l != null) try { l.log(c, soort, tekst); } catch (Throwable ignored) { }
    }

    /**
     * Hoe de app werk voor een achtergronddraad veilig maakt (Tools: App.veilig, met de fout als DRAAD in het logboek).
     * Zonder: de kern vangt elke fout zelf en logt alleen de soort.
     */
    public interface Draden { Runnable veilig(Runnable r); }
    private static volatile Draden draden;

    /** De app geeft bij het starten haar manier om draden veilig te maken. */
    public static void draden(Draden d) { draden = d; }

    /** Werk voor een achtergronddraad: een fout erin (ook een Error) stopt alleen dat werk, nooit de app. */
    public static Runnable veilig(Runnable r) {
        Draden d = draden;
        if (d != null) try { Runnable v = d.veilig(r); if (v != null) return v; } catch (Throwable ignored) { }
        return () -> {
            try { r.run(); } catch (Throwable t) { log(null, "DRAAD", "fout: " + t.getClass().getSimpleName()); }
        };
    }

    /**
     * Wat het foutlogboek, de statistieken, Diagnose en Melden van de app nodig hebben (Tools: KernOmgeving). Zonder:
     * er gaat niets naar buiten ({@link #mag} is onwaar) en er is geen logboek om te lezen.
     */
    public interface Omgeving {
        /** De naam van de app in rapporten en meldingen ("Tools"). */
        String naam();
        /** Het Java-package van de app met een punt erachter ("nl.rene.tools."): fouten daarin tellen als eigen code. */
        String pakket();
        /** Mag deze functie in deze versie van de app (Tools: PlayPolicy.allows; "statistiek" = alles naar de privé repository). */
        boolean mag(Context c, String functie);
        /** De tekst als het in deze versie niet kan (Tools: PlayPolicy.unavailable). */
        String nietHier(Context c);
        /** Het hele foutlogboek van de app, gelezen terwijl niemand schrijft ("" als er geen is). */
        String logboek(Context c) throws Exception;
        /** Wanneer het foutlogboek het laatst veranderde (0 = geen logboek). */
        long logboekTijd(Context c);
        /** Beperkt Android de app op de achtergrond (accu)? (Tools: Care.batteryProblem) */
        boolean accuBeperkt(Context c);
        /** De JobService van de app die {@link Logboek#JOB_ID} uitvoert (Tools: Care). */
        Class<? extends android.app.Service> taken();
        /** De sleutel van deze installatie (Android Keystore) voor de sleutel van de privé repository (Tools: Secure.deviceKey). */
        javax.crypto.SecretKey sleutel() throws Exception;
        /** Wat een tool meegeeft aan een melding: alleen kenmerken, soorten en aantallen ("" = niets). */
        String meldingTool(Context c, String tool, String soort, String wat);
        /** Wat een scherm zelf meegeeft aan een melding (Tools: ID-kopie), of null. */
        String meldingScherm(String scherm, org.json.JSONObject gegevens);
    }
    private static volatile Omgeving omgeving;

    /** De app geeft haar omgeving bij het starten. */
    public static void omgeving(Omgeving o) { omgeving = o; }
    /** De omgeving van de app, of null. */
    public static Omgeving omgeving() { return omgeving; }

    /** Mag deze functie? Zonder omgeving: nee (er gaat dan niets naar buiten). */
    public static boolean mag(Context c, String functie) {
        Omgeving o = omgeving;
        try { return o != null && o.mag(c, functie); } catch (Throwable t) { return false; }
    }
    public static String nietHier(Context c) {
        Omgeving o = omgeving;
        try { if (o != null) return o.nietHier(c); } catch (Throwable ignored) { }
        return "Niet beschikbaar in deze versie";
    }
    /** Het package van de app met punt; zonder omgeving alleen de kern zelf. */
    public static String pakket() {
        Omgeving o = omgeving; String p = null;
        try { p = o == null ? null : o.pakket(); } catch (Throwable ignored) { }
        return p == null || p.isEmpty() ? "nl.rene.kern." : p;
    }

    /** De sleutel van deze installatie; zonder omgeving een fout. */
    static javax.crypto.SecretKey sleutel() throws Exception {
        Omgeving o = omgeving;
        if (o == null) throw new IllegalStateException("Kern: geen omgeving");
        return o.sleutel();
    }

    private Kern() {}
}
