package nl.rene.kern;

import nl.rene.kern.Taal;

import android.content.Context;
import android.content.SharedPreferences;
import android.os.Build;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.Iterator;
import java.util.Locale;
import java.util.UUID;
import java.util.regex.Pattern;

/**
 * Statistieken voor verbeteringen: tellingen en fouten, nooit inhoud. Eén keer per week naar een privé
 * GitHub-repository die Rene zelf instelt (Instellingen → Foutrapport en statistieken), zodat een agent ze kan
 * bekijken. Staat standaard aan, maar er gaat niets weg zolang er geen repository en sleutel zijn ingesteld.
 *
 * Wat erin staat (zie {@link #report}): versie, Android-versie en toestelmodel, per soort logregel (de vaste naam
 * zoals BACKUP of PODCAST) hoe vaak die voorkwam, en per vastloper alleen het soort fout en de plek in de eigen code
 * (bijv. "java.lang.IllegalStateException" bij "Podcasts.open:72"). Geen foutteksten, namen, nummers, berichten,
 * bestandsnamen of adressen: die kunnen over anderen gaan (privacyregels in AGENTS.md).
 *
 * De sleutel (een fine-grained token die alleen in die ene repository mag schrijven) staat versleuteld met
 * de sleutel van de installatie (Kern.Omgeving.sleutel; Tools: Secure.deviceKey) en gaat niet mee in backups (AppData.PREFS_SKIP, backup_rules.xml).
 */
public final class Statistiek {

    private Statistiek() { }

    public static final int MAX_TAGS = 80, MAX_CRASHES = 30;
    private static final Pattern REPO = Pattern.compile("[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})/[A-Za-z0-9._-]{1,100}");
    /** Alleen een fine-grained sleutel (github_pat_…): die kan beperkt worden tot één repository. */
    private static final Pattern TOKEN = Pattern.compile("github_pat_[A-Za-z0-9_]{20,250}");
    private static final Pattern TAG = Pattern.compile("[A-Z][A-Z0-9_ -]{0,23}");
    private static final String KERN = "nl.rene.kern."; // eigen code: de app (Kern.Omgeving.pakket) en de kern (klassennamen zijn uniek)
    /** Eén slot voor de tellingen. Nooit vasthouden tijdens het versturen: App.log wacht erop. */
    private static final Object LOCK = new Object();
    private static final java.util.concurrent.atomic.AtomicBoolean SENDING = new java.util.concurrent.atomic.AtomicBoolean(false);

    public static SharedPreferences prefs(Context c) { return c.getSharedPreferences("statistiek", Context.MODE_PRIVATE); }

    // ---------- tellen (vanuit App.log) ----------

    /** Telt één logregel. Nooit een fout naar buiten: dit draait in het foutlogboek zelf. */
    public static void count(Context c, String kind) {
        try {
            synchronized (LOCK) {
                SharedPreferences p = prefs(c);
                if (!p.getBoolean("on", true)) return;
                JSONObject tags = new JSONObject(p.getString("tags", "{}"));
                String k = tag(kind);
                if (tags.has(k) || tags.length() < MAX_TAGS) tags.put(k, tags.optInt(k) + 1);
                SharedPreferences.Editor e = p.edit().putString("tags", tags.toString());
                if (!p.contains("since")) e.putLong("since", System.currentTimeMillis());
                e.apply();
            }
        } catch (Throwable ignored) { }
    }

    /** Een vastloper (vanuit de foutafhandeling van App, vlak voordat het proces stopt): meteen wegschrijven. */
    public static void crash(Context c, Throwable t) {
        try {
            synchronized (LOCK) {
                SharedPreferences p = prefs(c);
                if (!p.getBoolean("on", true)) return;
                JSONObject cr = new JSONObject(p.getString("crashes", "{}"));
                String key = crashKey(t);
                if (cr.has(key) || cr.length() < MAX_CRASHES) cr.put(key, cr.optInt(key) + 1);
                SharedPreferences.Editor e = p.edit().putString("crashes", cr.toString());
                if (!p.contains("since")) e.putLong("since", System.currentTimeMillis());
                e.commit(); // apply() haalt het niet: het proces stopt zo meteen
            }
        } catch (Throwable ignored) { }
    }

    /** De vaste naam van de logregel; alles wat er niet als een vaste naam uitziet telt als "ANDERS". */
    public static String tag(String kind) {
        return kind != null && TAG.matcher(kind).matches() ? kind : "ANDERS";
    }

