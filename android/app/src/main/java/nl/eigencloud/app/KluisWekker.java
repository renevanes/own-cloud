package nl.eigencloud.app;

import android.app.AlarmManager;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

import java.util.ArrayList;
import java.util.List;

import nl.eigencloud.core.Json;

/**
 * Een seintje als een document in de kluis bijna verloopt. De server kan de kluis niet lezen en de app alleen als hij open is.
 * Daarom geeft de pagina na het openen alleen de tijdstippen door; welk document en van wie blijft in de kluis.
 */
public final class KluisWekker extends BroadcastReceiver {
    private static final String LIST = "kluis.wekkers";
    /** Los van de nummers in Notify, met een eigen kanaal. */
    private static final String KANAAL = "kluis";
    private static final int MAX = 40, ID = 24;
    private static final String CLOUD = "cloud";

    /** tijden = een lijst met milliseconden, bijvoorbeeld "[1790000000000]". */
    static void zet(Context c, String tijden) {
        List<Object> uit = new ArrayList<>();
        try {
            List<Object> l = Json.asList(Json.parse(tijden));
            if (l != null) for (Object o : l) if (o instanceof Number && uit.size() < MAX) uit.add(((Number) o).longValue());
        } catch (RuntimeException e) {
            return;
        }
        Prefs.setStr(c, LIST, uit.isEmpty() ? null : Json.stringify(uit));
        plan(c);
    }

    /** Voor al je clouds: na herstarten van de telefoon of bijwerken van de app. */
    static void planAlles(Context c) { for (int nr : Clouds.alle(c)) plan(Clouds.in(c, nr)); }

    /** Laat zien wat nu af moet gaan en zet de wekker voor het volgende tijdstip. */
    static synchronized void plan(Context context) {
        Context c = Clouds.vast(context);
        String s = Prefs.str(c, LIST);
        List<Object> l = s == null ? null : Json.asList(Json.parse(s)), straks = new ArrayList<>();
        long now = System.currentTimeMillis(), next = Long.MAX_VALUE;
        boolean nu = false;
        if (l != null) for (Object o : l) {
            long t = ((Number) o).longValue();
            if (t <= now) { nu = true; continue; }
            straks.add(t);
            next = Math.min(next, t);
        }
        if (nu) {
            Prefs.setStr(c, LIST, straks.isEmpty() ? null : Json.stringify(straks));
            meld(c);
        }
        AlarmManager am = c.getSystemService(AlarmManager.class);
        PendingIntent ring = PendingIntent.getBroadcast(c, Clouds.nr(c), new Intent(c, KluisWekker.class).putExtra(CLOUD, Clouds.nr(c)), PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        if (next == Long.MAX_VALUE) am.cancel(ring);
        else am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, next, ring); // op de minuut hoeft niet
    }

    /** Uitgelogd: de tijdstippen horen bij de kluis van die cloud. */
    static void forget(Context context) {
        Context c = Clouds.vast(context);
        Prefs.setStr(c, LIST, null);
        plan(c);
        Notify.cancel(c, ID);
    }

    private static void meld(Context c) {
        if (!Notify.zelf(c)) return;
        String tekst = Taal.t(c, "Een document in je kluis verloopt binnenkort. Open je kluis om te zien welk.");
        // De kluis hoort bij de cloud die open is; met meer clouds dus eerst de goede openen.
        PendingIntent open = Clouds.meer(c) ? Notify.openApp(c, null, ID) : PendingIntent.getActivity(c, ID, KluisActivity.intent(c, "stamgegevens").addFlags(Intent.FLAG_ACTIVITY_NEW_TASK), PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        c.getSystemService(NotificationManager.class).createNotificationChannel(new NotificationChannel(KANAAL, Taal.t(c, "Documenten die verlopen"), NotificationManager.IMPORTANCE_DEFAULT));
        Notify.show(c, ID, Notify.builder(c, KANAAL).setContentTitle(Taal.t(c, "Kluis")).setContentText(tekst)
                .setStyle(new Notification.BigTextStyle().bigText(tekst)).setCategory(Notification.CATEGORY_REMINDER).setAutoCancel(true).setContentIntent(open).build());
    }

    @Override
    public void onReceive(Context c, Intent intent) { plan(Clouds.in(c, intent.getIntExtra(CLOUD, 0))); }
}
