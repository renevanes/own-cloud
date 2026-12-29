package nl.eigencloud.app;

import java.util.ArrayList;
import java.util.List;
import java.util.Map;

import nl.eigencloud.core.Json;

/** De stappen die iemand voordoet, zoals src/webtaken/zitting.ts dat op de server doet. Zonder telefoon te testen (WebtaakRegelsTest). */
final class WebtaakLijst {
    static final int MAX = 60;
    private final List<Map<String, Object>> stappen = new ArrayList<>();
    /** De laatste tik was op een regel uit een lijst, met een datum of nummer erin: de volgende keer staat daar iets nieuws. */
    private boolean uitLijst;
    boolean vol;

    void begin(String adres) {
        stappen.clear();
        vol = false;
        stappen.add(Json.obj("doe", "open", "adres", WebtaakRegels.zonderSleutel(adres)));
    }

    /** Hoeveel er is voorgedaan, zonder het openen van de website. */
    int aantal() { return Math.max(0, stappen.size() - 1); }

    Map<String, Object> laatste() { return stappen.isEmpty() ? null : stappen.get(stappen.size() - 1); }

    List<Object> alles() { return new ArrayList<>(stappen); }

    /** Wat hulp/webtaak-voordoen.js zag. {@code naam}: hoe iemand de tekst noemt die hij wil bijhouden. */
    void erbij(Map<String, Object> w, String naam) {
        String doe = Json.str(w, "doe");
        Map<String, Object> wat = Json.map(w, "wat"), vorig = laatste(), s;
        if (doe == null || wat == null || vorig == null) return;
        boolean lijst = false;
        if (doe.equals("klik")) {
            s = Json.obj("doe", "klik", "wat", wat);
            Number rij = Json.num(w, "rij");
            lijst = Json.truthy(w.get("wissel")) && rij != null && rij.intValue() > 1;
        } else if (doe.equals("vul")) {
            s = Json.obj("doe", "vul", "wat", wat, "tekst", kort(Json.str(w, "tekst"), 1000));
            if ("vul".equals(Json.str(vorig, "doe")) && Json.stringify(vorig.get("wat")).equals(Json.stringify(wat))) {
                // Na Enter meldt de browser dezelfde tekst nog een keer.
                if (Json.truthy(vorig.get("enter")) && !Json.truthy(w.get("enter")) && String.valueOf(vorig.get("tekst")).equals(s.get("tekst"))) return;
                stappen.remove(stappen.size() - 1);
            }
            if (Json.truthy(w.get("enter"))) s.put("enter", true);
        } else if (doe.equals("kies")) s = Json.obj("doe", "kies", "wat", wat, "tekst", kort(Json.str(w, "tekst"), 200));
        else if (doe.equals("lees")) s = Json.obj("doe", "lees", "wat", wat, "naam", naam == null || naam.trim().isEmpty() ? "Waarde" : kort(naam.trim(), 60));
        else return;
        if (Json.truthy(w.get("vraag"))) s.put("vraag", true);
        if (stappen.size() >= MAX) { vol = true; return; }
        stappen.add(s);
        uitLijst = lijst;
    }

    /** De laatste tik haalde een bestand op: dan is dat de stap. */
    boolean bestand() {
        Map<String, Object> s = laatste();
        if (s == null || !"klik".equals(Json.str(s, "doe"))) return false;
        stappen.set(stappen.size() - 1, Json.obj("doe", "download", "wat", s.get("wat"), "welke", uitLijst ? "eerste" : "deze"));
        return true;
    }

    void terug() { if (stappen.size() > 1) stappen.remove(stappen.size() - 1); vol = false; }

    private static String kort(String s, int n) { return s == null ? "" : s.length() > n ? s.substring(0, n) : s; }
}
