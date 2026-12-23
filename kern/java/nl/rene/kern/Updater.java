package nl.rene.kern;

import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageInstaller;
import android.os.Build;

import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;

/**
 * Automatische updates vanaf GitHub (de repository en map uit {@link AppGegevens}; Tools: renevanes/renes-tools, update/).
 *
 * - Alleen de gebruikersinterface veranderd (nativeLevel gelijk): de nieuwe
 *   index.html wordt stil gedownload en direct gebruikt.
 * - De app zelf veranderd (hoger nativeLevel): de nieuwe APK wordt gedownload
 *   en via de Android-pakketinstaller aangeboden.
 */
public final class Updater {

    public static final String PREFS = "update";

    private Updater() { }

    /**
     * Wat de kern van de app moet weten om bij te werken (Tools: Version en MainActivity, gezet in App.onCreate).
     * Zonder deze gegevens werkt de app zichzelf nooit bij: elke controle, download en installatie stopt met een fout.
     */
    public static final class AppGegevens {
        /** Versiecode, versienaam en niveau van de app die nu draait. */
        public final int code, nativeLevel;
        public final String naam;
        /**
         * GitHub-repository "eigenaar/naam", de vaste map met update.json (https, eindigt op /) en de naam van de APK in de
         * release "app" (Tools: Renes-Tools, dus Renes-Tools-&lt;code&gt;-&lt;sha&gt;.apk).
         */
        public final String repo, updateBase, apkNaam;
        /**
         * Het merk van de app (kleine letters, cijfers en -; Tools: renes-tools). De handtekening van de updatelijst begint
         * met "&lt;merk&gt;-web2", en de interface en het startscherm moeten "&lt;MERK&gt;-UI" en "&lt;MERK&gt;-START" bevatten.
         */
        public final String merk;
        /** Het scherm dat de uitkomst van een installatie krijgt (met installActie en een token); null = geen installatie. */
        public final Class<? extends android.app.Activity> installScherm;
        public final String installActie;
        public final Token token;
        /** Het geheim van deze installatie dat het installatiescherm controleert. */
        public interface Token { String van(Context c); }

        public AppGegevens(int code, String naam, int nativeLevel, String repo, String updateBase, String apkNaam,
                           String merk, Class<? extends android.app.Activity> installScherm, String installActie, Token token) {
            if (code <= 0 || nativeLevel < 0 || naam == null) throw new IllegalArgumentException("versie");
            if (repo == null || !repo.matches("[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+") || repo.contains("..")) throw new IllegalArgumentException("repo");
            if (updateBase == null || !updateBase.startsWith("https://") || !updateBase.endsWith("/")) throw new IllegalArgumentException("updateBase");
            if (apkNaam == null || !apkNaam.matches("[A-Za-z0-9_-]{1,40}")) throw new IllegalArgumentException("apkNaam");
            if (merk == null || !merk.matches("[a-z0-9][a-z0-9-]{0,39}")) throw new IllegalArgumentException("merk");
            this.code = code; this.naam = naam; this.nativeLevel = nativeLevel; this.repo = repo; this.updateBase = updateBase;
            this.apkNaam = apkNaam; this.merk = merk;
            this.installScherm = installScherm; this.installActie = installActie; this.token = token;
        }
    }
    private static volatile AppGegevens gegevens;

    /** De app geeft bij het starten haar gegevens (vóór iets anders de Updater gebruikt). */
    public static void app(AppGegevens g) { gegevens = g; }

    /** De gegevens van de app; zonder: een fout, zodat er nooit iets bijgewerkt wordt met verkeerde gegevens. */
    public static AppGegevens app() {
        AppGegevens g = gegevens;
        if (g == null) throw new IllegalStateException("Updater: de app gaf geen gegevens");
        return g;
    }

    /** De Play-versie (eigen pakketnaam, zie docs/play-store.md) krijgt updates via Google Play, nooit via GitHub. */
    public static boolean viaPlay(Context c) { return isPlayPackage(c.getPackageName()); }
    public static boolean isPlayPackage(String pkg) { return pkg != null && pkg.endsWith(".play"); }

    public static SharedPreferences prefs(Context c) { return c.getSharedPreferences(PREFS, Context.MODE_PRIVATE); }

    /** Voortgang voor het scherm: fase (download, controle, klaarzetten), bytes binnen en totaal (0 = onbekend). */
    public interface Progress { void step(String phase, long done, long total); }

    public static final Progress NONE = (ph, d, t) -> { };

    /** Er wordt al een nieuwe app gedownload (niet twee keer tegelijk). */
    public static final java.util.concurrent.atomic.AtomicBoolean APK_BUSY = new java.util.concurrent.atomic.AtomicBoolean();
    public static final java.util.concurrent.atomic.AtomicBoolean CHECK_BUSY = new java.util.concurrent.atomic.AtomicBoolean();
    private static WebUpdateStore webStore;

    private static synchronized WebUpdateStore store(Context c) {
        File root = new File(c.getFilesDir(), "web");
        if (webStore == null || !webStore.root.equals(root)) webStore = new WebUpdateStore(root);
        return webStore;
    }

    private static WebUpdateStore.Snapshot snapshot(Context c) {
        WebUpdateStore.Snapshot s = store(c).current(WebStart.afgekeurd(c)); // nooit een versie die niet wilde starten
        return s != null && s.code > app().code && s.nativeLevel <= app().nativeLevel ? s : null;
    }

    /** Hooguit eens per 200 ms een stap doorgeven (en altijd bij een nieuwe fase of als het klaar is). Zuiver (getest). */
    public static final class Throttle implements Progress {
        private final Progress out; private final long gapMs;
        private String phase = ""; private long last = Long.MIN_VALUE / 2;
        private final java.util.function.LongSupplier clock;
        public Throttle(Progress out, long gapMs, java.util.function.LongSupplier clock) { this.out = out; this.gapMs = gapMs; this.clock = clock; }
        @Override public void step(String ph, long done, long total) {
            long now = clock.getAsLong();
            boolean end = total > 0 && done >= total;
            if (!ph.equals(phase) || end || now - last >= gapMs) { phase = ph; last = now; out.step(ph, done, total); }
        }
    }

