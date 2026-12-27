package nl.eigencloud.core;

import com.sun.net.httpserver.HttpServer;

import java.io.File;
import java.net.InetSocketAddress;
import java.nio.file.Files;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;

/** Verbinden voor de gedeelde console-code: gewone vragen, en grote bestanden via een tijdelijk bestand. */
public class WebbrugTest {
    private static Webbrug brug;
    private static int nr;

    private static Map<String, Object> http(Object... v) {
        Map<String, Object> vraag = Json.obj("ms", 10_000L, "headers", Json.obj("x-test", "ja"));
        vraag.putAll(Json.obj(v));
        return brug.http(++nr, Json.stringify(vraag));
    }

    public static void main(String[] args) {
        T.main("WebbrugTest", () -> {
            byte[] groot = Bytes.random(700_000);
            Map<String, byte[]> gestuurd = new ConcurrentHashMap<>();
            HttpServer s = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
            s.createContext("/", ex -> {
                String pad = ex.getRequestURI().getPath();
                byte[] in = Bytes.readAll(ex.getRequestBody()), uit = pad.equals("/groot") ? groot : Bytes.utf8(ex.getRequestMethod() + " " + ex.getRequestHeaders().getFirst("x-test") + " " + Bytes.utf8(in));
                if (pad.equals("/weg")) uit = Bytes.utf8("er is niets");
                if (pad.equals("/op")) { gestuurd.put(pad, in); gestuurd.put("lengte", Bytes.utf8(String.valueOf(ex.getRequestHeaders().getFirst("content-length")))); }
                ex.sendResponseHeaders(pad.equals("/weg") ? 404 : 200, pad.equals("/half") ? 1000 : uit.length);
                ex.getResponseBody().write(uit);
                ex.close();
            });
            s.start();
            try {
                String base = "http://127.0.0.1:" + s.getAddress().getPort();
                File map = Files.createTempDirectory("webbrug").toFile(), oud = new File(map, "kopie-99"), ander = new File(map, "iets-anders");
                T.check(oud.createNewFile() && ander.createNewFile(), "opzet");
                brug = new Webbrug(map);
                T.check(!oud.exists() && ander.exists(), "wat van een vorige keer bleef liggen is weg, de rest niet");

                Map<String, Object> r = http("method", "PATCH", "url", base + "/x", "body", Bytes.base64(Bytes.utf8("één")));
                T.eq("PATCH ja één", Bytes.utf8(Bytes.fromBase64(Json.str(r, "body"))), "gewone vraag");
                T.eq(200L, r.get("status"), "status");
                T.eq("Ongeldig adres", http("method", "GET", "url", "file:///etc/passwd").get("fout"), "alleen internetadressen");
                T.check(http("method", "GET", "url", "http://127.0.0.1:1/").get("fout") != null, "geen verbinding is een fout, geen crash");

                Map<String, Object> g = http("method", "GET", "url", base + "/groot", "naarBestand", true, "verwacht", (long) groot.length);
                T.eq(Json.obj("id", (long) nr, "size", (long) groot.length, "sha256", Bytes.sha256Hex(groot), "md5", Bytes.base64(Bytes.md5(groot))), g.get("bestand"), "groot bestand opgehaald");
                T.check(g.get("body") == null, "een groot bestand komt nooit in het geheugen van de webweergave");
                long id = Json.num(g, "bestand", "id").longValue();
                T.eq(200L, http("method", "PUT", "url", base + "/op", "vanBestand", id).get("status"), "groot bestand gestuurd");
                T.eq(Bytes.sha256Hex(groot), Bytes.sha256Hex(gestuurd.get("/op")), "zelfde inhoud");
                T.eq(String.valueOf(groot.length), Bytes.utf8(gestuurd.get("lengte")), "met de lengte erbij");
                brug.weg((int) id);
                T.eq(1, map.list().length, "tijdelijk bestand weg");
                T.check(Json.str(http("method", "PUT", "url", base + "/op", "vanBestand", id), "fout").contains("niet meer"), "daarna niet meer te sturen");

                r = http("method", "GET", "url", base + "/weg", "naarBestand", true);
                T.eq("404 er is niets", r.get("status") + " " + Bytes.utf8(Bytes.fromBase64(Json.str(r, "body"))), "een fout van de opslag komt als antwoord terug");
                T.check(http("method", "GET", "url", base + "/half", "naarBestand", true).get("fout") != null, "een half bestand telt niet");
                T.check(Json.str(http("method", "GET", "url", base + "/groot", "naarBestand", true, "verwacht", 1L << 60), "fout").contains("tijdelijke ruimte"), "past niet op de telefoon");
                T.eq(1, map.list().length, "na een fout blijft er niets liggen");
            } finally { s.stop(0); }
        });
    }
}
