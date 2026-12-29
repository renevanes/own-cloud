package nl.eigencloud.app;

import android.annotation.SuppressLint;
import android.app.AlarmManager;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.ServiceInfo;
import android.net.ConnectivityManager;
import android.net.Network;
import android.net.Uri;
import android.os.Build;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import android.os.PowerManager;
import android.os.SystemClock;
import android.provider.Settings;

import java.io.IOException;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.function.Consumer;

import nl.eigencloud.core.Json;
import nl.eigencloud.core.ScheidsLijn;

/**
 * Laat deze telefoon meebeslissen als de hoofdserver van je cloud uitvalt (CLUSTER.md, "Je telefoon beslist mee"). Staat uit tot je hem koppelt.
 * De regels en de lijn staan in android/core ({@link ScheidsLijn}); hier alleen wat Android nodig heeft om dat ook te doen als de telefoon slaapt:
 *
 * <ul><li>Een dienst op de voorgrond, anders ruimt Android de app op. Daar hoort een stille regel in de meldingen bij.
 * <li>Wakker zijn we alleen terwijl er een antwoord gemaakt wordt; daarna wekt het netwerk de telefoon als een server iets vraagt.
 * <li>Een wekker elke paar minuten, voor als een lijn stil wegviel: een slapende telefoon merkt dat zelf niet. Die start de dienst ook weer als hij toch werd gestopt.</ul>
 */
public final class ScheidsDienst extends Service {
    private static final String KANAAL = "scheids";
    private static final int ID = 26;
    private static final long WEKKER = 9 * 60_000;
    /** Langer duurt een antwoord nooit; blijft er iets hangen, dan slaapt de telefoon daarna gewoon weer. */
    private static final long HOOGUIT_WAKKER = 60_000;

    private static volatile ScheidsDienst nu;
    private static volatile Consumer<Object> melder;

    private final Handler main = new Handler(Looper.getMainLooper());
    private final Runnable toon = this::toon;
    private final Map<Integer, Kant> lijnen = new HashMap<>();
    private final Set<String> bezig = new HashSet<>();
    private PowerManager.WakeLock wakker;
    private Network netwerk;

    /** Een eigen bestand: een stem moet echt op schijf staan voordat hij verstuurd wordt, en dat gaat zo het snelst. */
    private static SharedPreferences bak(Context c) { return Clouds.telefoon(c).getApplicationContext().getSharedPreferences("scheids", MODE_PRIVATE); }
    private static String k(int nr, String naam) { return nr + "." + naam; }
    private static final String GEHEIM = "scheids.sleutel";
    /** Bewaren en afsluiten nooit tegelijk: wat hierna de stand leest, heeft dan zeker de laatste stem van wie ervoor kwam ({@link Kant#bewaar}). */
    private static final Object SLOT = new Object();

    private static boolean gekoppeld(Context c, int nr) { return bak(c).contains(k(nr, "id")) && Clouds.bestaat(c, nr); }
    private static boolean nodig(Context c) { for (int nr : Clouds.alle(c)) if (gekoppeld(c, nr)) return true; return false; }

    // ───────── Van buiten ─────────

    /** De cloud van deze Context koppelen, met wat POST /api/cluster/telefoon teruggaf: {id, sleutel, host, servers}. */
    static boolean aan(Context context, Map<String, Object> r) {
        Context c = Clouds.vast(context);
        int nr = Clouds.nr(c);
        String id = Json.str(r, "id"), sleutel = Json.str(r, "sleutel");
        List<Object> servers = Json.listAt(r, "servers");
        if (id == null || sleutel == null || servers == null || servers.isEmpty()) return false;
        vergeet(c); // een nieuwe koppeling begint zonder oude stemmen: hij heeft ook een nieuw nummer
        Prefs.setDicht(c, GEHEIM, sleutel);
        if (Prefs.dicht(c, GEHEIM) == null) return false;
        bak(c).edit().putString(k(nr, "id"), id).putString(k(nr, "servers"), Json.stringify(Json.obj("host", Json.str(r, "host"), "servers", servers))).commit();
        start(c);
        return true;
    }

    /** Deze telefoon beslist niet meer mee voor de cloud van deze Context. */
    static void vergeet(Context context) {
        Context c = Clouds.vast(context);
        int nr = Clouds.nr(c);
        ScheidsDienst d = nu;
        if (d != null) d.sluit(nr);
        SharedPreferences.Editor e = bak(c).edit();
        for (String naam : new String[]{"id", "servers", "stem"}) e.remove(k(nr, naam));
        e.commit();
        Prefs.setStr(c, GEHEIM, null);
        if (d != null) d.main.post(d::kijk);
    }

    /** Starten als er iets te doen is: bij het koppelen, na opnieuw opstarten, na bijwerken en als de app opent. */
    static void start(Context context) {
        Context c = Clouds.telefoon(context).getApplicationContext();
        if (!nodig(c)) return;
        ScheidsDienst d = nu;
        if (d != null) { d.main.post(() -> { d.kijk(); d.wek(false); }); return; }
        try { c.startForegroundService(new Intent(c, ScheidsDienst.class)); }
        catch (IllegalStateException e) { wekker(c, true); } // op de achtergrond mag het nu niet; de wekker mag het wel
    }