    /** "soort fout | plek in de eigen code" uit de fout zelf (nooit de fouttekst: die kan gegevens bevatten).
     *  De diepste oorzaak is de echte fout; de plek is de eerste regel in de eigen code (van de oorzaak, anders hoger). */
    public static String crashKey(Throwable t) {
        if (t == null) return "onbekend | buiten de app";
        java.util.List<Throwable> chain = new java.util.ArrayList<>();
        for (Throwable x = t; x != null && chain.size() < 20 && !chain.contains(x); x = x.getCause()) chain.add(x);
        Throwable root = chain.get(chain.size() - 1);
        String own = Kern.pakket();
        String plek = "buiten de app";
        for (int i = chain.size() - 1; i >= 0 && "buiten de app".equals(plek); i--) {
            for (StackTraceElement el : chain.get(i).getStackTrace()) {
                String cls = el.getClassName();
                if (cls == null || !(cls.startsWith(own) || cls.startsWith(KERN)) || el.getLineNumber() < 0) continue;
                String naam = cls.substring(cls.startsWith(own) ? own.length() : KERN.length());
                int d = naam.indexOf('$');
                if (d > 0) naam = naam.substring(0, d);
                plek = naam + "." + el.getMethodName() + ":" + el.getLineNumber();
                break;
            }
        }
        return root.getClass().getName() + " | " + plek;
    }

    // ---------- het rapport ----------

    /** Het weekrapport (alleen tellingen). Ook om te bekijken in de app ("Wat wordt er verstuurd?"). */
    public static JSONObject report(Context c) throws Exception {
        return report(c, Kern.omgeving() != null && Kern.omgeving().accuBeperkt(c), installId(c));
    }

    /** Idem, met de waarden die Android-diensten nodig hebben al opgehaald (dan kan het binnen het slot). */
    public static JSONObject report(Context c, boolean beperkt, String id) throws Exception {
        String tags, crashes;
        long since;
        synchronized (LOCK) {
            SharedPreferences p = prefs(c);
            tags = p.getString("tags", "{}"); crashes = p.getString("crashes", "{}"); since = p.getLong("since", System.currentTimeMillis());
        }
        return report(new JSONObject(tags), new JSONObject(crashes), since, System.currentTimeMillis(),
                Updater.app().naam, Updater.app().code, Updater.app().nativeLevel, Build.VERSION.SDK_INT, Build.MANUFACTURER + " " + Build.MODEL, id, beperkt);
    }

    /** Bouwt het rapport uit losse waarden (zonder Android: zo is het te testen). */
    public static JSONObject report(JSONObject tags, JSONObject crashes, long since, long now, String app, int code, int nativeLevel,
                             int sdk, String toestel, String id, boolean beperkt) throws Exception {
        JSONObject log = new JSONObject();
        for (Iterator<String> it = tags.keys(); it.hasNext(); ) {
            String k = it.next();
            if (TAG.matcher(k).matches() || "ANDERS".equals(k)) log.put(k, Math.max(0, tags.optInt(k)));
        }
        JSONArray cr = new JSONArray();
        for (Iterator<String> it = crashes.keys(); it.hasNext(); ) {
            String k = it.next();
            String[] d = k.split(" \\| ", 2);
            cr.put(new JSONObject().put("soort", d[0]).put("plek", d.length > 1 ? d[1] : "").put("aantal", crashes.optInt(k)));
        }
        return new JSONObject()
                .put("schema", 1)
                .put("installatie", id)
                .put("van", iso(since)).put("tot", iso(now))
                .put("app", app).put("code", code).put("native", nativeLevel)
                .put("android", sdk).put("toestel", toestel == null ? "" : toestel.trim())
                .put("achtergrondBeperkt", beperkt)
                .put("logregels", log)
                .put("vastlopers", cr);
    }

    public static String iso(long t) {
        java.text.SimpleDateFormat f = new java.text.SimpleDateFormat("yyyy-MM-dd'T'HH:mm'Z'", Locale.US);
        f.setTimeZone(java.util.TimeZone.getTimeZone("UTC"));
        return f.format(new java.util.Date(t));
    }

