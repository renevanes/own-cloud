package nl.eigencloud.app;

import android.app.Activity;
import android.content.ClipData;
import android.content.ContentProvider;
import android.content.ContentValues;
import android.content.Context;
import android.content.Intent;
import android.database.Cursor;
import android.database.MatrixCursor;
import android.net.Uri;
import android.os.ParcelFileDescriptor;
import android.provider.MediaStore;
import android.provider.OpenableColumns;

import java.io.File;
import java.io.FileNotFoundException;
import java.io.IOException;

/**
 * Papier scannen: de plek waar de camera-app een foto neerzet. De foto staat alleen in de tijdelijke map van deze app,
 * dus niet in je galerij en niet in de fotoback-up. De camera krijgt per foto eenmalig toestemming voor dat ene adres.
 */
public final class ScanFoto extends ContentProvider {
    static final String AUTHORITY = "nl.eigencloud.app.scan";

    private static File base(Context c) { return new File(c.getCacheDir(), "scan"); }

    /** Een leeg bestand voor de volgende foto. Foto's van een vorige scan (ouder dan een dag) gaan weg. */
    static Uri nieuw(Context c) throws IOException {
        File map = base(c);
        if (!map.isDirectory() && !map.mkdirs()) throw new IOException("Kon geen tijdelijke map maken");
        File[] oud = map.listFiles();
        long grens = System.currentTimeMillis() - 24 * 3600_000L;
        if (oud != null) for (File f : oud) if (f.lastModified() < grens) f.delete();
        String naam = Long.toHexString(new java.security.SecureRandom().nextLong() & Long.MAX_VALUE) + ".jpg";
        if (!new File(map, naam).createNewFile()) throw new IOException("Kon geen tijdelijk bestand maken");
        return new Uri.Builder().scheme("content").authority(AUTHORITY).appendPath(naam).build();
    }

    /** De camera-app openen voor een foto die alleen in deze app terechtkomt. Geeft terug waar hij komt, of null als er geen camera-app is. */
    static Uri maak(Activity a, int req) {
        try {
            Uri foto = nieuw(a);
            Intent i = new Intent(MediaStore.ACTION_IMAGE_CAPTURE).putExtra(MediaStore.EXTRA_OUTPUT, foto);
            i.setClipData(ClipData.newRawUri("", foto)); // zo geldt de toestemming hieronder ook voor EXTRA_OUTPUT
            i.addFlags(Intent.FLAG_GRANT_WRITE_URI_PERMISSION | Intent.FLAG_GRANT_READ_URI_PERMISSION);
            a.startActivityForResult(i, req);
            return foto;
        } catch (IOException | RuntimeException e) {
            return null;
        }
    }

    /** Meteen weg, in plaats van na een dag. */
    static void weg(Context c, Uri uri) { new File(base(c), String.valueOf(uri.getLastPathSegment())).delete(); }

    /** Heeft de camera er echt een foto in gezet? Een leeg bestand gaat meteen weer weg. */
    static boolean gemaakt(Context c, Uri uri) {
        File f = new File(base(c), String.valueOf(uri.getLastPathSegment()));
        if (f.length() > 0) return true;
        f.delete();
        return false;
    }

    private File file(Uri uri) throws FileNotFoundException {
        String naam = uri.getPathSegments().size() == 1 ? uri.getPathSegments().get(0) : "";
        if (!naam.matches("[0-9a-f]{1,16}\\.jpg")) throw new FileNotFoundException();
        File f = new File(base(getContext()), naam);
        if (!f.isFile()) throw new FileNotFoundException();
        return f;
    }

    @Override public boolean onCreate() { return true; }

    @Override
    public ParcelFileDescriptor openFile(Uri uri, String mode) throws FileNotFoundException {
        return ParcelFileDescriptor.open(file(uri), ParcelFileDescriptor.parseMode(mode));
    }

    @Override
    public Cursor query(Uri uri, String[] projection, String selection, String[] selectionArgs, String sortOrder) {
        File f;
        try { f = file(uri); } catch (FileNotFoundException e) { return null; }
        String[] cols = projection == null ? new String[]{OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE} : projection;
        MatrixCursor c = new MatrixCursor(cols, 1);
        Object[] row = new Object[cols.length];
        for (int i = 0; i < cols.length; i++) {
            if (OpenableColumns.DISPLAY_NAME.equals(cols[i])) row[i] = f.getName();
            else if (OpenableColumns.SIZE.equals(cols[i])) row[i] = f.length();
        }
        c.addRow(row);
        return c;
    }

    @Override public String getType(Uri uri) { return "image/jpeg"; }

    @Override public Uri insert(Uri uri, ContentValues values) { return null; }

    @Override public int delete(Uri uri, String selection, String[] selectionArgs) { return 0; }

    @Override public int update(Uri uri, ContentValues values, String selection, String[] selectionArgs) { return 0; }
}
