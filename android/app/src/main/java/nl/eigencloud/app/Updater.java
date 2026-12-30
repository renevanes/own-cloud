package nl.eigencloud.app;

import android.app.Notification;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageInfo;
import android.content.pm.PackageInstaller;
import android.content.pm.PackageManager;
import android.net.ConnectivityManager;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;

import java.io.File;
import java.io.FileInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.function.BooleanSupplier;

import nl.eigencloud.core.Bytes;
import nl.eigencloud.core.Http;
import nl.eigencloud.core.Json;
import nl.rene.kern.Download;

/**
 * Automatische updates, zonder Play Store. Elke build op main wordt door GitHub Actions als pakket op ghcr.io
 * gezet (openbaar te lezen, ook als de code privé is): een klein update.json en de APK. De app kijkt elk kwartier
 * ({@link UpdateRegel}), downloadt een nieuwere versie via wifi (na een onderbreking verder waar hij was, {@link AppDownload}),
 * controleert de SHA-256 en de ondertekening, en installeert hem zelf zodra je de app niet gebruikt. Vanaf Android 12 gebeurt dat stil
 * (na de eerste keer); daarvoor vraagt Android één tik. Meldingen zijn hier niet voor nodig: zonder staat het alleen in de app.
 */
final class Updater {
    private Updater() {}

    static final class Release {
        final long code;
        final String version, apkDigest;
        final long size;
        /** Van je eigen cloud in plaats van ghcr.io (als die niet bereikbaar of niet openbaar is). */
        CloudApi viaCloud;
        /** Rechtstreeks uit een GitHub-release (openbare repository). */
        String apkUrl;
        /** Wat er veranderde in deze versie en een paar ervoor (update.json), voor het scherm Wat is er nieuw. */
        List<Object> nieuws = new ArrayList<>();

        Release(long code, String version, String apkDigest, long size) {
            this.code = code;
            this.version = version;
            this.apkDigest = apkDigest;
            this.size = size;
        }
    }

    /** Tweede bron: de app zit ook in je server-image en is op te halen bij je eigen cloud (ingelogd). */
    static Release fromCloud(Context c) throws IOException {
        CloudApi api = CloudApi.fromApp(c);
        if (api == null) throw new IOException("niet ingelogd bij je cloud");
        Map<String, Object> j = Json.asMap(api.getJson("/app/update.json"));
        Number code = Json.num(j, "versionCode"), size = Json.num(j, "size");
        String sha = Json.str(j, "sha256");
        if (code == null || sha == null || !sha.matches("[0-9a-f]{64}")) throw new IOException("onvolledige update-informatie van je cloud");
        Release r = new Release(code.longValue(), Json.str(j, "version"), "sha256:" + sha, size == null ? -1 : size.longValue());
        r.viaCloud = api;
        r.nieuws = Json.listAt(j, "changelog");
        return r;
    }

    /** Nieuwste versie: uit de releases op GitHub, anders ghcr.io, anders je eigen cloud. De hoogste wint. */
    static Release newest(Context c) throws IOException {
        Release best = null;
        IOException firstErr = null;
        try {
            best = fromGitHub();
        } catch (IOException e) {
            firstErr = e;
        }
        try {
            Release other = newestRegistryOrCloud(c);
            if (best == null || other.code > best.code) best = other;
        } catch (IOException e) {
            if (best == null) throw new IOException((firstErr != null ? firstErr.getMessage() + "; " : "") + e.getMessage());
        }
        return best;
    }

    /** update.json van de nieuwste release (werkt zonder inloggen zodra de repository openbaar is). */
    static Release fromGitHub() throws IOException {
        String base = "https://github.com/" + BuildConfig.UPDATE_REPO + "/releases";
        byte[] info = getFollowing(base + "/latest/download/update.json", 64 * 1024);
        Map<String, Object> j = Json.parseObject(Bytes.utf8(info));
        Number code = Json.num(j, "versionCode"), size = Json.num(j, "size");
        String sha = Json.str(j, "sha256"), version = Json.str(j, "version");
        if (code == null || version == null || sha == null || !sha.matches("[0-9a-f]{64}")) throw new IOException("onvolledige update-informatie op GitHub");
        Release r = new Release(code.longValue(), version, "sha256:" + sha, size == null ? -1 : size.longValue());
        String apk = Json.str(j, "apk");
        if (apk == null || !apk.matches("[A-Za-z0-9._-]+\\.apk")) apk = "Eigen-Cloud-v" + version + ".apk";
        r.apkUrl = base + "/download/v" + version + "/" + apk;
        r.nieuws = Json.listAt(j, "changelog");
        return r;
    }

