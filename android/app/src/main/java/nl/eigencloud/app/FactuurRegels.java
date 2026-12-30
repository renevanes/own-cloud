package nl.eigencloud.app;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URI;
import java.net.URISyntaxException;
import java.net.URL;
import java.net.URLDecoder;
import java.util.List;
import java.util.Locale;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

import nl.eigencloud.core.Json;

/** De regels van facturen ophalen die zonder telefoon te testen zijn: waar mag iets ingevuld worden, en wat is een pdf (FactuurRegelsTest). */
final class FactuurRegels {
    private FactuurRegels() {}

    static final int MAX_PDF = 15 * 1024 * 1024;
    /** Wat er in plaats van "ok" terugkomt als de pagina intussen ergens anders is. */
    static final String ANDERE = "andere website";

    /** De computer in een https-adres, of "" als het geen gewoon https-adres is. */
    static String host(String url) {
        if (url == null) return "";
        try {
            URI u = new URI(url.trim());
            return "https".equalsIgnoreCase(u.getScheme()) && u.getHost() != null ? u.getHost().toLowerCase(Locale.ROOT) : "";
        } catch (URISyntaxException e) {
            // Een echte pagina kan rare tekens in het adres hebben: dan alleen het stuk voor het pad, zonder gebruikersnaam.
            Matcher m = Pattern.compile("(?i)^https://([a-z0-9.-]+)(?::\\d+)?(?:[/?#].*)?$", Pattern.DOTALL).matcher(url.trim());
            return m.matches() ? m.group(1).toLowerCase(Locale.ROOT) : "";
        }
    }

    /** Staat dit adres op een website van de leverancier, met https? Alleen daar vult de app iets in. */
    static boolean eigenSite(String url, List<String> domeinen) {
        return WebtaakRegels.hoortBij(WebtaakRegels.host(url), domeinen); // een adres zonder https telt nergens, behalve in de proefversie van de app
    }

    /** https://naam[:poort] van een adres dat {@link #eigenSite} goedkeurde. */
    static String herkomst(String url) {
        Matcher m = url == null ? null : Pattern.compile("(?i)^https://([a-z0-9.-]+(?::\\d+)?)(?:[/?#]|$)").matcher(url.trim());
        return m != null && m.find() ? "https://" + m.group(1).toLowerCase(Locale.ROOT).replaceAll(":443$", "") : null;
    }

    /**
     * De pdf bij een factuurpagina van Stripe, waar veel (Amerikaanse) diensten hun facturen laten staan: hetzelfde kenmerk op een ander adres
     * (hosted_invoice_url en invoice_pdf in docs.stripe.com/api/invoices/object). Null als het zo'n pagina niet is.
     */
    static String stripePdf(String url) {
        Matcher m = url == null ? null : Pattern.compile("(?i)^https://(?:invoice\\.stripe\\.com/i|pay\\.stripe\\.com/invoice)/(acct_[a-z0-9]+/[a-z0-9_,%-]+)(?:/pdf)?/?(?:\\?s=([a-z]+))?(?:[?&#].*)?$").matcher(url.trim());
        return m != null && m.matches() ? "https://pay.stripe.com/invoice/" + m.group(1) + "/pdf?s=" + (m.group(2) == null ? "ap" : m.group(2)) : null;
    }

    /** Invullen, maar alleen als de pagina in dezelfde stap nog op de website staat die net is nagekeken. */
    static String vulJs(String soort, String waarde, String cfg, String url) { return vulOp(WebtaakRegels.herkomst(url), soort, waarde, cfg); }

    static String vulOp(String h, String soort, String waarde, String cfg) {
        if (h == null) return js(ANDERE);
        return "(location.origin===" + js(h) + "?__fr.vul(" + js(soort) + "," + js(waarde) + "," + cfg + "):" + js(ANDERE) + ")";
    }

    /** Tekst voor in een script; ook veilig in een regel die anders zou breken. */
    static String js(String s) { return Json.quote(s == null ? "" : s).replace("\u2028", "\\u2028").replace("\u2029", "\\u2029"); }

    static boolean isPdf(byte[] b) {
        if (b == null) return false;
        for (int i = 0; i < Math.min(1024, b.length - 4); i++)
            if (b[i] == '%' && b[i + 1] == 'P' && b[i + 2] == 'D' && b[i + 3] == 'F' && b[i + 4] == '-') return true;
        return false;
    }