    /** Versie van de interface die nu gebruikt wordt (gebundeld of gedownload). */
    public static int webCode(Context c) {
        if (gegevens == null) return 0; // zonder gegevens: de meegeleverde interface
        WebUpdateStore.Snapshot s = snapshot(c);
        if (s != null) return s.code;
        int stored = prefs(c).getInt("webCode", 0);
        return (stored > app().code && !WebStart.afgekeurd(c).contains(stored) && webFile(c).exists()) ? stored : app().code;
    }

    public static String webName(Context c) {
        if (gegevens == null) return "";
        WebUpdateStore.Snapshot s = snapshot(c);
        if (s != null) return s.name;
        String n = webCode(c) > app().code ? prefs(c).getString("webName", app().naam) : app().naam;
        return validName(n) ? n : app().naam;
    }

    // Oude opslag blijft leesbaar tijdens de overstap; nieuwe updates gebruiken uitsluitend versiemappen.
    public static File webFile(Context c) { return new File(new File(c.getFilesDir(), "web"), "index.html"); }
    public static File startFile(Context c) { return new File(new File(c.getFilesDir(), "web"), "start.html"); }

    /** Bijgewerkt startscherm uit een stille update, of null (dan die uit de app). */
    public static String downloadedStart(Context c) {
        if (gegevens == null) return null;
        WebUpdateStore.Snapshot s = snapshot(c);
        for (int attempt = 0; s != null && attempt < 2; attempt++) {
            try { return s.readStart(); }
            catch (Exception e) { store(c).refresh(); s = snapshot(c); }
        }
        if (webCode(c) <= app().code || !startFile(c).isFile()) return null;
        try { return new String(readAll(new java.io.FileInputStream(startFile(c))), StandardCharsets.UTF_8); }
        catch (Exception e) { return null; }
    }

    /** Een gedownloade interface met de versiecode die er echt bij hoort (uit dezelfde versiemap). */
    public static final class Web {
        public final String html; public final int code;
        Web(String html, int code) { this.html = html; this.code = code; }
    }

    /** De interface om te laden, of null voor de meegeleverde. */
    public static Web geladen(Context c) {
        if (gegevens == null) return null;
        WebUpdateStore.Snapshot s = snapshot(c);
        for (int attempt = 0; s != null && attempt < 2; attempt++) {
            try { return new Web(s.readHtml(), s.code); }
            catch (Exception e) { store(c).refresh(); s = snapshot(c); }
        }
        int code = webCode(c);
        if (code <= app().code) return null;
        try { return new Web(new String(readAll(new java.io.FileInputStream(webFile(c))), StandardCharsets.UTF_8), code); }
        catch (Exception e) { return null; }
    }

    /**
     * Adres van de update-map. Via de GitHub-API wordt eerst de nieuwste commit opgezocht,
     * zodat een nieuwe versie direct zichtbaar is (de gewone raw-link wordt tot 5 minuten
     * gecachet). Lukt dat niet, dan de gewone link.
     */
    public static String base() {
        AppGegevens g = app();
        // Alleen als de vaste map op de tak main van de eigen repository staat: dan dezelfde map bij de nieuwste commit.
        String tak = "https://raw.githubusercontent.com/" + g.repo + "/main/";
        if (!g.updateBase.startsWith(tak)) return g.updateBase;
        String map = g.updateBase.substring(tak.length());
        try {
            HttpURLConnection con = (HttpURLConnection) new URL(
                    "https://api.github.com/repos/" + g.repo + "/commits/main").openConnection();
            con.setConnectTimeout(10000);
            con.setReadTimeout(15000);
            con.setUseCaches(false);
            con.setRequestProperty("Accept", "application/vnd.github.sha");
            try {
                if (con.getResponseCode() == 200) {
                    String sha = new String(readAll(new Begrensd(con.getInputStream(), 1000)), StandardCharsets.UTF_8).trim();
                    if (sha.matches("[0-9a-f]{40}"))
                        return "https://raw.githubusercontent.com/" + g.repo + "/" + sha + "/" + map;
                }
            } finally { con.disconnect(); }
        } catch (Exception ignored) { }
        return app().updateBase;
    }

    public static JSONObject fetchManifest() throws Exception {
        String base = base();
        byte[] b = get(base + "update.json?t=" + System.currentTimeMillis(), NONE, "", MAX_MANIFEST);
        JSONObject m = new JSONObject(new String(b, StandardCharsets.UTF_8));
        m.put("_base", base);
        return m;
    }

    /**
     * Controleert op updates. Resultaat (JSON):
     * state = uptodate | web (interface bijgewerkt, herladen) | apk (nieuwe app beschikbaar) | error
     */
    /** Met voortgang (p) van het downloaden van een nieuwe interface. */
    public static JSONObject check(Context c, Progress p) { return check(c, p, false); }

    /** handmatig: Rene tikte zelf op Controleren op updates (dan krijgt een afgekeurde nieuwste interface nog een kans). */
    public static JSONObject check(Context c, Progress p, boolean handmatig) {
        JSONObject r = new JSONObject();
        if (viaPlay(c)) {
            try { r.put("state", "play"); } catch (Exception ignored) { }
            return r;
        }
        if (!CHECK_BUSY.compareAndSet(false, true)) {
            try { r.put("state", "busy"); } catch (Exception ignored) { }
            return r;
        }
        try {
            klaarOpruimen(c); // een bewaarde download van een app die intussen geïnstalleerd is
            JSONObject m = fetchManifest();
            // Tijdstip altijd bewaren (anders bij elke start opnieuw); de lijst zelf alleen als hij ondertekend is,
            // want daaruit komt ook "Wat is er nieuw".
            prefs(c).edit().putLong("lastCheck", System.currentTimeMillis()).apply();
            if (!signatureOk(c, m)) throw new Exception("De updatelijst is niet goed ondertekend");
            prefs(c).edit().putString("manifest", m.toString()).apply();
            klaarBijLijst(c, m); // een download die niet meer de nieuwste is: weg
            int code = m.getInt("versionCode");
            String name = m.getString("versionName");
            int nativeLevel = m.optInt("nativeLevel", app().nativeLevel);
            final int nu = webCode(c); // vóór opnieuwProberen: anders telt een eerder afgekeurde download die nog bewaard is als de nieuwste
            r.put("versionName", name);
            r.put("versionCode", code);
            if (nativeLevel > app().nativeLevel) {
                r.put("state", "apk");
                // Al gedownload (dezelfde app): Installeren hoeft alleen nog te installeren
                JSONObject k = klaar(c);
                if (k != null && k.optString("sha256").equalsIgnoreCase(m.optString("apkSha256"))) r.put("klaar", true);
            } else if (code > nu && WebStart.afgekeurd(c).contains(code) && !(handmatig && WebStart.opnieuwProberen(c, code))) { // een versie die hier niet wilde starten niet vanzelf opnieuw ophalen; met de hand nog een kans
                r.put("state", "uptodate"); r.put("overgeslagen", true);
            } else if (code > nu) { // ook na opnieuwProberen: opnieuw downloaden en controleren
                applyWeb(c, m, p);
                r.put("state", "web");
            } else {
                r.put("state", "uptodate");
            }
        } catch (Exception e) {
            try { r.put("state", "error"); r.put("error", String.valueOf(e.getMessage())); } catch (Exception ignored) { }
        } finally { CHECK_BUSY.set(false); }
        return r;
    }