    /** Klein bestand ophalen en omleidingen volgen (alleen https). */
    private static byte[] getFollowing(String url, int max) throws IOException {
        try {
            return AppDownload.klein(url, null, null, null, max);
        } catch (AppDownload.NotFound e) {
            throw new IOException("Geen release gevonden op GitHub (is de repository openbaar?)");
        }
    }

    private static Release newestRegistryOrCloud(Context c) throws IOException {
        IOException first;
        try {
            Release g = latest();
            try {
                Release own = fromCloud(c);
                if (own.code > g.code) return own;
            } catch (IOException ignored) {
                // eigen cloud heeft (nog) geen app; ghcr is genoeg
            }
            return g;
        } catch (IOException e) {
            first = e;
        }
        try {
            return fromCloud(c);
        } catch (IOException e) {
            throw new IOException(first.getMessage() + " (ook je eigen cloud: " + e.getMessage() + ")");
        }
    }

    private static final String REGISTRY = "https://ghcr.io";

    // ───────── Ophalen van ghcr.io (OCI-registry, anoniem lezen) ─────────

    private static String token() throws IOException {
        Http.Response r = Http.request("GET", REGISTRY + "/token?service=ghcr.io&scope=repository:" + BuildConfig.UPDATE_IMAGE + ":pull", null, null, 15_000);
        if (!r.ok()) throw new IOException("Update-server weigert (" + r.status + "). Staat het pakket eigen-cloud-app op openbaar?");
        return Json.str(Json.parse(r.text()), "token");
    }

    /** Leest de nieuwste release (update.json in het pakket). */
    static Release latest() throws IOException {
        String tok = token();
        Http.Response m = Http.request("GET", REGISTRY + "/v2/" + BuildConfig.UPDATE_IMAGE + "/manifests/latest",
                Http.headers("authorization", "Bearer " + tok, "accept", "application/vnd.oci.image.manifest.v1+json"), null, 15_000);
        if (!m.ok()) throw new IOException("Geen update-informatie gevonden (" + m.status + ")");
        String infoDigest = null, apkDigest = null;
        long apkSize = -1;
        for (Object layer : Json.listAt(Json.parse(m.text()), "layers")) {
            String title = Json.str(layer, "annotations", "org.opencontainers.image.title");
            if ("update.json".equals(title)) infoDigest = Json.str(layer, "digest");
            if (title != null && title.endsWith(".apk")) { apkDigest = Json.str(layer, "digest"); Number s = Json.num(layer, "size"); apkSize = s == null ? -1 : s.longValue(); }
        }
        if (infoDigest == null || apkDigest == null) throw new IOException("Update-pakket is onvolledig");
        byte[] info = blob(tok, infoDigest, 64 * 1024);
        Map<String, Object> j = Json.parseObject(Bytes.utf8(info));
        Number code = Json.num(j, "versionCode");
        Release r = new Release(code == null ? 0 : code.longValue(), Json.str(j, "version"), apkDigest, apkSize);
        r.nieuws = Json.listAt(j, "changelog");
        return r;
    }

    private static String blobUrl(String digest) { return REGISTRY + "/v2/" + BuildConfig.UPDATE_IMAGE + "/blobs/" + digest; }

    /** Haalt een kleine blob op (volgt de omleiding naar de opslag van GitHub, zonder het token mee te sturen). */
    private static byte[] blob(String tok, String digest, int max) throws IOException {
        return AppDownload.klein(blobUrl(digest), "Bearer " + tok, REGISTRY, sha(digest), max);
    }

    /** De verwachte SHA-256 komt uit update.json of (bij ghcr.io) uit de naam van de blob ("sha256:…"). */
    private static String sha(String digest) { return digest.startsWith("sha256:") ? digest.substring(7) : digest; }

    private static AppDownload.Bron bron(Release r) throws IOException {
        if (r.viaCloud != null) return AppDownload.metToegang(r.viaCloud.base + "/app/eigen-cloud.apk", "Bearer " + r.viaCloud.token(), r.viaCloud.base);
        if (r.apkUrl != null) return AppDownload.openbaar(r.apkUrl);
        return AppDownload.metToegang(blobUrl(r.apkDigest), "Bearer " + token(), REGISTRY);
    }

