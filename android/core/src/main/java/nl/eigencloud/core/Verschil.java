package nl.eigencloud.core;

import java.util.LinkedHashMap;
import java.util.Map;

/**
 * Neemt over wat de gedeelde console-code in de kluis veranderde, en alleen dat. De kluis kan intussen ook door iets anders bijgewerkt zijn
 * (overstappen loopt op de achtergrond door); dat blijft staan.
 */
final class Verschil {
    private Verschil() {}

    /** {@code was} kreeg de code mee, {@code nieuw} kwam terug; het verschil daartussen komt in {@code echt}. */
    static void neemOver(Map<String, Object> echt, Map<String, Object> was, Map<String, Object> nieuw) {
        for (String k : new LinkedHashMap<>(was).keySet()) if (!nieuw.containsKey(k)) echt.remove(k);
        for (Map.Entry<String, Object> e : nieuw.entrySet()) {
            String k = e.getKey();
            Object oud = was.get(k), waarde = e.getValue();
            if (was.containsKey(k) && Json.stringify(oud).equals(Json.stringify(waarde))) continue;
            Map<String, Object> echtIn = Json.asMap(echt.get(k)), oudIn = Json.asMap(oud), nieuwIn = Json.asMap(waarde);
            if (echtIn != null && oudIn != null && nieuwIn != null) neemOver(echtIn, oudIn, nieuwIn);
            else echt.put(k, waarde);
        }
    }
}
