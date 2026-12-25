package nl.eigencloud.app;

import android.app.BroadcastOptions;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.content.pm.ResolveInfo;
import android.os.Build;

import java.io.IOException;
import java.security.KeyPair;
import java.security.KeyPairGenerator;
import java.security.interfaces.ECPublicKey;
import java.security.spec.ECGenParameterSpec;
import java.util.ArrayList;
import java.util.Base64;
import java.util.List;
import java.util.UUID;

import nl.eigencloud.core.Bytes;
import nl.eigencloud.core.Json;

/**
 * Directe meldingen via UnifiedPush, zonder Google-diensten en zonder bibliotheek. Een "distributor" (bijv. de ntfy-app)
 * houdt één verbinding open en geeft ons een adres; dat adres geven we aan de cloud. Komt er mail binnen, dan stuurt de
 * cloud daar een versleuteld berichtje heen en zegt de distributor ons dat: wij kijken dan meteen (SyncJob), in plaats van
 * pas na een kwartier. De inhoud van het berichtje hoeven we dus niet te lezen.
 *
 * Spec: https://unifiedpush.org/developers/spec/android/ (REGISTER/UNREGISTER/MESSAGE_ACK naar de distributor;
 * NEW_ENDPOINT/MESSAGE/UNREGISTERED/REGISTRATION_FAILED terug naar {@link PushReceiver}).
 */
final class Push {
    private Push() {}

    static final String REGISTER = "org.unifiedpush.android.distributor.REGISTER";
    static final String UNREGISTER = "org.unifiedpush.android.distributor.UNREGISTER";
    static final String MESSAGE_ACK = "org.unifiedpush.android.distributor.MESSAGE_ACK";

    private static final String TOKEN = "push.token", DISTRIBUTOR = "push.distributor", ENDPOINT_ID = "push.id", STATE = "push.state";

    /** Apps op deze telefoon die als distributor werken (bijv. ntfy), zonder onszelf. */
    static List<String> distributors(Context c) {
        List<String> out = new ArrayList<>();
        PackageManager pm = c.getPackageManager();
        for (ResolveInfo r : pm.queryBroadcastReceivers(new Intent(REGISTER), 0)) {
            String p = r.activityInfo != null ? r.activityInfo.packageName : null;
            if (p != null && !p.equals(c.getPackageName()) && !out.contains(p)) out.add(p);
        }
        return out;
    }

    static String distributor(Context c) {
        String saved = Prefs.str(c, DISTRIBUTOR);
        List<String> all = distributors(c);
        if (saved != null && all.contains(saved)) return saved;
        return all.isEmpty() ? null : all.get(0);
    }

    static String token(Context c) { return Prefs.str(c, TOKEN); }

    /** Elke cloud heeft een eigen aanmelding; van welke is deze? null: van geen enkele. */
    static Context van(Context c, String token) {
        for (int nr : Clouds.alle(c)) if (token != null && token.equals(token(Clouds.in(c, nr)))) return Clouds.in(c, nr);
        return null;
    }

    static Object status(Context c) {
        String d = distributor(c);
        String label = null;
        if (d != null) {
            try { label = c.getPackageManager().getApplicationLabel(c.getPackageManager().getApplicationInfo(d, 0)).toString(); }
            catch (PackageManager.NameNotFoundException e) { label = d; }
        }
        return Json.obj("on", Prefs.flag(c, Prefs.PUSH), "distributor", label, "available", d != null,
                "connected", Prefs.str(c, ENDPOINT_ID) != null, "state", Taal.t(c, Prefs.str(c, STATE)));
    }

    /** Aanmelden bij de distributor. Het adres komt later binnen via {@link PushReceiver}. Niet op de UI-thread (haalt de VAPID-sleutel op). */
    static void register(Context c) {
        String d = distributor(c);
        if (d == null) { Prefs.setStr(c, STATE, "Installeer eerst een app voor directe meldingen, zoals ntfy."); return; }
        String token = token(c);
        if (token == null) { token = UUID.randomUUID().toString(); Prefs.setStr(c, TOKEN, token); }
        Prefs.setStr(c, DISTRIBUTOR, d);
        Intent i = new Intent(REGISTER).setPackage(d).putExtra("token", token).putExtra("message", "Eigen Cloud: nieuwe mail");
        try {
            CloudApi api = CloudApi.fromApp(c);
            if (api != null) {
                String vapid = Json.str(api.getJson("/api/push"), "vapidPublicKey");
                if (vapid != null) i.putExtra("vapid", vapid);
            }
        } catch (IOException e) { /* zonder VAPID-sleutel; de meeste distributors vragen hem niet */ }
        Prefs.setStr(c, STATE, "Aanmelden bij de app voor meldingen…");
        send(c, i);
    }