    /** Willekeurige naam van deze installatie (om toestellen uit elkaar te houden; zegt niets over wie het is). */
    public static String installId(Context c) {
        synchronized (LOCK) {
            SharedPreferences p = prefs(c);
            String id = p.getString("id", "");
            if (id.isEmpty()) { id = UUID.randomUUID().toString().substring(0, 8); p.edit().putString("id", id).apply(); }
            return id;
        }
    }

    // ---------- instellen ----------

    public static boolean validRepo(String r) {
        return r != null && REPO.matcher(r).matches() && !r.contains("..") && !r.substring(r.indexOf('/') + 1).matches("\\.+");
    }
    public static boolean validToken(String t) { return t != null && TOKEN.matcher(t).matches(); }

    /** {on, repo, token (alleen of hij er is), since, lastSent, lastResult} voor het instellingenscherm. */
    public static JSONObject state(Context c) {
        SharedPreferences p = prefs(c);
        try {
            return new JSONObject().put("on", p.getBoolean("on", true)).put("repo", p.getString("repo", ""))
                    .put("token", !p.getString("token", "").isEmpty()).put("since", p.getLong("since", 0))
                    .put("lastSent", p.getLong("lastSent", 0)).put("lastResult", p.getString("lastResult", ""));
        } catch (Exception e) { return new JSONObject(); }
    }

    public static void setOn(Context c, boolean on) {
        synchronized (LOCK) {
            SharedPreferences.Editor e = prefs(c).edit().putBoolean("on", on);
            if (!on) e.remove("tags").remove("crashes").remove("since").remove("pendingPath").remove("pendingBody"); // uit = ook de tellingen weg
            e.apply();
        }
    }

    /** Repository en sleutel; een lege sleutel laat de bestaande staan. "" bij succes, anders de reden. */
    public static String setDest(Context c, String repo, String token) {
        repo = repo == null ? "" : repo.trim();
        token = token == null ? "" : token.trim();
        // een andere of geen bestemming: Diagnose vanzelf sturen gaat uit (dat is voor één repository aangezet)
        if (repo.isEmpty() && token.isEmpty()) { prefs(c).edit().remove("repo").remove("token").remove("diagAuto").remove("diagAutoRepo").remove("bvAutoRepo").remove("bvPogingFout").apply(); return ""; }
        if (!validRepo(repo)) return "Vul de repository in als eigenaar/naam, bijv. renevanes/renes-tools-statistiek";
        if (!token.isEmpty() && !validToken(token)) return "Gebruik een fine-grained sleutel (begint met github_pat_) die alleen in deze repository mag schrijven";
        SharedPreferences.Editor e = prefs(c).edit().putString("repo", repo);
        if (!repo.equals(prefs(c).getString("repo", "")) || !token.isEmpty()) e.remove("diagAuto").remove("diagAutoRepo").remove("bvAutoRepo").remove("bvPogingFout");
        if (!token.isEmpty()) {
            try { e.putString("token", seal(token)); } catch (Exception x) { return "Versleuteld bewaren lukt niet"; }
        } else if (prefs(c).getString("token", "").isEmpty()) return "Vul ook de sleutel in";
        e.apply();
        return "";
    }

    // ---------- versturen ----------

    /** Vanuit het dagelijkse onderhoud (Care): elke dag, week of maand versturen (FoutInstellingen.elke), als het aan staat en
     *  is ingesteld; met "alleen via wifi" niet over mobiele data (dan de volgende dag opnieuw). */
    public static void daily(Context c) {
        SharedPreferences p = prefs(c);
        if (!p.getBoolean("on", true) || p.getString("repo", "").isEmpty() || p.getString("token", "").isEmpty()) return;
        if (!FoutInstellingen.statAanDeBeurt(p.getLong("lastSent", 0), System.currentTimeMillis(), FoutInstellingen.elke(c))) return;
        if (!FoutInstellingen.netOk(c)) return;
        send(c);
    }