    /** De bestandsnaam uit Content-Disposition, of "". */
    static String naamUit(String disposition) {
        if (disposition == null) return "";
        Matcher m = Pattern.compile("(?i)filename\\*\\s*=\\s*(?:UTF-8|ISO-8859-1)?''([^;]+)").matcher(disposition);
        if (m.find()) try { return schoon(URLDecoder.decode(m.group(1).trim().replace("+", "%2B"), "UTF-8")); } catch (java.io.UnsupportedEncodingException | IllegalArgumentException e) { /* dan de gewone */ }
        m = Pattern.compile("(?i)filename\\s*=\\s*(?:\"([^\"]*)\"|([^;]+))").matcher(disposition);
        return m.find() ? schoon(m.group(1) != null ? m.group(1) : m.group(2)) : "";
    }

    /** Uit het adres, als daar een echte naam met een cijfer in staat. */
    static String naamUitAdres(String url) {
        String p = url == null ? "" : url.replaceAll("[?#].*$", "");
        String n = p.substring(p.lastIndexOf('/') + 1);
        return n.matches("(?i).*\\d.*\\.pdf") ? schoon(n) : "";
    }

    static String schoon(String naam) {
        String n = naam.replaceAll("[\\p{Cntrl}\"*/:<>?\\\\|]", "_").replaceAll("\\s+", " ").trim();
        return n.length() > 120 ? n.substring(0, 120) : n;
    }

    /** Waar een download vandaan komt en heen gaat; in de app het netwerk, in de test een nagebootste website. */
    interface Bron {
        HttpURLConnection open(String url) throws IOException;
        String cookie(String url);
        void zetCookie(String url, String waarde);
        boolean neem(byte[] data, String naam);
    }

    /** Haalt een pdf op. Alleen waar als er echt een pdf is aangenomen; een foutpagina of een rondje doorsturen telt niet. */
    static boolean haal(String url, String disposition, String referer, String agent, Bron bron) throws IOException {
        String stripe = stripePdf(url);
        return vraag(stripe == null ? url : stripe, referer, agent, "application/pdf,*/*", bron, (h, u) -> {
            byte[] b;
            try (InputStream in = h.getInputStream()) { b = lees(in); }
            return isPdf(b) && bron.neem(b, naamVan(h, disposition, u));
        });
    }

    /** Wat er met een goed antwoord gebeurt; {@code url} is het adres na het doorsturen. */
    interface Antwoord { boolean neem(HttpURLConnection h, String url) throws IOException; }

    /** Een adres opvragen zoals de website dat zelf zou doen, met zijn cookies, ook als hij een paar keer doorstuurt. Alleen met https. */
    static boolean vraag(String url, String referer, String agent, String soort, Bron bron, Antwoord antwoord) throws IOException {
        String u = url;
        for (int hop = 0; hop < 6; hop++) {
            if (WebtaakRegels.host(u).isEmpty()) return false;
            HttpURLConnection h = bron.open(u);
            try {
                h.setInstanceFollowRedirects(false);
                h.setConnectTimeout(20_000);
                h.setReadTimeout(60_000);
                h.setRequestProperty("User-Agent", agent);
                h.setRequestProperty("Accept", soort);
                String ck = bron.cookie(u);
                if (ck != null) h.setRequestProperty("Cookie", ck);
                if (referer != null && host(referer).equals(host(u))) h.setRequestProperty("Referer", referer);
                int code = h.getResponseCode();
                List<String> zet = h.getHeaderFields().get("Set-Cookie");
                if (zet != null) for (String z : zet) bron.zetCookie(u, z);
                if (code >= 300 && code < 400 && h.getHeaderField("Location") != null) {
                    u = new URL(new URL(u), h.getHeaderField("Location")).toString();
                    continue;
                }
                return code >= 200 && code < 300 && antwoord.neem(h, u);
            } finally {
                h.disconnect();
            }
        }
        return false;
    }

    /** De naam die de website het bestand geeft, of "". */
    static String naamVan(HttpURLConnection h, String disposition, String url) {
        String naam = naamUit(h.getHeaderField("Content-Disposition"));
        if (naam.isEmpty()) naam = naamUit(disposition);
        return naam.isEmpty() ? naamUitAdres(url) : naam;
    }

    private static byte[] lees(InputStream in) throws IOException {
        ByteArrayOutputStream uit = new ByteArrayOutputStream();
        byte[] buf = new byte[64 * 1024];
        for (int n; (n = in.read(buf)) > 0; ) {
            if (uit.size() + n > MAX_PDF) throw new IOException("Bestand te groot");
            uit.write(buf, 0, n);
        }
        return uit.toByteArray();
    }
}
