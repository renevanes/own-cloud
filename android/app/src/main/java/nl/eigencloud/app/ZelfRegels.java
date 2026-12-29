package nl.eigencloud.app;

import java.util.ArrayList;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;

/** Wat de zelfcontrole ({@link Zelfcontrole}) vindt van wat hij heeft gemeten. Zonder Android-klassen, zodat het te testen is (ZelfRegelsTest). */
final class ZelfRegels {
    private ZelfRegels() {}

    private static final long MIN = 60_000L, UUR = 60 * MIN, DAG = 24 * UUR;
    /** In diepe rust laat Android een app hooguit elke zes uur even werken. Duurt het langer, dan houdt iets hem tegen. */
    static final long LANG = 8 * UUR;
    /** Zo lang na het bijwerken of aanzetten van de telefoon is een ronde die er nog niet was geen fout. */
    static final long NET = 3 * UUR;
    /** Een week aan rondes hoeft niet: ruim een dag, elk kwartier een. */
    private static final int HOEVEEL = 120;

    /** Eén uitkomst; {@code getallen} zijn paren van naam en getal. */
    static Map<String, Object> deel(String id, String stand, String code, Object... getallen) {
        Map<String, Object> m = new LinkedHashMap<>(), n = new LinkedHashMap<>();
        m.put("id", id);
        m.put("stand", stand);
        m.put("code", code);
        for (int i = 0; i + 1 < getallen.length; i += 2) n.put((String) getallen[i], getallen[i + 1]);
        if (!n.isEmpty()) m.put("n", n);
        return m;
    }

    // ───────── Werkt de app ook als je hem niet open hebt? ─────────

    /** De tijden waarop Android de app zelf liet werken, met deze erbij. */
    static String erbij(String was, long nu) {
        List<Long> l = tijden(was);
        l.add(nu);
        StringBuilder s = new StringBuilder();
        for (long t : l.subList(Math.max(0, l.size() - HOEVEEL), l.size())) s.append(s.length() == 0 ? "" : ",").append(t);
        return s.toString();
    }

    static List<Long> tijden(String s) {
        List<Long> l = new ArrayList<>();
        if (s != null) for (String t : s.split(",")) try { l.add(Long.parseLong(t)); } catch (NumberFormatException e) { /* leeg of kapot: overslaan */ }
        return l;
    }

    /** {@code vanaf}: sinds de telefoon aanstaat en deze versie erop staat; daarvoor zegt een gat niets over Android. {@code dicht}: Android laat de app op de achtergrond niets doen. */
    static Map<String, Object> achtergrond(List<Long> rondes, long nu, long vanaf, boolean dicht) {
        if (dicht) return deel("achtergrond", "mis", "beperkt");
        long begin = Math.max(vanaf, nu - DAG), vorige = begin, gat = 0, laatst = 0;
        for (long t : rondes) {
            if (t > nu) continue; // de klok is teruggezet
            laatst = Math.max(laatst, t);
            if (t < begin) continue;
            gat = Math.max(gat, t - vorige);
            vorige = t;
        }
        if (laatst < begin) return nu - begin < NET ? deel("achtergrond", "later", "nieuw") : deel("achtergrond", "mis", "stil", "uur", (nu - Math.max(laatst, begin)) / UUR);
        gat = Math.max(gat, nu - vorige);
        if (gat >= LANG) return deel("achtergrond", "let", "lang", "uur", gat / UUR, "min", (nu - laatst) / MIN);
        return deel("achtergrond", "goed", "ok", "min", (nu - laatst) / MIN, "gat", gat / MIN);
    }

    // ───────── Staan de foto's er echt? ─────────

    static final class Foto {
        final long added, modified;

        Foto(long added, long modified) { this.added = added; this.modified = modified; }

        /** Later nog veranderd: dan is dit niet meer het bestand dat naar je cloud ging. */
        boolean bewerkt() { return modified > added + 300; }
    }

    /**
     * Wat de cloud van de nieuwste foto's zei ({@code staat}, de nieuwste eerst). {@code vanaf}: sinds wanneer foto's meegaan, in seconden; 0 = dat weten we
     * niet, 1 = alles. Weten we het niet, dan telt niet mee wat ouder is dan de oudste foto die er wel staat: misschien koos je "alleen nieuwe foto's".
     */
    static Map<String, Object> fotos(List<Foto> l, List<String> staat, long vanaf, int nogTeGaan) {
        int er = 0, wacht = 0, weg = 0, bewerkt = 0, mis = 0, laatste = staat.size() - 1;
        if (vanaf == 0) while (laatste >= 0 && "nee".equals(staat.get(laatste))) laatste--;
        for (int i = 0; i <= laatste; i++) {
            if (vanaf > 1 && l.get(i).added < vanaf) continue;
            switch (staat.get(i)) {
                case "er": er++; break;
                case "wacht": wacht++; break;
                case "prullenbak": weg++; break;
                default: if (l.get(i).bewerkt()) bewerkt++; else mis++;
            }
        }
        int n = er + wacht + weg + bewerkt + mis;
        if (n == 0) return staat.isEmpty() || vanaf > 1 ? deel("fotos", "later", "leeg", "nog", nogTeGaan) : deel("fotos", "mis", "geen", "n", staat.size());
        Object[] getallen = {"n", n, "er", er + wacht, "wacht", wacht, "weg", weg, "bewerkt", bewerkt, "mis", mis, "nog", nogTeGaan};
        return mis > 0 ? deel("fotos", "mis", "ontbreekt", getallen) : bewerkt > 0 ? deel("fotos", "let", "bewerkt", getallen) : deel("fotos", "goed", "ok", getallen);
    }

    // ───────── Agenda en contacten: staat aan twee kanten hetzelfde? ─────────

    /** Hoeveel er aan een van de twee kanten ontbreken of anders zijn. */
    static int verschil(Map<String, String> cloud, Map<String, String> hier) {
        Set<String> alle = new HashSet<>(cloud.keySet());
        alle.addAll(hier.keySet());
        int n = 0;
        for (String k : alle) if (!cloud.containsKey(k) || !cloud.get(k).equals(hier.get(k))) n++;
        return n;
    }

    /** {@code vers}: de app heeft net alles bijgewerkt. Lukte dat nog niet, dan zegt een verschil nog niets. {@code wacht}: op de telefoon gewijzigd, nog niet naar je cloud. */
    static Map<String, Object> gelijk(String id, Map<String, String> cloud, Map<String, String> hier, int wacht, boolean vers) {
        int anders = verschil(cloud, hier);
        if (anders == 0 && wacht == 0) return deel(id, "goed", "ok", "n", cloud.size());
        if (!vers) return deel(id, "later", "bezig");
        return anders > 0 ? deel(id, "mis", "verschil", "n", cloud.size(), "mis", anders) : deel(id, "let", "wacht", "n", cloud.size(), "wacht", wacht);
    }
}