    /** Waar de servers van de cloud van deze Context staan: een server in huis mag de app pas bereiken als je dat goedvindt ({@link Thuisnetwerk}). */
    static List<String> adressen(Context context) {
        Context c = Clouds.vast(context);
        List<Object> l = Json.listAt(Json.parseObject(bak(c).getString(k(Clouds.nr(c), "servers"), "{}")), "servers");
        List<String> uit = new ArrayList<>();
        if (l != null) for (Object s : l) uit.add(Json.str(Json.asMap(s), "adres"));
        return uit;
    }

    /** Hoe het gaat, voor de webpagina (web/features/meebeslissen.js). */
    static Map<String, Object> info(Context context) {
        Context c = Clouds.vast(context);
        int nr = Clouds.nr(c);
        boolean aan = gekoppeld(c, nr);
        ScheidsDienst d = nu;
        Kant l = null;
        if (d != null) synchronized (d.lijnen) { l = d.lijnen.get(nr); }
        return Json.obj("aan", aan, "id", aan ? bak(c).getString(k(nr, "id"), null) : null, "vrij", vrij(c), "stand", l == null ? null : l.lijn.stand());
    }

    static void luister(Consumer<Object> naarPagina) { melder = naarPagina; }

    /** Mag de app het netwerk gebruiken terwijl de telefoon slaapt? Zonder dat hoort je cloud hem na een uur stilliggen niet meer. */
    static boolean vrij(Context c) { return c.getSystemService(PowerManager.class).isIgnoringBatteryOptimizations(c.getPackageName()); }

