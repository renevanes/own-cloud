package nl.eigencloud.app;

import java.io.File;
import java.net.HttpURLConnection;
import java.nio.file.Files;
import java.time.LocalDate;
import java.util.List;
import java.util.Map;

import nl.eigencloud.core.Json;

/** Waar een webtaak mag komen, wat er van voordoen overblijft, en dat een inlogpagina nooit als bestand telt. */
public final class WebtaakRegelsTest {
    static void check(boolean ok, String wat) { if (!ok) throw new AssertionError(wat); }

    static void is(Object goed, Object echt) { check(String.valueOf(goed).equals(String.valueOf(echt)), "verwacht " + goed + ", kreeg " + echt); }

    static Map<String, Object> doel(String rol, String tekst) { return Json.obj("rol", rol, "plek", "a<li<ul", "nr", 0L, "tekst", tekst); }

    static final class Website implements FactuurRegels.Bron {
        String soort, kop, inhoud;
        Website(String soort, String kop, String inhoud) { this.soort = soort; this.kop = kop; this.inhoud = inhoud; }
        @Override public HttpURLConnection open(String url) throws java.io.IOException {
            return new HttpURLConnection(new java.net.URL(url)) {
                @Override public int getResponseCode() { return 200; }
                @Override public String getContentType() { return soort; }
                @Override public String getHeaderField(String n) { return "Content-Disposition".equals(n) ? kop : null; }
                @Override public Map<String, List<String>> getHeaderFields() { return Map.of(); }
                @Override public java.io.InputStream getInputStream() { return new java.io.ByteArrayInputStream(inhoud.getBytes()); }
                @Override public void disconnect() { }
                @Override public boolean usingProxy() { return false; }
                @Override public void connect() { }
            };
        }
        @Override public String cookie(String url) { return null; }
        @Override public void zetCookie(String url, String waarde) { }
        @Override public boolean neem(byte[] b, String n) { return false; }
        String haal(String url, File naar) throws Exception { return WebtaakRegels.haal(url, null, "application/pdf", null, "test", this, naar); }
    }

