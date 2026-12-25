package nl.eigencloud.app;

import android.app.Activity;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.os.SystemClock;
import android.view.View;
import android.widget.RemoteViews;
import android.widget.Toast;

import java.io.IOException;
import java.util.TimeZone;

import nl.eigencloud.core.Json;

/**
 * De stopwatch van Werk (src/werk/uren.ts) zonder de app te openen: een widget met Start en Stop, en een melding met Stop zolang hij
 * loopt. De tijd loopt in je cloud; de telefoon onthoudt alleen sinds wanneer,
 * voor elke cloud apart. De widget hoort bij de cloud die open is, een melding bij de cloud waar hij loopt. Op het beginscherm staat nooit voor welke klant.
 */
final class Stopwatch {
    private Stopwatch() {}

    static final String DRUK = "nl.eigencloud.app.STOPWATCH", START = "start", CLOUD = "cloud";
    static final int ID = 23;
    private static final String KANAAL = "stopwatch", BEGIN = "stopwatch.begin", NAAM = "stopwatch.naam", FOUT = "stopwatch.fout";
    private static final Object BEZIG = new Object();

    private static int[] ids(Context c) {
        AppWidgetManager m = AppWidgetManager.getInstance(c);
        return m == null ? new int[0] : m.getAppWidgetIds(new ComponentName(c, StopwatchWidget.class));
    }

    /** Vanuit de app op het beginscherm zetten. Er valt niets te kiezen: er staat niets persoonlijks op. */
    static void erbij(Activity a) {
        AppWidgetManager m = AppWidgetManager.getInstance(a);
        if (m == null || !m.isRequestPinAppWidgetSupported()) {
            Toast.makeText(a, Taal.t(a, "Houd een lege plek op je beginscherm ingedrukt en kies Widgets, Eigen Cloud."), Toast.LENGTH_LONG).show();
            return;
        }
        m.requestPinAppWidget(new ComponentName(a, StopwatchWidget.class), null, null);
    }

    /** Wat de cloud of de webapp zegt: loopt hij (begin > 0) en waarvoor? */
    static void zet(Context context, long begin, String naam) {
        Context c = Clouds.vast(context);
        Prefs.setNum(c, BEGIN, begin);
        Prefs.setStr(c, NAAM, naam == null || naam.isEmpty() ? null : naam);
        Prefs.setStr(c, FOUT, null);
        teken(c);
    }

    private static void uit(Context c, Object loopt) {
        if (Json.asMap(loopt) == null) { zet(c, 0, null); return; }
        Number begin = Json.num(loopt, "begin");
        String tekst = Json.str(loopt, "tekst"), samen = Json.str(loopt, "samen");
        zet(c, begin == null ? 0 : begin.longValue(), samen != null ? samen : tekst);
    }

    /** Bij elke ronde, maar alleen als er iets te laten zien is: een widget, of een stopwatch die liep. */
    static void sync(Context context, CloudApi api) throws IOException {
        Context c = Clouds.vast(context);
        if (ids(c).length == 0 && Prefs.num(c, BEGIN) == 0) return;
        Object r = api.getOrNull("/api/uren/klok"); // null: Werk staat uit, of een cloud van voor de stopwatch
        if (api.afgemeld()) return;
        if (r != null) { uit(c, Json.path(r, "loopt")); return; }
        zet(c, 0, null);
        fout(c, "Zet Klanten en uren aan in de app");
    }

    /** Op Start of Stop getikt. Wacht op je cloud; lukt dat niet, dan staat er waarom en verandert er niets. */
    static void druk(Context c, boolean start) {
        synchronized (BEZIG) { // twee tikken achter elkaar: de tweede ziet wat de eerste deed
            try {
                CloudApi api = CloudApi.fromApp(c);
                if (api == null) throw new CloudApi.NotLoggedIn();
                Object nu = api.getOrNull("/api/uren/klok");
                if (nu == null) { zet(c, 0, null); fout(c, "Zet Klanten en uren aan in de app"); return; }
                boolean loopt = Json.asMap(Json.path(nu, "loopt")) != null;
                if (start) uit(c, loopt ? Json.path(nu, "loopt") : Json.path(api.sendJson("POST", "/api/uren/klok", Json.obj()), "loopt"));
                else {
                    Object uren = loopt ? Json.path(api.sendJson("POST", "/api/uren/klok/stop", Json.obj("tz", TimeZone.getDefault().getID())), "uren") : null;
                    zet(c, 0, null);
                    if (uren != null) klaar(c, uren);
                }
            } catch (CloudApi.NotLoggedIn e) {
                fout(c, "Open Eigen Cloud om in te loggen");
            } catch (CloudApi.Refused e) {
                Prefs.setStr(c, FOUT, e.getMessage()); // de cloud legt het zelf uit, in jouw taal
                teken(c);
            } catch (IOException | RuntimeException e) {
                fout(c, "Geen verbinding. Probeer het zo nog eens.");
            }
        }
    }

