package nl.eigencloud.app;

import android.app.Notification;
import android.content.ContentResolver;
import android.content.ContentUris;
import android.content.Context;
import android.content.pm.PackageManager;
import android.database.Cursor;
import android.net.ConnectivityManager;
import android.net.Uri;
import android.os.BatteryManager;
import android.os.Build;
import android.provider.MediaStore;
import android.webkit.MimeTypeMap;

import java.io.IOException;
import java.io.InputStream;
import java.util.Map;

import nl.eigencloud.core.Json;

/**
 * Automatische back-up van foto's en video's naar je eigen cloud. Houdt per soort bij tot waar hij is
 * (toegevoegd-tijd + id), zodat er nooit iets dubbel hoeft; de cloud herkent dubbele bestanden bovendien zelf.
 */
final class PhotoBackup {
    private PhotoBackup() {}

    /** Sinds wanneer foto's meegaan, in seconden: 1 = alles, 0 = dat koos je voordat de app dit onthield. */
    static final String VANAF = "backup.vanaf";

    interface Cancel { boolean cancelled(); }

    static final class Result {
        int uploaded, duplicates, failed;
        String stopped;
    }

    private static final String[] COLS = {MediaStore.MediaColumns._ID, MediaStore.MediaColumns.DISPLAY_NAME, MediaStore.MediaColumns.MIME_TYPE,
            MediaStore.MediaColumns.DATE_ADDED, MediaStore.MediaColumns.SIZE, MediaStore.MediaColumns.DATE_MODIFIED, "datetaken", "bucket_display_name"};

    static boolean permitted(Context c) {
        if (Build.VERSION.SDK_INT >= 34 && c.checkSelfPermission("android.permission.READ_MEDIA_VISUAL_USER_SELECTED") == PackageManager.PERMISSION_GRANTED) return true;
        if (Build.VERSION.SDK_INT >= 33) return c.checkSelfPermission("android.permission.READ_MEDIA_IMAGES") == PackageManager.PERMISSION_GRANTED || c.checkSelfPermission("android.permission.READ_MEDIA_VIDEO") == PackageManager.PERMISSION_GRANTED;
        return c.checkSelfPermission("android.permission.READ_EXTERNAL_STORAGE") == PackageManager.PERMISSION_GRANTED;
    }
    private static boolean canReadKind(Context c, String kind) {
        if (Build.VERSION.SDK_INT >= 34 && c.checkSelfPermission("android.permission.READ_MEDIA_VISUAL_USER_SELECTED") == PackageManager.PERMISSION_GRANTED) return true;
        if (Build.VERSION.SDK_INT >= 33) return c.checkSelfPermission("images".equals(kind) ? "android.permission.READ_MEDIA_IMAGES" : "android.permission.READ_MEDIA_VIDEO") == PackageManager.PERMISSION_GRANTED;
        return permitted(c);
    }

    /** Waarom er nu geen back-up gemaakt wordt (null = mag). */
    static String blocker(Context c) {
        if (!Prefs.flag(c, Prefs.BACKUP_PHOTOS)) return "uit";
        if (!permitted(c)) return "Geef de app toegang tot je foto's";
        ConnectivityManager cm = c.getSystemService(ConnectivityManager.class);
        if (cm.getActiveNetwork() == null) return "Geen internet";
        if (Prefs.flag(c, Prefs.BACKUP_WIFI_ONLY) && cm.isActiveNetworkMetered()) return "Wacht op wifi";
        if (Prefs.flag(c, Prefs.BACKUP_CHARGING_ONLY) && !c.getSystemService(BatteryManager.class).isCharging()) return "Wacht tot de telefoon oplaadt";
        return null;
    }

    /** "Vanaf nu": alles wat al op de telefoon staat overslaan. */
    static void startFromNow(Context c) {
        long now = System.currentTimeMillis() / 1000;
        for (String kind : new String[]{"images", "video"}) {
            Prefs.setNum(c, "mark." + kind + ".added", now);
            Prefs.setNum(c, "mark." + kind + ".id", Long.MAX_VALUE);
        }
        Prefs.setNum(c, VANAF, now);
        FotoMappen.opnieuw(c, now, Long.MAX_VALUE);
    }

    /** "Alles": ook wat al op de telefoon staat. */
    static void startFromAll(Context c) {
        for (String k : new String[]{"mark.images.added", "mark.images.id", "mark.video.added", "mark.video.id"}) Prefs.setNum(c, k, 0);
        Prefs.setNum(c, VANAF, 1);
        FotoMappen.opnieuw(c, 0, 0);
    }

    static Uri collection(String kind) {
        return kind.equals("video") ? MediaStore.Video.Media.EXTERNAL_CONTENT_URI : MediaStore.Images.Media.EXTERNAL_CONTENT_URI;
    }