    /**
     * Interface-updates moeten ondertekend zijn met dezelfde sleutel als de app zelf (zie build.sh).
     * Het controlegetal alleen is niet genoeg: dat komt van dezelfde server als het bestand.
     */
    public static boolean signatureOk(Context c, JSONObject m) {
        try {
            // Alleen de v2-handtekening: die dekt ook nativeLevel en de APK (anders kan een oude handtekening hergebruikt worden)
            String sig = m.optString("webSig2", "");
            if (sig.isEmpty()) return false;
            String msg = sigMessage2(app().merk, m.getInt("versionCode"), m.getInt("nativeLevel"), m.optString("webSha256", ""), m.optString("startSha256", ""), m.optString("apkSha256", ""));
            byte[] s = android.util.Base64.decode(sig, android.util.Base64.DEFAULT);
            for (java.security.cert.X509Certificate cert : ownCerts(c)) {
                java.security.Signature v = java.security.Signature.getInstance("SHA256withRSA");
                v.initVerify(cert.getPublicKey());
                v.update(msg.getBytes(StandardCharsets.UTF_8));
                if (v.verify(s)) return true;
            }
        } catch (Exception ignored) { }
        return false;
    }

    /** Wat er ondertekend wordt (moet precies gelijk zijn aan build.sh). */
    public static String sigMessage2(String merk, int code, int nativeLevel, String webSha, String startSha, String apkSha) {
        java.util.Locale r = java.util.Locale.ROOT;
        return merk + "-web2\n" + code + "\n" + nativeLevel + "\n" + webSha.toLowerCase(r) + "\n" + startSha.toLowerCase(r) + "\n" + apkSha.toLowerCase(r) + "\n";
    }

    @SuppressWarnings("deprecation")
    private static java.util.List<java.security.cert.X509Certificate> ownCerts(Context c) throws Exception {
        java.util.List<java.security.cert.X509Certificate> out = new java.util.ArrayList<>();
        android.content.pm.Signature[] sigs;
        if (Build.VERSION.SDK_INT >= 28) {
            android.content.pm.PackageInfo pi = c.getPackageManager().getPackageInfo(c.getPackageName(), android.content.pm.PackageManager.GET_SIGNING_CERTIFICATES);
            sigs = pi.signingInfo == null ? null : pi.signingInfo.getApkContentsSigners();
        } else {
            sigs = c.getPackageManager().getPackageInfo(c.getPackageName(), android.content.pm.PackageManager.GET_SIGNATURES).signatures;
        }
        if (sigs == null) return out;
        java.security.cert.CertificateFactory cf = java.security.cert.CertificateFactory.getInstance("X.509");
        for (android.content.pm.Signature s : sigs)
            out.add((java.security.cert.X509Certificate) cf.generateCertificate(new java.io.ByteArrayInputStream(s.toByteArray())));
        return out;
    }

    /** Versienaam valt niet onder de handtekening en komt in het startscherm: alleen cijfers en punten. */
    public static boolean validName(String n) { return n != null && n.matches("\\d{1,4}(\\.\\d{1,4}){0,3}"); }

    private static void applyWeb(Context c, JSONObject m, Progress p) throws Exception {
        if (!signatureOk(c, m)) throw new Exception("Handtekening van de interface-update klopt niet; niet geïnstalleerd");
        if (!validName(m.optString("versionName"))) throw new Exception("Onverwachte versienaam; niet geïnstalleerd");
        p.step("download", 0, 0);
        byte[] html = get(m.optString("_base", app().updateBase) + m.optString("web", "index.html") + "?v=" + m.getInt("versionCode"), p, "download", MAX_WEB);
        String sha = m.optString("webSha256", "");
        if (sha.isEmpty() || !sha.equalsIgnoreCase(sha256(html))) throw new Exception("Controlegetal interface klopt niet");
        String s = new String(html, StandardCharsets.UTF_8);
        if (!s.contains(app().merk.toUpperCase(java.util.Locale.ROOT) + "-UI")) throw new Exception("Onverwacht bestand");
        // Eerst alles downloaden en controleren; pas daarna beide bestanden tegelijk vervangen (nooit een half bijgewerkte versie).
        byte[] st = null;
        if (!m.optString("start").isEmpty()) {
            st = get(m.optString("_base", app().updateBase) + m.optString("start") + "?v=" + m.getInt("versionCode"), p, "download2", MAX_WEB);
            String ss = m.optString("startSha256", "");
            if (ss.isEmpty() || !ss.equalsIgnoreCase(sha256(st))) throw new Exception("Controlegetal startscherm klopt niet");
            if (!new String(st, StandardCharsets.UTF_8).contains(app().merk.toUpperCase(java.util.Locale.ROOT) + "-START")) throw new Exception("Onverwacht bestand");
        }
        p.step("save", 0, 0);
        WebUpdateStore versions = store(c);
        WebUpdateStore.Snapshot next = versions.stage(m.getInt("versionCode"), m.getString("versionName"),
                m.getInt("nativeLevel"), html, st);
        versions.activate(next, WebStart.geenHerstel(WebStart.afgekeurd(c), next.code));
    }

    // ---------- de nieuwe app: downloaden, bewaren, installeren ----------

