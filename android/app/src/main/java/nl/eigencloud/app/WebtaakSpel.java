package nl.eigencloud.app;

import static nl.eigencloud.app.WebtaakRegels.roep;

import java.time.LocalDate;
import java.util.List;
import java.util.Map;

import nl.eigencloud.core.Json;

/**
 * De stappen van een webtaak nadoen, precies zoals je server dat doet (src/webtaken/spelen.ts): rustig, één ding tegelijk. Staat er iets anders dan
 * bij het voordoen, dan stopt de taak met een reden; hij gokt niet. Iets versturen, bestellen of wijzigen gebeurt alleen als er op dat moment iemand
 * ja zegt. Zonder telefoon te testen (WebtaakSpelTest); de pagina zelf zit in {@link WebtaakRun}.
 */
final class WebtaakSpel {
    /** Waarom de taak stopte, in een vast woord (REDENEN in src/webtaken/opslag.ts). */
    static final class Mis extends Exception {
        private static final long serialVersionUID = 1L;
        final String reden;

        Mis(String reden) { super(reden); this.reden = reden; }
    }

    interface Pagina {
        /** Iets vragen aan of doen met hulp/webtaak-robot.js, zoals {@code zoek({…},"deze")}. */
        Map<String, Object> robot(String wat) throws Mis, InterruptedException;
        void ga(String adres) throws Mis, InterruptedException;
        /** Wachten tot de pagina binnen is en niet meer verandert. */
        Map<String, Object> rust() throws Mis, InterruptedException;
        /** Mag een vraag van de website ("Weet je het zeker?") nu een ja krijgen? */
        void ja(boolean mag);
        /** Hoeveel bestanden er begonnen zijn, en hoeveel er al in je cloud staan. */
        int begonnen();
        int binnen();
        boolean haaltOp();
    }

    interface Omgang {
        LocalDate dag();
        void bij(int stap);
        /** null: er kijkt niemand mee. */
        Boolean akkoord(String tekst) throws InterruptedException;
        void gelezen(String naam, String waarde);
    }

    private final Pagina p;
    private final Omgang om;
    /** Te vervangen in tests. */
    long tussen = 600, zoek = 20_000, haal = 45_000, tel = 500;
    /** Bij welke stap we zijn, en of er al iets verstuurd kan zijn: dan nooit vanzelf opnieuw beginnen. */
    int stap;
    boolean verstuurd;

    WebtaakSpel(Pagina p, Omgang om) {
        this.p = p;
        this.om = om;
    }

    void speel(List<Object> stappen) throws Mis, InterruptedException {
        for (int i = 0; i < stappen.size(); i++) {
            Object s = stappen.get(i);
            stap = i + 1;
            om.bij(stap);
            if (i > 0) Thread.sleep(tussen + (long) (Math.random() * tussen * 1.5));
            p.ja(false); // een vraag van de website krijgt alleen een ja na een ja op deze stap
            String doe = Json.str(s, "doe");
            Object wat = Json.map(s, "wat");
            switch (doe == null ? "" : doe) {
                case "open": p.ga(Json.str(s, "adres")); p.rust(); p.robot(roep("cookies")); kijk(); break;
                case "klik": klik(s, wat); break;
                case "vul": vul(s, wat); break;
                case "kies":
                    vind(wat, "deze", "veld");
                    gelukt(p.robot(roep("kies", wat, Json.str(s, "tekst"))), "veld");
                    kijk();
                    break;
                case "wacht": wacht(Json.str(s, "tekst")); break;
                case "lees": {
                    vind(wat, "deze", "tekst");
                    Map<String, Object> r = p.robot(roep("lees", wat));
                    gelukt(r, "tekst");
                    String w = Json.str(r, "waarde");
                    om.gelezen(Json.str(s, "naam"), w == null ? "" : w);
                    break;
                }
                case "download": download(s, wat); break;
                default: throw new Mis("knop"); // een stap die deze versie van de app nog niet kent
            }
        }
    }

    /** Staat er iets anders dan bij het voordoen, dan wat er nu wel op de pagina staat. Je cloud laat je daaruit kiezen (src/webtaken/herstel.ts). Lukt dat niet, dan niets. */
    List<Object> kandidaten(List<Object> stappen, String reden) throws InterruptedException {
        Object s = stap > 0 && stap <= stappen.size() ? stappen.get(stap - 1) : null;
        Object wat = Json.path(s, "wat");
        if (wat == null || !List.of("knop", "veld", "tekst", "twijfel").contains(reden)) return List.of();
        String welke = Json.str(s, "welke");
        try {
            return Json.listAt(p.robot(roep("kandidaten", wat, welke == null ? "deze" : welke)), "lijst");
        } catch (Mis e) {
            return List.of();
        }
    }

