package nl.eigencloud.app;

import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.function.BooleanSupplier;

import nl.eigencloud.core.Bytes;
import nl.rene.kern.Download;

/**
 * De nieuwe app ophalen voor {@link Updater}, met verdergaan waar hij gebleven was. Een openbaar adres gaat via de kern
 * ({@link Download}: probeert het bij een haperende verbinding zelf een paar keer opnieuw); een adres waarvoor je moet
 * inloggen (ghcr.io, je eigen cloud) via {@link #fetch}, omdat de kern geen token meestuurt.
 *
 * Het halve bestand heet naar het controlegetal van de versie, dus een andere versie vult het nooit aan. Het controlegetal
 * van het hele bestand beslist. Zonder Android-klassen, zodat het te testen is (AppDownloadTest).
 */
final class AppDownload {
    private AppDownload() {}

    /** Een plek waar de app te halen is; schrijft naar deel en gaat verder als daar al iets staat. */
    interface Bron { void haal(File deel, long max, Download.Stap stap, BooleanSupplier stop) throws Exception; }

    /** Nu even niet (netwerk mag niet meer, of er loopt al een update). Geen fout om te laten zien als het vanzelf ging. */
    static final class NietNu extends IOException {
        NietNu(String m) { super(m); }
    }

    static final class NotFound extends IOException {
        NotFound() { super("Niet gevonden (404)"); }
    }

    /** Het bestand is groter dan het mag zijn: verdergaan heeft geen zin. */
    static final class TeGroot extends IOException {
        TeGroot() { super("Bestand groter dan verwacht"); }
    }

    static Bron openbaar(String url) {
        return (deel, max, stap, stop) -> Download.haal(url, deel, 0, max, stap, stop);
    }

    static Bron metToegang(String url, String auth, String authFor) {
        return (deel, max, stap, stop) -> fetch(url, auth, authFor, deel, max, true, stap, stop);
    }

    static File deel(File dir, String sha) { return new File(dir, sha + ".apk"); }

    /**
     * Geeft het hele, gecontroleerde bestand. Bij een onderbreking blijft het halve bestand staan voor de volgende keer.
     * Klopt een aangevuld bestand niet, dan één keer helemaal opnieuw.
     */
    static File haal(Bron bron, File dir, String sha, long max, Download.Stap stap, BooleanSupplier stop) throws IOException {
        if (!sha.matches("[0-9a-f]{64}")) throw new IOException("Onbekend controlegetal van de update");
        if (!dir.isDirectory() && !dir.mkdirs()) throw new IOException("Geen ruimte voor de update");
        File deel = deel(dir, sha);
        File[] oud = dir.listFiles();
        if (oud != null) for (File f : oud) if (!f.equals(deel)) weg(f); // van een andere versie
        try {
            for (int keer = 0; keer < 2; keer++) {
                long stond = deel.length();
                if (stond > 0 && sha.equals(Download.sha256(deel))) return deel; // was al helemaal binnen
                bron.haal(deel, max, stap, stop);
                if (sha.equals(Download.sha256(deel))) return deel;
                weg(deel);
                if (stond == 0) break;
            }
        } catch (Download.Gestopt e) {
            throw new NietNu("Het downloaden is gestopt en gaat later verder");
        } catch (Download.Offline e) {
            throw new IOException("De verbinding viel weg. De volgende keer gaat het downloaden verder waar het gebleven was.", e);
        } catch (Download.Fataal e) {
            if (e.http == 0) weg(deel);
            throw new IOException(e.getMessage(), e);
        } catch (TeGroot e) {
            weg(deel);
            throw e;
        } catch (Exception e) {
            if (Download.geenRuimte(e)) {
                weg(deel);
                throw new IOException("Er is te weinig ruimte op je telefoon voor de update", e);
            }
            throw e instanceof IOException ? (IOException) e : new IOException(e.getMessage(), e);
        }
        throw new IOException("Controle van de download mislukt (SHA-256 klopt niet)");
    }

    private static void weg(File f) {
        //noinspection ResultOfMethodCallIgnored
        f.delete();
    }

    /**
     * Downloaden naar {@code out}, met omleidingen (alleen https) en hooguit {@code max} bytes. {@code auth} gaat alleen
     * mee naar adressen die met {@code authFor} beginnen (dus niet naar de opslag waar ghcr.io naar doorstuurt). Met
     * {@code verder} vult hij aan wat er al staat; kan de server dat niet, dan begint hij opnieuw.
     */
    static void fetch(String url, String auth, String authFor, File out, long max, boolean verder, Download.Stap stap, BooleanSupplier stop) throws IOException {
        long er = verder ? out.length() : 0;
        for (int hop = 0; hop < 6; hop++) {
            HttpURLConnection c = (HttpURLConnection) new URL(url).openConnection();
            try {
                c.setInstanceFollowRedirects(false);
                c.setConnectTimeout(20_000);
                c.setReadTimeout(60_000);
                c.setRequestProperty("accept-encoding", "identity");
                if (er > 0) c.setRequestProperty("range", "bytes=" + er + "-");
                if (auth != null && url.startsWith(authFor)) c.setRequestProperty("authorization", auth);
                int st = c.getResponseCode();
                if (st >= 300 && st < 400) {
                    String loc = c.getHeaderField("location");
                    if (loc == null || !loc.startsWith("https://")) throw new IOException("Ongeldige omleiding");
                    url = loc;
                    continue;
                }
                if (st == 404) throw new NotFound();
                String bereik = c.getHeaderField("content-range");
                boolean aanvullen = er > 0 && st == 206 && bereik != null && bereik.startsWith("bytes " + er + "-");
                if (er > 0 && !aanvullen && (st == 206 || st == 416)) { er = 0; continue; } // het stuk past niet: van voren af aan
                if (st != 200 && !aanvullen) throw new IOException("Downloaden mislukt (" + st + ")");
                long n = aanvullen ? er : 0;
                long lengte = c.getContentLengthLong(), totaal = lengte < 0 ? -1 : n + lengte;
                try (InputStream in = c.getInputStream(); FileOutputStream os = new FileOutputStream(out, aanvullen)) {
                    byte[] buf = new byte[64 * 1024];
                    int k;
                    while ((k = in.read(buf)) > 0) {
                        if (stop.getAsBoolean()) throw new NietNu("Het downloaden is gestopt en gaat later verder");
                        n += k;
                        if (n > max) throw new TeGroot();
                        os.write(buf, 0, k);
                        stap.stap(n, Math.max(0, totaal));
                    }
                }
                if (n < totaal) throw new IOException("De verbinding viel weg tijdens het downloaden");
                return;
            } finally {
                c.disconnect();
            }
        }
        throw new IOException("Te veel omleidingen");
    }

    /** Een klein bestand in het geheugen. Met {@code sha} (64 tekens) wordt het gecontroleerd. */
    static byte[] klein(String url, String auth, String authFor, String sha, int max) throws IOException {
        File tmp = File.createTempFile("info", null);
        try {
            fetch(url, auth, authFor, tmp, max, false, (klaar, totaal) -> { }, () -> false);
            if (sha != null) {
                String is;
                try { is = Download.sha256(tmp); } catch (Exception e) { throw new IOException(e); }
                if (!is.equals(sha)) throw new IOException("Controle van de download mislukt (SHA-256 klopt niet)");
            }
            try (FileInputStream in = new FileInputStream(tmp)) { return Bytes.readAll(in); }
        } finally {
            weg(tmp);
        }
    }
}
