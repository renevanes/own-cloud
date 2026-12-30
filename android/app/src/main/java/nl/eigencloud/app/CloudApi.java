package nl.eigencloud.app;

import android.content.Context;
import android.webkit.CookieManager;

import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.Locale;
import java.util.Map;

import nl.eigencloud.core.Bytes;
import nl.eigencloud.core.Http;
import nl.eigencloud.core.Json;

/**
 * De cloud-API vanuit de achtergrond (foto-back-up, agenda, meldingen). Inloggen gebeurt in de app zelf (of door
 * {@link CloudLogin}); het sessie-token uit dat cookie werkt ook als Bearer-token (zie src/auth.ts).
 */
final class CloudApi {
    final String base;
    private final String token, taal;

    static final class NotLoggedIn extends IOException {
        private static final long serialVersionUID = 1L;

        NotLoggedIn() { super("Niet ingelogd in de app"); }
    }

    /**
     * De cloud antwoordde, maar deed het niet. {@link #definitief}: nog eens proberen helpt niet (bijvoorbeeld een agenda
     * die je alleen mag lezen). Al het andere (geen verbinding, de cloud werkt zich net bij) gaat later vanzelf goed: dan
     * mag er op de telefoon niets weg. Dat geldt ook als de eigenaar van de cloud de app voor je uit zette ({@link #appUit}): die kan weer aan.
     */
    static final class Refused extends IOException {
        private static final long serialVersionUID = 1L;
        final int status;
        final boolean appUit;

        Refused(int status, String message) { this(status, message, false); }

        Refused(int status, String message, boolean appUit) {
            super(message);
            this.status = status;
            this.appUit = appUit;
        }

        boolean definitief() { return !appUit && status >= 400 && status < 500 && status != 408 && status != 429; }
    }

    /** Het bestand op de telefoon was niet te lezen (dus geen probleem met de cloud of de verbinding). */
    static final class Unreadable extends IOException {
        private static final long serialVersionUID = 1L;

        Unreadable(IOException cause) { super(cause.getMessage(), cause); }
    }

    private CloudApi(String base, String token, String taal) {
        this.base = base;
        this.token = token;
        this.taal = taal;
    }

    /** De cloud van deze Context ({@link Clouds}). null als er nog geen cloud gekoppeld is of je niet bent ingelogd. */
    static CloudApi fromApp(Context c) {
        String base = Prefs.cloudUrl(c);
        if (base == null || !Kastje.klaar(c)) return null;
        String token = sessionToken(base);
        return token == null || afgemeld(token) ? null : new CloudApi(base, token, Taal.nu(c));
    }

    /** Sessie → wanneer je ermee uitlogde. */
    private static final Map<String, Long> AFGEMELD = new java.util.concurrent.ConcurrentHashMap<>();

    /**
     * Je logt uit. De sessie blijft nog even geldig, tot de cloud het afmelden heeft verwerkt; wat op de achtergrond loopt mag
     * er dan al niets meer mee ophalen, anders staat je agenda na het uitloggen weer op het beginscherm. Lukt het afmelden
     * niet (geen verbinding), dan ben je nog ingelogd en gaat alles na een minuut weer gewoon verder.
     */
    static void meldAf(String base) {
        if (base == null) return;
        String token = sessionToken(base);
        if (token != null) AFGEMELD.put(token, System.currentTimeMillis());
    }

    boolean afgemeld() { return afgemeld(token); }

    private static boolean afgemeld(String token) {
        Long om = token == null ? null : AFGEMELD.get(token);
        return om != null && System.currentTimeMillis() - om < 60_000;
    }

    static String sessionToken(String base) {
        String v = cookie(base, "session");
        if (v == null) return null;
        // Token = "<verloopt-ms>.<handtekening>"
        int dot = v.indexOf('.');
        try { return dot > 0 && Long.parseLong(v.substring(0, dot)) < System.currentTimeMillis() ? null : v; } catch (NumberFormatException e) { return null; }
    }

    /** Wat de cloud in deze app onthoudt onder een naam, of null. */
    static String cookie(String base, String naam) {
        String cookies;
        if (base == null) return null;
        try { cookies = CookieManager.getInstance().getCookie(base); } catch (RuntimeException e) { return null; }
        if (cookies == null) return null;
        for (String part : cookies.split(";")) {
            String p = part.trim();
            if (p.startsWith(naam + "=")) return p.substring(naam.length() + 1);
        }
        return null;
    }

