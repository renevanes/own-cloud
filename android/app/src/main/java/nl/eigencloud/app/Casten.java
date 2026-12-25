package nl.eigencloud.app;

import android.content.Context;
import android.net.nsd.NsdManager;
import android.net.nsd.NsdServiceInfo;
import android.net.wifi.WifiManager;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.os.PowerManager;

import java.net.Inet4Address;
import java.net.InetAddress;
import java.nio.charset.StandardCharsets;
import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.function.Consumer;

import nl.eigencloud.core.CastLijn;
import nl.eigencloud.core.Json;

/**
 * Podcasts en radio op een Chromecast of luidspreker in huis: zoeken in het eigen wifi-netwerk en de lijn ({@link CastLijn}) vasthouden.
 * De webpagina (web/shared/castgeluid.js) bedient het en krijgt de stand terug. Zonder onderdelen van Google. Alles hier loopt op de hoofddraad.
 */
final class Casten {
    private static final int ZOEKTIJD = 8_000;
    private static final Handler main = new Handler(Looper.getMainLooper());
    private static final Map<String, Object[]> gevonden = new LinkedHashMap<>(); // id → naam, adres, poort
    private static CastLijn lijn;
    private static Zoeker zoeker;
    private static PowerManager.WakeLock wakker;
    private static WifiManager.WifiLock wifi;

    private Casten() {}

    static boolean bezig() { return lijn != null; }

    /** @param o {doe: "zoek" | "speel" (met id en stuk) | "verder" | "pauze" | "naar" (s) | "volume" (n) | "snelheid" (n) | "stop"} */
    static void doe(Context c, Map<String, Object> o, Consumer<Object> pagina) {
        String wat = String.valueOf(o.get("doe"));
        if ("zoek".equals(wat)) { zoek(c, pagina); return; }
        if ("speel".equals(wat)) { speel(c, String.valueOf(o.get("id")), Json.map(o, "stuk"), Boolean.TRUE.equals(o.get("nieuw")), pagina); return; }
        CastLijn l = lijn;
        if (l == null) return;
        Number n = Json.num(o, "n");
        double g = n == null ? 0 : n.doubleValue();
        switch (wat) {
            case "verder": l.verder(); break;
            case "pauze": l.pauze(); break;
            case "naar": l.naar(g); break;
            case "volume": l.volume(g); break;
            case "snelheid": l.snelheid(g); break;
            case "stop": stop(); break;
            default: break;
        }
    }

    private static void speel(Context c, String id, Map<String, Object> stuk, boolean nieuw, Consumer<Object> pagina) {
        Object[] a = gevonden.get(id);
        try {
            if (nieuw || lijn == null) {
                stop();
                if (a == null) throw new IllegalArgumentException("weg");
                CastLijn[] deze = {null};
                deze[0] = lijn = new CastLijn((InetAddress) a[1], (Integer) a[2], s -> main.post(() -> {
                    if (lijn != deze[0]) return; // van een lijn die we al loslieten
                    String staat = String.valueOf(s.get("staat"));
                    boolean weg = "weg".equals(staat);
                    if (weg) lijn = null;
                    vast(c, !weg && !"pauze".equals(staat) && !"klaar".equals(staat) && !"fout".equals(staat));
                    s.put("type", "cast");
                    pagina.accept(s);
                }));
                vast(c, true);
            }
            lijn.speel(stuk);
        } catch (IllegalArgumentException e) { stop(); pagina.accept(Json.obj("type", "cast", "staat", "weg")); }
    }

    static void stop() {
        CastLijn l = lijn;
        lijn = null;
        vast(null, false);
        if (l != null) new Thread(l::stop, "eigen-cast-stop").start();
    }

