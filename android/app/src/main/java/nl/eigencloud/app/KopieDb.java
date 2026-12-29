package nl.eigencloud.app;

import android.database.Cursor;
import android.database.sqlite.SQLiteCursor;
import android.database.sqlite.SQLiteDatabase;

import java.io.Closeable;
import java.io.File;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/** De database uit de kopie, alleen om in te lezen. De vragen staan in de pagina (www/kopie-vragen.js). */
final class KopieDb implements Closeable {
    private final SQLiteDatabase db;

    KopieDb(File f) { db = SQLiteDatabase.openDatabase(f.getPath(), null, SQLiteDatabase.OPEN_READONLY | SQLiteDatabase.NO_LOCALIZED_COLLATORS); }

    /** Hooguit {@code max} rijen. */
    List<Object> vraag(String sql, List<Object> waarden, int max) {
        List<Object> rijen = new ArrayList<>();
        try (Cursor c = db.rawQueryWithFactory((d, driver, tabel, q) -> {
            for (int i = 0; i < waarden.size(); i++) {
                Object a = waarden.get(i);
                if (a == null) q.bindNull(i + 1);
                else if (a instanceof Number && ((Number) a).doubleValue() == ((Number) a).longValue()) q.bindLong(i + 1, ((Number) a).longValue());
                else if (a instanceof Number) q.bindDouble(i + 1, ((Number) a).doubleValue());
                else q.bindString(i + 1, String.valueOf(a));
            }
            return new SQLiteCursor(driver, tabel, q);
        }, sql, null, null)) {
            while (rijen.size() < max && c.moveToNext()) {
                Map<String, Object> r = new LinkedHashMap<>();
                for (int i = 0; i < c.getColumnCount(); i++) {
                    int t = c.getType(i);
                    r.put(c.getColumnName(i), t == Cursor.FIELD_TYPE_INTEGER ? (Object) c.getLong(i) : t == Cursor.FIELD_TYPE_FLOAT ? (Object) c.getDouble(i) : t == Cursor.FIELD_TYPE_STRING ? c.getString(i) : null);
                }
                rijen.add(r);
            }
        }
        return rijen;
    }

    @Override public void close() { db.close(); }
}
