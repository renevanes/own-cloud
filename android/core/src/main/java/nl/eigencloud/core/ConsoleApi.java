package nl.eigencloud.core;

import java.io.File;
import java.io.IOException;
import java.util.List;
import java.util.Map;

/**
 * De /api-vragen van de beheerconsole in de app, zonder webserver: de schermen van web-console roepen {@link #handle} aan via een brug. De kluis is van
 * deze klasse: maken, openen, op slot doen, weggooien en bijwerken. Al het andere beantwoordt de gedeelde console-code van de computer ({@link Kern}).
 * Wacht op het antwoord, dus niet op de schermdraad aanroepen.
 */
public final class ConsoleApi {
    public static final class Reply {
        public final int status;
        public final String body;

        Reply(int status, Object json) {
            this.status = status;
            this.body = json == null ? "null" : Json.stringify(json);
        }
    }

    /** De gedeelde console-code van de computer (JsKern in de app). */
    public interface Kern {
        /** Welke vragen hij ook zonder open kluis beantwoordt, zoals "GET /api/state". */
        List<Object> open();

        /** Welke vragen alleen met een open kluis kunnen, zoals "GET /api/status" en "DELETE /api/stores/:name". */
        List<Object> slot();

        /**
         * {@code {method, path, body, config, kluis, omgeving, taal}} → {@code {status, body, wis?, maak?}}: {@code wis} als de kluis weg moet (opnieuw
         * beginnen), {@code maak} is de inhoud van een nieuwe. Wat er in de kluis verandert gaat meteen naar {@code bewaar}, ook halverwege en soms nog
         * na het antwoord.
         */
        Map<String, Object> vraag(Map<String, Object> vraag, Bewaar bewaar) throws IOException;

        /** Loopt er een overstap op de achtergrond? Die moet de kluis kunnen bijwerken. */
        boolean bezig();
    }

    /** Zet in de kluis wat er tussen {@code was} en {@code nieuw} verschilt, en geeft de hele kluis terug. */
    public interface Bewaar { Map<String, Object> bewaar(Map<String, Object> was, Map<String, Object> nieuw) throws IOException; }

    public final Vault vault;
    private final Kern kern;
    private long lastUse;
    /** Adres van de Eigen Cloud Dienst; leeg = er is er geen bij deze app. */
    public volatile String dienstUrl = "";
    /** De taal van de telefoon, voor mails van de Dienst. */
    public volatile String taal = "nl";
    /** Zo lang niets gedaan (ms): de kluis gaat op slot. */
    public long idleMs = 15 * 60_000L;
    /** Of de kluis met je vingerafdruk open kan (vult de app in). */
    public volatile Map<String, Object> biometric = Json.obj("available", false, "enrolled", false);

    public ConsoleApi(File vaultFile, Kern kern) {
        this.vault = new Vault(vaultFile);
        this.kern = kern;
    }

    // ───────── De kluis ─────────

    public synchronized boolean unlocked() {
        // Tijdens het overstappen niet op slot: dat loopt op de achtergrond verder en moet de kluis kunnen bijwerken.
        if (vault.isUnlocked() && System.currentTimeMillis() - lastUse > idleMs && lastUse > 0 && !kern.bezig()) vault.lock();
        return vault.isUnlocked();
    }

    public synchronized void touch() { lastUse = System.currentTimeMillis(); }

    private synchronized Map<String, Object> kopie() { return unlocked() ? Json.copy(vault.config()) : null; }

    private synchronized Map<String, Object> neemOver(Map<String, Object> was, Map<String, Object> nieuw) throws IOException {
        if (!vault.isUnlocked()) throw new IOException("De kluis is op slot");
        Verschil.neemOver(vault.config(), was, nieuw);
        vault.save();
        return Json.copy(vault.config());
    }

    private synchronized void maak(Map<String, Object> body, Map<String, Object> config) throws IOException {
        if (vault.exists()) throw new IOException("Er is al een kluis op dit apparaat");
        vault.create(Json.str(body, "passphrase"), config, Boolean.TRUE.equals(body.get("useKey")));
        touch();
    }

    // ───────── Het inlogwachtwoord van je cloud ─────────

    private synchronized boolean isMijnCloud(String base) {
        return unlocked() && base != null && base.equals("https://cloud." + Json.str(vault.config(), "domain"));
    }

