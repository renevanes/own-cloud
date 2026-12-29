package nl.eigencloud.app;

import java.util.Arrays;
import java.util.Collections;

public final class FotoKeuzeTest {
    static void check(boolean ok, String wat) { if (!ok) throw new AssertionError(wat); }

    static void gelijk(FotoKeuze k, String where, String... args) {
        check(k.where.equals(where), k.where);
        check(Arrays.equals(k.args, args), Arrays.toString(k.args));
        check(k.where.chars().filter(c -> c == '?').count() == k.args.length, "elk vraagteken een waarde");
    }

    public static void main(String[] args) {
        String na = "(date_added > ? OR (date_added = ? AND _id > ?))";
        gelijk(FotoKeuze.gewoon(5, 7, Collections.<String>emptySet()), na, "5", "5", "7");
        gelijk(FotoKeuze.gewoon(5, 7, Arrays.asList("11", "-22")), na + " AND (bucket_id IS NULL OR bucket_id NOT IN (?,?))", "5", "5", "7", "11", "-22");
        gelijk(FotoKeuze.gedaan(5, 7, Arrays.asList("11")), "(date_added < ? OR (date_added = ? AND _id <= ?)) AND (bucket_id IS NULL OR bucket_id NOT IN (?))", "5", "5", "7", "11");
        gelijk(FotoKeuze.inhalen("11", 5, 7, 9, Long.MAX_VALUE), na + " AND (date_added < ? OR (date_added = ? AND _id <= ?)) AND bucket_id = ?",
                "5", "5", "7", "9", "9", String.valueOf(Long.MAX_VALUE), "11");
    }
}
