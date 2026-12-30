package nl.eigencloud.app;

import android.content.Context;
import android.os.Build;
import android.webkit.CookieManager;

import java.io.IOException;
import java.util.Map;

import nl.eigencloud.core.Bytes;
import nl.eigencloud.core.ConsoleApi;
import nl.eigencloud.core.Http;
import nl.eigencloud.core.Json;

/**
 * De app logt zelf in bij je cloud, zodat je niet je wachtwoord hoeft te typen.
 *
 * <ul>
 * <li>Na het opzetten (of "Open mijn cloud" in Beheer): het wachtwoord dat de console maakte staat in de kluis
 *     (Wachtwoorden, "Inloggen in je cloud"). De app logt daarmee in en opent Mail.</li>
 * <li>Daarna houdt de app een kopie bij in {@link DeviceSecrets} (versleuteld in de beveiligde hardware van deze
 *     telefoon), ook als je zelf één keer inlogt. Is de sessie verlopen (na 30 dagen), dan logt de app opnieuw in.</li>
 * <li>Wijzig je je wachtwoord in de app (Instellingen, Account), dan werkt de app zijn kopie bij en zet hij het nieuwe
 *     wachtwoord ook in de kluis: meteen als die open is, anders de volgende keer dat je Beheer opent.</li>
 * <li>Log je zelf uit, dan vergeet de app zijn kopie. Inloggen gaat dan weer met je wachtwoord of via Beheer.</li>
 * </ul>
 * Inloggen gaat zoals in de browser: {@code POST /api/login} (src/auth.ts) geeft een sessie; het token komt in de cookie van de app.
 * In Toestellen staat deze telefoon er met zijn merk en model. Is hij daar afgesloten, dan logt de app niet meer in maar wist hij alles ({@link Toestel}).
 */
final class CloudLogin {
    private CloudLogin() {}

    private static final String KEY = "cloud.login", PENDING = "cloud.login.kluis";
    private static final long SESSION_SECONDS = 30L * 86400;
    /** Niet vaker dan dit opnieuw proberen vanaf het inlogscherm (geen lus als de cloud iets weigert). */
    private static final long RETRY_MS = 60_000;
    private static final Map<String, Long> LAATST = new java.util.concurrent.ConcurrentHashMap<>();

    /** Inloggen lukte niet. {@code wrong}: het wachtwoord klopt niet (meer); {@code mfa}: een tweede code is nodig. */
    static final class Failed extends IOException {
        private static final long serialVersionUID = 1L;
        final boolean wrong;

        Failed(String message, boolean wrong) {
            super(message);
            this.wrong = wrong;
        }
    }

    /** Naam van deze telefoon in Toestellen van je cloud. */
    static String label() { return ("Eigen Cloud-app op " + Build.MANUFACTURER + " " + Build.MODEL).replaceAll("[^ -~]", ""); }

    /** Inloggen bij {@code base}; bij succes staat de sessie in de cookie van de app. Blokkeert: niet op de UI-thread. */
    static void login(String base, String user, String password) throws IOException {
        Map<String, Object> body = Json.obj("password", password == null ? "" : password);
        if (user != null && !user.trim().isEmpty()) body.put("user", user.trim());
        Http.Response r;
        try {
            r = Http.request("POST", base + "/api/login", Http.headers("content-type", "application/json", "accept", "application/json", "user-agent", label(), "x-toestel", Toestel.getal(base)),
                    Bytes.utf8(Json.stringify(body)), 20_000);
        } catch (IOException e) {
            throw new IOException("Geen verbinding met je cloud");
        }
        Object j;
        try { j = Json.parse(r.text()); } catch (RuntimeException e) { j = null; }
        if (r.ok()) {
            String token = Json.str(j, "token");
            if (token == null || token.isEmpty()) throw new IOException("Inloggen lukte niet");
            setSession(base, token);
            Toestel.onthoud(base, r.headers.get("x-toestel"));
            return;
        }
        boolean mfa = Json.truthy(Json.path(j, "mfaRequired"));
        String error = Json.str(j, "error");
        // 401 zonder tweede code: wachtwoord fout. Met tweede code (authenticator) kan de app niet zelf inloggen.
        throw new Failed(error != null ? error : "Inloggen lukte niet (" + r.status + ")", r.status == 401 || mfa);
    }

