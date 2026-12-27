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
 * Herinneringen aan taken en afspraken. De telefoon haalt de herinneringen van de komende maand op en zet zelf de wekker voor de
 * eerstvolgende. Daardoor gaan ze op tijd af, ook zonder verbinding en zonder app voor directe meldingen. Vink je een taak
 * ergens anders af, dan merkt de telefoon dat bij het eerstvolgende bijwerken (hooguit een kwartier, zie {@link SyncJob}).
 */
public final class Herinneringen extends BroadcastReceiver {
    private static final String LIST = "taken.herinneringen", SHOWN = "taken.getoond";
    private static final String RING = "nl.eigencloud.app.HERINNERING", DONE = "nl.eigencloud.app.TAAK_KLAAR", LATER = "nl.eigencloud.app.TAAK_LATER";
    private static final String CLOUD = "cloud";
    private static final long HOUR = 3600_000L;

    /** Ophalen wat er komt, en de wekker daarop zetten. Niet op de UI-thread. */
    static void sync(Context context, CloudApi api) throws IOException {
        Context c = Clouds.vast(context);
        if (aan(c)) {
            Object r = api.getOrNull("/api/meldingen/wekkers"); // met je keuzes bij Meldingen al toegepast
            Prefs.setDicht(c, LIST, Json.stringify(r != null ? r : api.getJson("/api/taken/herinneringen")));
        }
        plan(c);
    }

    static boolean aan(Context c) { return Prefs.flag(c, Prefs.NOTIFY) && (Meldingen.nieuw(c) || Prefs.flag(c, Prefs.NOTIFY_TASKS)); }

    /** Een herinnering van een oudere cloud (of nog van voor de vorige update van de app) in de vorm van nu. */
    private static Object vorm(Object t) {
        if (Json.str(t, "sleutel") != null) return t;
        Number id = Json.num(t, "id"), at = Json.num(t, "herinnering");
        if (id == null || at == null) return null;
        return Json.obj("sleutel", "taak:" + id.longValue() + ":" + at.longValue(), "soort", "taken.herinnering", "naam", "Herinnering aan een taak", "belang", "dringend",
                "om", at.longValue(), "titel", Json.str(t, "titel"), "tekst", "Herinnering", "link", "taken/" + id.longValue(), "taak", id.longValue(), "datum", Json.str(t, "datum"));
    }

    /** Je agenda staat ook in de agenda-app van de telefoon, en die herinnert je al aan deze afspraak. */
    private static boolean dubbel(Context c, Object w) { return Json.truthy(Json.path(w, "eigen")) && Prefs.flag(c, Prefs.CALENDAR) && CalendarSync.permitted(c); }

    /** Voor al je clouds: na herstarten van de telefoon of bijwerken van de app. */
    static void planAlles(Context c) { for (int nr : Clouds.alle(c)) plan(Clouds.in(c, nr)); }

