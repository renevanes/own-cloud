package nl.eigencloud.core;

import java.util.ArrayList;
import java.util.List;
import java.util.Map;

/**
 * Wachtwoorden die de console voor je maakt (bij het opzetten, of voor een account bij een aanbieder) en in de kluis
 * bewaart; in de app gaat de kluis open met je vingerafdruk. Gelijk aan src/console/wachtwoorden.ts: dezelfde routes
 * (GET /api/wachtwoorden, POST /api/wachtwoorden, …/toon, …/wissen) en exact dezelfde JSON. Het wachtwoord van het
 * deSEC-account dat de console zelf aanmaakte staat er ook bij (id "desec", niet te wissen).
 */
public final class Wachtwoorden {
    private Wachtwoorden() {}

    public static final String LOGIN_NAAM = "Inloggen in je cloud";
    private static final String DESEC_ID = "desec", DESEC_NAAM = "deSEC (je gratis adres)";

    private static List<Map<String, Object>> alle(Map<String, Object> c) {
        List<Map<String, Object>> r = new ArrayList<>();
        List<Object> eigen = Json.listAt(c, "console", "wachtwoorden");
        if (eigen != null) for (Object o : eigen) if (Json.asMap(o) != null) r.add(Json.asMap(o));
        Map<String, Object> d = Json.map(c, "console", "desec");
        if (d != null) r.add(Json.obj("id", DESEC_ID, "naam", DESEC_NAAM, "gebruiker", d.get("email"), "wachtwoord", d.get("password"), "at", d.get("at")));
        return r;
    }

    /** GET /api/wachtwoorden: de lijst, zonder de wachtwoorden zelf. */
    public static Map<String, Object> lijst(Map<String, Object> c) {
        List<Object> items = new ArrayList<>();
        for (Map<String, Object> w : alle(c)) {
            items.add(Json.obj("id", w.get("id"), "naam", w.get("naam"), "gebruiker", w.get("gebruiker"), "at", w.get("at"), "vast", DESEC_ID.equals(w.get("id"))));
        }
        return Json.obj("items", items);
    }

    /** POST /api/wachtwoorden/toon; null als het er niet is. */
    public static Map<String, Object> toon(Map<String, Object> c, Object id) {
        for (Map<String, Object> w : alle(c)) {
            if (w.get("id") != null && w.get("id").equals(id)) return Json.obj("naam", w.get("naam"), "gebruiker", w.get("gebruiker"), "wachtwoord", w.get("wachtwoord"));
        }
        return null;
    }

    /** Bewaart een wachtwoord in de config (opslaan doet de aanroeper); fouten als IllegalArgumentException. */
    public static Map<String, Object> bewaar(Map<String, Object> c, Object naam, Object gebruiker, Object wachtwoord) {
        String n = naam == null ? "" : Json.jsString(naam).trim(), g = gebruiker == null ? "" : Json.jsString(gebruiker).trim(), w = wachtwoord == null ? "" : Json.jsString(wachtwoord);
        if (n.isEmpty()) throw new IllegalArgumentException("Geef het wachtwoord een naam, bijvoorbeeld UpCloud");
        if (n.length() > 60) throw new IllegalArgumentException("Kies een kortere naam (hooguit 60 tekens)");
        if (g.length() > 200) throw new IllegalArgumentException("De gebruikersnaam is te lang");
        if (w.length() < 8 || w.length() > 200) throw new IllegalArgumentException("Een wachtwoord heeft 8 tot 200 tekens");
        String id = Bytes.hex(Bytes.random(6));
        Map<String, Object> con = Json.map(c, "console");
        List<Object> eigen = Json.listAt(con, "wachtwoorden");
        List<Object> nieuw = eigen == null ? new ArrayList<>() : new ArrayList<>(eigen);
        nieuw.add(Json.obj("id", id, "naam", n, "gebruiker", g, "wachtwoord", w, "at", System.currentTimeMillis()));
        con.put("wachtwoorden", nieuw);
        return Json.obj("id", id);
    }

    /** POST /api/wachtwoorden/wissen; fouten als IllegalArgumentException. */
    public static Map<String, Object> wis(Map<String, Object> c, Object id) {
        if (DESEC_ID.equals(id)) throw new IllegalArgumentException("Dit wachtwoord hoort bij je gratis adres en blijft bewaard");
        Map<String, Object> con = Json.map(c, "console");
        List<Object> eigen = Json.listAt(con, "wachtwoorden");
        List<Object> rest = new ArrayList<>();
        boolean found = false;
        if (eigen != null) for (Object o : eigen) { if (id != null && id.equals(Json.path(o, "id"))) found = true; else rest.add(o); }
        if (!found) throw new IllegalArgumentException("Dat wachtwoord is er niet (meer)");
        con.put("wachtwoorden", rest);
        return Json.obj("ok", true);
    }

    /** Het bewaarde wachtwoord om in je cloud in te loggen, of null. Alleen voor de app: die logt er zelf mee in. */
    public static String login(Map<String, Object> c) {
        List<Object> eigen = Json.listAt(c, "console", "wachtwoorden");
        if (eigen == null) return null;
        String w = null;
        for (Object o : eigen) if (LOGIN_NAAM.equals(Json.path(o, "naam")) && Json.path(o, "wachtwoord") instanceof String) w = (String) Json.path(o, "wachtwoord");
        return w; // de laatste telt
    }

    /**
     * Het inlogwachtwoord bijwerken na een wijziging in je cloud (de app geeft het door), of bewaren als het er nog niet
     * was. Opslaan doet de aanroeper. Geeft true als er iets veranderde.
     */
    public static boolean zetLogin(Map<String, Object> c, String wachtwoord) {
        if (wachtwoord == null || wachtwoord.length() < 8 || wachtwoord.length() > 200) return false;
        List<Object> eigen = Json.listAt(c, "console", "wachtwoorden");
        Map<String, Object> laatste = null;
        if (eigen != null) for (Object o : eigen) if (LOGIN_NAAM.equals(Json.path(o, "naam")) && Json.asMap(o) != null) laatste = Json.asMap(o);
        if (laatste == null) {
            String from = Json.str(c, "appEnv", "MAIL_FROM");
            bewaar(c, LOGIN_NAAM, from == null ? "" : from, wachtwoord);
            return true;
        }
        if (wachtwoord.equals(laatste.get("wachtwoord"))) return false;
        laatste.put("wachtwoord", wachtwoord);
        laatste.put("at", System.currentTimeMillis());
        return true;
    }

    /** Het gemaakte inlogwachtwoord bewaren bij het opzetten (body.bewaarWachtwoord, zoals bewaarLogin in server.ts). */
    public static void bewaarLogin(Map<String, Object> c, Map<String, Object> body) {
        if (!Boolean.TRUE.equals(body.get("bewaarWachtwoord"))) return;
        String from = Json.str(c, "appEnv", "MAIL_FROM");
        bewaar(c, LOGIN_NAAM, from == null ? "" : from, body.get("appPassword"));
    }
}
