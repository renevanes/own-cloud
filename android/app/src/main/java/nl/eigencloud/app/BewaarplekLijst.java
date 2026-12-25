package nl.eigencloud.app;

import android.content.ContentValues;
import android.content.Context;
import android.database.Cursor;
import android.database.sqlite.SQLiteDatabase;
import android.database.sqlite.SQLiteOpenHelper;

import java.io.File;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Set;
import java.util.UUID;

/**
 * Wat er in de {@link Bewaarplek} staat: de lijst uit de cloud, plus wat nog op deze telefoon wacht om verstuurd te worden.
 * Een bestand houdt op de telefoon altijd hetzelfde nummer ({@code id}). Bij elke nieuwe inhoud krijgt het een nieuw
 * {@code cloud}-nummer, want in de cloud verandert inhoud nooit; het oude nummer gaat naar {@code weg}.
 */
final class BewaarplekLijst extends SQLiteOpenHelper {
    /** LEEG: gemaakt, maar er is nog niets in geschreven. WACHT: staat op de telefoon en moet nog naar de cloud. */
    static final int LEEG = 0, WACHT = 1, CLOUD = 2;

    static final class Doc {
        long id, grootte, gewijzigd;
        String map, naam, cloud, cloudPad;
        int stand, deel;

        String pad() { return BewaarplekRegels.samen(map, naam); }
    }

    private static BewaarplekLijst lijst;
    private final File opslag;

    private BewaarplekLijst(Context c) {
        super(c, "bewaarplek.db", null, 1);
        opslag = new File(c.getFilesDir(), "bewaarplek");
    }

    static synchronized BewaarplekLijst van(Context c) {
        if (lijst == null) lijst = new BewaarplekLijst(c.getApplicationContext());
        return lijst;
    }

    @Override
    public void onCreate(SQLiteDatabase db) {
        db.execSQL("CREATE TABLE doc (id INTEGER PRIMARY KEY AUTOINCREMENT, map TEXT NOT NULL, naam TEXT NOT NULL, grootte INTEGER NOT NULL DEFAULT 0, gewijzigd INTEGER NOT NULL, "
                + "stand INTEGER NOT NULL, cloud TEXT UNIQUE, cloud_pad TEXT, deel INTEGER NOT NULL DEFAULT 0)");
        db.execSQL("CREATE INDEX doc_map ON doc(map)");
        db.execSQL("CREATE TABLE map (pad TEXT PRIMARY KEY)");
        db.execSQL("CREATE TABLE weg (cloud TEXT PRIMARY KEY)");
    }

    @Override
    public void onUpgrade(SQLiteDatabase db, int oud, int nieuw) {}

    /** Hier staat wat nog verstuurd moet worden, met het cloud-nummer als naam. */
    File bestand(String cloud) {
        opslag.mkdirs();
        return new File(opslag, cloud);
    }

    private List<Doc> docs(String waar, String... args) {
        List<Doc> uit = new ArrayList<>();
        try (Cursor k = getReadableDatabase().rawQuery("SELECT id, map, naam, grootte, gewijzigd, stand, cloud, cloud_pad, deel FROM doc WHERE " + waar, args)) {
            while (k.moveToNext()) {
                Doc d = new Doc();
                d.id = k.getLong(0);
                d.map = k.getString(1);
                d.naam = k.getString(2);
                d.grootte = k.getLong(3);
                d.gewijzigd = k.getLong(4);
                d.stand = k.getInt(5);
                d.cloud = k.getString(6);
                d.cloudPad = k.getString(7);
                d.deel = k.getInt(8);
                uit.add(d);
            }
        }
        return uit;
    }

    Doc doc(long id) {
        List<Doc> l = docs("id = ?", String.valueOf(id));
        return l.isEmpty() ? null : l.get(0);
    }

    List<Doc> in(String map) { return docs("map = ? ORDER BY naam", map); }

    /** Wat naar de cloud moet, oudste eerst. Waar een app nog mee bezig is blijft liggen. */
    List<Doc> wachtend() {
        List<Doc> l = docs("stand=" + WACHT + " ORDER BY gewijzigd, id");
        l.removeIf(d -> BewaarplekRegels.tijdelijk(d.naam));
        return l;
    }

    /** In de cloud nog onder de oude naam. */
    List<Doc> hernoemd() {
        List<Doc> l = docs("stand=" + CLOUD);
        l.removeIf(d -> d.pad().equals(d.cloudPad) || BewaarplekRegels.tijdelijk(d.naam));
        return l;
    }