    /** Laat zien wat nu af moet gaan, haalt weg wat klaar is, en zet de wekker voor de volgende. */
    static synchronized void plan(Context context) {
        Context c = Clouds.vast(context);
        boolean on = aan(c);
        long now = System.currentTimeMillis(), next = Long.MAX_VALUE;
        Set<String> before = keys(c), after = new HashSet<>();
        if (on) {
            for (Object w : read(c, LIST)) {
                Object t = vorm(w);
                Number at = Json.num(t, "om");
                String key = Json.str(t, "sleutel");
                if (at == null || key == null || dubbel(c, t)) continue;
                // Zonder verbinding kan een afspraak intussen voorbij zijn: dan geen herinnering meer.
                Number begin = Json.num(t, "taak") == null ? Json.num(t, "begin") : null;
                if (begin != null && begin.longValue() < now - 15 * 60_000L) continue;
                if (at.longValue() > now) { next = Math.min(next, at.longValue()); continue; }
                after.add(key);
                if (!before.contains(key)) show(c, key, t, null);
            }
        }
        for (String key : before) if (!after.contains(key)) cancel(c, key);
        Prefs.setStr(c, SHOWN, Json.stringify(new ArrayList<Object>(after)));

        AlarmManager am = c.getSystemService(AlarmManager.class);
        PendingIntent ring = PendingIntent.getBroadcast(c, Clouds.nr(c), new Intent(c, Herinneringen.class).setAction(RING).putExtra(CLOUD, Clouds.nr(c)), PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        if (next == Long.MAX_VALUE) { am.cancel(ring); return; }
        // Mag de app geen precieze wekker zetten, dan kiest Android zelf een moment er vlak na.
        if (Build.VERSION.SDK_INT < 31 || am.canScheduleExactAlarms()) am.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, next, ring);
        else am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, next, ring);
    }

    /** Uitgelogd of losgekoppeld: geen taken van die cloud meer op deze telefoon. */
    static void forget(Context context) {
        Context c = Clouds.vast(context);
        Prefs.setStr(c, LIST, null);
        plan(c);
    }

    private static List<Object> read(Context c, String key) {
        String s = Prefs.dicht(c, key);
        List<Object> l = s == null ? null : Json.asList(Json.parse(s));
        return l == null ? new ArrayList<>() : l;
    }

    private static Set<String> keys(Context c) {
        Set<String> out = new HashSet<>();
        for (Object o : read(c, SHOWN)) { String k = String.valueOf(o); out.add(k.matches("\\d+:\\d+") ? "taak:" + k : k); }
        return out;
    }

    private static void cancel(Context c, String key) {
        c.getSystemService(NotificationManager.class).cancel(Clouds.merk(c) + key, Notify.ID_TASK);
        if (key.startsWith("taak:")) c.getSystemService(NotificationManager.class).cancel(key.substring(5), Notify.ID_TASK); // van voor deze versie van de app
    }

    private static void show(Context c, String key, Object t, String text) {
        if (!Notify.allowed(c)) return;
        Number taak = Json.num(t, "taak");
        String link = Json.str(t, "link");
        Notification.Builder b = Meldingen.bouw(c, t)
                .setCategory(Notification.CATEGORY_REMINDER)
                .setWhen(Json.num(t, "om").longValue())
                .setContentIntent(Notify.openApp(c, "#" + (link == null ? "vandaag" : link.startsWith("agenda/") ? "meldingen/" + link : link), 1000 + (key.hashCode() & 0xfffff)));
        if (text != null) b.setContentText(Taal.t(c, text)).setStyle(new Notification.BigTextStyle().bigText(Taal.t(c, text)));
        if (taak != null) b.addAction(new Notification.Action.Builder(null, Taal.t(c, "Klaar"), action(c, DONE, key)).build())
                .addAction(new Notification.Action.Builder(null, Taal.t(c, "Over een uur"), action(c, LATER, key)).build());
        c.getSystemService(NotificationManager.class).notify(Clouds.merk(c) + key, Notify.ID_TASK, b.build());
    }

    private static PendingIntent action(Context c, String what, String key) {
        Intent i = new Intent(c, Herinneringen.class).setAction(what).setData(Uri.fromParts("taak", key, null)).putExtra(CLOUD, Clouds.nr(c));
        return PendingIntent.getBroadcast(c, Clouds.nr(c), i, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    @Override
    public void onReceive(Context context, Intent intent) {
        // Zonder nummer: nog gezet door een app van voor meer clouds, dus voor de eerste.
        Context c = Clouds.in(context, intent.getIntExtra(CLOUD, 0));
        if (Clouds.weg(c)) return;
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
        for (Object w : read(c, LIST)) { Object t = vorm(w); if (key.equals(Json.str(t, "sleutel"))) task = t; }
        if (task == null || Json.num(task, "taak") == null) { cancel(c, key); return; }
        String path = "/api/taken/" + Json.num(task, "taak").longValue();
        try {
            CloudApi api = CloudApi.fromApp(c);
            if (api == null) throw new CloudApi.NotLoggedIn();
            if (ready) api.sendJson("POST", path + "/klaar", Json.obj("klaar", true, "datum", Json.str(task, "datum")));
            else api.sendJson("PATCH", path, Json.obj("herinnering", System.currentTimeMillis() + HOUR));
            cancel(c, key);
            sync(c, api);
            Widgets.ververs(c, 0);
        } catch (IOException e) {
            show(c, key, task, "Dat lukte nu niet. Probeer het zo nog eens, of open de taak.");
        }
    }
}