    // ───────── Installeren ─────────

    /** Mag de app zelf updates installeren? (Instelling "Onbekende apps installeren" voor Eigen Cloud.) */
    static boolean canInstall(Context c) { return c.getPackageManager().canRequestPackageInstalls(); }

    static Intent installPermissionIntent(Context c) {
        return new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:" + c.getPackageName())).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
    }

    private static final long MAX_APK = 200L * 1024 * 1024;
    /** Na een onderbroken download mag vanzelf bijwerken al eerder opnieuw dan bij de gewone controle. */
    private static final long VERDER_NA = 20 * 60_000L;
    private static final AtomicBoolean BEZIG = new AtomicBoolean();

    /**
     * Downloadt, controleert en installeert {@code r}. Gooit een IOException met een Nederlandse uitleg. Een onderbroken
     * download blijft staan en gaat de volgende keer verder ({@link AppDownload}). Eén tegelijk: twee downloads zouden
     * in hetzelfde bestand schrijven.
     */
    static void install(Context c, Release r, BooleanSupplier stop) throws IOException {
        if (!BEZIG.compareAndSet(false, true)) throw new AppDownload.NietNu("De nieuwe versie wordt al opgehaald");
        try {
            Prefs.setStr(c, "update.mislukt", null);
            Prefs.setStr(c, "update.error", null);
            File dir = new File(c.getCacheDir(), "update");
            File apk;
            File deel = AppDownload.deel(dir, sha(r.apkDigest));
            toon(c, new UpdateStand(r.version, UpdateStand.OPHALEN, UpdateStand.procent(deel.length(), r.size)));
            try {
                apk = AppDownload.haal(bron(r), dir, sha(r.apkDigest), r.viaCloud == null && r.size > 0 ? r.size : MAX_APK, new Download.Stap() {
                    @Override public void stap(long klaar, long totaal) { toon(c, new UpdateStand(r.version, UpdateStand.OPHALEN, UpdateStand.procent(klaar, totaal > 0 ? totaal : r.size))); }
                    @Override public void wacht(long klaar, long totaal) { toon(c, new UpdateStand(r.version, UpdateStand.WACHT, UpdateStand.procent(klaar, totaal > 0 ? totaal : r.size))); }
                }, stop);
            } catch (IOException e) {
                boolean half = deel.length() > 0;
                boolean zelfGestopt = e instanceof AppDownload.NietNu; // geen wifi meer, of je pakte de app erbij: verder zodra het weer mag
                Prefs.setNum(c, "update.verder", half ? System.currentTimeMillis() + (zelfGestopt ? 0 : VERDER_NA) : 0);
                Prefs.setStr(c, "update.half", half ? r.version + "|" + UpdateStand.procent(deel.length(), r.size) : null);
                if (!half && !zelfGestopt) mislukt(c, r.version);
                toon(c, null);
                throw e;
            }
            // Pakte je de app er tijdens het ophalen bij, dan sluiten we hem niet: het bestand blijft staan tot de volgende keer.
            if (stop.getAsBoolean()) { toon(c, null); throw new AppDownload.NietNu("Het installeren gaat later verder"); }
            Prefs.setNum(c, "update.verder", 0);
            Prefs.setStr(c, "update.half", null);
            toon(c, new UpdateStand(r.version, UpdateStand.INSTALLEREN, 100));
            try {
                installeer(c, r, apk);
            } catch (IOException | RuntimeException e) {
                mislukt(c, r.version);
                toon(c, null);
                throw e;
            } finally {
                //noinspection ResultOfMethodCallIgnored
                apk.delete();
            }
        } finally {
            BEZIG.set(false);
        }
    }

    // ───────── Voortgang ─────────

    private static UpdateStand stand;
    private static long getoond;

