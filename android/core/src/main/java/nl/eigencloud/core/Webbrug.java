package nl.eigencloud.core;

import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;

/**
 * Verbinden voor de gedeelde console-code (src/console/telefoon/brug.ts), die zelf geen internet heeft. Grote bestanden van de ene opslag naar de
 * andere gaan via een tijdelijk bestand op de telefoon: die komen nooit in het geheugen.
 */
public final class Webbrug {
    /** Zoveel blijft er altijd vrij op de telefoon. */
    private static final long RUIMTE = 64L * 1024 * 1024;
    private final File map;
    private final Map<Integer, File> bestanden = new ConcurrentHashMap<>();

    /** {@code map} is alleen voor deze klasse; wat er van een vorige keer nog in staat, gaat weg. */
    public Webbrug(File map) {
        this.map = map;
        File[] oud = map.listFiles((d, naam) -> naam.startsWith("kopie-"));
        if (oud != null) for (File f : oud) f.delete();
    }

    /**
     * {@code {method, url, headers, body (base64), ms}} → {@code {status, headers, body}} of {@code {fout}}. Met {@code naarBestand} gaat een goed
     * antwoord naar een bestand: {@code {status, headers, bestand: {id, size, sha256, md5}}}. Met {@code vanBestand} (zo'n id) gaat dat de deur uit.
     */
    public Map<String, Object> http(int nr, String json) {
        try {
            Map<String, Object> v = Json.parseObject(json), h = Json.map(v, "headers");
            Map<String, String> kop = new LinkedHashMap<>();
            if (h != null) for (Map.Entry<String, Object> e : h.entrySet()) kop.put(e.getKey(), String.valueOf(e.getValue()));
            String body = Json.str(v, "body"), url = Json.str(v, "url");
            int ms = Json.num(v, "ms").intValue();
            if (url == null || !url.matches("https?://.*")) throw new IOException("Ongeldig adres");
            if (Boolean.TRUE.equals(v.get("naarBestand"))) return haal(nr, url, kop, ms, Json.num(v, "verwacht"));
            Http.Response r = v.get("vanBestand") != null ? stuur(Json.num(v, "vanBestand").intValue(), Json.str(v, "method"), url, kop, ms)
                    : Http.request(Json.str(v, "method"), url, kop, body == null ? null : Bytes.fromBase64(body), ms);
            return antwoord(r);
        } catch (IOException | RuntimeException e) {
            return Json.obj("fout", e.getMessage() == null ? "Geen verbinding" : e.getMessage());
        }
    }

    /** Een tijdelijk bestand is niet meer nodig. */
    public void weg(int id) {
        File f = bestanden.remove(id);
        if (f != null) f.delete();
    }

    private static Map<String, Object> antwoord(Http.Response r) {
        return Json.obj("status", (long) r.status, "headers", new LinkedHashMap<String, Object>(r.headers), "body", Bytes.base64(r.body));
    }

    private static MessageDigest som(String soort) {
        try { return MessageDigest.getInstance(soort); } catch (NoSuchAlgorithmException e) { throw new IllegalStateException(e); }
    }

    private Map<String, Object> haal(int nr, String url, Map<String, String> kop, int ms, Number verwacht) throws IOException {
        map.mkdirs();
        if (verwacht != null && verwacht.longValue() > map.getUsableSpace() - RUIMTE) throw new IOException("Niet genoeg tijdelijke ruimte om dit bestand veilig over te zetten");
        HttpURLConnection c = Http.open("GET", url, kop, ms);
        File f = new File(map, "kopie-" + nr);
        boolean goed = false;
        try {
            int status = c.getResponseCode();
            if (status != 200) return antwoord(Http.lees(c, "GET"));
            MessageDigest sha = som("SHA-256"), md5 = som("MD5");
            long n = 0;
            try (InputStream in = c.getInputStream(); OutputStream out = new FileOutputStream(f)) {
                byte[] b = new byte[128 * 1024];
                for (int k; (k = in.read(b)) != -1; n += k) { out.write(b, 0, k); sha.update(b, 0, k); md5.update(b, 0, k); }
            }
            long hoort = c.getContentLengthLong();
            if (hoort >= 0 && hoort != n) throw new IOException("Verbinding onverwacht gesloten");
            bestanden.put(nr, f);
            goed = true;
            return Json.obj("status", (long) status, "headers", Json.obj(), "bestand", Json.obj("id", (long) nr, "size", n, "sha256", Bytes.hex(sha.digest()), "md5", Bytes.base64(md5.digest())));
        } finally {
            c.disconnect();
            if (!goed) f.delete();
        }
    }

    private Http.Response stuur(int id, String method, String url, Map<String, String> kop, int ms) throws IOException {
        File f = bestanden.get(id);
        if (f == null) throw new IOException("Het tijdelijke bestand is er niet meer");
        HttpURLConnection c = Http.open(method, url, kop, ms);
        try {
            c.setDoOutput(true);
            c.setFixedLengthStreamingMode(f.length());
            try (InputStream in = new FileInputStream(f); OutputStream out = c.getOutputStream()) {
                byte[] b = new byte[128 * 1024];
                for (int k; (k = in.read(b)) != -1;) out.write(b, 0, k);
            }
            return Http.lees(c, method);
        } finally {
            c.disconnect();
        }
    }
}