    private Map<String, Object> kijk() throws Mis, InterruptedException {
        Map<String, Object> s = p.rust();
        if (Json.truthy(s.get("mens"))) throw new Mis("mens");
        if (Json.truthy(s.get("aanmelden"))) throw new Mis("inloggen");
        return s;
    }

    /** Wachten tot de knop of het veld er is. Een melding over cookies gaat onderweg weg. */
    private Map<String, Object> vind(Object wat, String welke, String mis) throws Mis, InterruptedException {
        long eind = System.currentTimeMillis() + zoek;
        for (int keer = 0; ; keer++) {
            Map<String, Object> g = p.robot(roep("zoek", wat, welke));
            if (aantal(g) > 0) return g;
            if (keer == 0 || keer == 4) { p.robot(roep("cookies")); kijk(); }
            if (System.currentTimeMillis() > eind) throw new Mis("twijfel".equals(Json.str(g, "waarom")) ? "twijfel" : mis);
            Thread.sleep(tel);
        }
    }

    private static int aantal(Map<String, Object> g) { Number n = Json.num(g, "n"); return n == null ? 0 : n.intValue(); }

    private void vraag(Object tekst) throws Mis, InterruptedException {
        Boolean ja = om.akkoord(tekst == null ? "" : String.valueOf(tekst));
        if (ja == null) throw new Mis("akkoord");
        if (!ja) throw new Mis("nee");
        verstuurd = true;
        p.ja(true);
    }

    private static void gelukt(Map<String, Object> r, String mis) throws Mis {
        if (!Json.truthy(r.get("ok"))) throw new Mis("twijfel".equals(Json.str(r, "waarom")) ? "twijfel" : mis);
    }

    private void klik(Object s, Object wat) throws Mis, InterruptedException {
        Map<String, Object> g = vind(wat, "deze", "knop");
        if (Json.truthy(Json.path(s, "vraag")) || Json.truthy(g.get("vraag"))) vraag(g.get("tekst"));
        gelukt(p.robot(roep("klik", wat)), "knop");
        Thread.sleep(Math.min(300, tel));
        kijk();
    }

    private void vul(Object s, Object wat) throws Mis, InterruptedException {
        vind(wat, "deze", "veld");
        boolean enter = Json.truthy(Json.path(s, "enter"));
        if (enter) {
            Map<String, Object> e = p.robot(roep("enterVraagt", wat));
            if (Json.truthy(Json.path(s, "vraag")) || Json.truthy(e.get("vraag"))) vraag(e.get("tekst"));
        }
        String dag = Json.str(s, "dag"), tekst = dag != null ? WebtaakRegels.datum(dag, Json.str(s, "vorm"), om.dag()) : Json.str(s, "tekst");
        gelukt(p.robot(roep("vul", wat, tekst == null ? "" : tekst, enter)), "veld");
        if (enter) {
            Thread.sleep(Math.min(300, tel));
            kijk();
        }
    }

    private void wacht(String tekst) throws Mis, InterruptedException {
        long eind = System.currentTimeMillis() + zoek;
        while (!Json.truthy(p.robot(roep("staatEr", tekst)).get("ja"))) {
            if (System.currentTimeMillis() > eind) { kijk(); throw new Mis("tekst"); }
            Thread.sleep(tel);
        }
    }

    private void download(Object s, Object wat) throws Mis, InterruptedException {
        String welke = Json.str(s, "welke");
        Map<String, Object> g = vind(wat, welke, "knop");
        int n = aantal(g), mis = 0;
        if (Json.truthy(g.get("vraag"))) vraag(g.get("tekst"));
        for (int k = 0; k < Math.min(n, 100); k++) {
            if (k > 0) Thread.sleep(tussen);
            int er = p.begonnen(), al = p.binnen();
            gelukt(p.robot(roep("klik", wat, welke, k)), "knop");
            long eind = System.currentTimeMillis() + haal;
            while ((p.begonnen() == er || p.haaltOp()) && System.currentTimeMillis() < eind) { p.robot(roep("stand")); Thread.sleep(Math.min(250, tel)); }
            if (p.binnen() > al) continue;
            mis++;
            if (n == 1) kijk();
            if (mis > 2 || n == 1) throw new Mis("bestand");
        }
        if (mis > 0) throw new Mis("deels");
    }
}