    /**
     * De gedownloade en gecontroleerde nieuwe app blijft hier staan tot hij geïnstalleerd is. Breekt Rene de
     * installatie af (of tikt hij per ongeluk Annuleren), dan hoeft hij niet opnieuw te downloaden: Installeren gebruikt
     * dit bestand. Alleen in de eigen map van de app (geen andere app kan erbij), en in de map die Android nooit
     * meeneemt in een backup of bij overzetten naar een andere telefoon (getNoBackupFilesDir); onze eigen backups kijken
     * alleen in getFilesDir(). Zo komt een klaargezette app altijd van een download op deze telefoon.
     */
    public static final String KLAAR_DIR = "update-apk";
    public static File klaarDir(Context c) { return new File(c.getNoBackupFilesDir(), KLAAR_DIR); }
    public static File klaarApk(Context c) { return new File(klaarDir(c), "update.apk"); }
    public static File klaarMeta(Context c) { return new File(klaarDir(c), "update.json"); }

    /**
     * Wat er klaarstaat (versionCode, versionName, nativeLevel, sha256, size), of null: geen bestand, onleesbaar, of
     * niet nieuwer dan deze app (dan al geïnstalleerd). Controleert het controlegetal niet (dat gebeurt bij installeren).
     */
    public static JSONObject klaar(Context c) {
        try {
            File a = klaarApk(c), m = klaarMeta(c);
            if (!a.isFile() || !m.isFile() || m.length() > 10_000) return null;
            JSONObject o = new JSONObject(new String(readAll(new java.io.FileInputStream(m)), StandardCharsets.UTF_8));
            return klaarGeldig(o, a.length(), app().nativeLevel) ? o.put("size", a.length()) : null;
        } catch (Exception e) { return null; }
    }

    /** Hoort de beschrijving bij een nieuwere app dan deze en klopt de grootte? Zuiver (getest in UpdaterKlaarTest). */
    public static boolean klaarGeldig(JSONObject o, long size, int nativeLevel) {
        return o != null && o.optString("sha256").matches("[0-9a-f]{64}") && o.optInt("nativeLevel") > nativeLevel
                && validName(o.optString("versionName")) && o.optInt("versionCode") > 0 && size > 0 && size <= MAX_APK && size == o.optLong("bytes", -1);
    }

    /** Weg met wat er klaarstaat (na installeren, of als er een nieuwere versie is), ook met halve downloads. */
    public static void klaarWeg(Context c) {
        bewaardWeg(c);
        delenWeg(klaarDir(c), null);
    }

    /** Alleen de hele, bewaarde download weg; een halve download blijft staan. */
    private static void bewaardWeg(Context c) {
        klaarMeta(c).delete(); // eerst de beschrijving: zonder beschrijving telt het bestand niet meer
        klaarApk(c).delete();
        new File(klaarMeta(c).getPath() + ".tmp").delete();
    }

    /**
     * Een onderbroken download van de nieuwe app blijft staan, zodat hij de volgende keer verdergaat waar hij was. De
     * naam noemt het controlegetal uit de ondertekende lijst en waar hij vandaan komt (de release of de map update/):
     * zo wordt een half bestand van een andere versie of een ander adres nooit aangevuld. Zuiver (getest).
     */
    public static File deel(File dir, String sha, String adres) {
        return new File(dir, sha.toLowerCase(java.util.Locale.ROOT) + (apkUrlOk(adres) ? "-release" : "-map") + DEEL);
    }
    private static final String DEEL = ".part";

    /** Halve downloads weg, behalve die van de app met dit controlegetal (null = allemaal). */
    public static void delenWeg(File dir, String sha) {
        File[] fs = dir.listFiles();
        if (fs == null) return;
        String houd = sha == null ? null : sha.toLowerCase(java.util.Locale.ROOT) + "-";
        for (File f : fs) if (f.getName().endsWith(DEEL) && (houd == null || !f.getName().startsWith(houd))) f.delete();
    }

    /**
     * Bij een controle: is de bewaarde app intussen geïnstalleerd (of onbruikbaar), dan weg. Niet tijdens een download.
     * Een halve download blijft: of die nog nodig is, weet pas de ondertekende lijst ({@link #klaarBijLijst}).
     */
    public static void klaarOpruimen(Context c) {
        try {
            if (APK_BUSY.get() || !klaarDir(c).isDirectory()) return;
            if (klaar(c) == null) bewaardWeg(c);
        } catch (Throwable ignored) { }
    }

    /**
     * Na een ondertekende updatelijst: staat er een download klaar die niet meer de nieuwste is (andere app, of deze app
     * is al zo nieuw), dan weg; anders blijft de balk "is gedownload" staan en blokkeert hij interface-updates. Een halve
     * download van een andere app dan de nieuwste gaat ook weg.
     */
    public static void klaarBijLijst(Context c, JSONObject m) {
        try {
            if (APK_BUSY.get()) return;
            boolean nieuwer = m.optInt("nativeLevel", 0) > app().nativeLevel;
            delenWeg(klaarDir(c), nieuwer ? m.optString("apkSha256") : null);
            JSONObject k = klaar(c);
            if (k == null) return;
            if (!nieuwer || !k.optString("sha256").equalsIgnoreCase(m.optString("apkSha256"))) klaarWeg(c);
        } catch (Throwable ignored) { }
    }

    /**
     * Downloadt de nieuwe APK (of gebruikt de al gedownloade) en start de installatie. Geeft null of een foutmelding
     * terug ("busy": al bezig).
     */
    public static String downloadAndInstall(Context c, Progress pr) { return haal(c, pr, true); }

    /**
     * Alleen downloaden en klaarzetten, niet installeren (Nieuwe app vanzelf downloaden): dezelfde controles als bij
     * Installeren (ondertekende updatelijst, controlegetal), daarna staat hij klaar en hoeft Installeren alleen nog te
     * installeren. Geeft null (klaar, ook als hij al klaarstond), "uptodate", "busy" of een foutmelding.
     */
    public static String downloadVanzelf(Context c, Progress pr) { return haal(c, pr, false); }