    /** Eén ronde langs de galerij: een soort, en eventueel één map die weer aan staat. {@code merk} houdt bij tot waar. */
    private static final class Ronde {
        final String kind, merk, map;

        Ronde(String kind, String merk, String map) { this.kind = kind; this.merk = merk; this.map = map; }

        Cursor query(Context c) {
            long added = Prefs.num(c, merk + ".added"), id = Prefs.num(c, merk + ".id");
            FotoKeuze k = map == null ? FotoKeuze.gewoon(added, id, FotoMappen.uit(c))
                    : FotoKeuze.inhalen(map, added, id, Prefs.num(c, "mark." + kind + ".added"), Prefs.num(c, "mark." + kind + ".id"));
            return c.getContentResolver().query(collection(kind), COLS, k.where, k.args, MediaStore.MediaColumns.DATE_ADDED + " ASC, " + MediaStore.MediaColumns._ID + " ASC");
        }
    }

    /** Eerst inhalen (tot het gewone merk), dan pas de gewone ronde, die dat merk opschuift. */
    private static java.util.List<Ronde> rondes(Context c, java.util.Set<String> inhalen) {
        java.util.List<Ronde> l = new java.util.ArrayList<>();
        for (String map : inhalen) for (String kind : kinds(c)) if (canReadKind(c, kind)) l.add(new Ronde(kind, FotoMappen.merk(map, kind), map));
        for (String kind : kinds(c)) if (canReadKind(c, kind)) l.add(new Ronde(kind, "mark." + kind, null));
        return l;
    }

    /** De foto's die al in je cloud horen te staan, de nieuwste eerst: nummer, toegevoegd, grootte, gewijzigd ({@link Zelfcontrole}). */
    static Cursor gedaan(Context c) {
        java.util.Set<String> niet = new java.util.LinkedHashSet<>(FotoMappen.uit(c));
        niet.addAll(FotoMappen.inhalen(c));
        FotoKeuze k = FotoKeuze.gedaan(Prefs.num(c, "mark.images.added"), Prefs.num(c, "mark.images.id"), niet);
        return c.getContentResolver().query(collection("images"), new String[]{MediaStore.MediaColumns._ID, MediaStore.MediaColumns.DATE_ADDED, MediaStore.MediaColumns.SIZE, MediaStore.MediaColumns.DATE_MODIFIED},
                k.where, k.args, MediaStore.MediaColumns.DATE_ADDED + " DESC, " + MediaStore.MediaColumns._ID + " DESC");
    }

    /** Aantal nog niet geback-upte foto's en video's. */
    static int pending(Context c) { return pending(c, FotoMappen.inhalen(c)); }

    private static int pending(Context c, java.util.Set<String> inhalen) {
        if (!permitted(c)) return -1;
        int n = 0;
        for (Ronde ronde : rondes(c, inhalen)) {
            try (Cursor cur = ronde.query(c)) {
                if (cur != null) n += cur.getCount();
            } catch (RuntimeException e) {
                // geen toegang
            }
        }
        return n;
    }

    private static String[] kinds(Context c) {
        return Prefs.flag(c, Prefs.BACKUP_VIDEOS) ? new String[]{"images", "video"} : new String[]{"images"};
    }

    /** Staan video's nu uit, dan blijft de map in de lijst: ook die komen mee zodra ze weer aan staan. */
    private static void klaarMetInhalen(Context c, java.util.Set<String> mappen) {
        if (kinds(c).length == FotoMappen.SOORTEN.length) for (String map : mappen) FotoMappen.ingehaald(c, map);
    }

