package nl.eigencloud.app;

import android.app.PendingIntent;
import android.content.ContentResolver;
import android.content.ContentUris;
import android.content.Context;
import android.content.pm.PackageManager;
import android.database.Cursor;
import android.net.Uri;
import android.os.Build;
import android.provider.MediaStore;

import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.security.MessageDigest;
import java.util.ArrayList;
import java.util.Collections;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;

import nl.eigencloud.core.Bytes;
import nl.eigencloud.core.Json;

/**
 * Ruimte vrijmaken: foto's en video's die al in je cloud staan van de telefoon halen. Alleen wat byte voor byte gelijk is aan wat
 * de cloud heeft (SHA-256) en daar ook al in de back-up zit, en alleen wat ouder is dan een maand. Vlak voor het verwijderen
 * vragen we het de cloud nog eens, en Android vraagt jou zelf om toestemming. Er gaat nooit iets vanzelf weg.
 */
final class FotoRuimte {
    private FotoRuimte() {}

    static final int DAGEN = 30;
    /** Zoveel tegelijk: Android laat ze eerst allemaal zien. De rest komt bij de volgende keer. */
    private static final int PER_KEER = 1000, PER_VRAAG = 500;

    private static final class Foto { Uri uri; String sleutel; long bytes; String sha; }

    private static volatile boolean bezig;
    private static volatile int gedaan, totaal;
    private static volatile String fout;
    private static volatile List<Foto> gevonden;

    static boolean kan() { return Build.VERSION.SDK_INT >= 30; }

    static Map<String, Object> stand() {
        List<Foto> l = gevonden;
        long bytes = 0;
        if (l != null) for (Foto f : l) bytes += f.bytes;
        return Json.obj("kan", kan(), "bezig", bezig, "gedaan", gedaan, "totaal", totaal, "fout", fout, "klaar", l != null, "aantal", l == null ? 0 : l.size(), "bytes", bytes, "dagen", DAGEN);
    }

    static synchronized void zoek(Context c) {
        if (bezig || !kan()) return;
        bezig = true; gedaan = 0; totaal = 0; fout = null; gevonden = null;
        Context app = Clouds.vast(c);
        Thread t = new Thread(() -> {
            try { gevonden = zoekNu(app); } catch (IOException | RuntimeException e) { fout = e.getMessage() == null ? "Zoeken lukte niet" : e.getMessage(); } finally { bezig = false; }
        }, "foto-ruimte");
        t.setPriority(Thread.MIN_PRIORITY);
        t.start();
    }

    /**
     * Waar een foto allemaal moet staan voordat hij van de telefoon mag: in deze cloud, en in elke andere cloud waar je foto's ook naartoe
     * gaan. Anders mist die andere cloud ze voorgoed.
     */
    private static List<CloudApi> clouds(Context c) throws IOException {
        List<CloudApi> uit = new ArrayList<>();
        for (int nr : Clouds.alle(c)) {
            Context hier = Clouds.in(c, nr);
            if (nr != Clouds.nr(c) && !Prefs.flag(hier, Prefs.BACKUP_PHOTOS)) continue;
            CloudApi api = CloudApi.fromApp(hier);
            if (api == null) throw new IOException(nr == Clouds.nr(c) ? "Log opnieuw in in de app" : "Je foto's gaan ook naar " + Clouds.naam(hier) + ". Log daar eerst weer in.");
            uit.add(api);
        }
        if (uit.isEmpty()) throw new IOException("Log opnieuw in in de app");
        return uit;
    }

    private static List<Foto> zoekNu(Context c) throws IOException {
        List<CloudApi> clouds = clouds(c);
        ContentResolver cr = c.getContentResolver();
        boolean origineel = c.checkSelfPermission("android.permission.ACCESS_MEDIA_LOCATION") == PackageManager.PERMISSION_GRANTED;
        String voor = String.valueOf(System.currentTimeMillis() / 1000 - DAGEN * 86400L);
        List<Foto> alle = new ArrayList<>();
        for (String soort : FotoMappen.SOORTEN) {
            try (Cursor cur = cr.query(PhotoBackup.collection(soort), new String[]{MediaStore.MediaColumns._ID, MediaStore.MediaColumns.SIZE, MediaStore.MediaColumns.DATE_MODIFIED}, "date_added < ?", new String[]{voor}, null)) {
                while (cur != null && cur.moveToNext()) {
                    Foto f = new Foto();
                    f.uri = ContentUris.withAppendedId(PhotoBackup.collection(soort), cur.getLong(0));
                    f.bytes = cur.isNull(1) ? 0 : cur.getLong(1);
                    f.sleutel = soort + ":" + cur.getLong(0) + ":" + f.bytes + ":" + cur.getLong(2);
                    alle.add(f);
                }
            } catch (SecurityException e) {
                // geen toegang tot deze soort
            }
        }
        // De grootste eerst: die leveren het meeste op.
        Collections.sort(alle, (a, b) -> Long.compare(b.bytes, a.bytes));
        totaal = alle.size();
        Map<String, String> bekend = leesSommen(c), nieuw = new HashMap<>();
        List<Foto> uit = new ArrayList<>(), groep = new ArrayList<>();
        try {
            for (Foto f : alle) {
                f.sha = bekend.get(f.sleutel);
                if (f.sha == null) f.sha = som(cr, origineel && Build.VERSION.SDK_INT >= 29 ? MediaStore.setRequireOriginal(f.uri) : f.uri);
                gedaan++;
                if (f.sha == null) continue;
                nieuw.put(f.sleutel, f.sha);
                groep.add(f);
                if (groep.size() == PER_VRAAG) { inAlle(clouds, groep, uit); groep.clear(); }
                if (uit.size() >= PER_KEER) break;
            }
            if (uit.size() < PER_KEER) inAlle(clouds, groep, uit);
        } finally {
            if (gedaan < totaal) for (Map.Entry<String, String> e : bekend.entrySet()) nieuw.putIfAbsent(e.getKey(), e.getValue());
            schrijfSommen(c, nieuw);
        }
        return uit.size() > PER_KEER ? new ArrayList<>(uit.subList(0, PER_KEER)) : uit;
    }