    private static String haal(Context c, Progress pr, boolean installeren) {
        if (viaPlay(c)) return "Updates komen via Google Play";
        if (!APK_BUSY.compareAndSet(false, true)) return "busy";
        try {
            pr.step("start", 0, 0);
            if (installeren && Build.VERSION.SDK_INT >= 26 && !c.getPackageManager().canRequestPackageInstalls()) {
                return "needs-permission";
            }
            JSONObject bewaard = klaar(c);
            JSONObject m;
            try { m = fetchManifest(); }
            catch (java.io.IOException offline) {
                // Geen verbinding (geen antwoord van de server), maar de nieuwe app staat al klaar: gewoon installeren.
                // Een fout antwoord (HTTP-fout, onleesbare lijst) telt niet: dan eerst een goede updatelijst.
                if (bewaard != null) return installeren ? installeer(c, bewaard, pr) : null;
                return GEEN_VERBINDING;
            }
            String sha = m.optString("apkSha256", "").toLowerCase(java.util.Locale.ROOT);
            if (!sha.matches("[0-9a-f]{64}") || !signatureOk(c, m)) return "De update is niet ondertekend; niet geïnstalleerd";
            if (m.optInt("nativeLevel", 0) <= app().nativeLevel) { klaarWeg(c); return "uptodate"; }
            // Al gedownload (dezelfde app als in de updatelijst): niet opnieuw
            if (bewaard != null && sha.equals(bewaard.optString("sha256"))) return installeren ? installeer(c, bewaard, pr) : null;
            bewaardWeg(c); // een oudere download: weg, de nieuwste ophalen
            delenWeg(klaarDir(c), sha); // een halve van een andere versie ook; die van deze versie gaat zo verder
            if (!validName(m.optString("versionName"))) return "Onverwachte versienaam; niet geïnstalleerd";
            File dir = klaarDir(c);
            if (!dir.isDirectory() && !dir.mkdirs()) return "Update mislukt: geen ruimte voor de download";
            java.util.List<String> adressen = apkAdressen(m);
            if (adressen.isEmpty()) return "De update noemt geen downloadadres; niet geïnstalleerd";
            // Vanzelf downloaden stopt als het onderweg niet meer mag (wifi weg en nu mobiele data, of uitgezet)
            java.util.function.BooleanSupplier stop = installeren ? () -> false : new VanzelfStop(c);
            File part;
            try { part = haalApk(adressen, dir, sha, pr, stop, MAX_APK, regel -> Kern.log(c, "UPDATE", regel)); }
            catch (Download.Offline | Download.Gestopt e) { return GEEN_VERBINDING; } // het halve bestand blijft staan
            catch (Download.GeenRuimte e) { delenWeg(dir, null); return Taal.T("Update mislukt: geen ruimte voor de download"); }
            if (part == null) return "Controlegetal van de download klopt niet";
            JSONObject meta = new JSONObject().put("versionCode", m.getInt("versionCode")).put("versionName", m.getString("versionName"))
                    .put("nativeLevel", m.getInt("nativeLevel")).put("sha256", sha).put("bytes", part.length()).put("t", System.currentTimeMillis());
            // Eerst het bestand op zijn plek, als laatste de beschrijving: pas met beschrijving telt de download als klaar
            File metaTmp = new File(klaarMeta(c).getPath() + ".tmp");
            try (FileOutputStream o = new FileOutputStream(metaTmp)) { o.write(meta.toString().getBytes(StandardCharsets.UTF_8)); o.getFD().sync(); }
            if (!part.renameTo(klaarApk(c)) || !metaTmp.renameTo(klaarMeta(c))) { klaarWeg(c); return "Update mislukt: de download kon niet bewaard worden"; }
            JSONObject k = klaar(c);
            if (k == null) { klaarWeg(c); return "Update mislukt: de download kon niet bewaard worden"; }
            delenWeg(dir, null); // een halve van het andere adres is niet meer nodig
            return installeren ? installeer(c, k, pr) : null;
        } catch (Exception e) {
            return "Update mislukt: " + e.getMessage();
        } finally { APK_BUSY.set(false); }
    }

    /** Geen verbinding, of niet meer het goede netwerk: wat al binnen is blijft staan. */
    public static final String GEEN_VERBINDING = Taal.T("Geen verbinding; tik later weer op Installeren om verder te gaan");

    /** Een regel voor het logboek (vaste woorden). */
    interface Regel { void log(String tekst); }

    /**
     * De nieuwe app ophalen, met verdergaan waar hij gebleven was. Eerst de release op GitHub, dan (zolang de lijst die
     * noemt) de kopie in update/. Het controlegetal uit de ondertekende lijst beslist, over het hele bestand; een
     * download die niet klopt telt niet en gaat weg, ook van de release. Klopt een aangevulde download niet (het oude
     * stuk was beschadigd), dan één keer helemaal opnieuw. Geeft het gecontroleerde bestand, of null: controlegetal klopt niet.
     */
    static File haalApk(java.util.List<String> adressen, File dir, String sha, Progress pr, java.util.function.BooleanSupplier stop, long max, Regel log) throws Exception {
        Exception fout = null;
        boolean somMis = false;
        String reden = "";
        for (int i = 0; i < adressen.size(); i++) {
            if (i > 0) log.log("nieuwe app: eerste adres lukte niet (" + reden + "), reserve in update/ geprobeerd");
            File deel = deel(dir, sha, adressen.get(i));
            try {
                for (int keer = 0; keer < 2; keer++) {
                    long stond = deel.length();
                    if (stond > 0) log.log("nieuwe app: downloaden gaat verder vanaf " + stond / 1_000_000 + " MB");
                    Download.haal(adressen.get(i), deel, 0, max, new NaarScherm(pr), stop);
                    pr.step("check", 0, 0);
                    if (sha.equalsIgnoreCase(Download.sha256(deel))) return deel;
                    deel.delete();
                    reden = "controlegetal";
                    if (stond == 0) { somMis = true; break; } // helemaal opnieuw gehaald en nog niet goed
                }
            } catch (Download.Gestopt | Download.GeenRuimte e) {
                throw e;
            } catch (Exception e) {
                if (!(fout instanceof Download.Offline)) fout = e; // geen verbinding gaat voor: dat stuk staat er nog
                reden = downloadReden(e);
                if (e instanceof Download.Fataal && ((Download.Fataal) e).http == 0) deel.delete(); // te groot of een vreemd adres
            }
        }
        log.log("nieuwe app: ophalen mislukt (" + reden + ")");
        if (somMis) return null;
        throw fout != null ? fout : new Exception("download mislukt");
    }

    /** Voortgang van {@link Download} naar het scherm; "wacht" = de verbinding is even weg, hij gaat zo verder. */
    private static final class NaarScherm implements Download.Stap {
        private final Progress uit;
        NaarScherm(Progress uit) { this.uit = uit; }
        @Override public void stap(long klaar, long totaal) { uit.step("download", klaar, totaal); }
        @Override public void wacht(long klaar, long totaal) { uit.step("wacht", klaar, totaal); }
    }