    /** Verstuurt het rapport nu. "" bij succes, anders de reden (ook bewaard als lastResult). Niet op de hoofdthread.
     *  De tellingen gaan eerst over naar een "klaarstaand" rapport (onder het slot, kort); daarna wordt zonder slot
     *  verstuurd, zodat App.log nooit op het netwerk wacht. Lukt het niet, dan gaat dezelfde inhoud de volgende keer
     *  opnieuw onder dezelfde naam (een 422 = die staat er al: dan was het toch aangekomen). */
    public static String send(Context c) {
        if (!Kern.mag(c, "statistiek")) return Kern.nietHier(c);
        if (!SENDING.compareAndSet(false, true)) return "Er wordt al verstuurd";
        try {
            SharedPreferences p = prefs(c);
            if (!p.getBoolean("on", true)) return "Staat uit";
            String repo = p.getString("repo", ""), sealed = p.getString("token", "");
            if (!validRepo(repo) || sealed.isEmpty()) return "Stel eerst de repository en de sleutel in";
            String result;
            try {
                String path, body;
                boolean retry;
                boolean beperkt = Kern.omgeving() != null && Kern.omgeving().accuBeperkt(c); // Android-diensten buiten het slot
                String id = installId(c);
                synchronized (LOCK) { // kort: alleen voorkeuren lezen en schrijven (het slot is herintreedbaar)
                    path = p.getString("pendingPath", "");
                    body = p.getString("pendingBody", "");
                    retry = !path.isEmpty() && !body.isEmpty();
                    if (!retry) {
                        long now = System.currentTimeMillis();
                        path = path(now, id);
                        body = report(c, beperkt, id).toString(2);
                        // wat na dit moment geteld wordt, hoort bij het volgende rapport
                        p.edit().putString("pendingPath", path).putString("pendingBody", body)
                                .remove("tags").remove("crashes").putLong("since", now).commit();
                    }
                }
                int code = put(repo, open(sealed), path, body, "Statistiek " + path.substring(path.lastIndexOf('/') + 1));
                if (delivered(code, retry)) {
                    synchronized (LOCK) {
                        p.edit().remove("pendingPath").remove("pendingBody").putLong("lastSent", System.currentTimeMillis()).apply();
                    }
                    result = "";
                } else result = code == 401 || code == 403 ? "De sleutel werkt niet (meer), of mag niet in deze repository schrijven"
                        : code == 404 ? "Repository niet gevonden (of de sleutel mag er niet bij)" : Taal.fill(Taal.T("Versturen lukte niet (HTTP {code})"), "code", code);
            } catch (Exception e) {
                result = "Versturen lukte niet (geen verbinding?)";
            }
            p.edit().putString("lastResult", result.isEmpty() ? "ok" : result).putLong("lastTry", System.currentTimeMillis()).apply();
            return result;
        } finally { SENDING.set(false); }
    }

    /**
     * Zet één tekstbestand in dezelfde privé repository: Diagnose (map diagnose/, als Rene dat stuk zelf verstuurt of vanzelf
     * sturen aanzette) en het opgeschoonde foutlogboek (map logboek/, Logboek: standaard aan, eigen schakelaar). Los van
     * de weekrapporten en van de schakelaar daarvan.
     * "" bij succes, anders de reden. Niet op de hoofdthread.
     */
    public static String zet(Context c, String path, String tekst, String bericht) {
        return zet(c, path, tekst, bericht, null, false);
    }

    /** Alleen een eigen bestand in een van de vaste mappen: nooit iets in statistiek/ of daarbuiten (geen .. of submap). */
    public static boolean padOk(String path) {
        return path != null && (path.matches("beveiligingscheck/[A-Za-z0-9T_-]{1,120}\\.json") || path.matches("(?:diagnose|logboek|verbinding|melding)/[A-Za-z0-9T_-]{1,120}\\.txt"));
    }