    /** Het bewaarde inlogwachtwoord van je cloud, als de kluis open is en {@code base} die cloud is; anders null. */
    public synchronized String cloudLogin(String base) {
        List<Object> eigen = isMijnCloud(base) ? Json.listAt(vault.config(), "console", "wachtwoorden") : null;
        String w = null;
        if (eigen != null) for (Object o : eigen) if ("Inloggen in je cloud".equals(Json.path(o, "naam")) && Json.path(o, "wachtwoord") instanceof String) w = (String) Json.path(o, "wachtwoord");
        return w; // de laatste telt
    }

    /** Een gewijzigd inlogwachtwoord van je cloud ook in de kluis zetten. False als de kluis dicht is of het een andere cloud is. */
    public boolean updateCloudLogin(String base, String wachtwoord) throws IOException {
        return isMijnCloud(base) && vraag("POST", "/api/wachtwoorden/inlog", Json.obj("wachtwoord", wachtwoord)).status == 200;
    }

    // ───────── Vragen ─────────

    private static Reply ok() { return new Reply(200, Json.obj("ok", true)); }

    private static Reply err(int status, String msg) { return new Reply(status, Json.obj("error", msg)); }

    /** Eén vraag: methode, pad ("/api/…") en de inhoud als JSON (mag leeg zijn). */
    public Reply handle(String method, String path, String bodyText) {
        try {
            Map<String, Object> body = bodyText == null || bodyText.isEmpty() ? Json.obj() : Json.parseObject(bodyText);
            return route(method, path, body);
        } catch (IllegalArgumentException | IllegalStateException | IOException e) {
            return err(400, e.getMessage());
        } catch (SecurityException e) {
            return err(401, e.getMessage());
        } catch (RuntimeException e) {
            return err(500, "Er ging iets mis: " + e);
        }
    }

    private Reply route(String method, String path, Map<String, Object> b) throws IOException {
        String key = method + " " + path.replaceFirst("\\?.*$", "");
        switch (key) {
            case "POST /api/unlock":
                try {
                    vault.unlock(Json.str(b, "passphrase") == null ? "" : Json.str(b, "passphrase"));
                } catch (SecurityException | IOException e) {
                    try { Thread.sleep(800); } catch (InterruptedException x) { Thread.currentThread().interrupt(); }
                    return err(401, e.getMessage());
                }
                touch();
                return ok();
            case "POST /api/lock":
                vault.lock();
                return ok();
            case "POST /api/vault/forget":
                // Wachtwoordzin vergeten: de kluis van deze telefoon wissen (herstellen kan met de herstelsleutel).
                if (!Boolean.TRUE.equals(b.get("confirm"))) return err(400, "Bevestig dat je de kluis wilt wissen");
                vault.destroy();
                return ok();
            default:
                break;
        }
        if (!kent(kern.open(), key)) {
            if (!unlocked()) return err(401, "De kluis is op slot");
            if (!kent(kern.slot(), key)) return err(404, "Onbekend: " + key);
            touch();
        }
        return vraag(method, path, b);
    }

    private Reply vraag(String method, String path, Map<String, Object> b) throws IOException {
        Map<String, Object> config = kopie();
        Map<String, Object> r = kern.vraag(Json.obj("method", method, "path", path, "body", b, "config", config,
                "kluis", Json.obj("vault", vault.exists(), "unlocked", config != null, "keyLock", vault.lockedWithKey(), "phone", true, "biometric", biometric),
                "omgeving", Json.obj("EIGEN_DIENST_URL", dienstUrl), "taal", taal), this::neemOver);
        if (Boolean.TRUE.equals(r.get("wis"))) vault.destroy();
        if (r.get("maak") != null) maak(b, Json.map(r, "maak"));
        return new Reply(Json.num(r, "status").intValue(), r.get("body"));
    }

    /** Staat deze vraag in de lijst? Een stukje met ":" ervoor past op alles tot de volgende schuine streep. */
    private static boolean kent(List<Object> routes, String key) {
        for (Object r : routes) {
            String[] wil = String.valueOf(r).split("/"), is = key.split("/");
            boolean past = wil.length == is.length;
            for (int i = 0; past && i < wil.length; i++) past = wil[i].startsWith(":") ? !is[i].isEmpty() : wil[i].equals(is[i]);
            if (past) return true;
        }
        return false;
    }

    /** Het herstelblad als HTML, om af te drukken of als pdf te bewaren. */
    public String recoverySheet() throws IOException {
        if (!unlocked()) throw new SecurityException("De kluis is op slot");
        return Json.str(Json.parse(vraag("GET", "/api/herstelblad", Json.obj()).body), "html");
    }
}
