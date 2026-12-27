package nl.eigencloud.app;

import android.content.Context;
import android.net.Uri;
import android.security.keystore.KeyPermanentlyInvalidatedException;
import android.webkit.ServiceWorkerClient;
import android.webkit.ServiceWorkerController;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;

import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.security.SecureRandom;
import java.util.HashMap;
import java.util.Map;

import javax.crypto.AEADBadTagException;

import nl.eigencloud.core.Bytes;
import nl.eigencloud.core.Json;

/**
 * De sleutel van wat de webapp op deze telefoon bewaart: je mail, agenda, notities en bestanden om zonder verbinding te gebruiken. De webapp
 * versleutelt dat zelf (web/sw-slot.js), en vraagt de sleutel aan de app. Hier staat hij versleuteld met een sleutel uit de beveiligde
 * hardware ({@link DeviceSecrets}); een kopie van de bestanden van de telefoon is zonder die telefoon dus niets waard.
 *
 * Alleen de service worker van een verbonden cloud krijgt hem: Android geeft ons diens verzoeken apart, een gewone pagina kan er niet bij. Elke cloud
 * heeft een eigen sleutel; hij verdwijnt als je de cloud loskoppelt.
 */
final class OfflineSleutel {
    private OfflineSleutel() {}

    private static final String PAD = "/eigen-app/sleutel", KOP = "X-Eigen-Slot";

    /** Voor de eerste webweergave: een service worker kan al lopen voordat de pagina er is. */
    static void start(Context c) {
        Context app = c.getApplicationContext();
        ServiceWorkerController.getInstance().setServiceWorkerClient(new ServiceWorkerClient() {
            @Override public WebResourceResponse shouldInterceptRequest(WebResourceRequest r) {
                return PAD.equals(r.getUrl().getPath()) ? antwoord(app, r) : null;
            }
        });
    }

    /** Null = niet voor ons: dan gaat het verzoek gewoon naar de website. */
    private static WebResourceResponse antwoord(Context c, WebResourceRequest r) {
        if (!"GET".equals(r.getMethod()) || !heeftKop(r)) return null;
        for (int nr : Clouds.alle(c)) {
            Context hier = Clouds.in(c, nr);
            if (!zelfde(Uri.parse(Prefs.cloudUrl(hier)), r.getUrl())) continue;
            try {
                return antwoord(200, "OK", Json.stringify(Json.obj("sleutel", Bytes.base64(geef(hier)))));
            } catch (GeneralSecurityException | IOException | RuntimeException e) {
                return antwoord(503, "Niet nu", "{}"); // de beveiligde opslag hapert: de webapp probeert het later weer
            }
        }
        return null;
    }

    /** Zonder deze kop kwam de vraag niet van onze eigen webapp; een andere website mag hem niet meesturen. */
    private static boolean heeftKop(WebResourceRequest r) {
        for (Map.Entry<String, String> k : r.getRequestHeaders().entrySet()) if (KOP.equalsIgnoreCase(k.getKey()) && "1".equals(k.getValue())) return true;
        return false;
    }

    private static boolean zelfde(Uri a, Uri b) {
        return String.valueOf(a.getScheme()).equals(b.getScheme()) && String.valueOf(a.getHost()).equalsIgnoreCase(b.getHost()) && a.getPort() == b.getPort();
    }

    private static String naam(Context c) { return "offline.sleutel" + Clouds.achter(c); }

    /** De sleutel van deze cloud; bij de eerste keer een nieuwe. Is die van de hardware weg, dan is ook deze niet meer te lezen en komt er een nieuwe. */
    private static synchronized byte[] geef(Context c) throws GeneralSecurityException, IOException {
        String naam = naam(c), dicht = DeviceSecrets.dicht(c, naam);
        if (dicht != null) {
            try {
                return Bytes.fromBase64(DeviceSecrets.decrypt(naam, dicht));
            } catch (AEADBadTagException | KeyPermanentlyInvalidatedException e) { /* voorgoed onleesbaar */ }
        }
        byte[] nieuw = new byte[32];
        new SecureRandom().nextBytes(nieuw);
        if (!DeviceSecrets.putNu(c, naam, Bytes.base64(nieuw))) throw new IOException("De sleutel kon niet worden bewaard");
        return nieuw;
    }

    static void vergeet(Context c) { DeviceSecrets.remove(c, naam(c)); }

    private static WebResourceResponse antwoord(int status, String reden, String json) {
        WebResourceResponse r = new WebResourceResponse("application/json", "utf-8", new ByteArrayInputStream(json.getBytes(StandardCharsets.UTF_8)));
        r.setStatusCodeAndReasonPhrase(status, reden);
        Map<String, String> h = new HashMap<>();
        h.put(KOP, "app");
        h.put("Cache-Control", "no-store");
        h.put("Cross-Origin-Resource-Policy", "same-origin");
        r.setResponseHeaders(h);
        return r;
    }
}