    /** Nieuwe stand (null: niet meer bezig): in de melding en, als de app open staat, in de strook onderin. */
    private static synchronized void toon(Context c, UpdateStand s) {
        long nu = android.os.SystemClock.elapsedRealtime();
        if (s != null && !s.tonen(stand, nu - getoond)) return;
        stand = s;
        getoond = nu;
        UpdateStand zien = s != null ? s : rust(c);
        if (zien == null) Notify.cancel(c, Notify.ID_UPDATE);
        else {
            Notification.Builder b = Notify.builder(c, Notify.UPDATE).setContentTitle(Taal.t(c, zien.titel())).setContentText(Taal.t(c, zien.tekst()))
                    .setContentIntent(Notify.openApp(c, "#instellingen/telefoon", 3)).setOnlyAlertOnce(true)
                    .setProgress(100, zien.procent, zien.fase.equals(UpdateStand.INSTALLEREN)).setOngoing(zien.bezig()).setAutoCancel(!zien.bezig());
            // Valt de app onderweg weg, dan blijft er geen melding staan die nooit verder gaat.
            if (zien.bezig()) b.setTimeoutAfter(10 * 60_000L);
            Notify.show(c, Notify.ID_UPDATE, b.build());
        }
        android.app.Activity a = UpdateCheck.visible.get();
        if (a instanceof MainActivity) ((MainActivity) a).updateStand(json(zien));
    }

    /** De installatie is klaar, mislukt of wacht op een tik: de voortgang mag weg. */
    static void uitkomst(Context c) { toon(c, null); }

    /** Niet bezig, maar er is al een deel van de nieuwe versie binnen: waar wacht hij op? Anders null. */
    private static UpdateStand rust(Context c) {
        String half = Prefs.str(c, "update.half");
        int streep = half == null ? -1 : half.lastIndexOf('|');
        if (streep < 0 || !half.substring(0, streep).equals(Prefs.str(c, "update.version"))) return null;
        String fase = !zelf(c) ? UpdateStand.HALF : c.getSystemService(ConnectivityManager.class).getActiveNetwork() != null && !netwerkMag(c) ? UpdateStand.WIFI : UpdateStand.LATER;
        return new UpdateStand(half.substring(0, streep), fase, Integer.parseInt(half.substring(streep + 1)));
    }

    private static Map<String, Object> json(UpdateStand s) { return s == null ? null : Json.obj("versie", s.versie, "fase", s.fase, "procent", s.procent); }

    private static synchronized Map<String, Object> voortgang(Context c) { return json(stand != null ? stand : rust(c)); }

    /** Staat er een halve download klaar om weer verder te gaan? */
    static boolean magVerder(Context c) {
        long t = Prefs.num(c, "update.verder"), nu = System.currentTimeMillis();
        return t != 0 && (nu >= t || t - nu > VERDER_NA); // of de klok is teruggezet
    }

    /** Er is al een nieuwere versie gevonden (ook door de knop of door je cloud), en die is nog niet geprobeerd. */
    static boolean staatKlaar(Context c) {
        return Prefs.str(c, "update.version") != null && Prefs.str(c, "update.installing") == null && Prefs.str(c, "update.error") == null;
    }

    /** Deze versie lukte niet, of Android wil eerst een tik: vanzelf pas later weer proberen ({@link UpdateRegel#NA_FOUT}). */
    static void mislukt(Context c, String versie) { Prefs.setStr(c, "update.mislukt", UpdateRegel.mislukt(versie, System.currentTimeMillis())); }

    static boolean evenNiet(Context c, String versie) {
        long nu = System.currentTimeMillis();
        Weigering w = weigering(c);
        return w != null && w.wacht(nu) || UpdateRegel.evenNiet(Prefs.str(c, "update.mislukt"), versie, nu);
    }

    /** Hield de controle van Google de vorige poging tegen? Dan waarom ({@link Weigering}), anders null. */
    static Weigering weigering(Context c) { return Weigering.lees(Prefs.str(c, "update.geweigerd"), BuildConfig.VERSION_CODE); }

    static void geweigerd(Context c, String soort) {
        Prefs.setStr(c, "update.geweigerd", soort == null ? null : new Weigering(soort, System.currentTimeMillis(), BuildConfig.VERSION_CODE).toString());
    }

    /** Installeert de app nieuwe versies zelf? */
    private static boolean zelf(Context c) { return Prefs.flag(c, Prefs.UPDATES) && Prefs.flag(c, Prefs.AUTO_INSTALL) && canInstall(c); }

    /** Mag een nieuwe versie nu zonder te vragen worden opgehaald en geïnstalleerd? */
    static boolean vanzelf(Context c) { return zelf(c) && netwerkMag(c); }

