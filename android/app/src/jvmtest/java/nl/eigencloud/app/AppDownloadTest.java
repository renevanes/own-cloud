package nl.eigencloud.app;

import com.sun.net.httpserver.HttpServer;

import java.io.File;
import java.io.IOException;
import java.net.InetSocketAddress;
import java.nio.file.Files;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.List;

import nl.rene.kern.Download;

/** De nieuwe app ophalen: verder waar hij was, nooit een half bestand van een andere versie, het controlegetal beslist. */
public final class AppDownloadTest {
    static void check(boolean ok, String wat) { if (!ok) throw new AssertionError(wat); }

    static final byte[] APP = new byte[300_000];
    static final int MAX = 1_000_000;
    /** Per verzoek vanaf welke byte er gevraagd werd. */
    static final List<Integer> VANAF = Collections.synchronizedList(new ArrayList<>());
    static final List<String> AUTH = Collections.synchronizedList(new ArrayList<>());
    static final Download.Stap STIL = (klaar, totaal) -> { };
    static volatile boolean hervat = true, breekAf;

    static byte[] lees(File f) throws IOException { return Files.readAllBytes(f.toPath()); }
    static String fout(AppDownload.Bron b, File dir, String sha, int max) {
        try { AppDownload.haal(b, dir, sha, max, STIL, () -> false); return null; } catch (IOException e) { return e.getClass().getSimpleName() + ": " + e.getMessage(); }
    }