    public static String zet(Context c, String path, String tekst, String bericht, String verwachteRepo, boolean automatischScanrapport) {
        if (!padOk(path)) return "Versturen lukte niet";
        if (!Kern.mag(c, "statistiek")) return Kern.nietHier(c);
        boolean scan = path.startsWith("beveiligingscheck/");
        SharedPreferences p = prefs(c);
        String repo = p.getString("repo", ""), sealed = p.getString("token", "");
        if (!validRepo(repo) || sealed.isEmpty() || (verwachteRepo != null && !repo.equals(verwachteRepo)))
            return "Stel eerst de repository en de sleutel in";
        try {
            String token = open(sealed);
            // Diagnose bevat inhoud: alleen naar een repository waarvan GitHub zegt dat hij privé is
            String[] antwoord = lees(repo, token);
            int status = Integer.parseInt(antwoord[0]);
            if (status == 301) return "Repository hernoemd of verplaatst? Vul de nieuwe naam in";
            if (status != 200) return status == 401 || status == 403 ? "De sleutel werkt niet (meer), of mag niet in deze repository schrijven"
                    : status == 404 ? "Repository niet gevonden (of de sleutel mag er niet bij)" : Taal.fill(Taal.T("Versturen lukte niet (HTTP {code})"), "code", status);
            if (!prive(antwoord[1])) return "Alleen naar een privé repository: GitHub meldt deze niet als privé";
            if (scan && (!repo.equals(p.getString("repo", "")) || !sealed.equals(p.getString("token", ""))
                    || (automatischScanrapport && !repo.equals(p.getString("bvAutoRepo", ""))))) return Taal.T("De bestemming of je keuze is gewijzigd");
            int code = put(repo, token, path, tekst, bericht);
            if (scan && (code == 409 || code == 422) && zelfdeBestand(repo, token, path, tekst)) return "";
            return code == 200 || code == 201 ? "" : code == 401 || code == 403 ? "De sleutel werkt niet (meer), of mag niet in deze repository schrijven"
                    : code == 404 ? "Repository niet gevonden (of de sleutel mag er niet bij)" : Taal.fill(Taal.T("Versturen lukte niet (HTTP {code})"), "code", code);
        } catch (Exception e) { return "Versturen lukte niet (geen verbinding?)"; }
    }

    /**
     * Melden of voorstellen: een vraag aan de issues van dezelfde eigen privé repository (een issue maken, de stand lezen).
     * Alleen paden onder issues (vast patroon), alleen als GitHub de repository als privé meldt. Geeft {status, antwoord,
     * fout}: fout = "" of een vaste zin (zoals bij versturen). Niet op de hoofdthread.
     */
    public static String[] issues(Context c, String methode, String pad, String json) {
        if (!Kern.mag(c, "statistiek")) return new String[]{"0", null, Kern.nietHier(c)};
        if (pad == null || !pad.matches("issues(?:\\?[A-Za-z0-9=&_,.-]{0,200})?") || !("GET".equals(methode) || "POST".equals(methode)))
            return new String[]{"0", null, "Versturen lukte niet"};
        SharedPreferences p = prefs(c);
        String repo = p.getString("repo", ""), sealed = p.getString("token", "");
        if (!validRepo(repo) || sealed.isEmpty()) return new String[]{"0", null, "Stel eerst de repository en de sleutel in"};
        try {
            String token = open(sealed);
            String[] r = lees(repo, token);
            int status = Integer.parseInt(r[0]);
            if (status != 200) return new String[]{r[0], null, status == 401 || status == 403 ? "De sleutel werkt niet (meer), of mag niet in deze repository schrijven"
                    : "Repository niet gevonden (of de sleutel mag er niet bij)"};
            if (!prive(r[1])) return new String[]{"0", null, "Alleen naar een privé repository: GitHub meldt deze niet als privé"};
            return vraag(repo, token, methode, pad, json);
        } catch (Exception e) { return new String[]{"0", null, "Versturen lukte niet (geen verbinding?)"}; }
    }

    public static String repo(Context c) { return prefs(c).getString("repo", ""); }

    /** GET of POST naar https://api.github.com/repos/{repo}/{pad} (vaste host, begrensd tot 1 MB). */
    private static String[] vraag(String repo, String token, String methode, String pad, String json) throws Exception {
        URL u = new URL("https://api.github.com/repos/" + repo + "/" + pad);
        HttpURLConnection h = (HttpURLConnection) u.openConnection();
        try {
            h.setInstanceFollowRedirects(false);
            h.setConnectTimeout(15_000);
            h.setReadTimeout(30_000);
            h.setRequestMethod(methode);
            h.setRequestProperty("Authorization", "Bearer " + token);
            h.setRequestProperty("Accept", "application/vnd.github+json");
            h.setRequestProperty("X-GitHub-Api-Version", "2022-11-28");
            h.setRequestProperty("User-Agent", Updater.app().apkNaam + "/" + Updater.app().naam);
            if (json != null) {
                byte[] body = json.getBytes(StandardCharsets.UTF_8);
                h.setDoOutput(true);
                h.setRequestProperty("Content-Type", "application/json; charset=utf-8");
                h.setFixedLengthStreamingMode(body.length);
                try (OutputStream o = h.getOutputStream()) { o.write(body); }
            }
            int code = h.getResponseCode();
            if (code >= 400) {
                try (InputStream in = h.getErrorStream()) { drain(in); } catch (Exception ignored) { }
                return new String[]{String.valueOf(code), null, code == 401 || code == 403 ? "De sleutel mag geen issues maken in deze repository"
                        : code == 410 ? "Issues staan uit in deze repository" : Taal.fill(Taal.T("Versturen lukte niet (HTTP {code})"), "code", code)};
            }
            java.io.ByteArrayOutputStream out = new java.io.ByteArrayOutputStream();
            try (InputStream in = h.getInputStream()) {
                byte[] b = new byte[8192];
                int n;
                while (out.size() < 1_048_576 && (n = in.read(b)) > 0) out.write(b, 0, n);
            }
            return new String[]{String.valueOf(code), out.size() >= 1_048_576 ? null : new String(out.toByteArray(), StandardCharsets.UTF_8), ""};
        } finally { h.disconnect(); }
    }

