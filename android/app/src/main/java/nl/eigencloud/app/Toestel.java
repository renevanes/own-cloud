package nl.eigencloud.app;

import android.app.AlertDialog;
import android.content.Context;
import android.os.Handler;
import android.os.Looper;
import android.webkit.WebView;

import java.io.IOException;
import java.text.DateFormat;
import java.util.Date;
import java.util.Locale;
import java.util.Map;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;

import nl.eigencloud.core.Bytes;
import nl.eigencloud.core.Http;
import nl.eigencloud.core.Json;

/**
 * Deze telefoon op afstand afsluiten (Instellingen, Toestellen; op de server src/toestellen). De cloud onthoudt een telefoon aan een getal in
 * een cookie. Is hij afgesloten, dan hoort de app dat zodra hij niet meer is ingelogd: bij het openen, bij het werk op de achtergrond (elk kwartier,
 * en bij een seintje van de cloud), en voordat hij zelf opnieuw inlogt. Dan gaat alles van die cloud van de telefoon, zoals bij Loskoppelen; je andere
 * clouds blijven staan. Daarna hoort de cloud dat het gelukt is, en staat er de volgende keer dat je de app opent wie het deed.
 */
final class Toestel {
    private Toestel() {}

    /** Van de telefoon zelf, want de cloud waar het over gaat is dan al weg ({@link CloudSleutel}). */
    private static final String BERICHT = "clouds.afgesloten", MELDEN = "clouds.gewist";
    private static final long GETAL_SECONDEN = 400L * 86400;
    private static MainActivity scherm;

    /** Het getal van deze telefoon bij deze cloud. Leeg als hij er nog geen heeft; dat zegt de app er altijd bij. */
    static String getal(String base) { String v = CloudApi.cookie(base, "toestel"); return v == null ? "" : v; }

    static void onthoud(String base, String getal) { if (getal != null && getal.matches("[A-Za-z0-9_-]{43}")) CloudLogin.cookie(base, "toestel", getal, GETAL_SECONDEN); }

    /** Vraagt de cloud of deze telefoon is afgesloten. Zo ja, dan is alles gewist als dit klaar is. Blokkeert: niet op de UI-thread. */
    static boolean afgesloten(Context c) {
        Context hier = Clouds.vast(c);
        String base = Prefs.cloudUrl(hier);
        if (base == null || !Kastje.klaar(hier) || (getal(base).isEmpty() && CloudApi.cookie(base, "session") == null)) return false;
        try {
            Http.Response r = Http.request("GET", base + "/api/toestel/stand", wie(CloudApi.cookie(base, "session"), getal(base)), null, 15_000);
            Object dicht = r.ok() ? Json.path(Json.parse(r.text()), "afgesloten") : null; // een oudere cloud kent dit niet
            if (dicht == null) return false;
            wis(hier, Json.stringify(dicht));
            return true;
        } catch (IOException | RuntimeException e) {
            return false; // geen verbinding: de volgende keer weer
        }
    }

    private static Map<String, String> wie(String sessie, String getal) {
        Map<String, String> h = Http.headers("accept", "application/json", "content-type", "application/json", "x-toestel", getal == null ? "" : getal);
        if (sessie != null && !sessie.isEmpty()) h.put("authorization", "Bearer " + sessie);
        return h;
    }