    /** Het sessie-token als cookie, zoals de cloud het zelf zet (30 dagen, alleen voor de cloud, niet voor scripts). */
    static void setSession(String base, String token) {
        cookie(base, "session", token, SESSION_SECONDS);
    }

    static void cookie(String base, String naam, String waarde, long seconden) {
        CookieManager cm = CookieManager.getInstance();
        cm.setAcceptCookie(true);
        cm.setCookie(base, naam + "=" + waarde + "; Path=/; Max-Age=" + seconden + "; HttpOnly; SameSite=Strict" + (base.startsWith("https://") ? "; Secure" : ""));
        cm.flush();
    }

    // ───────── De kopie op deze telefoon ─────────

    /** Voor elke cloud een eigen kopie ({@link Clouds}). */
    private static String naam(Context c, String key) { return CloudSleutel.van(Clouds.nr(c), key); }

    static void remember(Context c, String base, String user, String password) {
        if (base == null || password == null || password.isEmpty()) return;
        if (user == null) { Map<String, Object> was = stored(c, base); user = was == null ? "" : Json.str(was, "user"); } // naam houden
        DeviceSecrets.put(c, naam(c, KEY), Json.stringify(Json.obj("url", base, "user", user == null ? "" : user, "password", password)));
    }

    static void forget(Context c) { DeviceSecrets.remove(c, naam(c, KEY)); }

    private static Map<String, Object> stored(Context c, String base) {
        String s = DeviceSecrets.get(c, naam(c, KEY));
        if (s == null || base == null) return null;
        try {
            Map<String, Object> m = Json.parseObject(s);
            return base.equals(Json.str(m, "url")) ? m : null;
        } catch (RuntimeException e) {
            return null;
        }
    }

    /**
     * Ingelogd zijn bij {@code base}: is er geen geldige sessie maar wel een bewaard wachtwoord, dan nu inloggen.
     * Klopt het wachtwoord niet meer, dan vergeet de app het. Blokkeert. Geeft true als er nu een sessie is.
     */
    static boolean ensure(Context c, String base) {
        if (base == null) return false;
        if (CloudApi.sessionToken(base) != null) return true;
        return again(c, base);
    }

    /** Opnieuw inloggen met het bewaarde wachtwoord, ook als er nog een (ingetrokken) cookie staat. Blokkeert. */
    static boolean again(Context c, String base) {
        Map<String, Object> m = stored(c, base);
        if (m == null) return false;
        LAATST.put(base, System.currentTimeMillis());
        if (!Kastje.klaar(c) || Toestel.afgesloten(c)) return false;
        try {
            login(base, Json.str(m, "user"), Json.str(m, "password"));
            return true;
        } catch (Failed f) {
            if (f.wrong) forget(c);
            return false;
        } catch (IOException e) {
            return false;
        }
    }

    /** Vanaf het inlogscherm van de cloud: mag de app het nu (weer) proberen? */
    static boolean mayRetry(Context c, String base) { return stored(c, base) != null && System.currentTimeMillis() - LAATST.getOrDefault(base, 0L) > RETRY_MS; }

    // ───────── De kluis (Wachtwoorden in Beheer) bijhouden ─────────

    /** Nieuw wachtwoord voor de eigenaar: kopie bijwerken en ook in de kluis zetten (nu of zodra die open is). */
    static void changed(Context c, String base, String password) {
        remember(c, base, "", password);
        DeviceSecrets.put(c, naam(c, PENDING), Json.stringify(Json.obj("url", base, "password", password)));
        applyPending(c, ConsoleBackend.get(c));
    }

    /** Een wachtwoord dat nog in de kluis moest, erin zetten als die open is. Blokkeert even (kluis opslaan). */
    static void applyPending(Context c, ConsoleApi backend) {
        for (int nr : Clouds.alle(c)) pending(Clouds.in(c, nr), backend);
    }

    private static void pending(Context c, ConsoleApi backend) {
        String s = DeviceSecrets.get(c, naam(c, PENDING));
        if (s == null) return;
        try {
            Map<String, Object> m = Json.parseObject(s);
            if (backend.updateCloudLogin(Json.str(m, "url"), Json.str(m, "password"))) DeviceSecrets.remove(c, naam(c, PENDING));
        } catch (IOException | RuntimeException e) {
            // volgende keer
        }
    }
}