    /** Het venster van Android waarin je dat toestaat. */
    @SuppressLint("BatteryLife")
    static Intent vraagVrij(Context c) { return new Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS, Uri.fromParts("package", c.getPackageName(), null)); }

    // ───────── De dienst ─────────

    @Override
    public void onCreate() {
        super.onCreate();
        nu = this;
        NotificationChannel kanaal = new NotificationChannel(KANAAL, Taal.t(this, "Je telefoon beslist mee"), NotificationManager.IMPORTANCE_LOW);
        kanaal.setShowBadge(false);
        getSystemService(NotificationManager.class).createNotificationChannel(kanaal);
        wakker = getSystemService(PowerManager.class).newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "eigencloud:scheids");
        wakker.setReferenceCounted(false);
        getSystemService(ConnectivityManager.class).registerDefaultNetworkCallback(net);
    }

    @Override
    public int onStartCommand(Intent i, int flags, int startId) {
        // Altijd eerst: Android wil binnen een paar tellen de regel in de meldingen zien. Mag het nu niet, dan start de wekker hem straks.
        try { toon(); } catch (IllegalStateException e) { wekker(this, nodig(this)); stopSelf(); return START_NOT_STICKY; }
        kijk();
        wek(false);
        return START_STICKY;
    }

    @Override public IBinder onBind(Intent i) { return null; }

    @Override
    public void onDestroy() {
        if (nu == this) nu = null;
        try { getSystemService(ConnectivityManager.class).unregisterNetworkCallback(net); } catch (IllegalArgumentException e) { /* was al weg */ }
        synchronized (lijnen) { for (Integer nr : new HashSet<>(lijnen.keySet())) sluit(nr); }
        main.removeCallbacksAndMessages(null);
        synchronized (bezig) { bezig.clear(); if (wakker.isHeld()) wakker.release(); }
        super.onDestroy();
    }

    /** Voor elke gekoppelde cloud een lijn, en niets meer voor wat er niet meer is. */
    private void kijk() {
        if (nu != this) return;
        synchronized (lijnen) {
            for (Integer nr : new HashSet<>(lijnen.keySet())) if (!gekoppeld(this, nr)) sluit(nr);
            for (int nr : Clouds.alle(this)) if (gekoppeld(this, nr) && !lijnen.containsKey(nr)) open(nr);
        }
        boolean iets = nodig(this);
        wekker(this, iets);
        if (!iets) stopSelf();
        else veranderd();
    }

    private void open(int nr) {
        Context c = Clouds.in(this, nr);
        String sleutel = Prefs.dicht(c, GEHEIM);
        if (sleutel == null) return; // de beveiligde opslag hapert; de wekker probeert het opnieuw
        Kant kant = new Kant(nr, sleutel);
        lijnen.put(nr, kant);
        kant.lijn.start();
    }

    private void sluit(int nr) {
        Kant l;
        synchronized (lijnen) { l = lijnen.remove(nr); }
        if (l == null) return;
        synchronized (SLOT) { l.dicht = true; }
        ernaast(l.lijn::stop);
    }

    private void wek(boolean anderNetwerk) {
        List<Kant> l;
        synchronized (lijnen) { l = new ArrayList<>(lijnen.values()); }
        ernaast(() -> { for (Kant x : l) x.lijn.wek(anderNetwerk); });
    }

    /** Een verbinding verbreken mag van Android niet op de UI-thread. */
    private static Thread ernaast(Runnable r) { Thread t = new Thread(r, "scheids-ernaast"); t.start(); return t; }

    private final ConnectivityManager.NetworkCallback net = new ConnectivityManager.NetworkCallback() {
        @Override public void onAvailable(Network n) {
            boolean ander = netwerk != null && !netwerk.equals(n);
            netwerk = n;
            wek(ander);
        }
    };

    private void veranderd() { main.removeCallbacks(toon); main.postDelayed(toon, 500); }

    private void toon() {
        int stemt = 0, open = 0, alle = 0;
        synchronized (lijnen) {
            for (Kant l : lijnen.values()) {
                Map<String, Object> s = l.lijn.stand();
                alle++;
                if (((Number) s.get("op")).intValue() > 0) open++;
                if (Boolean.TRUE.equals(s.get("stemt"))) stemt++;
            }
        }
        String tekst = alle > 0 && stemt == alle ? "Valt je hoofdserver uit, dan kan je reserve het overnemen."
                : alle > 0 && open == 0 ? "Nu even geen verbinding met je cloud." : "Je telefoon houdt contact met je cloud.";
        var b = Notify.builder(this, KANAAL).setContentTitle(Taal.t(this, "Je telefoon beslist mee")).setContentText(Taal.t(this, tekst))
                .setContentIntent(Notify.openApp(this, "#instellingen/meebeslissen", ID)).setOngoing(true).setShowWhen(false).setLocalOnly(true).build();
        if (Build.VERSION.SDK_INT >= 34) startForeground(ID, b, ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE);
        else startForeground(ID, b);
        Consumer<Object> m = melder;
        if (m != null) m.accept(Json.obj("type", "changed", "flag", "scheids"));
    }

    private static PendingIntent wekIntent(Context c) { return PendingIntent.getBroadcast(c, ID, new Intent(c, Wekker.class), PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE); }

    private static void wekker(Context c, boolean aan) {
        AlarmManager am = c.getSystemService(AlarmManager.class);
        if (!aan) { am.cancel(wekIntent(c)); return; }
        long straks = SystemClock.elapsedRealtime() + WEKKER;
        if (Build.VERSION.SDK_INT < 31 || am.canScheduleExactAlarms()) am.setExactAndAllowWhileIdle(AlarmManager.ELAPSED_REALTIME_WAKEUP, straks, wekIntent(c));
        else am.setAndAllowWhileIdle(AlarmManager.ELAPSED_REALTIME_WAKEUP, straks, wekIntent(c));
    }

    /** Gaat elke paar minuten, ook als de telefoon slaapt. */
    public static final class Wekker extends BroadcastReceiver {
        @Override public void onReceive(Context c, Intent i) {
            if (!nodig(c)) return;
            wekker(c, true);
            ScheidsDienst d = nu;
            if (d == null) { start(c); return; }
            d.kijk();
            d.wek(false);
            PendingResult klaar = goAsync(); // zolang blijft de telefoon wakker; daarna zorgen de lijnen daar zelf voor
            d.main.postDelayed(klaar::finish, 500);
        }
    }

    /** Wat de lijn van de telefoon nodig heeft, voor één cloud. */
    private final class Kant implements ScheidsLijn.Toestel {
        private final int nr;
        final ScheidsLijn lijn;
        /** Afgesloten: bewaart niets meer, en geeft dus ook geen stem meer. Anders kon een volgende met een oudere stand nog eens stemmen. */
        private boolean dicht;

        Kant(int nr, String sleutel) {
            this.nr = nr;
            SharedPreferences p = bak(ScheidsDienst.this);
            Map<String, Object> s = Json.parseObject(p.getString(k(nr, "servers"), "{}"));
            synchronized (SLOT) { lijn = new ScheidsLijn(this, p.getString(k(nr, "id"), null), sleutel, Json.str(s, "host"), Json.listAt(s, "servers"), p.getString(k(nr, "stem"), null)); }
        }

        @Override public long nu() { return SystemClock.elapsedRealtime(); } // loopt door in slaapstand, en verspringt niet met de klok

        @Override public void bewaar(String json) throws IOException {
            synchronized (SLOT) { if (dicht || !bak(ScheidsDienst.this).edit().putString(k(nr, "stem"), json).commit()) throw new IOException("niet bewaard"); }
        }

        @Override public void wakker(String lijn, boolean aan) {
            String wie = nr + "/" + lijn;
            synchronized (bezig) {
                if (aan) { bezig.add(wie); wakker.acquire(HOOGUIT_WAKKER); }
                else { bezig.remove(wie); if (bezig.isEmpty() && wakker.isHeld()) wakker.release(); }
            }
        }

        @Override public void veranderd() { ScheidsDienst.this.veranderd(); }

        @Override public void geweigerd() { vergeet(Clouds.in(ScheidsDienst.this, nr)); }

        @Override public void servers(String json) { synchronized (SLOT) { if (!dicht) bak(ScheidsDienst.this).edit().putString(k(nr, "servers"), json).commit(); } }
    }
}