    public static void main(String[] args) throws Exception {
        List<String> mag = List.of("energie.nl"), nooit = List.of("ing.nl", "digid.nl");
        is("", WebtaakRegels.mag("https://mijn.energie.nl/facturen", mag, nooit));
        is("domein", WebtaakRegels.mag("https://energie.nl.kwaad.test/", mag, nooit));
        is("verboden", WebtaakRegels.mag("https://mijn.ing.nl/", mag, nooit));
        is("verboden", WebtaakRegels.mag("https://digid.nl/inloggen", null, nooit));
        is("", WebtaakRegels.mag("https://overal.test/", null, nooit));
        for (String u : new String[]{"http://energie.nl/", "intent://energie.nl", "tel:0612345678", "http://website.localhost:4199/x"}) is("website", WebtaakRegels.mag(u, mag, nooit));
        WebtaakRegels.proef = true;
        is("website.localhost", WebtaakRegels.host("http://website.localhost:4199/x"));
        is("http://website.localhost:4199", WebtaakRegels.herkomst("http://website.localhost:4199/x"));
        is("", WebtaakRegels.host("http://energie.nl/"));
        WebtaakRegels.proef = false;
        is("[energie.nl]", WebtaakRegels.gezien(List.of("energie.nl", "anders.nl", "nl"), List.of("mijn.energie.nl", "login.energie.nl")));

        is("https://x.nl/a?maand=12&q=a%20b#kop", WebtaakRegels.zonderSleutel("https://x.nl/a?code=abc&maand=12&session_id=9&q=a%20b#kop"));
        is("https://x.nl/a", WebtaakRegels.zonderSleutel("https://x.nl/a?state=1#access_token=2"));
        LocalDate d = LocalDate.of(2027, 1, 5);
        is("31-12-2026", WebtaakRegels.datum("vorige-eind", "dd-mm-jjjj", d));
        is("2026-12-01", WebtaakRegels.datum("vorige-begin", "jjjj-mm-dd", d));
        is("04/01/2027", WebtaakRegels.datum("gisteren", "dd/mm/jjjj", d));
        is("31012027", WebtaakRegels.datum("maand-eind", "ddmmjjjj", d));
        is("01-01-2027", WebtaakRegels.datum("jaar-begin", null, d));
        String telefoon = "Mozilla/5.0 (Linux; Android 16; Pixel 9; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/140.0.0.0 Mobile Safari/537.36";
        is("Mozilla/5.0 (Linux; Android 16; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Mobile Safari/537.36", WebtaakRegels.agent(telefoon, false));
        is("Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36", WebtaakRegels.agent(telefoon, true));
        check(WebtaakRegels.inlogAdres("https://login.energie.nl/") && WebtaakRegels.inlogAdres("https://energie.nl/Inloggen") && !WebtaakRegels.inlogAdres("https://energie.nl/nieuwsbrief"), "inlogpagina");

        File f = File.createTempFile("webtaak", null);
        is("F2026.pdf", new Website("application/pdf", "attachment; filename=F2026.pdf", "%PDF-1.4").haal("https://x.nl/d", f));
        is("%PDF-1.4", new String(Files.readAllBytes(f.toPath())));
        is("bestand.csv", new Website("text/csv; charset=utf-8", null, "a;b").haal("https://x.nl/export", f));
        is(null, new Website("text/html", null, "<h1>Inloggen</h1>").haal("https://x.nl/d", f));
        is(null, new Website("application/pdf", null, "").haal("https://x.nl/d", f));
        is(null, new Website("application/pdf", null, "%PDF-").haal("http://x.nl/d", f));
        check(f.delete(), "opgeruimd");
        is("rapport.csv", WebtaakRegels.naamBij("rapport", "text/csv"));
        is("bestand.pdf", WebtaakRegels.naamBij("", WebtaakRegels.soortVan("%PDF-1.4 x".getBytes(), "application/octet-stream")));

        // Voordoen: wat er van een paar handelingen overblijft.
        WebtaakLijst l = new WebtaakLijst();
        l.erbij(Json.obj("doe", "klik", "wat", doel("link", "Te vroeg")), null);
        is(0, l.aantal());
        l.begin("https://mijn.energie.nl/overzicht?token=x");
        l.erbij(Json.obj("doe", "klik", "wat", doel("link", "Mijn facturen"), "vraag", false), null);
        l.erbij(Json.obj("doe", "vul", "wat", doel("veld", "Zoek"), "tekst", "gas"), null);
        l.erbij(Json.obj("doe", "vul", "wat", doel("veld", "Zoek"), "tekst", "stroom", "enter", true), null);
        l.erbij(Json.obj("doe", "vul", "wat", doel("veld", "Zoek"), "tekst", "stroom"), null);
        l.erbij(Json.obj("doe", "klik", "wat", doel("link", "Factuur december 2026"), "wissel", true, "rij", 3L), null);
        check(l.bestand() && !l.bestand(), "één tik is één bestand");
        l.erbij(Json.obj("doe", "lees", "wat", doel("tekst", ""), "waarde", "111 kWh"), "  ");
        l.erbij(Json.obj("doe", "klik", "wat", doel("knop", "Bestellen"), "vraag", true), null);
        String alles = Json.stringify(l.alles());
        is("[\"open\",\"klik\",\"vul\",\"download\",\"lees\",\"klik\"]", Json.stringify(Json.list(l.alles().stream().map(s -> Json.str(s, "doe")).toArray())));
        check(alles.contains("\"adres\":\"https://mijn.energie.nl/overzicht\"") && alles.contains("\"tekst\":\"stroom\",\"enter\":true") && alles.contains("\"welke\":\"eerste\"") && alles.contains("\"naam\":\"Waarde\"") && alles.endsWith("\"vraag\":true}]"), alles);
        l.terug();
        is(4, l.aantal());
        for (int i = 0; i < 80; i++) l.erbij(Json.obj("doe", "klik", "wat", doel("knop", "Knop " + i)), null);
        check(l.vol && l.alles().size() == WebtaakLijst.MAX, "niet meer dan past");
    }
}