    /**
     * Mag vanzelf downloaden onderweg nog? Hooguit eens per 2 seconden gekeken, zonder netwerk elke keer: komt er dan
     * mobiele data, dan begint er geen nieuwe poging meer.
     */
    private static final class VanzelfStop implements java.util.function.BooleanSupplier {
        private final Context c;
        private long keek = Long.MIN_VALUE / 2;
        private boolean stop, net;
        VanzelfStop(Context c) { this.c = c; }
        @Override public boolean getAsBoolean() {
            long nu = android.os.SystemClock.elapsedRealtime();
            if (!stop && (!net || nu - keek >= 2000)) {
                keek = nu;
                net = heeftNet(c);
                stop = moetStoppen(net, magVanzelf(vanzelf(c), vanzelfWifi(c), betaaldNet(c), viaPlay(c)));
            }
            return stop;
        }
    }

    /**
     * Even helemaal geen netwerk is geen reden om te stoppen (dan wacht de download zelf even), een netwerk dat niet mag
     * (mobiele data, of vanzelf downloaden uitgezet) wel. Zuiver (getest in UpdaterHervatTest).
     */
    static boolean moetStoppen(boolean heeftNet, boolean mag) { return heeftNet && !mag; }

    // ---------- nieuwe app vanzelf downloaden (wens van Rene, 26-11-2026) ----------

    /** Eigen instellingen (gaan mee in backups; "update" zelf is toestand van deze installatie). */
    public static final String KEUZE = "update_keuze";
    public static SharedPreferences keuze(Context c) { return c.getSharedPreferences(KEUZE, Context.MODE_PRIVATE); }
    /** Standaard aan: een nieuwe app vanzelf downloaden, installeren doet Rene zelf. */
    public static boolean vanzelf(Context c) { return keuze(c).getBoolean("vanzelf", true); }
    /** Standaard alleen via wifi (de app is tientallen MB's). */
    public static boolean vanzelfWifi(Context c) { return keuze(c).getBoolean("wifi", true); }
    public static void vanzelfZet(Context c, boolean aan, boolean wifi) { keuze(c).edit().putBoolean("vanzelf", aan).putBoolean("wifi", wifi).apply(); }

    /** Mag er nu vanzelf gedownload worden? Zuiver (getest in UpdaterVanzelfTest). */
    public static boolean magVanzelf(boolean aan, boolean alleenWifi, boolean betaaldNet, boolean play) {
        return aan && !play && (!alleenWifi || !betaaldNet);
    }
    public static boolean magVanzelf(Context c) { return magVanzelf(vanzelf(c), vanzelfWifi(c), betaaldNet(c), viaPlay(c)) && heeftNet(c); }

    /** Is er nu een netwerk? Zonder netwerk niet proberen (de dagelijkse taak wacht niet op internet). */
    @SuppressWarnings("deprecation")
    public static boolean heeftNet(Context c) {
        try {
            android.net.ConnectivityManager cm = (android.net.ConnectivityManager) c.getSystemService(Context.CONNECTIVITY_SERVICE);
            android.net.NetworkInfo n = cm == null ? null : cm.getActiveNetworkInfo();
            return n != null && n.isConnected();
        } catch (Throwable t) { return false; }
    }

    /**
     * Kost dit netwerk mogelijk geld (mobiele data)? Onbekend telt als ja. Alleen een verbonden wifi- of kabelnetwerk
     * zonder datalimiet telt als gratis: een VPN (ook de eigen, die zich als onbeperkt meldt) telt niet mee, zodat
     * "Alleen via wifi" niet over mobiele data loopt als de VPN aan staat.
     */
    @SuppressWarnings("deprecation")
    public static boolean betaaldNet(Context c) {
        try {
            android.net.ConnectivityManager cm = (android.net.ConnectivityManager) c.getSystemService(Context.CONNECTIVITY_SERVICE);
            if (cm == null || cm.isActiveNetworkMetered()) return true;
            for (android.net.Network n : cm.getAllNetworks()) {
                android.net.NetworkCapabilities nc = cm.getNetworkCapabilities(n);
                android.net.NetworkInfo ni = cm.getNetworkInfo(n);
                if (nc == null || ni == null || !ni.isConnected()) continue;
                boolean vast = nc.hasTransport(android.net.NetworkCapabilities.TRANSPORT_WIFI) || nc.hasTransport(android.net.NetworkCapabilities.TRANSPORT_ETHERNET);
                if (vast && !nc.hasTransport(android.net.NetworkCapabilities.TRANSPORT_VPN)
                        && nc.hasCapability(android.net.NetworkCapabilities.NET_CAPABILITY_NOT_METERED)) return false;
            }
            return true;
        } catch (Throwable t) { return true; }
    }

    // ---------- stil installeren (keuze per app, standaard uit; Tools: nooit, Rene installeert zelf) ----------

    private static volatile boolean stilKan;
    /** Mag deze app een klaargezette update zonder tik installeren? Alleen de app zelf zet dit (Tools niet). */
    public static void stilToestaan(boolean ja) { stilKan = ja; }
    /** De keuze van de gebruiker (standaard uit; gaat mee in backups zoals de rest van {@link #KEUZE}). */
    public static boolean stil(Context c) { return keuze(c).getBoolean("stil", false); }
    public static void stilZet(Context c, boolean aan) { keuze(c).edit().putBoolean("stil", aan).apply(); }

    /**
     * Zuiver: mag een klaargezette update nu stil geïnstalleerd worden? Alleen als de app het toestaat én de gebruiker
     * het koos, vanaf Android 12 (daarvoor vraagt Android altijd), niet via Google Play, met het recht om te installeren,
     * en niet terwijl de app in beeld is (installeren sluit de app).
     */
    public static boolean magStil(boolean appKan, boolean keuze, int sdk, boolean play, boolean magInstalleren, boolean inBeeld) {
        return appKan && keuze && sdk >= 31 && !play && magInstalleren && !inBeeld;
    }

