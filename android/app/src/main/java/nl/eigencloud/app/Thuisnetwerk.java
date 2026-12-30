package nl.eigencloud.app;

import android.app.Activity;
import android.app.AlertDialog;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.net.ConnectivityManager;
import android.net.LinkProperties;
import android.net.NetworkCapabilities;
import android.net.RouteInfo;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;

import java.net.InetAddress;
import java.net.UnknownHostException;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;

/**
 * Staat je cloud op een eigen server in huis, dan mag de app hem vanaf Android 17 pas bereiken als jij dat goedvindt. We vragen het
 * alleen als het adres van je cloud echt in het netwerk zit waar de telefoon nu op zit; bij een cloud op internet vraagt de app niets.
 */
final class Thuisnetwerk {
    static final String GEEN_TOEGANG = "Je cloud staat in je thuisnetwerk en de app mag daar niet bij. Sta bij de instellingen van je telefoon voor Eigen Cloud apparaten in de buurt toe.";
    private static final String MAG = "android.permission.ACCESS_LOCAL_NETWORK";
    private static final int VRAAG = 43;
    /** Android vraagt het na twee keer nee niet meer; dan kan het alleen nog bij de instellingen van de telefoon. */
    private static volatile boolean alleenInstellingen;

    private final Activity scherm;
    private CountDownLatch wacht;

    Thuisnetwerk(Activity scherm) { this.scherm = scherm; }

    static boolean mag(Context c) { return Build.VERSION.SDK_INT < 37 || c.checkSelfPermission(MAG) == PackageManager.PERMISSION_GRANTED; }

    /** Waar: dit adres zit in je thuisnetwerk en Android houdt de app daar tegen. Zoekt het adres op: niet op de UI-thread. */
    static boolean dicht(Context c, String url) {
        if (mag(c)) return false;
        String kastje = Kastje.huis(c, url); // een kastje heeft in de app een adres op de telefoon zelf; het gaat om waar het echt staat
        return inHuis(c, kastje != null ? kastje : Uri.parse(url).getHost());
    }

    private static boolean inHuis(Context c, String host) {
        ConnectivityManager cm = c.getSystemService(ConnectivityManager.class);
        NetworkCapabilities n = cm == null ? null : cm.getNetworkCapabilities(cm.getActiveNetwork());
        // Mobiel internet en een VPN tellen voor Android niet als thuisnetwerk.
        if (host == null || n == null || n.hasTransport(NetworkCapabilities.TRANSPORT_VPN)
                || !(n.hasTransport(NetworkCapabilities.TRANSPORT_WIFI) || n.hasTransport(NetworkCapabilities.TRANSPORT_ETHERNET))) return false;
        LinkProperties l = cm.getLinkProperties(cm.getActiveNetwork());
        try {
            for (InetAddress a : InetAddress.getAllByName(host)) {
                if (ThuisAdres.is(a)) return true;
                if (l == null || a.isLoopbackAddress()) continue;
                for (RouteInfo r : l.getRoutes()) if (!r.isDefaultRoute() && (r.getGateway() == null || r.getGateway().isAnyLocalAddress()) && r.matches(a)) return true; // zelfde netwerk, ook met een IPv6-adres van internet
            }
        } catch (UnknownHostException e) { /* geen adres: dan is er ook niets te vragen */ }
        return false;
    }

    /** Vraagt het als het nodig is, met uitleg vooraf, en wacht op het antwoord. Niet op de UI-thread. Waar: de app kan verder. */
    boolean vraag(String url) { return !dicht(scherm, url) || vraag(); }

    /** Om te zoeken op je netwerk: dan is er nog geen adres. */
    boolean vraag() {
        if (mag(scherm)) return true;
        CountDownLatch l;
        synchronized (this) {
            l = wacht;
            if (l == null) {
                l = wacht = new CountDownLatch(1);
                scherm.runOnUiThread(this::uitleg);
            }
        }
        try { l.await(3, TimeUnit.MINUTES); } catch (InterruptedException e) { Thread.currentThread().interrupt(); }
        return mag(scherm);
    }

    private void uitleg() {
        if (scherm.isFinishing() || scherm.isDestroyed()) { klaar(); return; }
        boolean instellingen = alleenInstellingen;
        new AlertDialog.Builder(scherm, android.R.style.Theme_DeviceDefault_Light_Dialog_Alert)
                .setTitle(Taal.t(scherm, "Je cloud staat in je thuisnetwerk"))
                .setMessage(Taal.t(scherm, instellingen ? GEEN_TOEGANG : "Android vraagt zo of Eigen Cloud apparaten in de buurt mag vinden. De app gebruikt dat alleen om je eigen cloud te bereiken."))
                .setPositiveButton(Taal.t(scherm, instellingen ? "Instellingen openen" : "Verder"), (d, w) -> {
                    if (!instellingen) { scherm.requestPermissions(new String[]{MAG}, VRAAG); return; }
                    scherm.startActivity(new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.fromParts("package", scherm.getPackageName(), null)));
                    klaar();
                })
                .setNegativeButton(Taal.t(scherm, "Niet nu"), (d, w) -> klaar())
                .setOnCancelListener(d -> klaar())
                .show();
    }

    private synchronized void klaar() {
        if (wacht != null) wacht.countDown();
        wacht = null;
    }

    /** Waar: dit antwoord was voor ons. */
    boolean antwoord(int req) {
        if (req != VRAAG) return false;
        alleenInstellingen = !mag(scherm) && !scherm.shouldShowRequestPermissionRationale(MAG);
        klaar();
        return true;
    }

    /** Het scherm gaat weg: niemand hoeft meer te wachten. */
    void sluit() { klaar(); }
}
