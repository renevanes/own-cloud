package nl.rene.kern;

import java.io.File;
import java.nio.file.Files;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.List;
import java.util.concurrent.atomic.AtomicInteger;

/** De nieuwe app downloaden: verder waar hij was, nooit een half bestand van iets anders aanvullen, het controlegetal beslist. */
public class UpdaterHervatTest {
    static int fails = 0;
    static void check(boolean ok, String what) { System.out.println((ok ? "✓ " : "✗ ") + what); if (!ok) fails++; }

    static final byte[] APP = new byte[200_000];
    static File haal(List<String> adressen, File dir, String sha, List<String> stappen, List<String> log) throws Exception {
        return Updater.haalApk(adressen, dir, sha, (fase, klaar, totaal) -> stappen.add(fase + klaar), () -> false, 1_000_000, log::add);
    }

    public static void main(String[] a) throws Exception {
        Updater.app(new Updater.AppGegevens(1, "1.0", 1, "eigenaar/app", "https://voorbeeld.nl/update/", "App", "app", null, null, null));
        for (int i = 0; i < APP.length; i++) APP[i] = (byte) (i * 13);
        File dir = Files.createTempDirectory("updatehervat").toFile();
        java.util.concurrent.atomic.AtomicBoolean alleenVerder = new java.util.concurrent.atomic.AtomicBoolean();
        List<Integer> vanaf = Collections.synchronizedList(new ArrayList<>());
        com.sun.net.httpserver.HttpServer srv = com.sun.net.httpserver.HttpServer.create(new java.net.InetSocketAddress("127.0.0.1", 0), 0);
        srv.createContext("/app", x -> {
            String r = x.getRequestHeaders().getFirst("Range");
            int from = r == null ? 0 : Integer.parseInt(r.replaceAll("^bytes=(\\d+)-$", "$1"));
            vanaf.add(from);
            if (r == null && alleenVerder.get()) { x.sendResponseHeaders(403, -1); x.close(); return; }
            if (from >= APP.length) { x.getResponseHeaders().add("Content-Range", "bytes */" + APP.length); x.sendResponseHeaders(416, -1); x.close(); return; }
            if (r != null) x.getResponseHeaders().add("Content-Range", "bytes " + from + "-" + (APP.length - 1) + "/" + APP.length);
            x.sendResponseHeaders(r == null ? 200 : 206, APP.length - from);
            x.getResponseBody().write(APP, from, APP.length - from); x.close();
        });
        AtomicInteger weg = new AtomicInteger();
        srv.createContext("/weg", x -> { weg.incrementAndGet(); x.sendResponseHeaders(404, -1); x.close(); });
        srv.start();
        String basis = "http://127.0.0.1:" + srv.getAddress().getPort(), app = basis + "/app";
        try {
            File heel = new File(dir, "heel"); Files.write(heel.toPath(), APP);
            String sha = Download.sha256(heel), anders = sha.replace(sha.charAt(0), sha.charAt(0) == 'a' ? 'b' : 'a');
            heel.delete();

            // De naam: per controlegetal en per bron
            String release = "https://github.com/eigenaar/app/releases/download/app/App-12-0123456789ab.apk";
            File d1 = Updater.deel(dir, sha, release), d2 = Updater.deel(dir, sha, app), d3 = Updater.deel(dir, anders, app);
            check(!d1.equals(d2) && !d2.equals(d3) && d1.getName().startsWith(sha) && Updater.deel(dir, sha.toUpperCase(java.util.Locale.ROOT), app).equals(d2), "elke versie en elk adres een eigen half bestand");

            // Verder waar hij was
            List<String> st = new ArrayList<>(), log = new ArrayList<>();
            Files.write(d2.toPath(), Arrays.copyOf(APP, 80_000));
            File uit = haal(Arrays.asList(app), dir, sha, st, log);
            check(d2.equals(uit) && Arrays.equals(Files.readAllBytes(uit.toPath()), APP) && vanaf.equals(Arrays.asList(80_000)), "half bestand: alleen de rest gehaald");
            check(st.get(0).equals("download80000") && st.contains("check0") && log.size() == 1 && !log.get(0).contains("127"), "voortgang begint waar hij was, logregel zonder adres");

            // Al helemaal binnen (gestopt vlak voor het bewaren): niets opnieuw
            vanaf.clear();
            check(d2.equals(haal(Arrays.asList(app), dir, sha, st, log)) && vanaf.equals(Arrays.asList(APP.length)), "al compleet: niets opnieuw gehaald");

            // Het oude stuk is beschadigd: het controlegetal klopt niet, dan één keer helemaal opnieuw
            byte[] stuk = Arrays.copyOf(APP, 80_000); stuk[5] ^= 1;
            Files.write(d2.toPath(), stuk);
            vanaf.clear();
            uit = haal(Arrays.asList(app), dir, sha, st, log);
            check(uit != null && Arrays.equals(Files.readAllBytes(uit.toPath()), APP) && vanaf.equals(Arrays.asList(80_000, 0)), "beschadigd stuk: weg en opnieuw van het begin");
            d2.delete();

            // Beschadigd stuk, en bij het opnieuw halen gaat het mis: dat is geen fout controlegetal
            Files.write(d2.toPath(), stuk);
            vanaf.clear();
            alleenVerder.set(true);
            boolean mis = false;
            log.clear();
            try { haal(Arrays.asList(app), dir, sha, st, log); } catch (Download.Fataal e) { mis = e.http == 403; }
            alleenVerder.set(false);
            check(mis && vanaf.equals(Arrays.asList(80_000, 0)) && log.get(log.size() - 1).contains("HTTP 403"), "beschadigd stuk en daarna geen antwoord: de echte reden, niet het controlegetal");
            d2.delete();

            // Het bestand op de server is niet wat er ondertekend is: nooit accepteren, niets laten staan, één keer gehaald
            vanaf.clear();
            check(haal(Arrays.asList(app), dir, anders, st, log) == null && !d3.exists() && vanaf.size() == 1, "controlegetal klopt niet: geweigerd en weggegooid");
            // Ook niet als er een stuk stond
            Files.write(d3.toPath(), Arrays.copyOf(APP, 10));
            vanaf.clear();
            check(haal(Arrays.asList(app), dir, anders, st, log) == null && !d3.exists() && vanaf.size() == 2, "ook na aanvullen: geweigerd, hooguit één keer opnieuw");

            // Eerste adres weg: het tweede
            log.clear();
            check(haal(Arrays.asList(basis + "/weg", app), dir, sha, st, log) != null && weg.get() == 1 && log.get(0).contains("HTTP 404"), "eerste adres 404: de reserve");
            d2.delete();
            // Een fout van de server laat het stuk staan; te groot gooit het weg
            Files.write(d2.toPath(), Arrays.copyOf(APP, 700));
            boolean fout = false;
            try { haal(Arrays.asList(basis + "/weg"), dir, sha, st, log); } catch (Download.Fataal e) { fout = e.http == 404; }
            check(fout && d2.length() == 700, "404: fout, het halve bestand blijft");
            fout = false;
            try { Updater.haalApk(Arrays.asList(app), dir, sha, Updater.NONE, () -> false, 1000, log::add); } catch (Download.Fataal e) { fout = e.http == 0; }
            check(fout && !d2.exists(), "te groot: fout en weg");
            // Gestopt: het stuk blijft
            Files.write(d2.toPath(), Arrays.copyOf(APP, 700));
            fout = false;
            try { Updater.haalApk(Arrays.asList(app, app), dir, sha, Updater.NONE, () -> true, 1_000_000, log::add); } catch (Download.Gestopt e) { fout = true; }
            check(fout && d2.length() == 700, "gestopt (wifi weg): niet verder, het halve bestand blijft");

            // Opruimen: alleen halve bestanden van een andere versie weg
            File oud = new File(dir, "update.apk.part"), klaar = new File(dir, "update.apk");
            for (File f : new File[]{d1, d3, oud, klaar}) Files.write(f.toPath(), new byte[3]);
            Updater.delenWeg(dir, sha);
            check(d1.exists() && d2.exists() && !d3.exists() && !oud.exists() && klaar.exists(), "andere versie: halve download weg, die van deze versie blijft");
            Updater.delenWeg(dir, null);
            check(!d1.exists() && !d2.exists() && klaar.exists(), "alles opruimen: alleen halve downloads");
            Updater.delenWeg(new File(dir, "bestaat-niet"), sha);

            // Na een weggevallen verbinding al snel weer, na een andere fout pas veel later
            long min = 60_000L, nu = 10_000 * min;
            check(!Updater.pauzeVoorbij(nu - 10 * min, nu, true) && Updater.pauzeVoorbij(nu - 20 * min, nu, true) && !Updater.pauzeVoorbij(nu - 20 * min, nu, false), "verbinding weg: na 20 minuten weer vanzelf");
            check(!Updater.moetStoppen(false, false) && Updater.moetStoppen(true, false) && !Updater.moetStoppen(true, true), "onderweg: stoppen bij een netwerk dat niet mag, niet als er even geen netwerk is");
            check(Updater.vanzelfReden(Updater.GEEN_VERBINDING).equals("verbinding"), "reden: verbinding");
        } finally {
            srv.stop(0);
            File[] fs = dir.listFiles(); if (fs != null) for (File f : fs) f.delete(); dir.delete();
        }
        System.out.println(fails == 0 ? "Alles goed" : fails + " mislukt");
        System.exit(fails == 0 ? 0 : 1);
    }
}