    private static void inAlle(List<CloudApi> clouds, List<Foto> groep, List<Foto> uit) throws IOException {
        List<Foto> over = groep;
        for (CloudApi api : clouds) {
            List<Foto> hier = new ArrayList<>();
            inCloud(api, over, hier);
            over = hier;
        }
        uit.addAll(over);
    }

    /** Welke van deze foto's staan veilig in de cloud (src/photos/bewerken.ts, /api/photos/aanwezig). */
    private static void inCloud(CloudApi api, List<Foto> groep, List<Foto> uit) throws IOException {
        for (int i = 0; i < groep.size(); i += PER_VRAAG) {
            List<Foto> deel = groep.subList(i, Math.min(groep.size(), i + PER_VRAAG));
            List<Object> vraag = new ArrayList<>();
            for (Foto f : deel) vraag.add(f.sha);
            Object antwoord;
            try { antwoord = api.sendJson("POST", "/api/photos/aanwezig", Json.obj("sha256", vraag)); } catch (CloudApi.Refused e) {
                if (e.status == 404) throw new IOException("Werk eerst je cloud bij. Daarna kan dit.");
                throw e;
            }
            List<Object> er = Json.asList(Json.path(antwoord, "veilig"));
            if (er == null) throw new IOException("Onverwacht antwoord van je cloud");
            Set<Object> veilig = new HashSet<>(er);
            for (Foto f : deel) if (veilig.contains(f.sha)) uit.add(f);
        }
    }

    /** Het venster van Android dat om toestemming vraagt, of null als er niets meer te verwijderen is. Niet op de hoofddraad. */
    static PendingIntent wis(Context c) throws IOException {
        List<Foto> l = gevonden;
        if (!kan() || l == null || l.isEmpty()) return null;
        List<Foto> zeker = new ArrayList<>();
        inAlle(clouds(c), l, zeker);
        // Intussen bewerkt of al weg: dan niet meer dezelfde foto.
        List<Uri> uris = new ArrayList<>();
        for (Foto f : zeker) if (f.sleutel.equals(sleutelNu(c.getContentResolver(), f.uri))) uris.add(f.uri);
        return uris.isEmpty() ? null : MediaStore.createDeleteRequest(c.getContentResolver(), uris);
    }

    static void vergeet() { gevonden = null; fout = null; }

    private static String sleutelNu(ContentResolver cr, Uri uri) {
        try (Cursor cur = cr.query(uri, new String[]{MediaStore.MediaColumns._ID, MediaStore.MediaColumns.SIZE, MediaStore.MediaColumns.DATE_MODIFIED}, null, null, null)) {
            if (cur == null || !cur.moveToFirst()) return null;
            return (uri.getPath().contains("/video/") ? "video" : "images") + ":" + cur.getLong(0) + ":" + (cur.isNull(1) ? 0 : cur.getLong(1)) + ":" + cur.getLong(2);
        } catch (RuntimeException e) {
            return null;
        }
    }

    /** De SHA-256 van een foto, of null als hij niet te lezen is: dan blijft hij gewoon staan. */
    static String som(ContentResolver cr, Uri uri) {
        try (InputStream in = cr.openInputStream(uri)) { return in == null ? null : som(in); } catch (IOException | RuntimeException e) { return null; }
    }

    static String som(InputStream in) throws IOException {
        MessageDigest d;
        try { d = MessageDigest.getInstance("SHA-256"); } catch (java.security.NoSuchAlgorithmException e) { throw new IllegalStateException(e); }
        byte[] buf = new byte[256 * 1024];
        for (int n; (n = in.read(buf)) > 0; ) d.update(buf, 0, n);
        return Bytes.hex(d.digest());
    }

    // De uitkomst per bestand bewaren: een volgende keer is het dan zo klaar.
    private static File bestand(Context c) { return new File(c.getFilesDir(), "foto-sommen.json"); }

    private static Map<String, String> leesSommen(Context c) {
        Map<String, String> m = new HashMap<>();
        try (InputStream in = new FileInputStream(bestand(c))) {
            Map<String, Object> o = Json.asMap(Json.parse(Bytes.utf8(Bytes.readAll(in))));
            if (o != null) for (Map.Entry<String, Object> e : o.entrySet()) m.put(e.getKey(), String.valueOf(e.getValue()));
        } catch (IOException | RuntimeException e) {
            // nog niets bewaard
        }
        return m;
    }

    private static void schrijfSommen(Context c, Map<String, String> m) {
        try (OutputStream o = new FileOutputStream(bestand(c))) { o.write(Bytes.utf8(Json.stringify(new HashMap<String, Object>(m)))); } catch (IOException e) { /* dan de volgende keer opnieuw */ }
    }
}
