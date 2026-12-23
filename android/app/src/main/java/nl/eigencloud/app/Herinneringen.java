package nl.eigencloud.app;

import android.app.AlarmManager;
import android.app.Notification;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.os.Build;

import java.io.IOException;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Set;

import nl.eigencloud.core.Json;

/**
 * Herinneringen van taken. De telefoon haalt de herinneringen van de komende maand op en zet zelf de wekker voor de
 * eerstvolgende. Daardoor gaan ze op tijd af, ook zonder verbinding en zonder app voor directe meldingen. Vink je een taak
 * ergens anders af, dan merkt de telefoon dat bij het eerstvolgende bijwerken (hooguit een kwartier, zie {@link SyncJob}).
 */
public final class Herinneringen extends BroadcastReceiver {
    private static final String LIST = "taken.herinneringen", SHOWN = "taken.getoond";
    private static final String RING = "nl.eigencloud.app.HERINNERING", DONE = "nl.eigencloud.app.TAAK_KLAAR", LATER = "nl.eigencloud.app.TAAK_LATER";
    private static final long HOUR = 3600_000L;

    /** Ophalen wat er komt, en de wekker daarop zetten. Niet op de UI-thread. */
    static void sync(Context c, CloudApi api) throws IOException {
        if (Prefs.flag(c, Prefs.NOTIFY_TASKS)) Prefs.setStr(c, LIST, Json.stringify(api.getJson("/api/taken/herinneringen")));
        plan(c);
    }

    /** Laat zien wat nu af moet gaan, haalt weg wat klaar is, en zet de wekker voor de volgende. */
    static synchronized void plan(Context c) {
        boolean on = Prefs.flag(c, Prefs.NOTIFY_TASKS);
        long now = System.currentTimeMillis(), next = Long.MAX_VALUE;
        Set<String> before = keys(c), after = new HashSet<>();
        if (on) {
            for (Object t : read(c, LIST)) {
                Number id = Json.num(t, "id"), at = Json.num(t, "herinnering");
                if (id == null || at == null) continue;
                String key = id.longValue() + ":" + at.longValue();
                if (at.longValue() > now) { next = Math.min(next, at.longValue()); continue; }
                after.add(key);
                if (!before.contains(key)) show(c, key, t, null);
            }
        }
        for (String key : before) if (!after.contains(key)) cancel(c, key);
        Prefs.setStr(c, SHOWN, Json.stringify(new ArrayList<Object>(after)));

        AlarmManager am = c.getSystemService(AlarmManager.class);
        PendingIntent ring = PendingIntent.getBroadcast(c, 0, new Intent(c, Herinneringen.class).setAction(RING), PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        if (next == Long.MAX_VALUE) { am.cancel(ring); return; }
        // Mag de app geen precieze wekker zetten, dan kiest Android zelf een moment er vlak na.
        if (Build.VERSION.SDK_INT < 31 || am.canScheduleExactAlarms()) am.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, next, ring);
        else am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, next, ring);
    }

    /** Uitgelogd of losgekoppeld: geen taken van die cloud meer op deze telefoon. */
    static void forget(Context c) {
        Prefs.setStr(c, LIST, null);
        plan(c);
    }

    private static List<Object> read(Context c, String key) {
        String s = Prefs.str(c, key);
        List<Object> l = s == null ? null : Json.asList(Json.parse(s));
        return l == null ? new ArrayList<>() : l;
    }

    private static Set<String> keys(Context c) {
        Set<String> out = new HashSet<>();
        for (Object o : read(c, SHOWN)) out.add(String.valueOf(o));
        return out;
    }

    private static void cancel(Context c, String key) { c.getSystemService(NotificationManager.class).cancel(key, Notify.ID_TASK); }

    private static void show(Context c, String key, Object t, String text) {
        if (!Notify.allowed(c)) return;
        String title = Json.str(t, "titel"), id = String.valueOf(Json.num(t, "id").longValue());
        Notification.Builder b = Notify.builder(c, Notify.TASKS)
                .setContentTitle(title == null ? "Taak" : title)
                .setContentText(text != null ? text : "Herinnering")
                .setCategory(Notification.CATEGORY_REMINDER)
                .setWhen(Json.num(t, "herinnering").longValue()).setShowWhen(true)
                .setContentIntent(Notify.openApp(c, "#taken/" + id, 1000 + (int) (Json.num(t, "id").longValue() % 1_000_000)))
                .setAutoCancel(true)
                .setOnlyAlertOnce(true)
                .addAction(new Notification.Action.Builder(null, "Klaar", action(c, DONE, key)).build())
                .addAction(new Notification.Action.Builder(null, "Over een uur", action(c, LATER, key)).build());
        c.getSystemService(NotificationManager.class).notify(key, Notify.ID_TASK, b.build());
    }

    private static PendingIntent action(Context c, String what, String key) {
        Intent i = new Intent(c, Herinneringen.class).setAction(what).setData(Uri.fromParts("taak", key, null));
        return PendingIntent.getBroadcast(c, 0, i, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    @Override
    public void onReceive(Context context, Intent intent) {
        Context c = context.getApplicationContext();
        String what = intent.getAction(), key = intent.getData() == null ? null : intent.getData().getSchemeSpecificPart();
        if (!DONE.equals(what) && !LATER.equals(what)) { plan(c); return; }
        if (key == null) return;
        PendingResult done = goAsync();
        new Thread(() -> {
            try { answer(c, DONE.equals(what), key); } finally { done.finish(); }
        }, "eigen-herinnering").start();
    }

    /** "Klaar" of "Over een uur" op de melding. Lukt het niet, dan blijft de melding staan en zegt hij dat. */
    private static void answer(Context c, boolean ready, String key) {
        Object task = null;
        for (Object t : read(c, LIST)) if (key.equals(Json.num(t, "id") == null ? null : Json.num(t, "id").longValue() + ":" + Json.num(t, "herinnering").longValue())) task = t;
        if (task == null) { cancel(c, key); return; }
        String path = "/api/taken/" + Json.num(task, "id").longValue();
        try {
            CloudApi api = CloudApi.fromApp(c);
            if (api == null) throw new CloudApi.NotLoggedIn();
            if (ready) api.sendJson("POST", path + "/klaar", Json.obj("klaar", true, "datum", Json.str(task, "datum")));
            else api.sendJson("PATCH", path, Json.obj("herinnering", System.currentTimeMillis() + HOUR));
            cancel(c, key);
            sync(c, api);
        } catch (IOException e) {
            show(c, key, task, "Dat lukte nu niet. Probeer het zo nog eens, of open de taak.");
        }
    }
}