    /**
     * De klaargezette update stil installeren als het mag ({@link #magStil}); null als er niets te doen was of de
     * installatie gestart is, anders de reden. Dezelfde controle van het controlegetal als bij Installeren. De uitkomst
     * komt zoals altijd bij het installatiescherm van de app (vraagt Android toch iets, dan toont dat scherm het).
     */
    public static String installeerStil(Context c, boolean inBeeld, Progress pr) {
        boolean recht = Build.VERSION.SDK_INT < 26 || c.getPackageManager().canRequestPackageInstalls();
        if (!magStil(stilKan, stil(c), Build.VERSION.SDK_INT, viaPlay(c), recht, inBeeld)) return null;
        JSONObject k = klaar(c);
        if (k == null || k.optInt("nativeLevel", 0) <= app().nativeLevel) return null;
        if (!APK_BUSY.compareAndSet(false, true)) return "busy";
        try {
            String r = installeer(c, k, pr == null ? NONE : pr);
            Kern.log(c, "UPDATE", r == null ? "stil installeren gestart" : "stil installeren mislukt (" + vanzelfReden(r) + ")");
            return r;
        } catch (Throwable t) {
            Kern.log(c, "UPDATE", "stil installeren mislukt (" + t.getClass().getSimpleName() + ")");
            return "Update mislukt";
        } finally { APK_BUSY.set(false); }
    }

    /** Na een mislukte poging een tijd niet opnieuw vanzelf (Installeren met de hand kan altijd). */
    public static final long PAUZE_NA_FOUT_MS = 12L * 3600_000L;
    /** Viel alleen de verbinding weg, dan al veel eerder weer: hij gaat verder waar hij was. */
    public static final long PAUZE_NA_VERBINDING_MS = 20 * 60_000L;
    /** Zuiver: mag er weer geprobeerd worden? */
    public static boolean pauzeVoorbij(long misluktOp, long nu) { return pauzeVoorbij(misluktOp, nu, false); }
    /** Zuiver: mag er weer geprobeerd worden? verbinding = de vorige keer viel alleen de verbinding weg. */
    public static boolean pauzeVoorbij(long misluktOp, long nu, boolean verbinding) {
        return misluktOp <= 0 || nu < misluktOp || nu - misluktOp >= (verbinding ? PAUZE_NA_VERBINDING_MS : PAUZE_NA_FOUT_MS);
    }

    /** Een vaste reden voor het logboek (geen adressen of foutteksten van buiten). Zuiver. */
    public static String vanzelfReden(String probleem) {
        if (probleem == null) return "klaar";
        if (probleem.startsWith("Geen verbinding")) return "verbinding";
        if (probleem.contains("ondertekend")) return "handtekening";
        if (probleem.contains("Controlegetal") || probleem.contains("versienaam")) return "controle";
        if (probleem.contains("bewaard") || probleem.contains("ruimte")) return "opslaan";
        if (probleem.contains("geheugen")) return "geheugen";
        if (probleem.equals("bezig")) return "bezig";
        return "download";
    }

    /**
     * Vanzelf downloaden als het mag en er nog niets klaarstaat; null als er niets te doen was of het klaar is, "bezig"
     * als er al een download loopt (dan niets melden: die meldt zelf), anders de reden in vaste woorden. Voor de
     * dagelijkse taak (Care) en na een controle met de app open (Bijwerken).
     */
    public static String vanzelfNu(Context c, Progress pr) {
        if (!magVanzelf(c) || !pauzeVoorbij(prefs(c).getLong("vzMis", 0), System.currentTimeMillis(), prefs(c).getBoolean("vzVerbinding", false))) return null;
        String r;
        try { r = downloadVanzelf(c, pr); }
        catch (OutOfMemoryError e) { r = "Update mislukt: te weinig geheugen"; }
        catch (Throwable t) { r = "Update mislukt"; }
        if (r == null) {
            JSONObject k = klaar(c);
            prefs(c).edit().remove("vzMis").apply();
            if (k != null && prefs(c).getInt("vzGemeld", 0) != k.optInt("versionCode")) {
                prefs(c).edit().putInt("vzGemeld", k.optInt("versionCode")).apply();
                Kern.log(c, "UPDATE", "nieuwe app vanzelf gedownload: versie " + k.optString("versionName"));
            }
            return null;
        }
        if ("uptodate".equals(r)) return null;
        if ("busy".equals(r)) return "bezig";
        String reden = vanzelfReden(r);
        prefs(c).edit().putLong("vzMis", System.currentTimeMillis()).putBoolean("vzVerbinding", "verbinding".equals(reden)).apply();
        Kern.log(c, "UPDATE", "vanzelf downloaden mislukt (" + reden + ")");
        return reden;
    }