    /** Zolang er daar iets speelt blijven wij erbij: voor het volgende stuk, de slaapstand en je plek. */
    private static void vast(Context c, boolean aan) {
        if (aan && wakker == null) {
            wakker = c.getSystemService(PowerManager.class).newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "eigencloud:cast");
            wakker.setReferenceCounted(false);
            wifi = c.getApplicationContext().getSystemService(WifiManager.class).createWifiLock(WifiManager.WIFI_MODE_FULL_HIGH_PERF, "eigencloud:cast");
            wifi.setReferenceCounted(false);
        }
        if (wakker == null) return;
        if (aan) { wakker.acquire(4 * 3_600_000L); wifi.acquire(); }
        else { if (wakker.isHeld()) wakker.release(); if (wifi.isHeld()) wifi.release(); }
    }

    // ───────── Zoeken ─────────

    private static void zoek(Context c, Consumer<Object> pagina) {
        if (zoeker != null) zoeker.klaar();
        gevonden.clear();
        Zoeker z = zoeker = new Zoeker(c.getSystemService(NsdManager.class), pagina);
        z.meld(true);
        try { z.nsd.discoverServices("_googlecast._tcp", NsdManager.PROTOCOL_DNS_SD, z); }
        catch (RuntimeException e) { z.klaar(); return; }
        main.postDelayed(z::klaar, ZOEKTIJD);
    }

    private static final class Zoeker implements NsdManager.DiscoveryListener {
        final NsdManager nsd;
        final Consumer<Object> pagina;
        /** Android kan er maar één tegelijk opzoeken. */
        final ArrayDeque<NsdServiceInfo> rij = new ArrayDeque<>();
        boolean druk, klaar;

        Zoeker(NsdManager nsd, Consumer<Object> pagina) { this.nsd = nsd; this.pagina = pagina; }

        void meld(boolean bezig) {
            List<Object> l = new ArrayList<>();
            for (Map.Entry<String, Object[]> e : gevonden.entrySet()) l.add(Json.obj("id", e.getKey(), "naam", e.getValue()[0]));
            pagina.accept(Json.obj("type", "cast", "apparaten", l, "zoekt", bezig));
        }

        void klaar() {
            if (klaar) return;
            klaar = true;
            try { nsd.stopServiceDiscovery(this); } catch (IllegalArgumentException e) { /* was niet begonnen */ }
            if (zoeker == this) { zoeker = null; meld(false); }
        }

        void volgende() {
            if (druk || klaar || rij.isEmpty()) return;
            druk = true;
            try { zoekOp(rij.poll()); } catch (RuntimeException e) { druk = false; volgende(); }
        }

        @SuppressWarnings("deprecation") // de opvolger is er pas vanaf Android 14
        private void zoekOp(NsdServiceInfo i) {
            nsd.resolveService(i, new NsdManager.ResolveListener() {
                @Override public void onResolveFailed(NsdServiceInfo x, int e) { main.post(() -> { druk = false; volgende(); }); }
                @Override public void onServiceResolved(NsdServiceInfo x) { main.post(() -> { druk = false; if (!klaar) erbij(x); volgende(); }); }
            });
        }

        @SuppressWarnings("deprecation")
        private void erbij(NsdServiceInfo i) {
            List<InetAddress> alle = new ArrayList<>();
            if (Build.VERSION.SDK_INT >= 34) alle.addAll(i.getHostAddresses());
            if (i.getHost() != null) alle.add(i.getHost());
            InetAddress a = null;
            for (InetAddress x : alle) if (CastLijn.thuis(x) && (a == null || x instanceof Inet4Address)) a = x;
            if (a == null || i.getPort() <= 0) return;
            String id = kenmerk(i, "id"), naam = kenmerk(i, "fn");
            gevonden.put(id.isEmpty() ? i.getServiceName() : id, new Object[]{naam.isEmpty() ? i.getServiceName() : naam, a, i.getPort()});
            meld(true);
        }

        private static String kenmerk(NsdServiceInfo i, String naam) {
            byte[] b = i.getAttributes().get(naam);
            return b == null ? "" : new String(b, StandardCharsets.UTF_8).trim();
        }

        @Override public void onServiceFound(NsdServiceInfo i) { main.post(() -> { rij.add(i); volgende(); }); }
        @Override public void onServiceLost(NsdServiceInfo i) {}
        @Override public void onDiscoveryStarted(String t) {}
        @Override public void onDiscoveryStopped(String t) {}
        @Override public void onStartDiscoveryFailed(String t, int e) { main.post(this::klaar); }
        @Override public void onStopDiscoveryFailed(String t, int e) {}
    }
}