    /** Via wifi, of via mobiele data als je dat koos; in het buitenland nooit via mobiele data. */
    @SuppressWarnings("deprecation")
    private static boolean netwerkMag(Context c) {
        ConnectivityManager cm = c.getSystemService(ConnectivityManager.class);
        if (!cm.isActiveNetworkMetered()) return true;
        android.net.NetworkInfo n = Prefs.flag(c, Prefs.UPDATE_MOBIEL) ? cm.getActiveNetworkInfo() : null;
        return n != null && !n.isRoaming();
    }

    /** Stopt vanzelf downloaden als de telefoon onderweg op een netwerk komt dat niet mag; zonder netwerk wacht de download zelf even. */
    static BooleanSupplier netwerkWeg(Context c) {
        ConnectivityManager cm = c.getSystemService(ConnectivityManager.class);
        return new BooleanSupplier() {
            private long keek;
            private boolean stop, net;
            @Override public boolean getAsBoolean() {
                long nu = android.os.SystemClock.elapsedRealtime();
                if (!stop && (!net || nu - keek >= 2_000)) {
                    keek = nu;
                    net = cm.getActiveNetwork() != null;
                    stop = net && !netwerkMag(c);
                }
                return stop;
            }
        };
    }

    private static void installeer(Context c, Release r, File apk) throws IOException {
        PackageManager pm = c.getPackageManager();
        PackageInfo mine, theirs;
        try { mine = pm.getPackageInfo(c.getPackageName(), Ondertekening.vlag()); } catch (PackageManager.NameNotFoundException e) { throw new IOException(e); }
        theirs = pm.getPackageArchiveInfo(apk.getPath(), Ondertekening.vlag());
        if (theirs == null || !c.getPackageName().equals(theirs.packageName)) throw new IOException("De download is geen Eigen Cloud-app");
        if (!Ondertekening.zelfdeMaker(mine, theirs)) {
            throw new IOException("De nieuwe versie heeft een andere handtekening dan deze app en is daarom niet geïnstalleerd.");
        }
        PackageInstaller pi = pm.getPackageInstaller();
        PackageInstaller.SessionParams params = new PackageInstaller.SessionParams(PackageInstaller.SessionParams.MODE_FULL_INSTALL);
        params.setAppPackageName(c.getPackageName());
        params.setSize(apk.length());
        if (Build.VERSION.SDK_INT >= 31) params.setRequireUserAction(PackageInstaller.SessionParams.USER_ACTION_NOT_REQUIRED);
        if (Build.VERSION.SDK_INT >= 33) params.setPackageSource(PackageInstaller.PACKAGE_SOURCE_DOWNLOADED_FILE);
        int id = pi.createSession(params);
        try (PackageInstaller.Session s = pi.openSession(id)) {
            try (InputStream in = new FileInputStream(apk); OutputStream os = s.openWrite("eigen-cloud.apk", 0, apk.length())) {
                byte[] buf = new byte[256 * 1024];
                int k;
                while ((k = in.read(buf)) > 0) os.write(buf, 0, k);
                s.fsync(os);
            }
            Intent done = new Intent(c, InstallReceiver.class).putExtra(InstallReceiver.EXTRA_VERSION, r.version);
            int flags = PendingIntent.FLAG_UPDATE_CURRENT | (Build.VERSION.SDK_INT >= 31 ? PendingIntent.FLAG_MUTABLE : 0);
            s.commit(PendingIntent.getBroadcast(c, id, done, flags).getIntentSender());
        } catch (IOException | RuntimeException e) {
            pi.abandonSession(id);
            throw e instanceof IOException ? (IOException) e : new IOException(e.getMessage(), e);
        }
        Prefs.setStr(c, "update.installing", r.version);
    }

    // ───────── Planning ─────────

    /** Kijkt op alle plekken of er een nieuwere versie is; onthoudt het resultaat voor het instellingenscherm. */
    static Release check(Context c) throws IOException {
        Release r = newest(c);
        Prefs.setNum(c, "update.ruim", System.currentTimeMillis());
        return onthoud(c, r);
    }