    /**
     * Maakt van wat iemand intypt een cloud-adres: "vanes.nl" of "cloud.vanes.nl" → https://cloud.vanes.nl.
     * Alleen HTTPS, behalve voor een test-server op je eigen netwerk/emulator.
     */
    static String normalize(String input) {
        String s = input == null ? "" : input.trim().toLowerCase(Locale.ROOT);
        s = s.replaceAll("/+$", "");
        if (s.isEmpty()) throw new IllegalArgumentException("Vul het adres van je cloud in");
        if (!s.contains("://")) {
            String host = s.replaceAll("/.*$", "");
            if (!host.startsWith("cloud.") && host.chars().filter(ch -> ch == '.').count() == 1) s = "cloud." + s;
            s = "https://" + s;
        }
        URL u;
        try { u = new URL(s); } catch (IOException e) { throw new IllegalArgumentException("Dat is geen geldig adres"); }
        boolean local = u.getHost().equals("10.0.2.2") || u.getHost().equals("localhost") || u.getHost().startsWith("192.168.");
        if (!"https".equals(u.getProtocol()) && !local) throw new IllegalArgumentException("Je cloud moet via https bereikbaar zijn");
        return u.getProtocol() + "://" + u.getHost() + (u.getPort() == -1 ? "" : ":" + u.getPort());
    }

    /** Controleert of er echt een Eigen Cloud op dit adres draait. */
    static void probe(String base) throws IOException {
        Http.Response r;
        try {
            r = Http.request("GET", base + "/api/me", null, null, 10_000);
        } catch (IOException e) {
            throw new IOException("Geen verbinding met " + base.replaceFirst("^https?://", "") + ". Klopt het adres, en draait je cloud?");
        }
        boolean json = String.valueOf(r.headers.get("content-type")).contains("json");
        if (!(r.status == 401 || r.status == 200) || !json) throw new IOException("Op dat adres draait geen Eigen Cloud");
    }

    String token() { return token; }

    private Map<String, String> auth() { return Http.headers("authorization", "Bearer " + token, "accept", "application/json", "accept-language", taal); }

    Object getJson(String path) throws IOException {
        Http.Response r = Http.request("GET", base + path, auth(), null, 30_000);
        if (r.status == 401) throw new NotLoggedIn();
        if (!r.ok()) throw new IOException(path + " → " + r.status);
        return Json.parse(r.text());
    }

    /** Als {@link #getJson}, maar null als de cloud dit (nog) niet kent: de app kan nieuwer zijn dan je cloud. */
    Object getOrNull(String path) throws IOException {
        Http.Response r = Http.request("GET", base + path, auth(), null, 30_000);
        if (r.status == 404) return null;
        if (r.status == 401) throw new NotLoggedIn();
        if (!r.ok()) throw new IOException(path + " → " + r.status);
        return Json.parse(r.text());
    }

    /** Een antwoord dat niet in het geheugen past. Wie het leest doet de stroom zelf dicht, dan blijft de verbinding bruikbaar voor het volgende. */
    HttpURLConnection stroom(String path) throws IOException {
        HttpURLConnection c = (HttpURLConnection) new URL(base + path).openConnection();
        c.setInstanceFollowRedirects(false);
        c.setUseCaches(false);
        c.setConnectTimeout(20_000);
        c.setReadTimeout(120_000);
        c.setRequestProperty("authorization", "Bearer " + token);
        c.setRequestProperty("accept-language", taal);
        return c;
    }

    /** De foto van een contact, of null als die er niet (meer) is. */
    byte[] contactFoto(String id, String revision) throws IOException {
        Http.Response r = Http.request("GET", base + "/api/contacts/" + id + "/foto?v=" + revision, auth(), null, 30_000);
        if (r.status == 401) throw new NotLoggedIn();
        if (r.status == 404) return null;
        if (!r.ok()) throw new IOException("contactfoto → " + r.status);
        return r.body;
    }

    /** POST/DELETE met JSON (body mag null zijn). Geeft het antwoord terug; een fout van de cloud als IOException met zijn uitleg. */
    Object sendJson(String method, String path, Object body) throws IOException {
        Map<String, String> h = auth();
        // Ook zonder inhoud altijd JSON sturen: anders zet Android er zelf een formuliertype bij, en dat weigert de cloud (415).
        h.put("content-type", "application/json");
        byte[] data = Bytes.utf8(Json.stringify(body != null ? body : Json.obj()));
        Http.Response r = Http.request(method, base + path, h, data, 30_000);
        if (r.status == 401) throw new NotLoggedIn();
        Object res;
        try {
            res = r.text().isEmpty() ? null : Json.parse(r.text());
        } catch (RuntimeException e) { // bijvoorbeeld een foutpagina van de webserver terwijl de cloud herstart
            if (r.ok()) throw new IOException("Onverwacht antwoord van " + path);
            res = null;
        }
        if (!r.ok()) { String e = Json.str(res, "error"); throw new Refused(r.status, e != null ? e : path + " → " + r.status, Json.str(res, "appUit") != null); }
        return res;
    }