    /**
     * Verbinding testen (knop bij de bestemming): bestaat de repository, meldt GitHub hem als privé, en mag de sleutel erin
     * schrijven? Schrijft daarvoor een klein bestand in verbinding/ met alleen de tijd en de versie (geen gegevens). "" = alles
     * in orde, anders de reden (dezelfde zinnen als bij versturen). Niet op de hoofdthread.
     */
    public static String test(Context c) {
        long nu = System.currentTimeMillis();
        String naam = path(nu, installId(c));
        naam = "verbinding/" + naam.substring(naam.lastIndexOf('/') + 1).replace(".json", "") + ".txt";
        String tekst = "Verbindingstest van " + Kern.naam() + " " + Updater.app().naam + " op " + iso(nu) + "\n";
        String r = zet(c, naam, tekst, "Verbinding getest");
        if (r.isEmpty()) Diagnose.noteer(c, nu, "verbinding", tekst.length());
        return r;
    }

    /** Bestandsnaam van een nieuw rapport: tot op de seconde, dus nooit dezelfde als een eerder rapport. */
    public static String path(long now, String id) {
        java.text.SimpleDateFormat f = new java.text.SimpleDateFormat("yyyy-MM-dd'T'HHmmss'Z'", Locale.US);
        f.setTimeZone(java.util.TimeZone.getTimeZone("UTC"));
        return "statistiek/" + f.format(new java.util.Date(now)) + "-" + id + ".json";
    }

    /** Is het rapport aangekomen? 422 ("bestaat al") telt alleen bij opnieuw versturen van hetzelfde klaarstaande
     *  rapport: dan was een eerdere poging wel aangekomen. Bij een eerste poging is 422 een gewone fout. */
    public static boolean delivered(int code, boolean retry) {
        return code == 200 || code == 201 || (retry && code == 422);
    }

    /** Wat er verstuurd wordt: eerst een klaarstaand rapport (vorige poging mislukt), anders de tellingen van nu. */
    public static String preview(Context c) throws Exception {
        String pending;
        synchronized (LOCK) { pending = prefs(c).getString("pendingBody", ""); }
        String now = report(c).toString(2);
        return pending.isEmpty() ? now : "Staat nog klaar (vorige poging lukte niet):\n" + pending + "\n\nDaarna, de tellingen van nu:\n" + now;
    }

    /** Zegt het antwoord van GET /repos/{repo} dat de repository privé is? Alles wat daar niet precies op wijst
     *  (geen antwoord, een fout, "private" ontbreekt of is geen true) telt als niet privé. */
    public static boolean prive(String json) {
        if (json == null || json.isEmpty()) return false;
        try { return Boolean.TRUE.equals(new JSONObject(json).opt("private")); } catch (Exception e) { return false; }
    }

    /** Na een onderbroken antwoord kan dezelfde upload al een bestand hebben gemaakt. Vergelijk de inhoud. */
    private static boolean zelfdeBestand(String repo, String token, String path, String tekst) throws Exception {
        String[] antwoord = githubLees(repo + "/contents/" + path, token);
        if (!"200".equals(antwoord[0]) || antwoord[1] == null) return false;
        String inhoud = new JSONObject(antwoord[1]).optString("content").replace("\n", "");
        return b64(tekst.getBytes(StandardCharsets.UTF_8)).equals(inhoud);
    }

    /** GET /repos/{repo} (vaste host, alleen https, begrensd): {status, inhoud}; inhoud null als het geen 200 is. */
    private static String[] lees(String repo, String token) throws Exception {
        return githubLees(repo, token);
    }