    List<String> weg() { return kolom("SELECT cloud FROM weg"); }

    void wegKlaar(String cloud) { getWritableDatabase().delete("weg", "cloud = ?", new String[] {cloud}); }

    private List<String> kolom(String sql) {
        List<String> uit = new ArrayList<>();
        try (Cursor k = getReadableDatabase().rawQuery(sql, null)) { while (k.moveToNext()) uit.add(k.getString(0)); }
        return uit;
    }

    /** Alle mappen waar iets in staat, en de lege die een app maakte. */
    List<String> mappen() { return kolom("SELECT DISTINCT map FROM doc UNION SELECT pad FROM map"); }

    boolean mapBestaat(String pad) {
        if (pad.isEmpty()) return true;
        for (String m : mappen()) if (m.equals(pad) || BewaarplekRegels.onder(pad, m)) return true;
        return false;
    }

    private boolean bezet(String map, String naam, long behalve) {
        return !docs("map = ? AND naam = ? AND id <> " + behalve, map, naam).isEmpty() || mapBestaat(BewaarplekRegels.samen(map, naam));
    }

    synchronized String maakMap(String in, String naam) {
        String pad = BewaarplekRegels.samen(in, BewaarplekRegels.vrij(naam, n -> bezet(in, n, -1)));
        zorgVoorMap(pad);
        return pad;
    }

    void zorgVoorMap(String pad) {
        ContentValues v = new ContentValues();
        v.put("pad", pad);
        getWritableDatabase().insertWithOnConflict("map", null, v, SQLiteDatabase.CONFLICT_IGNORE);
    }

    synchronized long maak(String map, String naam) {
        ContentValues v = new ContentValues();
        v.put("map", map);
        v.put("naam", BewaarplekRegels.vrij(naam, n -> bezet(map, n, -1)));
        v.put("gewijzigd", System.currentTimeMillis());
        v.put("stand", LEEG);
        zorgVoorMap(map); // blijft staan, ook als het laatste bestand eruit gaat
        return getWritableDatabase().insertOrThrow("doc", null, v);
    }

    synchronized void verplaats(long id, String map, String naam) {
        ContentValues v = new ContentValues();
        v.put("map", map);
        v.put("naam", BewaarplekRegels.vrij(naam, n -> bezet(map, n, id)));
        getWritableDatabase().update("doc", v, "id = ?", new String[] {String.valueOf(id)});
    }

    /** Een map een andere naam of plek geven, met alles erin. Geeft het nieuwe pad. */
    synchronized String verplaatsMap(String van, String in, String naam) {
        if (BewaarplekRegels.samen(in, naam).equals(van)) return van;
        String naar = BewaarplekRegels.samen(in, BewaarplekRegels.vrij(naam, n -> bezet(in, n, -1)));
        SQLiteDatabase db = getWritableDatabase();
        db.beginTransaction();
        try {
            for (String m : mappen()) {
                String nieuw = BewaarplekRegels.verhuisd(m, van, naar);
                if (nieuw.equals(m)) continue;
                db.execSQL("UPDATE doc SET map = ? WHERE map = ?", new Object[] {nieuw, m});
                db.execSQL("UPDATE OR REPLACE map SET pad = ? WHERE pad = ?", new Object[] {nieuw, m});
            }
            db.setTransactionSuccessful();
        } finally {
            db.endTransaction();
        }
        zorgVoorMap(naar);
        return naar;
    }

    /** Een app schreef iets en is klaar: {@code nieuw} is vanaf nu de inhoud. Is het bestand intussen weg, dan niets. */
    synchronized void geschreven(long id, File nieuw) {
        Doc d = doc(id);
        String cloud = UUID.randomUUID().toString();
        if (d == null || !nieuw.renameTo(bestand(cloud))) { nieuw.delete(); return; }
        ContentValues v = new ContentValues();
        v.put("cloud", cloud);
        v.putNull("cloud_pad");
        v.put("deel", 0);
        v.put("stand", WACHT);
        v.put("grootte", bestand(cloud).length());
        v.put("gewijzigd", System.currentTimeMillis());
        SQLiteDatabase db = getWritableDatabase();
        db.beginTransaction();
        try {
            db.update("doc", v, "id = ?", new String[] {String.valueOf(id)});
            naarWeg(db, d.cloud);
            db.setTransactionSuccessful();
        } finally {
            db.endTransaction();
        }
        if (d.cloud != null) bestand(d.cloud).delete();
    }