    private static int read(InputStream in, byte[] buf) throws IOException {
        try { return in.read(buf); } catch (IOException e) { throw new Unreadable(e); }
    }

    /** Fotobestand naar /api/photos/upload (multipart, gestreamd). Geeft het resultaat per bestand terug. {@code map} = de map op de telefoon: die kan bij een omgeving horen. */
    Map<String, Object> upload(String map, String filename, String mime, long lastModified, InputStream in, long size) throws IOException {
        return upload("/api/photos/upload", map, filename, mime, lastModified, in, size);
    }

    /** Elk soort bestand naar Bestanden (bovenste map). */
    Map<String, Object> uploadFile(String filename, String mime, long lastModified, InputStream in) throws IOException {
        return upload("/api/bestanden/upload", null, filename, mime, lastModified, in, -1);
    }

    /** Een opgehaalde factuur ({@link FactuurRun}). */
    Map<String, Object> uploadPdf(String path, String filename, InputStream in, long size) throws IOException {
        return upload(path, null, filename, "application/pdf", System.currentTimeMillis(), in, size);
    }

    /** Wat een webtaak op deze telefoon ophaalde ({@link WebtaakRun}). */
    Map<String, Object> uploadBestand(String path, String filename, InputStream in, long size) throws IOException {
        return upload(path, null, filename, null, System.currentTimeMillis(), in, size);
    }

    private Map<String, Object> upload(String path, String map, String filename, String mime, long lastModified, InputStream in, long size) throws IOException {
        String boundary = "eigen" + Bytes.hex(Bytes.random(12));
        String safeName = filename.replaceAll("[\"\\r\\n]", "_");
        byte[] head = Bytes.utf8("--" + boundary + "\r\nContent-Disposition: form-data; name=\"lastModified\"\r\n\r\n" + lastModified + "\r\n"
                + "--" + boundary + "\r\nContent-Disposition: form-data; name=\"file\"; filename=\"" + safeName + "\"\r\nContent-Type: " + (mime == null ? "application/octet-stream" : mime) + "\r\n\r\n");
        byte[] tail = Bytes.utf8("\r\n--" + boundary + "--\r\n");
        HttpURLConnection c = (HttpURLConnection) new URL(base + path).openConnection();
        try {
            c.setRequestMethod("POST");
            c.setConnectTimeout(20_000);
            c.setReadTimeout(300_000);
            c.setDoOutput(true);
            c.setRequestProperty("authorization", "Bearer " + token);
            c.setRequestProperty("accept-language", taal);
            c.setRequestProperty("content-type", "multipart/form-data; boundary=" + boundary);
            if (map != null && !map.isEmpty()) c.setRequestProperty("x-telefoonmap", java.net.URLEncoder.encode(map, "UTF-8").replace("+", "%20"));
            if (size >= 0) c.setFixedLengthStreamingMode(head.length + size + tail.length);
            else c.setChunkedStreamingMode(256 * 1024);
            try (OutputStream os = c.getOutputStream()) {
                os.write(head);
                byte[] buf = new byte[256 * 1024];
                int n;
                while ((n = read(in, buf)) > 0) os.write(buf, 0, n);
                os.write(tail);
            }
            int status = c.getResponseCode();
            if (status == 401) throw new NotLoggedIn();
            InputStream rin = status >= 400 ? c.getErrorStream() : c.getInputStream();
            String text = rin == null ? "" : Bytes.utf8(Bytes.readAll(rin));
            // Groot bestand: staat in je cloud, alleen loopt de tweede kopie nog. Opnieuw sturen is niet nodig.
            if (status == 503 && text.contains("\"uncertain\":true")) return Json.obj();
            if (status == 403 && text.contains("\"appUit\":")) throw new Refused(status, "Deze app staat voor jou uit. De eigenaar van de cloud kan dat veranderen.", true);
            if (status >= 300) throw new Refused(status, status == 507 ? "Je cloud heeft geen ruimte meer" : "Uploaden mislukt (" + status + ")");
            Object res = Json.parse(text);
            java.util.List<Object> l = Json.asList(res);
            if (l != null) return l.isEmpty() ? Json.obj() : Json.asMap(l.get(0));
            Map<String, Object> een = Json.asMap(res); // bij een webtaak: geen lijst, wel of het nieuw was
            return een == null ? Json.obj() : een;
        } finally {
            c.disconnect();
        }
    }
}
