package nl.rene.kern;

import java.io.File;
import java.nio.file.Files;
import java.util.concurrent.atomic.AtomicInteger;

/** Een groot bestand downloaden: verdergaan met Range, opnieuw na een afgebroken verbinding, stoppen, grenzen, fouten. */
public class DownloadTest {
    static boolean all = true;
    static void ok(boolean c, String m) { System.out.println((c ? "✓ " : "✗ ") + m); if (!c) all = false; }

    static final class Teller implements Download.Stap {
        int wacht; long vanaf = -1;
        @Override public void stap(long klaar, long totaal) { }
        @Override public void wacht(long klaar, long totaal) { wacht++; vanaf = klaar; }
    }

    public static void main(String[] a) throws Exception {
        ok(Download.bereikTotaal("bytes 100-199/200") == 200 && Download.bereikTotaal("bytes 0-9/*") == -1 && Download.bereikTotaal(null) == -1, "totaal uit Content-Range");
        ok(Download.bereikTotaal("bytes */200") == 200 && Download.bereikBegin("bytes */200") == -1, "Content-Range bij 416");
        ok(Download.bereikBegin("bytes 100-199/200") == 100 && Download.bereikBegin("bytes 0-9/*") == 0 && Download.bereikBegin("x") == -1 && Download.bereikBegin(null) == -1, "Content-Range lezen");

        byte[] body = new byte[300_000];
        for (int i = 0; i < body.length; i++) body[i] = (byte) (i * 7);
        AtomicInteger hits = new AtomicInteger(), cut = new AtomicInteger();
        com.sun.net.httpserver.HttpServer srv = com.sun.net.httpserver.HttpServer.create(new java.net.InetSocketAddress("127.0.0.1", 0), 0);
        // Met Range (206), en de eerste keer(en) afgebroken halverwege
        srv.createContext("/model", x -> {
            hits.incrementAndGet();
            String r = x.getRequestHeaders().getFirst("Range");
            int from = r == null ? 0 : Integer.parseInt(r.replaceAll("^bytes=(\\d+)-$", "$1"));
            if (from >= body.length) { x.getResponseHeaders().add("Content-Range", "bytes */" + body.length); x.sendResponseHeaders(416, -1); x.close(); return; }
            int n = body.length - from;
            if (r != null) { x.getResponseHeaders().add("Content-Range", "bytes " + from + "-" + (body.length - 1) + "/" + body.length); x.sendResponseHeaders(206, n); }
            else x.sendResponseHeaders(200, n);
            try {
                if (cut.get() > 0) { cut.decrementAndGet(); x.getResponseBody().write(body, from, n / 2); x.getResponseBody().flush(); x.getHttpContext(); throw new java.io.IOException("afgebroken"); }
                x.getResponseBody().write(body, from, n);
            } finally { x.close(); }
        });
        // Zonder Range-ondersteuning: altijd alles (200)
        srv.createContext("/oud", x -> { x.sendResponseHeaders(200, body.length); x.getResponseBody().write(body); x.close(); });
        srv.createContext("/weg", x -> { x.sendResponseHeaders(404, -1); x.close(); });
        // Range-antwoord dat ergens anders begint dan gevraagd: opnieuw van voren af aan
        srv.createContext("/anders", x -> {
            if (x.getRequestHeaders().getFirst("Range") != null) { x.getResponseHeaders().add("Content-Range", "bytes 0-" + (body.length - 1) + "/" + body.length); x.sendResponseHeaders(206, body.length); }
            else x.sendResponseHeaders(200, body.length);
            x.getResponseBody().write(body); x.close(); });
        // Ander totaal in Content-Range dan verwacht
        srv.createContext("/groter", x -> { x.getResponseHeaders().add("Content-Range", "bytes 10-19/999999"); x.sendResponseHeaders(206, 10); x.getResponseBody().write(body, 10, 10); x.close(); });
        // 416: het stuk past niet (bijv. ander bestand op de server): opnieuw
        AtomicInteger r416 = new AtomicInteger();
        srv.createContext("/416", x -> {
            if (x.getRequestHeaders().getFirst("Range") != null) { r416.incrementAndGet(); x.sendResponseHeaders(416, -1); x.close(); return; }
            x.sendResponseHeaders(200, body.length); x.getResponseBody().write(body); x.close(); });
        // Doorverwijzing naar http: weigeren
        srv.createContext("/omweg", x -> { x.getResponseHeaders().add("Location", "http://example.org/model"); x.sendResponseHeaders(302, -1); x.close(); });
        // Zonder Content-Length (in stukken)
        srv.createContext("/stroom", x -> { x.sendResponseHeaders(200, 0); try { x.getResponseBody().write(body); } finally { x.close(); } });
        // Verder vanaf een punt zonder Content-Length: het totaal staat alleen in Content-Range; de eerste keer te kort
        AtomicInteger kort = new AtomicInteger();
        srv.createContext("/zonderlengte", x -> {
            int from = Integer.parseInt(x.getRequestHeaders().getFirst("Range").replaceAll("^bytes=(\\d+)-$", "$1"));
            x.getResponseHeaders().add("Content-Range", "bytes " + from + "-" + (body.length - 1) + "/" + body.length);
            x.sendResponseHeaders(206, 0);
            try { x.getResponseBody().write(body, from, kort.getAndIncrement() == 0 ? 1000 : body.length - from); } finally { x.close(); } });
        srv.createContext("/druk", x -> { x.sendResponseHeaders(503, -1); x.close(); });
        // Hervat niet en breekt steeds op hetzelfde punt af
        srv.createContext("/stuk", x -> { hits.incrementAndGet(); x.sendResponseHeaders(200, body.length); x.getResponseBody().write(body, 0, 1000); x.getResponseBody().flush(); x.close(); });
        srv.start();
        String base = "http://127.0.0.1:" + srv.getAddress().getPort();
        File dir = Files.createTempDirectory("modelfetch").toFile();
        try {
            // Gewoon in één keer
            File f1 = new File(dir, "a.download");
            long[] last = {0, 0};
            Download.haal(base + "/model", f1, body.length, 0, (d, t) -> { last[0] = d; last[1] = t; }, () -> false);
            ok(java.util.Arrays.equals(Files.readAllBytes(f1.toPath()), body) && last[0] == body.length && last[1] == body.length, "in één keer, voortgang tot het eind");

            // Er staat al een stuk: verder met Range
            File f2 = new File(dir, "b.download");
            Files.write(f2.toPath(), java.util.Arrays.copyOf(body, 100_000));
            long[] first = {-1};
            Download.haal(base + "/model", f2, body.length, 0, (d, t) -> { if (first[0] < 0) first[0] = d; }, () -> false);
            ok(java.util.Arrays.equals(Files.readAllBytes(f2.toPath()), body) && first[0] == 100_000, "hervat waar hij was (vanaf 100000)");

            // Verbinding valt weg: zelf opnieuw, verder waar hij was
            File f3 = new File(dir, "c.download");
            cut.set(1); hits.set(0);
            Download.haal(base + "/model", f3, body.length, 0, (d, t) -> { }, () -> false);
            ok(java.util.Arrays.equals(Files.readAllBytes(f3.toPath()), body) && hits.get() == 2, "na een onderbreking vanzelf verder (" + hits.get() + " keer gevraagd)");

            // Server zonder Range: opnieuw van voren af aan, niet dubbel
            File f4 = new File(dir, "d.download");
            Files.write(f4.toPath(), java.util.Arrays.copyOf(body, 50_000));
            Download.haal(base + "/oud", f4, body.length, 0, (d, t) -> { }, () -> false);
            ok(java.util.Arrays.equals(Files.readAllBytes(f4.toPath()), body), "zonder Range: opnieuw van het begin");

            // Al helemaal binnen: niets doen
            hits.set(0);
            Download.haal(base + "/model", f1, body.length, 0, (d, t) -> { }, () -> false);
            ok(hits.get() == 0, "al compleet: geen download");

            // Stoppen
            File f5 = new File(dir, "e.download");
            boolean stopped = false;
            try { Download.haal(base + "/model", f5, body.length, 0, (d, t) -> { }, () -> true); } catch (Download.Gestopt e) { stopped = true; }
            ok(stopped, "stoppen");

            // 404: meteen een fout, niet blijven proberen
            long t0 = System.currentTimeMillis();
            String msg = "";
            try { Download.haal(base + "/weg", new File(dir, "f.download"), body.length, 0, (d, t) -> { }, () -> false); } catch (Exception e) { msg = String.valueOf(e.getMessage()); }
            ok(msg.contains("404") && System.currentTimeMillis() - t0 < 2000, "404: meteen een fout (" + msg + ")");

            // Range-antwoord vanaf een ander punt: van voren af aan, geen rommel
            File f6 = new File(dir, "h.download");
            Files.write(f6.toPath(), java.util.Arrays.copyOf(body, 70_000));
            Download.haal(base + "/anders", f6, body.length, 0, (d, t) -> { }, () -> false);
            ok(java.util.Arrays.equals(Files.readAllBytes(f6.toPath()), body), "206 vanaf een ander punt: opnieuw van het begin");

            // Ander totaal in Content-Range: fout
            File f7 = new File(dir, "i.download");
            Files.write(f7.toPath(), java.util.Arrays.copyOf(body, 10));
            msg = "";
            try { Download.haal(base + "/groter", f7, body.length, 0, (d, t) -> { }, () -> false); } catch (Exception e) { msg = String.valueOf(e.getMessage()); }
            ok(msg.contains("grootte"), "ander totaal in Content-Range: fout");

            // 416 met een stuk: dat stuk weg en opnieuw
            File f8 = new File(dir, "j.download");
            Files.write(f8.toPath(), java.util.Arrays.copyOf(body, 1000));
            Download.haal(base + "/416", f8, body.length, 0, (d, t) -> { }, () -> false);
            ok(java.util.Arrays.equals(Files.readAllBytes(f8.toPath()), body) && r416.get() == 1, "416: opnieuw van het begin");

            // Groter stuk dan het hoort: weg en opnieuw
            File f9 = new File(dir, "k.download");
            Files.write(f9.toPath(), new byte[body.length + 10]);
            Download.haal(base + "/model", f9, body.length, 0, (d, t) -> { }, () -> false);
            ok(java.util.Arrays.equals(Files.readAllBytes(f9.toPath()), body), "te groot stuk: opnieuw");

            // Doorverwijzing naar http: geweigerd
            msg = "";
            try { Download.haal(base + "/omweg", new File(dir, "l.download"), body.length, 0, (d, t) -> { }, () -> false); } catch (Exception e) { msg = String.valueOf(e.getMessage()); }
            ok(msg.contains("onveilige doorverwijzing"), "doorverwijzing naar http geweigerd");

            // Verkeerde grootte volgens de server: fout
            msg = "";
            try { Download.haal(base + "/oud", new File(dir, "g.download"), body.length + 5, 0, (d, t) -> { }, () -> false); } catch (Exception e) { msg = String.valueOf(e.getMessage()); }
            ok(msg.contains("grootte"), "onverwachte grootte: fout (" + msg + ")");

            // ---- Zonder vooraf bekende grootte (de nieuwe app): de server zegt het, met een bovengrens ----
            File g1 = new File(dir, "n.part");
            Files.write(g1.toPath(), java.util.Arrays.copyOf(body, 100_000));
            long[] g = {-1, -1};
            Download.haal(base + "/model", g1, 0, body.length, (d, t) -> { if (g[0] < 0) { g[0] = d; g[1] = t; } }, () -> false);
            ok(java.util.Arrays.equals(Files.readAllBytes(g1.toPath()), body) && g[0] == 100_000 && g[1] == body.length, "grootte onbekend: verder, met het hele totaal");
            // Stond er al helemaal (de app stopte net na het downloaden): 416 met hetzelfde totaal = klaar, niets opnieuw
            hits.set(0);
            Download.haal(base + "/model", g1, 0, 0, (d, t) -> { }, () -> false);
            ok(hits.get() == 1 && java.util.Arrays.equals(Files.readAllBytes(g1.toPath()), body), "al compleet zonder bekende grootte: één vraag, niets opnieuw");
            for (long stuk : new long[]{0, 1000}) {
                File g2 = new File(dir, "o.part");
                Files.write(g2.toPath(), java.util.Arrays.copyOf(body, (int) stuk));
                msg = "";
                try { Download.haal(base + "/model", g2, 0, body.length - 1, (d, t) -> { }, () -> false); } catch (Download.Fataal e) { msg = e.getMessage() + e.http; }
                ok(msg.equals("Download te groot0") && g2.length() == stuk, "groter dan mag (vanaf " + stuk + "): fout, niets geschreven");
            }
            // Zonder Content-Length telt de grens ook
            File g3 = new File(dir, "p.part");
            msg = "";
            try { Download.haal(base + "/stroom", g3, 0, 100_000, (d, t) -> { }, () -> false); } catch (Download.Fataal e) { msg = e.getMessage(); }
            ok(msg.equals("Download te groot") && g3.length() <= 100_000, "te groot zonder Content-Length: fout, nooit meer dan mag op schijf");

            // Te kort zonder Content-Length: het totaal uit Content-Range telt, dus verder tot het hele bestand er staat
            File g6 = new File(dir, "t.part");
            Files.write(g6.toPath(), java.util.Arrays.copyOf(body, 1000));
            Download.haal(base + "/zonderlengte", g6, 0, 0, (d, t) -> { }, () -> false, new long[]{1});
            ok(kort.get() == 2 && java.util.Arrays.equals(Files.readAllBytes(g6.toPath()), body), "206 zonder Content-Length en te kort: niet als klaar gezien");
            // Server te druk: na de pogingen opgeven, met de reden voor het logboek
            msg = "";
            try { Download.haal(base + "/druk", new File(dir, "u.part"), 0, 0, (d, t) -> { }, () -> false, new long[]{1}); } catch (Download.Offline e) { msg = Updater.downloadReden(e); }
            ok(msg.equals("geen verbinding, HTTP 503") && Updater.downloadReden(new Download.Offline(new java.net.UnknownHostException("naam.nl"))).equals("geen verbinding, UnknownHostException"), "reden voor het logboek zonder adres (" + msg + ")");

            // Stoppen halverwege: het stuk blijft staan en een volgende keer gaat hij daar verder
            File g4 = new File(dir, "q.part");
            long[] nu = {0};
            stopped = false;
            try { Download.haal(base + "/model", g4, 0, 0, (d, t) -> nu[0] = d, () -> nu[0] > 0); } catch (Download.Gestopt e) { stopped = true; }
            long half = g4.length();
            long[] van = {-1};
            Download.haal(base + "/model", g4, 0, 0, (d, t) -> { if (van[0] < 0) van[0] = d; }, () -> false);
            ok(stopped && half > 0 && half < body.length && van[0] == half && java.util.Arrays.equals(Files.readAllBytes(g4.toPath()), body), "gestopt halverwege (" + half + "): daarna daar verder");

            // Verbinding blijft weg: opgeven, het stuk blijft staan en het wachten is te zien
            int poort; try (java.net.ServerSocket ss = new java.net.ServerSocket(0)) { poort = ss.getLocalPort(); }
            File g5 = new File(dir, "r.part");
            Files.write(g5.toPath(), java.util.Arrays.copyOf(body, 5000));
            Teller teller = new Teller();
            boolean off = false;
            try { Download.haal(base.replaceAll("[0-9]+$", String.valueOf(poort)) + "/x", g5, 0, 0, teller, () -> false, new long[]{5, 5}); } catch (Download.Offline e) { off = e.getCause() != null; }
            ok(off && g5.length() == 5000 && teller.wacht == 2 && teller.vanaf == 5000, "geen verbinding: opgeven na de pogingen, half bestand blijft");

            // Een server die niet hervat en steeds op hetzelfde punt stopt: niet eindeloos opnieuw
            hits.set(0);
            off = false;
            try { Download.haal(base + "/stuk", new File(dir, "s.part"), 0, 0, (d, t) -> { }, () -> false, new long[]{1, 1, 1}); } catch (Download.Offline e) { off = true; }
            ok(off && hits.get() <= 5, "steeds op hetzelfde punt afgebroken: geeft het op (" + hits.get() + " keer)");

            ok(Download.sha256(f1).equals(Download.sha256(g4)) && Download.sha256(f1).matches("[0-9a-f]{64}"), "controlegetal van het hele bestand");
            ok(Download.geenRuimte(new Download.Offline(new java.io.IOException("write failed: ENOSPC (No space left on device)"))) && !Download.geenRuimte(new java.io.IOException("reset")) && !Download.geenRuimte(null), "opslag vol herkennen");
        } finally {
            srv.stop(0);
            File[] fs = dir.listFiles(); if (fs != null) for (File f : fs) f.delete(); dir.delete();
        }
        System.out.println(all ? "Alle downloadtests geslaagd" : "Downloadtest mislukt");
        System.exit(all ? 0 : 1);
    }
}
