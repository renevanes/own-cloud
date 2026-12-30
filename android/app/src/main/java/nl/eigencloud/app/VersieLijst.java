package nl.eigencloud.app;

import java.util.ArrayList;
import java.util.List;

import nl.eigencloud.core.Json;

/** Welke versies uit het wijzigingslog (nieuwste eerst) nieuw zijn voor wie de app bijwerkte. */
final class VersieLijst {
    private VersieLijst() {}

    /** Alles na de versie die je het laatst zag. Weten we die niet, of staat hij niet in het log, dan alleen de nieuwste. */
    static List<Object> sinds(List<Object> log, String gezien) {
        List<Object> uit = new ArrayList<>();
        for (Object e : log) {
            String v = Json.str(e, "version");
            if (v == null) continue;
            if (v.equals(gezien)) return uit;
            uit.add(e);
        }
        return uit.isEmpty() ? uit : new ArrayList<>(uit.subList(0, 1));
    }
}