    /**
     * De bewaarde app installeren: het controlegetal wordt berekend over precies de bytes die naar de pakketinstaller
     * gaan; klopt het niet, dan wordt de installatie niet aangeboden (en de bewaarde download weggegooid).
     */
    private static String installeer(Context c, JSONObject k, Progress pr) throws Exception {
        File apk = klaarApk(c);
        pr.step("install", 0, 0);
        PackageInstaller pi = c.getPackageManager().getPackageInstaller();
        PackageInstaller.SessionParams p = new PackageInstaller.SessionParams(PackageInstaller.SessionParams.MODE_FULL_INSTALL);
        p.setAppPackageName(c.getPackageName());
        if (Build.VERSION.SDK_INT >= 31) p.setRequireUserAction(PackageInstaller.SessionParams.USER_ACTION_NOT_REQUIRED);
        int id = pi.createSession(p);
        try {
            try (PackageInstaller.Session s = pi.openSession(id)) {
                MessageDigest d = MessageDigest.getInstance("SHA-256");
                long n = 0;
                try (InputStream in = new java.io.FileInputStream(apk); OutputStream o = s.openWrite("base.apk", 0, apk.length())) {
                    byte[] buffer = new byte[1 << 16]; int count;
                    while ((count = in.read(buffer)) != -1) if (count > 0) { d.update(buffer, 0, count); o.write(buffer, 0, count); n += count; }
                    s.fsync(o);
                }
                if (n != k.optLong("bytes", -1) || !k.optString("sha256").equals(hex(d.digest()))) {
                    try { pi.abandonSession(id); } catch (Exception ignored) { }
                    klaarWeg(c);
                    return "De bewaarde download klopt niet meer; tik opnieuw op Installeren om hem opnieuw te downloaden";
                }
                AppGegevens g = app();
                if (g.installScherm == null || g.token == null) throw new IllegalStateException("Updater: geen installatiescherm");
                Intent back = new Intent(c, g.installScherm).setAction(g.installActie)
                        .putExtra("tok", g.token.van(c)).addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP);
                int fl = PendingIntent.FLAG_UPDATE_CURRENT | (Build.VERSION.SDK_INT >= 31 ? PendingIntent.FLAG_MUTABLE : 0);
                PendingIntent pend = PendingIntent.getActivity(c, 7, back, fl);
                s.commit(pend.getIntentSender());
            }
        } catch (Exception | Error e) { try { pi.abandonSession(id); } catch (Exception ignored) { } throw e; }
        pr.step("committed", 0, 0);
        return null;
    }

    public static String hex(byte[] h) {
        StringBuilder sb = new StringBuilder();
        for (byte x : h) sb.append(String.format(java.util.Locale.ROOT, "%02x", x));
        return sb.toString();
    }

    // ---------- hulpfuncties ----------

    /** Waarom een download mislukte, in vaste woorden voor het logboek (nooit een adres). Zuiver. */
    public static String downloadReden(Exception e) {
        if (e instanceof Download.Fataal && ((Download.Fataal) e).http > 0) return "HTTP " + ((Download.Fataal) e).http;
        if (e instanceof Download.Offline) { // met de oorzaak: de server (HTTP 503) of het soort fout, nooit de tekst zelf
            Throwable t = e.getCause();
            String m = t == null ? null : t.getMessage();
            return "geen verbinding" + (t == null ? "" : ", " + (m != null && m.matches("HTTP [0-9]{3}") ? m : t.getClass().getSimpleName()));
        }
        String m = e == null ? null : e.getMessage();
        if (m != null && m.matches("HTTP [0-9]{3}|Download te groot|Download onvolledig")) return m;
        return e == null ? "onbekend" : e.getClass().getSimpleName();
    }

    /** De release "app" van de eigen repository (Tools: https://github.com/renevanes/renes-tools/releases/download/app/). */
    public static String apkRelease() { return "https://github.com/" + app().repo + "/releases/download/app/"; }

    /** Alleen een bijlage van de eigen release, met versiecode en controlegetal in de naam (geen ander adres of pad). */
    public static boolean apkUrlOk(String u) {
        if (u == null) return false;
        AppGegevens g = app(); String rel = apkRelease();
        return u.startsWith(rel) && u.substring(rel.length()).matches(java.util.regex.Pattern.quote(g.apkNaam) + "-[0-9]{1,9}-[0-9a-f]{12}\\.apk");
    }

    /**
     * Waar de nieuwe app vandaan komt, in volgorde (zuiver, getest in UpdaterAdresTest): de release (apkUrl), daarna het
     * bestand in update/ naast de updatelijst (apk), zolang de lijst dat noemt. Een oudere lijst zonder apkUrl: alleen
     * update/ (met de oude standaardnaam). Het adres zit niet in de handtekening; het controlegetal wel.
     */
    public static java.util.List<String> apkAdressen(JSONObject m) {
        java.util.List<String> out = new java.util.ArrayList<>();
        String url = m.optString("apkUrl", "");
        if (apkUrlOk(url)) out.add(url);
        String naam = m.has("apkUrl") ? m.optString("apk", "") : m.optString("apk", app().apkNaam + ".apk");
        if (naam.matches("[A-Za-z0-9_-][A-Za-z0-9._-]{0,80}\\.apk"))
            out.add(m.optString("_base", app().updateBase) + naam + "?v=" + m.optInt("versionCode"));
        return out;
    }

    /** Hoe groot een download hooguit mag zijn (de updatelijst, de interface, de app). */
    public static final long MAX_MANIFEST = 2_000_000L, MAX_WEB = 30_000_000L, MAX_APK = 200_000_000L;

    /** Downloaden met voortgang (fase phase; totaal 0 als de server de grootte niet meegeeft), hooguit max bytes. */
    public static byte[] get(String url, Progress p, String phase, long max) throws Exception {
        HttpURLConnection con = (HttpURLConnection) new URL(url).openConnection();
        con.setConnectTimeout(15000);
        con.setReadTimeout(60000);
        con.setUseCaches(false);
        con.setRequestProperty("Cache-Control", "no-cache");
        try {
            int code = con.getResponseCode();
            if (code != 200) throw new Exception("HTTP " + code);
            long total = Math.max(0, con.getContentLengthLong());
            if (total > max) throw new Exception("Download te groot");
            try (InputStream i = con.getInputStream()) {
                ByteArrayOutputStream b = new ByteArrayOutputStream(total > 0 ? (int) total : 16384);
                byte[] buf = new byte[16384];
                int n;
                long done = 0;
                p.step(phase, 0, total);
                while ((n = i.read(buf)) > 0) {
                    done += n;
                    if (done > max) throw new Exception("Download te groot");
                    b.write(buf, 0, n);
                    p.step(phase, done, total);
                }
                if (total > 0 && done < total) throw new Exception("Download onvolledig");
                p.step(phase, done, Math.max(total, done));
                return b.toByteArray();
            }
        } finally {
            con.disconnect();
        }
    }

    public static byte[] readAll(InputStream in) throws Exception {
        try (InputStream i = in) {
            ByteArrayOutputStream b = new ByteArrayOutputStream();
            byte[] buf = new byte[16384];
            int n;
            while ((n = i.read(buf)) > 0) b.write(buf, 0, n);
            return b.toByteArray();
        }
    }

    public static String sha256(byte[] d) throws Exception {
        byte[] h = MessageDigest.getInstance("SHA-256").digest(d);
        StringBuilder sb = new StringBuilder();
        for (byte x : h) sb.append(String.format("%02x", x));
        return sb.toString();
    }

    /** Leest hooguit max bytes; meer = een fout. */
    static final class Begrensd extends java.io.FilterInputStream {
        private long over;
        Begrensd(InputStream in, long max) { super(in); over = max; }
        @Override public int read() throws java.io.IOException { if (over <= 0) throw new java.io.IOException("Te groot"); int r = super.read(); if (r >= 0) over--; return r; }
        @Override public int read(byte[] b, int off, int len) throws java.io.IOException {
            if (over <= 0) throw new java.io.IOException("Te groot");
            int r = super.read(b, off, (int) Math.min(len, over));
            if (r > 0) over -= r;
            return r;
        }
    }
}
