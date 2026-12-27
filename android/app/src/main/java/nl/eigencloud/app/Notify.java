package nl.eigencloud.app;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Build;

/** Meldingen, zonder Google-diensten: de app haalt zelf op (zie {@link SyncJob}). */
final class Notify {
    private Notify() {}

    static final String MAIL = "mail", STATUS = "status", BACKUP = "backup", UPDATE = "update", TASKS = "taken";
    static final int ID_MAIL = 10, ID_STATUS = 11, ID_BACKUP = 12, ID_UPDATE = 13, ID_SHARE = 14, ID_ERRORS = 15, ID_TASK = 16, ID_FEED = 17, ID_FEED_MAIL = 18, ID_DOWN = 19, ID_BEWAARPLEK = 20, ID_LINK = 21;

    static void channels(Context c) {
        NotificationManager nm = c.getSystemService(NotificationManager.class);
        // Meldingen van je cloud hebben elk hun eigen kanaal (Meldingen); deze blijven over voor de app zelf.
        boolean nieuw = Meldingen.nieuw(c);
        nm.createNotificationChannel(new NotificationChannel(MAIL, Taal.t(c, nieuw ? "Mail uit Gmail op deze telefoon" : "Nieuwe mail"), NotificationManager.IMPORTANCE_DEFAULT));
        nm.createNotificationChannel(new NotificationChannel(STATUS, Taal.t(c, nieuw ? "Fouten in de app" : "Gezondheid van je cloud"), NotificationManager.IMPORTANCE_DEFAULT));
        if (nieuw) nm.deleteNotificationChannel(TASKS);
        else nm.createNotificationChannel(new NotificationChannel(TASKS, Taal.t(c, "Herinneringen van taken"), NotificationManager.IMPORTANCE_HIGH));
        NotificationChannel b = new NotificationChannel(BACKUP, Taal.t(c, "Foto-back-up"), NotificationManager.IMPORTANCE_LOW);
        b.setShowBadge(false);
        nm.createNotificationChannel(b);
        nm.createNotificationChannel(new NotificationChannel(UPDATE, Taal.t(c, "Nieuwe versie van de app"), NotificationManager.IMPORTANCE_LOW));
    }

    static boolean allowed(Context c) {
        return Build.VERSION.SDK_INT < 33 || c.checkSelfPermission("android.permission.POST_NOTIFICATIONS") == PackageManager.PERMISSION_GRANTED;
    }

    /** Opent de cloud van deze Context in de app op een bepaald onderdeel, bijvoorbeeld "#mail". */
    static PendingIntent openApp(Context c, String hash, int request) {
        Intent i = new Intent(c, MainActivity.class).putExtra(MainActivity.EXTRA_HASH, hash).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        i.putExtra(MainActivity.EXTRA_CLOUD, Clouds.nr(c));
        if (!Clouds.merk(c).isEmpty()) i.setData(Uri.fromParts("cloud", Clouds.merk(c), null)); // anders ziet Android geen verschil tussen twee clouds
        return PendingIntent.getActivity(c, request, i, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    static PendingIntent openUrl(Context c, String url, int request) {
        Intent i = new Intent(Intent.ACTION_VIEW, Uri.parse(url)).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        return PendingIntent.getActivity(c, request, i, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    static Notification.Builder builder(Context c, String channel) {
        Notification.Builder b = new Notification.Builder(c, channel).setSmallIcon(R.drawable.ic_notify).setColor(0xff0c6b4e);
        return Clouds.vast(c) == c && Clouds.meer(c) ? b.setSubText(Clouds.naam(c)) : b; // bij meer clouds: van welke komt dit
    }

    /**
     * Mag de app uit zichzelf iets laten zien? Alleen met "Meldingen op deze telefoon" aan. Wat je zelf startte (delen, de stopwatch,
     * voorlezen) valt hier buiten: daar hoort te zien te zijn hoe het gaat.
     */
    static boolean zelf(Context c) { return allowed(c) && Prefs.flag(c, Prefs.NOTIFY); }

    /**
     * Voor een onderdeel dat zelf toestemming voor meldingen vraagt (Gmail op deze telefoon): die toestemming geldt voor de hele app, maar
     * de meldingen van je clouds gaan daar niet ongemerkt mee aan. Waren ze niet te zien, dan staan ze vanaf nu echt uit.
     */
    static void cloudsBlijvenUit(Context c) {
        if (!allowed(c)) for (int nr : Clouds.alle(c)) Prefs.setFlag(Clouds.in(c, nr), Prefs.NOTIFY, false);
    }

    static void show(Context c, int id, Notification n) {
        if (id == ID_UPDATE || id == ID_BACKUP || id == ID_BEWAARPLEK ? !zelf(c) : !allowed(c)) return;
        c.getSystemService(NotificationManager.class).notify(tag(c), id, n);
    }

    static void cancel(Context c, int id) { c.getSystemService(NotificationManager.class).cancel(tag(c), id); }

    private static String tag(Context c) { String m = Clouds.merk(c); return m.isEmpty() ? null : m; }
}
