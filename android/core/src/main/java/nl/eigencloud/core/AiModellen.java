package nl.eigencloud.core;

import java.util.List;
import java.util.Map;

/**
 * De taalmodellen die de app aanbiedt: motor/modellen.json (naam, uitleg, geheugen) samen met kern/ai-modellen.json (het
 * vaste bestand en wat wat opvolgt; gedeeld met Tools). Doet hetzelfde als src/assistent/modellen.ts op de server.
 */
public final class AiModellen {
    private AiModellen() { }

    /** Per model de velden van beide lijsten; "vervangt" is de id van het model waarvan dit de opvolger is, of null. */
    public static List<Object> lijst(String eigenJson, String kernJson) {
        List<Object> eigen = Json.asList(Json.parse(eigenJson)), kern = Json.asList(Json.parse(kernJson)), uit = Json.list();
        for (Object e : eigen) {
            Object k = zoek(kern, "sleutel", Json.str(e, "model"));
            if (k == null) throw new IllegalArgumentException("Onbekend taalmodel: " + Json.str(e, "model"));
            // Een opvolger die we overslaan telt niet: dan volgt zijn opvolger ons model op.
            Object oud = k, ons = null;
            while (ons == null && oud != null && Json.str(oud, "vervangt") != null) {
                String sleutel = Json.str(oud, "vervangt");
                ons = zoek(eigen, "model", sleutel);
                oud = zoek(kern, "sleutel", sleutel);
            }
            Map<String, Object> m = Json.obj();
            m.putAll(Json.asMap(k));
            m.putAll(Json.asMap(e));
            m.put("vervangt", ons == null ? null : Json.str(ons, "id"));
            uit.add(m);
        }
        return uit;
    }

    /** De nieuwste opvolger die past bij het geheugen van dit toestel (MB), of null. */
    public static Object opvolger(List<Object> lijst, Object model, long totaal) {
        Object uit = null;
        for (Object v = zoek(lijst, "vervangt", Json.str(model, "id")); v != null; v = zoek(lijst, "vervangt", Json.str(v, "id"))) if (totaal >= Json.num(v, "totaal").longValue()) uit = v;
        return uit;
    }

    private static Object zoek(List<Object> lijst, String veld, String waarde) {
        for (Object o : lijst) if (waarde.equals(Json.str(o, veld))) return o;
        return null;
    }
}