    /**
     * Even kijken, elke ronde: alleen het kleine bestandje van de nieuwste release, want daar staat een nieuwe versie het eerst. Af en toe,
     * en als er al een nieuwe versie bekend is, toch overal: die kan van een andere plek komen.
     */
    static Release kort(Context c) throws IOException {
        if (Prefs.str(c, "update.version") != null || UpdateRegel.tijd(System.currentTimeMillis(), Prefs.num(c, "update.ruim"), UpdateRegel.RUIM)) return check(c);
        try {
            return onthoud(c, fromGitHub());
        } catch (IOException e) {
            throw new AppDownload.NietNu("GitHub antwoordt nu niet"); // straks weer; de volgende ruime ronde kijkt ook elders
        }
    }

    private static Release onthoud(Context c, Release r) {
        Prefs.setNum(c, "update.checked", System.currentTimeMillis());
        boolean nieuwer = r.code > BuildConfig.VERSION_CODE;
        Prefs.setStr(c, "update.version", nieuwer ? r.version : null);
        Prefs.setStr(c, "update.nieuws", nieuwer && !r.nieuws.isEmpty() ? Json.stringify(r.nieuws) : null);
        if (!nieuwer) Prefs.setStr(c, "update.half", null);
        if (!nieuwer || !evenNiet(c, r.version)) Prefs.setStr(c, "update.error", null); // waarom het niet lukte blijft staan tot de volgende poging
        return nieuwer ? r : null;
    }

    /**
     * Vanuit de achtergrondtaak: elke ronde even kijken, en een nieuwe versie meteen installeren. Gebruik je de app op dat moment, dan sluiten
     * we hem niet: de versie staat onderin klaar en gaat erop zodra je weg bent ({@link UpdateCheck}).
     */
    static void periodic(Context c, BooleanSupplier gestopt) {
        if (!Prefs.flag(c, Prefs.UPDATES)) return;
        String bekend = Prefs.str(c, "update.version");
        boolean half = Prefs.num(c, "update.verder") != 0, wacht = half && !magVerder(c);
        boolean nu = vanzelf(c) && !UpdateCheck.inGebruik() && !wacht && (half || staatKlaar(c)) && !evenNiet(c, bekend);
        if (!nu && !UpdateRegel.tijd(System.currentTimeMillis(), Prefs.num(c, "update.checked"), UpdateRegel.RONDE)) return;
        try {
            Release r = kort(c);
            if (r == null) return;
            if (vanzelf(c)) {
                if (wacht || UpdateCheck.inGebruik() || evenNiet(c, r.version)) return;
                BooleanSupplier net = netwerkWeg(c);
                install(c, r, () -> gestopt.getAsBoolean() || UpdateCheck.inGebruik() || net.getAsBoolean());
                return;
            }
            if (r.version.equals(Prefs.str(c, "update.notified"))) return;
            Prefs.setStr(c, "update.notified", r.version);
            String how = zelf(c) ? "Wordt via wifi geïnstalleerd, of tik om nu bij te werken" : "Tik om bij te werken";
            Notification n = Notify.builder(c, Notify.UPDATE)
                    .setContentTitle(Taal.t(c, "Nieuwe versie: " + r.version))
                    .setContentText(Taal.t(c, how))
                    .setStyle(new Notification.BigTextStyle().bigText(Taal.t(c, how)))
                    .setContentIntent(Notify.openApp(c, "#instellingen/telefoon", 3))
                    .setAutoCancel(true)
                    .build();
            Notify.show(c, Notify.ID_UPDATE, n);
        } catch (AppDownload.NietNu e) {
            // geen fout: later verder
        } catch (IOException | RuntimeException e) {
            Prefs.setStr(c, "update.error", e.getMessage());
        }
    }

    static Map<String, Object> status(Context c) {
        String fout = Prefs.str(c, "update.error"); // vóór de weigering: InstallReceiver bewaart hem erna, dus zo horen de twee altijd bij elkaar
        Weigering w = weigering(c);
        return Json.obj("current", BuildConfig.VERSION_NAME, "available", Prefs.str(c, "update.version"),
                "currentNotes", new java.util.ArrayList<Object>(WhatsNew.changesOf(WhatsNew.log(c), BuildConfig.VERSION_NAME)),
                "checked", Prefs.num(c, "update.checked"),
                "auto", Prefs.flag(c, Prefs.AUTO_INSTALL), "mobiel", Prefs.flag(c, Prefs.UPDATE_MOBIEL), "canInstall", canInstall(c), "error", fout,
                "geweigerd", w == null ? null : w.soort,
                "installing", Prefs.str(c, "update.installing"), "voortgang", voortgang(c));
    }
}