    private static void fout(Context c, String tekst) { Prefs.setStr(c, FOUT, Taal.t(c, tekst)); teken(c); }

    static void forget(Context context) { Context c = Clouds.vast(context); zet(c, 0, null); Notify.cancel(c, ID + 1); }

    // ───────── Wat je ziet ─────────

    static PendingIntent knop(Context c, boolean start) {
        Intent i = new Intent(c, StopwatchWidget.class).setAction(DRUK).putExtra(START, start).putExtra(CLOUD, Clouds.nr(c));
        return PendingIntent.getBroadcast(c, Clouds.nr(c) * 2 + (start ? 1 : 2), i, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    static void teken(Context context) {
        Context c = Clouds.vast(context);
        long begin = Prefs.num(c, BEGIN);
        String fout = Prefs.str(c, FOUT);
        boolean loopt = begin > 0;
        int[] ids = Clouds.nr(c) == Clouds.actief(c) ? ids(c) : new int[0];
        if (ids.length > 0) {
            RemoteViews r = new RemoteViews(c.getPackageName(), R.layout.widget_stopwatch);
            r.setTextViewText(R.id.naam, Taal.t(c, "Stopwatch"));
            r.setViewVisibility(R.id.teller, loopt ? View.VISIBLE : View.GONE);
            r.setChronometer(R.id.teller, SystemClock.elapsedRealtime() - Math.max(0, System.currentTimeMillis() - begin), null, loopt);
            r.setViewVisibility(R.id.stand, loopt && fout == null ? View.GONE : View.VISIBLE);
            r.setTextViewText(R.id.stand, fout != null ? fout : Taal.t(c, "Tik op start"));
            r.setImageViewResource(R.id.druk, loopt ? R.drawable.widget_stop : R.drawable.widget_start);
            r.setContentDescription(R.id.druk, Taal.t(c, loopt ? "Stop" : "Start"));
            r.setOnClickPendingIntent(R.id.druk, knop(c, !loopt));
            r.setOnClickPendingIntent(R.id.kop, Notify.openApp(c, "#werk", 3_900_001));
            AppWidgetManager.getInstance(c).updateAppWidget(ids, r);
        }
        if (!loopt) { Notify.cancel(c, ID); return; }
        String naam = Prefs.str(c, NAAM);
        kanaal(c);
        Notify.show(c, ID, Notify.builder(c, KANAAL).setContentTitle(Taal.t(c, "Stopwatch loopt")).setContentText(fout != null ? fout : naam == null ? Taal.t(c, "Tik om te zeggen waarvoor") : naam)
                .setUsesChronometer(true).setWhen(begin).setShowWhen(true).setOngoing(true).setOnlyAlertOnce(true)
                .setVisibility(Notification.VISIBILITY_PRIVATE).setCategory(Notification.CATEGORY_STATUS)
                .setContentIntent(Notify.openApp(c, "#werk", 3_900_001))
                .addAction(new Notification.Action.Builder(null, Taal.t(c, "Stop"), knop(c, false)).build()).build());
    }

    /** Gestopt: hoeveel tijd er is opgeschreven. Stond er nog geen klant bij, dan brengt een tik je naar je uren. */
    private static void klaar(Context c, Object uren) {
        Number n = Json.num(uren, "minuten");
        boolean zonder = Json.str(uren, "klant") == null && Json.path(uren, "samen") == null;
        kanaal(c);
        Notify.show(c, ID + 1, Notify.builder(c, KANAAL).setContentTitle(Taal.t(c, "Uren opgeschreven") + ": " + WidgetTekst.duur(n == null ? 0 : n.intValue()))
                .setContentText(Taal.t(c, zonder ? "Tik om een klant te kiezen" : "Tik om ze te bekijken")).setAutoCancel(true)
                .setVisibility(Notification.VISIBILITY_PRIVATE).setContentIntent(Notify.openApp(c, "#werk/uren", 3_900_002)).build());
    }

    private static void kanaal(Context c) {
        NotificationChannel k = new NotificationChannel(KANAAL, Taal.t(c, "Stopwatch"), NotificationManager.IMPORTANCE_LOW);
        k.setShowBadge(false);
        c.getSystemService(NotificationManager.class).createNotificationChannel(k);
    }
}