    /** {@code deadline}: tot dan; daarna is een andere cloud aan de beurt, of gaat het de volgende ronde verder. */
    static Result run(Context c, CloudApi api, Cancel cancel, long deadline) {
        Result res = new Result();
        String why = blocker(c);
        if (why != null) { res.stopped = why; return res; }
        java.util.Set<String> inhalen = FotoMappen.inhalen(c); // wat tijdens deze ronde aan gaat, komt de volgende keer
        int total = pending(c, inhalen);
        if (total <= 0) return res;
        int done = 0;
        boolean original = Build.VERSION.SDK_INT >= 29 && c.checkSelfPermission("android.permission.ACCESS_MEDIA_LOCATION") == PackageManager.PERMISSION_GRANTED;
        ContentResolver cr = c.getContentResolver();
        try {
            for (Ronde ronde : rondes(c, inhalen)) {
                if (ronde.map == null) klaarMetInhalen(c, inhalen);
                String kind = ronde.kind, markAdded = ronde.merk + ".added", markId = ronde.merk + ".id";
                try (Cursor cur = ronde.query(c)) {
                    if (cur == null) continue;
                    while (cur.moveToNext()) {
                        if (cancel.cancelled() || System.currentTimeMillis() > deadline) { res.stopped = "later verder"; return res; }
                        if (blocker(c) != null) { res.stopped = blocker(c); return res; }
                        long id = cur.getLong(0);
                        String name = cur.getString(1);
                        String mime = cur.getString(2);
                        long added = cur.getLong(3);
                        long size = cur.isNull(4) ? -1 : cur.getLong(4);
                        long taken = cur.isNull(6) ? 0 : cur.getLong(6);
                        long modified = cur.isNull(5) ? 0 : cur.getLong(5) * 1000;
                        progress(c, done, total, name);
                        Uri uri = ContentUris.withAppendedId(collection(kind), id);
                        if (original && Build.VERSION.SDK_INT >= 29) uri = MediaStore.setRequireOriginal(uri); // behoudt de plaats (GPS) in de foto
                        // De echte grootte van het bestand, niet die uit de lijst: die loopt soms achter (net bewerkt).
                        try (android.content.res.AssetFileDescriptor fd = open(cr, uri); InputStream in = fd.createInputStream()) {
                            size = fd.getLength();
                            Map<String, Object> r = api.upload(cur.getString(7), fileName(name, mime, id), mime, taken > 0 ? taken : modified > 0 ? modified : added * 1000, in, size);
                            if (Json.truthy(r.get("duplicate"))) res.duplicates++;
                            else if (r.get("error") != null) res.failed++;
                            else res.uploaded++;
                        } catch (CloudApi.NotLoggedIn e) {
                            res.stopped = "Log opnieuw in in de app";
                            return res;
                        } catch (CloudApi.Refused e) {
                            if (e.status == 507 || e.appUit) { res.stopped = e.getMessage(); return res; }
                            // De cloud werkt zich net bij of heeft het druk: later opnieuw. Struikelt hij telkens over
                            // precies deze foto, dan na een paar keer verder met de rest.
                            if (!e.definitief() && !givingUp(c, kind + id, e.status)) { res.stopped = "verbinding weg"; return res; }
                            res.failed++;
                        } catch (CloudApi.Unreadable | java.io.FileNotFoundException e) {
                            res.failed++; // intussen verwijderd, of kapot op de telefoon
                        } catch (IOException e) {
                            // Verbinding weg: hier stoppen en later opnieuw, zodat er geen foto wordt overgeslagen.
                            res.stopped = "verbinding weg";
                            return res;
                        } catch (SecurityException e) {
                            res.failed++;
                        }
                        Prefs.setNum(c, markAdded, added);
                        Prefs.setNum(c, markId, id);
                        done++;
                    }
                }
            }
        } finally {
            Notify.cancel(c, Notify.ID_BACKUP);
            if (res.uploaded > 0) Prefs.setNum(c, "backup.last", System.currentTimeMillis());
            Prefs.setNum(c, "backup.lastCount", res.uploaded);
            if (res.failed > 0) Prefs.setNum(c, "backup.failed", Prefs.num(c, "backup.failed") + res.failed);
        }
        return res;
    }

    private static android.content.res.AssetFileDescriptor open(ContentResolver cr, Uri uri) throws IOException {
        android.content.res.AssetFileDescriptor fd = cr.openAssetFileDescriptor(uri, "r");
        if (fd == null) throw new java.io.FileNotFoundException("niet leesbaar");
        return fd;
    }

    /** Vijf keer een echte fout (500) van de cloud op dezelfde foto: overslaan. Even niet bereikbaar (502-504) telt niet. */
    private static boolean givingUp(Context c, String photo, int status) {
        if (status != 500) return false;
        long n = photo.equals(Prefs.str(c, "backup.stuck")) ? Prefs.num(c, "backup.stuckCount") + 1 : 1;
        Prefs.setStr(c, "backup.stuck", photo);
        Prefs.setNum(c, "backup.stuckCount", n);
        return n >= 5;
    }

    static String fileName(String name, String mime, long id) {
        String n = name == null || name.isEmpty() ? "media-" + id : name;
        if (!n.contains(".") && mime != null) {
            String ext = MimeTypeMap.getSingleton().getExtensionFromMimeType(mime);
            if (ext != null) n += "." + ext;
        }
        return n;
    }

    private static void progress(Context c, int done, int total, String name) {
        Notification n = Notify.builder(c, Notify.BACKUP)
                .setContentTitle(Taal.t(c, "Back-up naar je eigen cloud"))
                .setContentText(Taal.t(c, (done + 1) + " van " + total) + (name != null ? " · " + name : ""))
                .setProgress(total, done, false)
                .setOngoing(true).setOnlyAlertOnce(true)
                .build();
        Notify.show(c, Notify.ID_BACKUP, n);
    }
}