    static void unregister(Context c) {
        String d = Prefs.str(c, DISTRIBUTOR), token = token(c), id = Prefs.str(c, ENDPOINT_ID);
        if (d != null && token != null) send(c, new Intent(UNREGISTER).setPackage(d).putExtra("token", token));
        if (id != null) {
            try { CloudApi api = CloudApi.fromApp(c); if (api != null) api.sendJson("DELETE", "/api/push/subscriptions/" + id, null); }
            catch (IOException ignored) { /* de cloud vergeet een verlopen adres vanzelf */ }
        }
        Prefs.setStr(c, ENDPOINT_ID, null);
        Prefs.setStr(c, TOKEN, null);
        Prefs.setStr(c, STATE, null);
    }

    /** Loskoppelen zonder netwerk: de distributor afmelden en alles vergeten (de cloud vergeet een dood adres vanzelf). */
    static void forgetLocal(Context c) {
        String d = Prefs.str(c, DISTRIBUTOR), token = token(c);
        if (d != null && token != null) send(c, new Intent(UNREGISTER).setPackage(d).putExtra("token", token));
        Prefs.setStr(c, ENDPOINT_ID, null);
        Prefs.setStr(c, TOKEN, null);
        Prefs.setStr(c, STATE, null);
    }

    /** SDK 34+: de distributor ziet wie we zijn via "share identity"; daarvoor een PendingIntent naar een dummy-app. */
    private static void send(Context c, Intent i) {
        if (Build.VERSION.SDK_INT >= 34) {
            BroadcastOptions o = BroadcastOptions.makeBasic();
            o.setShareIdentityEnabled(true);
            c.sendBroadcast(i, null, o.toBundle());
        } else {
            Intent dummy = new Intent("org.unifiedpush.dummy_app").setPackage("org.unifiedpush.dummy_app");
            i.putExtra("pi", PendingIntent.getBroadcast(c, 0, dummy, PendingIntent.FLAG_IMMUTABLE));
            c.sendBroadcast(i);
        }
    }

    /** Nieuw adres van de distributor: met een eigen sleutelpaar (RFC 8291) aan de cloud geven. */
    static void onEndpoint(Context c, String endpoint) {
        try {
            KeyPairGenerator g = KeyPairGenerator.getInstance("EC");
            g.initialize(new ECGenParameterSpec("secp256r1"));
            KeyPair kp = g.generateKeyPair();
            ECPublicKey pub = (ECPublicKey) kp.getPublic();
            byte[] raw = new byte[65];
            raw[0] = 4;
            copyFixed(pub.getW().getAffineX().toByteArray(), raw, 1);
            copyFixed(pub.getW().getAffineY().toByteArray(), raw, 33);
            Base64.Encoder b64 = Base64.getUrlEncoder().withoutPadding();
            CloudApi api = CloudApi.fromApp(c);
            if (api == null) { Prefs.setStr(c, STATE, "Verbind de app eerst met je cloud."); return; }
            Object res = api.sendJson("POST", "/api/push/subscriptions", Json.obj("endpoint", endpoint, "p256dh", b64.encodeToString(raw),
                    "auth", b64.encodeToString(Bytes.random(16)), "label", Build.MANUFACTURER + " " + Build.MODEL));
            Prefs.setStr(c, ENDPOINT_ID, Json.str(res, "id"));
            Prefs.setStr(c, STATE, null);
        } catch (IOException e) {
            Prefs.setStr(c, STATE, "Je cloud nam het meldadres niet aan: " + e.getMessage());
        } catch (java.security.GeneralSecurityException e) {
            Prefs.setStr(c, STATE, "Sleutel maken lukte niet op deze telefoon.");
        }
    }

    static void onFailed(Context c, String reason) {
        Prefs.setStr(c, ENDPOINT_ID, null);
        Prefs.setStr(c, STATE, "ACTION_REQUIRED".equals(reason) ? "Open de app voor meldingen (bijv. ntfy) en rond daar het instellen af."
                : "NETWORK".equals(reason) ? "De app voor meldingen heeft geen verbinding. Hij probeert het later opnieuw."
                : "Aanmelden bij de app voor meldingen lukte niet.");
    }

    /** Groot getal (mogelijk met voorloopnul of korter) rechts uitgelijnd in 32 bytes zetten. */
    private static void copyFixed(byte[] n, byte[] out, int at) {
        int len = Math.min(n.length, 32);
        System.arraycopy(n, n.length - len, out, at + 32 - len, len);
    }
}