    private static void naarWeg(SQLiteDatabase db, String cloud) {
        if (cloud != null) db.execSQL("INSERT OR IGNORE INTO weg (cloud) VALUES (?)", new Object[] {cloud});
    }

    synchronized void verwijder(Doc d) {
        SQLiteDatabase db = getWritableDatabase();
        db.beginTransaction();
        try {
            db.delete("doc", "id = ?", new String[] {String.valueOf(d.id)});
            naarWeg(db, d.cloud);
            db.setTransactionSuccessful();
        } finally {
            db.endTransaction();
        }
        if (d.cloud != null) bestand(d.cloud).delete();
    }

    synchronized void verwijderMap(String pad) {
        for (String m : mappen()) {
            if (!m.equals(pad) && !BewaarplekRegels.onder(pad, m)) continue;
            for (Doc d : in(m)) verwijder(d);
            getWritableDatabase().delete("map", "pad = ?", new String[] {m});
        }
    }

    void deelKlaar(Doc d, int deel) { getWritableDatabase().execSQL("UPDATE doc SET deel = ? WHERE id = ? AND cloud = ?", new Object[] {deel, d.id, d.cloud}); }

    /** Helemaal in de cloud. Schreef de app er intussen iets nieuws in, dan staat dit nummer al bij {@code weg} en blijft de rest wachten. */
    synchronized void verstuurd(Doc d, String cloudPad) {
        ContentValues v = new ContentValues();
        v.put("stand", CLOUD);
        v.put("cloud_pad", cloudPad);
        getWritableDatabase().update("doc", v, "id = ? AND cloud = ?", new String[] {String.valueOf(d.id), d.cloud});
    }

    void hernoemdKlaar(Doc d, String cloudPad) { getWritableDatabase().execSQL("UPDATE doc SET cloud_pad = ? WHERE id = ? AND cloud = ?", new Object[] {cloudPad, d.id, d.cloud}); }

    /**
     * De lijst uit de cloud overnemen. {@code eerder}: wat hier al als "in de cloud" stond vóór het ophalen; staat dat er niet
     * meer in, dan is het in de cloud gewist.
     */
    synchronized void overnemen(List<Doc> uitCloud, Set<String> eerder) {
        SQLiteDatabase db = getWritableDatabase();
        db.beginTransaction();
        try {
            Set<String> weg = new HashSet<>(weg());
            java.util.Map<String, Doc> hier = new java.util.HashMap<>();
            for (Doc d : docs("cloud IS NOT NULL")) hier.put(d.cloud, d);
            for (Doc n : uitCloud) {
                eerder.remove(n.cloud);
                Doc d = hier.get(n.cloud);
                if (weg.contains(n.cloud) || (d != null && (d.stand != CLOUD || !d.pad().equals(d.cloudPad) || d.pad().equals(n.pad())))) continue;
                ContentValues v = new ContentValues();
                v.put("map", n.map);
                v.put("naam", n.naam);
                v.put("cloud_pad", n.pad());
                if (d != null) { db.update("doc", v, "id = ?", new String[] {String.valueOf(d.id)}); continue; }
                v.put("grootte", n.grootte);
                v.put("gewijzigd", n.gewijzigd);
                v.put("stand", CLOUD);
                v.put("cloud", n.cloud);
                db.insertOrThrow("doc", null, v);
            }
            for (String cloud : eerder) db.delete("doc", "cloud = ? AND stand = " + CLOUD, new String[] {cloud});
            db.setTransactionSuccessful();
        } finally {
            db.endTransaction();
        }
    }

    Set<String> inCloud() { return new HashSet<>(kolom("SELECT cloud FROM doc WHERE stand = " + CLOUD)); }

    /** Alles op deze telefoon vergeten. Wat in de cloud staat blijft. */
    synchronized void leeg() {
        SQLiteDatabase db = getWritableDatabase();
        for (String t : new String[] {"doc", "map", "weg"}) db.delete(t, null, null);
        File[] l = opslag.listFiles();
        if (l != null) for (File f : l) f.delete();
    }

    /** Wat bleef liggen van een app die halverwege stopte. */
    synchronized void ruimOp(Set<String> bezig) {
        Set<String> nodig = new HashSet<>(kolom("SELECT cloud FROM doc WHERE stand = " + WACHT));
        File[] l = opslag.listFiles();
        if (l != null) for (File f : l) if (!nodig.contains(f.getName()) && !bezig.contains(f.getName())) f.delete();
    }
}