    /** Alles van deze cloud van de telefoon, en dat aan de cloud melden. {@code dicht}: {door, op}. Blokkeert tot het klaar is, zodat Android de app niet eerder stopt. */
    static void wis(Context c, String dicht) {
        Context hier = Clouds.vast(c), telefoon = Clouds.telefoon(hier);
        CountDownLatch klaar = new CountDownLatch(1);
        new Handler(Looper.getMainLooper()).post(() -> {
            String base = Prefs.cloudUrl(hier);
            if (base == null) { klaar.countDown(); return; } // al gebeurd
            String melden = Json.stringify(Json.obj("url", base, "sessie", CloudApi.cookie(base, "session"), "getal", getal(base)));
            boolean kastje = Kastje.is(hier); // straks is er geen lijn meer naar dat kastje: dan één keer proberen
            Map<String, Object> bericht = Json.obj("cloud", Clouds.naam(hier));
            try { bericht.putAll(Json.parseObject(dicht)); } catch (RuntimeException e) { /* dan zonder naam en dag */ }
            try { WebView w = new WebView(telefoon); w.clearCache(true); w.destroy(); } catch (RuntimeException e) { /* geen WebView op dit toestel */ }
            if (Kopie.er(hier)) bericht.put("kopie", true);
            Prefs.setStr(telefoon, BERICHT, Json.stringify(bericht));
            Clouds.koppelLos(telefoon, Clouds.nr(hier), () -> {
                Prefs.setStr(telefoon, MELDEN, melden);
                meld(telefoon);
                if (kastje) Prefs.setStr(telefoon, MELDEN, null);
                klaar.countDown();
            });
            if (scherm != null) toon(scherm);
        });
        try { klaar.await(60, TimeUnit.SECONDS); } catch (InterruptedException e) { Thread.currentThread().interrupt(); }
    }

    /** De cloud laten weten dat alles gewist is. Lukt dat niet, dan bij de volgende ronde op de achtergrond ({@link SyncJob}). Blokkeert. */
    static void meld(Context c) {
        String s = Prefs.str(c, MELDEN);
        if (s == null) return;
        try {
            Map<String, Object> m = Json.parseObject(s);
            Http.Response r = Http.request("POST", Json.str(m, "url") + "/api/toestel/gewist", wie(Json.str(m, "sessie"), Json.str(m, "getal")), Bytes.utf8("{}"), 15_000);
            if (r.ok() && s.equals(Prefs.str(c, MELDEN))) Prefs.setStr(c, MELDEN, null);
        } catch (IOException e) {
            // geen verbinding: de volgende keer weer
        } catch (RuntimeException e) {
            Prefs.setStr(c, MELDEN, null);
        }
    }

    /** Het scherm van de app is in beeld (of null: niet meer). Is er intussen iets gewist, dan staat er wat en door wie. */
    static void open(MainActivity a) {
        scherm = a;
        if (a != null) toon(a);
    }

    private static void toon(MainActivity a) {
        String s = Prefs.str(a, BERICHT);
        if (s == null) return;
        Prefs.setStr(a, BERICHT, null);
        a.gewist();
        Map<String, Object> b = Json.parseObject(s);
        String door = Json.str(b, "door"), cloud = Json.str(b, "cloud");
        Number op = Json.num(b, "op");
        String dag = DateFormat.getDateInstance(DateFormat.LONG, Locale.forLanguageTag(Taal.nu(a))).format(op == null ? new Date() : new Date(op.longValue()));
        String wie = door == null || door.isEmpty() ? Taal.t(a, "Op " + dag + " is deze telefoon afgesloten van " + cloud + ".") : Taal.t(a, "Op " + dag + " heeft " + door + " deze telefoon afgesloten van " + cloud + ".");
        new AlertDialog.Builder(a, android.R.style.Theme_DeviceDefault_Light_Dialog_Alert)
                .setTitle(Taal.t(a, "Deze telefoon is afgesloten"))
                .setMessage(wie + "\n\n" + Taal.t(a, "Wat er van die cloud op deze telefoon stond, is gewist. In de cloud zelf staat alles er nog. Opnieuw verbinden kan met het adres en je wachtwoord.")
                        + (b.get("kopie") == null ? "" : "\n\n" + Taal.t(a, "Alleen de versleutelde kopie blijft nog dertig dagen staan. Die gaat niet open zonder je herstelsleutel.")))
                .setPositiveButton(Taal.t(a, "Begrepen"), null)
                .show();
    }
}
