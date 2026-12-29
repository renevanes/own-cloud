package nl.eigencloud.app;

import java.util.ArrayList;
import java.util.Collection;
import java.util.List;

/**
 * Welke foto's de back-up opvraagt (zonder Android-klassen, zodat het los te testen is). De galerij is op volgorde van toevoegen;
 * een merk (toegevoegd-tijd + id) zegt tot waar alles al in je cloud staat.
 */
final class FotoKeuze {
    final String where;
    final String[] args;

    private FotoKeuze(String where, List<String> args) { this.where = where; this.args = args.toArray(new String[0]); }

    private static final String NA = "(date_added > ? OR (date_added = ? AND _id > ?))";
    private static final String TOT = "(date_added < ? OR (date_added = ? AND _id <= ?))";

    private static void merk(List<String> args, long added, long id) {
        args.add(String.valueOf(added));
        args.add(String.valueOf(added));
        args.add(String.valueOf(id));
    }

    /** Alles na het merk, behalve uit de mappen die uit staan. */
    static FotoKeuze gewoon(long added, long id, Collection<String> uit) { return zonder(NA, added, id, uit); }

    /** Alles tot en met het merk: wat er al hoort te staan. */
    static FotoKeuze gedaan(long added, long id, Collection<String> uit) { return zonder(TOT, added, id, uit); }

    private static FotoKeuze zonder(String waar, long added, long id, Collection<String> uit) {
        List<String> args = new ArrayList<>();
        merk(args, added, id);
        if (uit.isEmpty()) return new FotoKeuze(waar, args);
        StringBuilder in = new StringBuilder();
        for (String map : uit) { in.append(in.length() == 0 ? "?" : ",?"); args.add(map); }
        // Een bestand buiten elke map heeft geen bucket_id; dat hoort er gewoon bij.
        return new FotoKeuze(waar + " AND (bucket_id IS NULL OR bucket_id NOT IN (" + in + "))", args);
    }

    /** Een map die weer aan staat: alleen wat erbij kwam terwijl hij uit stond. Vanaf het gewone merk neemt {@link #gewoon} het over. */
    static FotoKeuze inhalen(String map, long added, long id, long totAdded, long totId) {
        List<String> args = new ArrayList<>();
        merk(args, added, id);
        merk(args, totAdded, totId);
        args.add(map);
        return new FotoKeuze(NA + " AND " + TOT + " AND bucket_id = ?", args);
    }
}