    public static void main(String[] args) throws Exception {
        for (int i = 0; i < APP.length; i++) APP[i] = (byte) (i * 31 + i / 251);
        HttpServer srv = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        srv.createContext("/app", x -> {
            String r = hervat ? x.getRequestHeaders().getFirst("Range") : null;
            int van = r == null ? 0 : Integer.parseInt(r.replaceAll("^bytes=(\\d+)-$", "$1"));
            VANAF.add(van);
            AUTH.add(String.valueOf(x.getRequestHeaders().getFirst("Authorization")));
            if (van >= APP.length) { x.getResponseHeaders().add("Content-Range", "bytes */" + APP.length); x.sendResponseHeaders(416, -1); x.close(); return; }
            if (r != null) x.getResponseHeaders().add("Content-Range", "bytes " + van + "-" + (APP.length - 1) + "/" + APP.length);
            x.sendResponseHeaders(r == null ? 200 : 206, APP.length - van);
            int stuk = breekAf ? 100_000 : APP.length - van;
            x.getResponseBody().write(APP, van, stuk);
            x.getResponseBody().flush();
            x.close();
        });
        srv.start();
        String basis = "http://127.0.0.1:" + srv.getAddress().getPort();
        File tmp = Files.createTempDirectory("appdownload").toFile(), los = new File(tmp, "los"), dir = new File(tmp, "update");
        try {
            Files.write(los.toPath(), APP);
            String sha = Download.sha256(los), anders = "0123456789abcdef".repeat(4);
            File deel = AppDownload.deel(dir, sha);

            AppDownload.Bron[] bronnen = { AppDownload.openbaar(basis + "/app"), AppDownload.metToegang(basis + "/app", "Bearer geheim", basis) };
            for (int i = 0; i < bronnen.length; i++) {
                AppDownload.Bron b = bronnen[i];
                String wie = i == 0 ? "openbaar: " : "met toegang: ";
                VANAF.clear(); AUTH.clear();
                check(Arrays.equals(lees(AppDownload.haal(b, dir, sha, MAX, STIL, () -> false)), APP) && VANAF.equals(Arrays.asList(0)), wie + "in één keer");
                check(AUTH.get(0).equals(i == 0 ? "null" : "Bearer geheim"), wie + "token alleen waar het hoort");
                VANAF.clear();
                AppDownload.haal(b, dir, sha, MAX, STIL, () -> false);
                check(VANAF.isEmpty(), wie + "al helemaal binnen: niets opgehaald");

                Files.write(deel.toPath(), Arrays.copyOf(APP, 120_000));
                List<Long> stappen = new ArrayList<>();
                check(Arrays.equals(lees(AppDownload.haal(b, dir, sha, MAX, (klaar, totaal) -> { check(totaal == APP.length, wie + "totaal is het hele bestand"); stappen.add(klaar); }, () -> false)), APP)
                        && VANAF.equals(Arrays.asList(120_000)), wie + "alleen de rest");
                check(stappen.get(0) >= 120_000 && stappen.get(stappen.size() - 1) == APP.length, wie + "voortgang telt verder waar hij was");

                byte[] stuk = Arrays.copyOf(APP, 120_000);
                stuk[7] ^= 1;
                Files.write(deel.toPath(), stuk);
                VANAF.clear();
                check(Arrays.equals(lees(AppDownload.haal(b, dir, sha, MAX, STIL, () -> false)), APP) && VANAF.equals(Arrays.asList(120_000, 0)), wie + "beschadigd stuk: opnieuw van het begin");

                Files.write(deel.toPath(), new byte[APP.length + 5]);
                check(Arrays.equals(lees(AppDownload.haal(b, dir, sha, MAX, STIL, () -> false)), APP), wie + "te lang stuk: opnieuw");

                hervat = false;
                Files.write(deel.toPath(), Arrays.copyOf(APP, 120_000));
                check(Arrays.equals(lees(AppDownload.haal(b, dir, sha, MAX, STIL, () -> false)), APP), wie + "server die niet kan hervatten");
                hervat = true;

                // Een half bestand van een andere versie wordt nooit aangevuld
                deel.delete();
                File oud = AppDownload.deel(dir, anders);
                Files.write(oud.toPath(), Arrays.copyOf(APP, 50_000));
                VANAF.clear();
                check(Arrays.equals(lees(AppDownload.haal(b, dir, sha, MAX, STIL, () -> false)), APP) && VANAF.equals(Arrays.asList(0)) && !oud.exists(), wie + "andere versie: weg en van het begin");

                // Niet wat er in de update-informatie staat: niets installeren en niets bewaren
                String f = fout(b, dir, anders, MAX);
                check(f != null && f.contains("SHA-256") && !AppDownload.deel(dir, anders).exists(), wie + "verkeerd controlegetal");
                f = fout(b, dir, sha, 1000);
                check(f != null && !deel.exists(), wie + "te groot: geweigerd en weg");

                // Stoppen (geen wifi meer): wat er is blijft staan
                Files.write(deel.toPath(), Arrays.copyOf(APP, 120_000));
                try { AppDownload.haal(b, dir, sha, MAX, STIL, () -> true); check(false, wie + "had moeten stoppen"); } catch (AppDownload.NietNu e) { /* goed */ }
                check(deel.length() >= 120_000, wie + "gestopt: het stuk blijft staan");
                deel.delete();
            }

            // De verbinding valt weg: het halve bestand blijft en de volgende keer komt alleen de rest
            breekAf = true;
            check(fout(bronnen[1], dir, sha, MAX) != null && deel.length() == 100_000, "afgebroken: het eerste stuk staat er");
            breekAf = false;
            VANAF.clear();
            check(Arrays.equals(lees(AppDownload.haal(bronnen[0], dir, sha, MAX, STIL, () -> false)), APP) && VANAF.equals(Arrays.asList(100_000)), "daarna verder, ook van een andere plek");

            check(Arrays.equals(AppDownload.klein(basis + "/app", null, null, sha, MAX), APP), "klein bestand");
            try { AppDownload.klein(basis + "/weg", null, null, null, MAX); check(false, "404"); } catch (AppDownload.NotFound e) { /* goed */ }
        } finally {
            srv.stop(0);
            for (File d : new File[] { dir, tmp }) { File[] l = d.listFiles(); if (l != null) for (File f : l) f.delete(); d.delete(); }
        }
    }
}
