package nl.eigencloud.app;

import android.app.AlarmManager;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;

import java.io.File;

/**
 * Radio, Podcasts en de radiowekker zijn uit de app gehaald. Een wekker die nog klaarstond laat Android anders bovenin beeld staan zonder
 * dat hij nog afgaat. Draait bij elke start, en doet alleen iets zolang er nog resten zijn.
 */
final class RadioWeg {
    private RadioWeg() {}

    static void ruimOp(Context c) {
        File map = c.createDeviceProtectedStorageContext().getFilesDir();
        File[] resten = map.listFiles((m, naam) -> naam.startsWith("wekker-"));
        if (resten == null || resten.length == 0) return;
        // 1 = de gewone wekker, 2 = "nog 10 minuten".
        for (int nummer = 1; nummer <= 2; nummer++) {
            PendingIntent p = PendingIntent.getBroadcast(c, nummer, new Intent("nl.eigencloud.app.WEKKER_GAAT").setComponent(new ComponentName(c, "nl.eigencloud.app.RadioWekker")),
                    PendingIntent.FLAG_NO_CREATE | PendingIntent.FLAG_IMMUTABLE);
            if (p != null) { c.getSystemService(AlarmManager.class).cancel(p); p.cancel(); }
        }
        c.getSystemService(NotificationManager.class).deleteNotificationChannel("radiowekker");
        for (String k : new String[]{"speler.zweef", "speler.zweef.x", "speler.zweef.y"}) Prefs.get(c).edit().remove(k).apply(); // gold voor de hele telefoon, dus zonder nummer van een cloud
        for (File f : resten) if (!f.delete()) f.deleteOnExit();
    }
}
