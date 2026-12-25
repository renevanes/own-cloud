package nl.eigencloud.app;

import android.Manifest;
import android.app.Activity;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.webkit.GeolocationPermissions;
import android.webkit.PermissionRequest;

/**
 * Microfoon en plek voor onze eigen pagina's, zoals Mijn auto en Muziek herkennen. Vraagt een pagina erom, dan vraagt Android het
 * jou de eerste keer. Een andere pagina dan die van je cloud of de app krijgt altijd nee, en de camera geven we nooit weg.
 */
final class Toestemming {
    interface Eigen { boolean van(Uri pagina); }

    private static final int MICROFOON = 41, PLEK = 42;
    private final Activity scherm;
    private final Eigen eigen;
    private PermissionRequest microfoon;
    private GeolocationPermissions.Callback plek;
    private String plekVan;

    Toestemming(Activity scherm, Eigen eigen) {
        this.scherm = scherm;
        this.eigen = eigen;
    }

    private boolean heeft(String p) { return scherm.checkSelfPermission(p) == PackageManager.PERMISSION_GRANTED; }

    /** Alleen de microfoon, en alleen als er om niets anders gevraagd wordt. */
    void vraag(PermissionRequest r) {
        String[] wat = r.getResources();
        if (!eigen.van(r.getOrigin()) || wat.length != 1 || !PermissionRequest.RESOURCE_AUDIO_CAPTURE.equals(wat[0])) { r.deny(); return; }
        if (heeft(Manifest.permission.RECORD_AUDIO)) { r.grant(wat); return; }
        if (microfoon != null) microfoon.deny();
        microfoon = r;
        scherm.requestPermissions(new String[]{Manifest.permission.RECORD_AUDIO}, MICROFOON);
    }

    void ingetrokken(PermissionRequest r) { if (r == microfoon) microfoon = null; }

    /** Android onthoudt het antwoord; de WebView niet (retain = false), zodat intrekken bij de instellingen van de telefoon meteen telt. */
    void vraag(String van, GeolocationPermissions.Callback cb) {
        if (!eigen.van(Uri.parse(van))) { cb.invoke(van, false, false); return; }
        if (heeftPlek()) { cb.invoke(van, true, false); return; }
        if (plek != null) plek.invoke(plekVan, false, false);
        plek = cb;
        plekVan = van;
        scherm.requestPermissions(new String[]{Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION}, PLEK);
    }

    private boolean heeftPlek() { return heeft(Manifest.permission.ACCESS_FINE_LOCATION) || heeft(Manifest.permission.ACCESS_COARSE_LOCATION); }

    /** Waar: dit antwoord was voor ons. */
    boolean antwoord(int req) {
        if (req == MICROFOON && microfoon != null) {
            PermissionRequest r = microfoon;
            microfoon = null;
            if (heeft(Manifest.permission.RECORD_AUDIO)) r.grant(r.getResources()); else r.deny();
        } else if (req == PLEK && plek != null) {
            GeolocationPermissions.Callback cb = plek;
            plek = null;
            cb.invoke(plekVan, heeftPlek(), false);
        }
        return req == MICROFOON || req == PLEK;
    }
}