    private static String[] githubLees(String pad, String token) throws Exception {
        URL u = new URL("https://api.github.com/repos/" + pad);
        HttpURLConnection h = (HttpURLConnection) u.openConnection();
        try {
            h.setInstanceFollowRedirects(false);
            h.setConnectTimeout(15_000);
            h.setReadTimeout(30_000);
            h.setRequestProperty("Authorization", "Bearer " + token);
            h.setRequestProperty("Accept", "application/vnd.github+json");
            h.setRequestProperty("X-GitHub-Api-Version", "2022-11-28");
            h.setRequestProperty("User-Agent", Updater.app().apkNaam + "/" + Updater.app().naam);
            int code = h.getResponseCode();
            if (code != 200) return new String[]{String.valueOf(code), null};
            java.io.ByteArrayOutputStream out = new java.io.ByteArrayOutputStream();
            try (InputStream in = h.getInputStream()) {
                byte[] b = new byte[4096];
                int n;
                while (out.size() < 262_144 && (n = in.read(b)) > 0) out.write(b, 0, n);
            }
            return new String[]{"200", out.size() >= 262_144 ? null : new String(out.toByteArray(), StandardCharsets.UTF_8)};
        } finally { h.disconnect(); }
    }

    /** PUT naar de GitHub-API (vaste host, alleen https). Geeft de HTTP-status. */
    private static int put(String repo, String token, String path, String json, String bericht) throws Exception {
        URL u = new URL("https://api.github.com/repos/" + repo + "/contents/" + path);
        HttpURLConnection h = (HttpURLConnection) u.openConnection();
        try {
            h.setInstanceFollowRedirects(false);
            h.setConnectTimeout(15_000);
            h.setReadTimeout(30_000);
            h.setRequestMethod("PUT");
            h.setDoOutput(true);
            h.setRequestProperty("Authorization", "Bearer " + token);
            h.setRequestProperty("Accept", "application/vnd.github+json");
            h.setRequestProperty("X-GitHub-Api-Version", "2022-11-28");
            h.setRequestProperty("User-Agent", Updater.app().apkNaam + "/" + Updater.app().naam);
            h.setRequestProperty("Content-Type", "application/json; charset=utf-8");
            byte[] body = new JSONObject().put("message", bericht)
                    .put("content", b64(json.getBytes(StandardCharsets.UTF_8))).toString().getBytes(StandardCharsets.UTF_8);
            h.setFixedLengthStreamingMode(body.length);
            try (OutputStream o = h.getOutputStream()) { o.write(body); }
            int code = h.getResponseCode();
            try (InputStream in = code < 400 ? h.getInputStream() : h.getErrorStream()) { drain(in); } catch (Exception ignored) { }
            return code;
        } finally { h.disconnect(); }
    }

    /** Het antwoord leeglezen (dan kan de verbinding opnieuw gebruikt worden); de inhoud doet er niet toe. */
    private static void drain(InputStream in) throws Exception {
        if (in == null) return;
        byte[] b = new byte[4096];
        int n, total = 0;
        while (total < 65536 && (n = in.read(b)) > 0) total += n;
    }

    // ---------- de sleutel versleuteld (zoals Vpn) ----------

    private static String seal(String plain) throws Exception {
        javax.crypto.Cipher ci = javax.crypto.Cipher.getInstance("AES/GCM/NoPadding");
        ci.init(javax.crypto.Cipher.ENCRYPT_MODE, Kern.sleutel());
        return b64(ci.getIV()) + ":" + b64(ci.doFinal(plain.getBytes(StandardCharsets.UTF_8)));
    }

    private static String open(String sealed) throws Exception {
        String[] p = sealed.split(":");
        javax.crypto.Cipher ci = javax.crypto.Cipher.getInstance("AES/GCM/NoPadding");
        ci.init(javax.crypto.Cipher.DECRYPT_MODE, Kern.sleutel(), new javax.crypto.spec.GCMParameterSpec(128, unb64(p[0])));
        return new String(ci.doFinal(unb64(p[1])), StandardCharsets.UTF_8);
    }

    static String b64(byte[] b) { return android.util.Base64.encodeToString(b, android.util.Base64.NO_WRAP); }
    static byte[] unb64(String s) { return android.util.Base64.decode(s, android.util.Base64.NO_WRAP); }
}
