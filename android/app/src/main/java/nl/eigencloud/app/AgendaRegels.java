package nl.eigencloud.app;

import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.TreeMap;

import nl.eigencloud.core.Bytes;
import nl.eigencloud.core.agenda.AgendaEvent;
import nl.eigencloud.core.agenda.Ics;

/**
 * Hoe een agenda van de telefoon naar de cloud gaat (zonder Android-klassen, zodat het los te testen is). Het lezen zelf doet
 * {@link TelefoonAgenda}. De lengtes zijn die van de cloud (src/bijhouden/telefoon.ts).
 */
final class AgendaRegels {
    private AgendaRegels() {}

    private static final int MAX_NUMMER = 300, MAX_TEKST = 60_000;

    /**
     * Waaraan de cloud een agenda herkent, ook op een andere telefoon. Bij Google heeft elke agenda een eigen adres, en staat dezelfde
     * gedeelde agenda soms onder twee accounts: dat is er dan maar één.
     */
    static String nummer(String type, String account, String eigenaar, String naam) {
        String t = type == null ? "" : type, e = eigenaar == null ? "" : eigenaar;
        if ("com.google".equals(t) && !e.isEmpty()) return t + "|" + e.toLowerCase(Locale.ROOT);
        String s = t + "|" + (account == null ? "" : account) + "|" + e + "|" + (naam == null ? "" : naam);
        return s.length() <= 400 ? s : t + "|" + Bytes.sha256Hex(Bytes.utf8(s));
    }

    /** Feestdagen, verjaardagen en dergelijke die Google er zelf bij zet. Die heeft je cloud ook; ze staan dus niet vast aan. */
    static boolean vanzelf(String eigenaar) { return eigenaar != null && eigenaar.contains("#") && eigenaar.endsWith("@group.v.calendar.google.com"); }

    /** Eén afspraak, met alle keren van een reeks die apart gewijzigd zijn. */
    static final class Reeks {
        final String id, versie, ics;

        Reeks(String id, List<AgendaEvent> stukken) {
            this.id = id;
            // De regels voor zomertijd verschillen per telefoon: die tellen niet mee voor de vraag of er iets veranderde.
            this.versie = Bytes.sha256Hex(Bytes.utf8(Ics.write("", stukken, false))).substring(0, 16);
            this.ics = Ics.write("", stukken);
        }
    }

    /** Op nummer gesorteerd: dezelfde agenda geeft op elke telefoon hetzelfde. */
    static List<Reeks> reeksen(List<AgendaEvent> afspraken) {
        Map<String, List<AgendaEvent>> per = new TreeMap<>();
        for (AgendaEvent e : afspraken) {
            if (e.title == null || e.title.trim().isEmpty()) e.title = "(geen titel)";
            e.description = kort(e.description);
            e.location = kort(e.location);
            per.computeIfAbsent(e.uid.length() <= MAX_NUMMER ? e.uid : Bytes.sha256Hex(Bytes.utf8(e.uid)), k -> new ArrayList<>()).add(e);
        }
        List<Reeks> uit = new ArrayList<>();
        for (Map.Entry<String, List<AgendaEvent>> p : per.entrySet()) {
            p.getValue().sort((a, b) -> Long.compare(a.recurrenceId == null ? Long.MIN_VALUE : a.recurrenceId, b.recurrenceId == null ? Long.MIN_VALUE : b.recurrenceId));
            uit.add(new Reeks(p.getKey(), p.getValue()));
        }
        return uit;
    }

    private static String kort(String s) { return s == null || s.length() <= MAX_TEKST ? s : s.substring(0, Character.isHighSurrogate(s.charAt(MAX_TEKST - 1)) ? MAX_TEKST - 1 : MAX_TEKST); }

    /** Is dit gelijk aan de vorige keer, dan is er niets veranderd. */
    static String merk(List<Reeks> reeksen) {
        StringBuilder b = new StringBuilder();
        for (Reeks r : reeksen) b.append(r.id).append('|').append(r.versie).append('\n');
        return Bytes.sha256Hex(Bytes.utf8(b.toString())).substring(0, 16);
    }
}
