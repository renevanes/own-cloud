package nl.eigencloud.app;

import android.content.Context;
import android.database.Cursor;
import android.provider.MediaStore;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;

import nl.eigencloud.core.Json;

/**
 * Uit welke mappen van de galerij foto's naar je cloud gaan. Elke map doet mee tot je hem uitzet, ook een nieuwe. Zet je een map
 * later weer aan, dan komt wat er intussen bij kwam alsnog mee.
 */
final class FotoMappen {
    private FotoMappen() {}

    private static final String UIT = "backup.mappenUit", INHALEN = "backup.mappenInhalen";
    static final String[] SOORTEN = {"images", "video"};

    private static Set<String> lees(Context c, String key) {
        String s = Prefs.str(c, key);
        return s == null || s.isEmpty() ? new LinkedHashSet<>() : new LinkedHashSet<>(Arrays.asList(s.split(",")));
    }

    private static void schrijf(Context c, String key, Set<String> l) { Prefs.setStr(c, key, l.isEmpty() ? null : String.join(",", l)); }

    static Set<String> uit(Context c) { return lees(c, UIT); }

    static Set<String> inhalen(Context c) { return lees(c, INHALEN); }

    static String merk(String map, String soort) { return "map." + map + "." + soort; }

    /** Van een map die uit staat, of wordt ingehaald: vanaf hier is er nog niets bekeken. */
    private static void zetMerk(Context c, String map, String soort, long added, long id) {
        Prefs.setNum(c, merk(map, soort) + ".added", added);
        Prefs.setNum(c, merk(map, soort) + ".id", id);
    }

    static synchronized void zet(Context c, String map, boolean aan) {
        if (!map.matches("-?\\d+")) return;
        Set<String> uit = uit(c), in = inhalen(c);
        if (aan && uit.remove(map)) {
            in.add(map);
        } else if (!aan && uit.add(map) && !in.remove(map)) { // was hij nog aan het inhalen, dan blijft staan waar hij was
            for (String k : SOORTEN) zetMerk(c, map, k, Prefs.num(c, "mark." + k + ".added"), Prefs.num(c, "mark." + k + ".id"));
        }
        schrijf(c, UIT, uit);
        schrijf(c, INHALEN, in);
    }

    static synchronized void ingehaald(Context c, String map) {
        Set<String> in = inhalen(c);
        if (in.remove(map)) schrijf(c, INHALEN, in);
    }

    /** De back-up begint opnieuw, bij alles (0) of bij nu: dat geldt ook voor mappen die later weer aan gaan. */
    static synchronized void opnieuw(Context c, long added, long id) {
        for (String map : uit(c)) for (String k : SOORTEN) zetMerk(c, map, k, added, id);
        schrijf(c, INHALEN, new LinkedHashSet<>());
    }

    /** Alle mappen met foto's of video's, de volste eerst. */
    static List<Object> lijst(Context c) {
        Map<String, Map<String, Object>> mappen = new LinkedHashMap<>();
        Set<String> uit = uit(c);
        for (String soort : SOORTEN) {
            try (Cursor cur = c.getContentResolver().query(PhotoBackup.collection(soort), new String[]{"bucket_id", "bucket_display_name", MediaStore.MediaColumns.SIZE}, null, null, null)) {
                while (cur != null && cur.moveToNext()) {
                    String id = cur.getString(0);
                    if (id == null) continue;
                    Map<String, Object> m = mappen.get(id);
                    if (m == null) mappen.put(id, m = Json.obj("id", id, "naam", cur.getString(1), "aantal", 0L, "bytes", 0L, "aan", !uit.contains(id)));
                    m.put("aantal", (Long) m.get("aantal") + 1);
                    m.put("bytes", (Long) m.get("bytes") + (cur.isNull(2) ? 0 : cur.getLong(2)));
                }
            } catch (RuntimeException e) {
                // geen toegang tot deze soort
            }
        }
        List<Map<String, Object>> l = new ArrayList<>(mappen.values());
        Collections.sort(l, (a, b) -> Long.compare((Long) b.get("aantal"), (Long) a.get("aantal")));
        return new ArrayList<>(l);
    }
}
