package nl.eigencloud.app;

import android.app.Notification;
import android.content.Context;
import android.net.ConnectivityManager;
import android.net.NetworkCapabilities;

import java.io.IOException;
import java.text.DateFormat;
import java.util.Date;

import nl.eigencloud.core.Http;
import nl.eigencloud.core.Json;

/**
 * Een cloud die weg is kan zelf niets melden. Daarom let de telefoon van ieder lid op: antwoordt de cloud langer dan een
 * half uur niet terwijl er wel internet is, dan komt er één melding. Of je die wilt kies je in de cloud, bij Meldingen; de
 * telefoon onthoudt die keuze, want op het moment zelf is hij niet op te vragen.
 */
final class Bereikbaar {
    private Bereikbaar() {}

    private static final String AAN = "bereikbaar.aan", BELANG = "bereikbaar.belang", NAAM = "bereikbaar.naam", EIGENAAR = "bereikbaar.eigenaar", SINDS = "bereikbaar.sinds", VORIGE = "bereikbaar.vorige", GEMELD = "bereikbaar.gemeld";

    /** De cloud gaf antwoord op de vraag naar meldingen; {@code r} is dat antwoord. */
    static void goed(Context c, Object r) {
        Prefs.setNum(c, AAN, Json.truthy(Json.path(r, "bewaak", "aan")) ? 1 : 0);
        Prefs.setStr(c, BELANG, Json.str(r, "bewaak", "belang"));
        Prefs.setStr(c, NAAM, Json.str(r, "bewaak", "naam"));
        // Oudere servers sturen dit alleen naar de eigenaar, zonder het veld: dan blijft het de eigenaar.
        Object eigenaar = Json.path(r, "bewaak", "eigenaar");
        Prefs.setNum(c, EIGENAAR, eigenaar == null || Json.truthy(eigenaar) ? 1 : 0);
        weer(c);
    }

    /** Niets meer aan de hand (of een andere cloud): opnieuw beginnen met tellen. */
    static void weer(Context c) {
        if (Prefs.num(c, SINDS) == 0) return;
        Prefs.setNum(c, SINDS, 0);
        Prefs.setNum(c, GEMELD, 0);
        Notify.cancel(c, Notify.ID_DOWN);
    }

    /** De vaste ronde lukte niet. Kijk of het echt aan de cloud ligt, en meld het als het te lang duurt. */
    static void mis(Context c, String base) {
        if (Kastje.is(c)) return; // buitenshuis kun je er gewoon niet bij; dat is geen storing
        if (!internet(c) || Thuisnetwerk.dicht(c, base)) return; // zonder toestemming voor je thuisnetwerk zegt geen antwoord niets over de cloud
        if (antwoordt(base)) { weer(c); return; }
        long nu = System.currentTimeMillis(), sinds = Storing.sinds(Prefs.num(c, SINDS), Prefs.num(c, VORIGE), nu);
        Prefs.setNum(c, SINDS, sinds);
        Prefs.setNum(c, VORIGE, nu);
        if (Prefs.num(c, AAN) != 1 || !Prefs.flag(c, Prefs.NOTIFY) || !Storing.melden(sinds, nu, Prefs.num(c, GEMELD) == 1)) return;
        String belang = Prefs.str(c, BELANG), naam = Prefs.str(c, NAAM);
        boolean eigenaar = Prefs.num(c, EIGENAAR) != 0;
        String sindsTekst = DateFormat.getTimeInstance(DateFormat.SHORT).format(new Date(sinds));
        String tekst = eigenaar
                ? Taal.t(c, "Sinds ongeveer " + sindsTekst + " geeft hij geen antwoord. Kijk bij je aanbieder of de server aan staat en of er nog tegoed is.")
                : Taal.t(c, "Sinds ongeveer " + sindsTekst + " geeft hij geen antwoord. Vraag de eigenaar van de cloud.");
        Notification n = Notify.builder(c, Meldingen.kanaal(c, "cloud.storing", belang == null ? "gewoon" : belang, naam == null ? Taal.t(c, "Je cloud is niet bereikbaar") : naam))
                .setContentTitle(Taal.t(c, "Je cloud is niet bereikbaar")).setContentText(tekst)
                .setStyle(new Notification.BigTextStyle().bigText(tekst))
                .setContentIntent(Notify.openApp(c, eigenaar ? "#instellingen/bewaking" : null, 6)).setAutoCancel(true).build();
        Notify.show(c, Notify.ID_DOWN, n);
        Prefs.setNum(c, GEMELD, 1);
    }

    /** Geeft de cloud zelf antwoord, en niet alleen de webserver ervoor? */
    static boolean antwoordt(String base) { return waarom(base) == null; }

    /** Waarom er geen antwoord is ("HTTP 502", "UnknownHostException"), of null als de cloud het doet. */
    static String waarom(String base) {
        try {
            int status = Http.request("GET", base + "/healthz", null, null, 15_000).status;
            return Storing.weg(status) ? "HTTP " + status : null;
        } catch (IOException | RuntimeException e) { return e.getClass().getSimpleName(); }
    }

    /** Sinds wanneer de vaste ronde geen antwoord meer krijgt, of 0. */
    static long sinds(Context c) { return Prefs.num(c, SINDS); }

    /** Echt internet: niet alleen verbonden met een wifi zonder verbinding naar buiten. */
    static boolean internet(Context c) {
        ConnectivityManager cm = c.getSystemService(ConnectivityManager.class);
        NetworkCapabilities n = cm == null ? null : cm.getNetworkCapabilities(cm.getActiveNetwork());
        return n != null && n.hasCapability(NetworkCapabilities.NET_CAPABILITY_VALIDATED);
    }
}
