package nl.eigencloud.app;

import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URLConnection;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

import nl.eigencloud.core.Json;

/** De regels van webtaken die zonder telefoon te testen zijn (WebtaakRegelsTest): waar mag de taak komen, en wat voor bestand is het. */
final class WebtaakRegels {
    private WebtaakRegels() {}

    static final long MAX_BESTAND = 50L * 1024 * 1024;
    /** Alleen in de proefversie van de app: dan mag een nagebootste website op de telefoon zelf, zonder slot. */
    static volatile boolean proef;
    private static final Pattern PROEF = Pattern.compile("(?i)^(http://((?:[a-z0-9-]+\\.)?localhost)(?::\\d+)?)(?:[/?#].*)?$", Pattern.DOTALL);
    /** Wat er in een adres staat om binnen te komen, hoort niet in een stap (zoals zonderSleutel in src/webtaken/stappen.ts). */
    private static final Pattern SLEUTEL = Pattern.compile("(?i)code|state|token|session|ticket|nonce|auth|sid$|key|secret|hash");

    /** De computer in een adres, of "" als de taak daar niets mag. */
    static String host(String url) {
        String h = FactuurRegels.host(url);
        Matcher m = h.isEmpty() && proef && url != null ? PROEF.matcher(url.trim()) : null;
        return m != null && m.matches() ? m.group(2).toLowerCase(Locale.ROOT) : h;
    }

    /** https://naam[:poort], of null. */
    static String herkomst(String url) {
        String h = FactuurRegels.herkomst(url);
        Matcher m = h == null && proef && url != null ? PROEF.matcher(url.trim()) : null;
        return m != null && m.matches() ? m.group(1).toLowerCase(Locale.ROOT) : h;
    }

    static boolean hoortBij(String host, List<String> domeinen) {
        for (String d : domeinen) if (!host.isEmpty() && !d.isEmpty() && (host.equals(d) || host.endsWith("." + d))) return true;
        return false;
    }

    /** "" als de taak hier mag komen, anders waarom niet. {@code domeinen} null: overal, behalve waar het nooit mag (bij het voordoen). */
    static String mag(String url, List<String> domeinen, List<String> nooit) {
        String h = host(url);
        if (h.isEmpty()) return "website";
        if (hoortBij(h.replaceAll("\\.$", ""), nooit)) return "verboden";
        return domeinen == null || hoortBij(h, domeinen) ? "" : "domein";
    }

    /** Van de websites die je cloud noemt alleen die waar je bij het voordoen echt was. Je cloud kan er dus geen bij zetten. */
    static List<String> gezien(List<Object> genoemd, Iterable<String> hosts) {
        List<String> uit = new ArrayList<>();
        for (Object g : genoemd) {
            String d = String.valueOf(g).toLowerCase(Locale.ROOT);
            if (d.indexOf('.') <= 0 && !(proef && d.equals("localhost"))) continue;
            for (String h : hosts) if (hoortBij(h, List.of(d))) { uit.add(d); break; }
        }
        return uit;
    }

    static String zonderSleutel(String url) {
        String anker = url.indexOf('#') < 0 ? "" : url.substring(url.indexOf('#')), voor = url.substring(0, url.length() - anker.length());
        int v = voor.indexOf('?');
        if (v >= 0) {
            StringBuilder q = new StringBuilder();
            for (String deel : voor.substring(v + 1).split("&")) if (!deel.isEmpty() && !SLEUTEL.matcher(deel.split("=", 2)[0]).find()) q.append(q.length() == 0 ? "?" : "&").append(deel);
            voor = voor.substring(0, v) + q;
        }
        String s = voor + (Pattern.compile("(?i)token|code=").matcher(anker).find() ? "" : anker);
        return s.length() > 1000 ? s.substring(0, 1000) : s;
    }

    /** Een pagina waar je zegt wie je bent: dan is een los veld voor je naam het begin van inloggen. */
    static boolean inlogAdres(String url) {
        return url != null && Pattern.compile("(?i)log-?in|sign-?in|logon|aanmeld|inlog|/auth|oauth|sso|//(?:id|auth|account|accounts|login|idp)\\.").matcher(url).find();
    }

    /** De datum die nu bij een stap hoort, zoals datum in src/webtaken/stappen.ts. */
    static String datum(String welke, String vorm, LocalDate dag) {
        LocalDate op;
        switch (welke) {
            case "gisteren": op = dag.minusDays(1); break;
            case "maand-begin": op = dag.withDayOfMonth(1); break;
            case "maand-eind": op = dag.withDayOfMonth(dag.lengthOfMonth()); break;
            case "vorige-begin": op = dag.withDayOfMonth(1).minusMonths(1); break;
            case "vorige-eind": op = dag.withDayOfMonth(1).minusDays(1); break;
            case "jaar-begin": op = dag.withDayOfYear(1); break;
            default: op = dag;
        }
        String j = String.format(Locale.ROOT, "%04d", op.getYear()), m = String.format(Locale.ROOT, "%02d", op.getMonthValue()), d = String.format(Locale.ROOT, "%02d", op.getDayOfMonth());
        switch (vorm == null ? "" : vorm) {
            case "dd/mm/jjjj": return d + "/" + m + "/" + j;
            case "jjjj-mm-dd": return j + "-" + m + "-" + d;
            case "ddmmjjjj": return d + m + j;
            default: return d + "-" + m + "-" + j;
        }
    }

    /** Gegevens als stukje code. */
    static String js(Object o) { return Json.stringify(o).replace("\u2028", "\\u2028").replace("\u2029", "\\u2029"); }

    /** Een functie van een script in de pagina aanroepen, met gegevens die gegevens blijven. */
    static String roep(String functie, Object... met) {
        StringBuilder b = new StringBuilder(functie).append('(');
        for (int i = 0; i < met.length; i++) b.append(i == 0 ? "" : ",").append(js(met[i]));
        return b.append(')').toString();
    }

    /** Het antwoord van het script in de pagina, of leeg als de pagina er even niet is. */
    static Map<String, Object> kaart(String json) {
        try { Map<String, Object> m = json == null || json.isEmpty() ? null : Json.asMap(Json.parse(json)); return m == null ? Json.obj() : m; } catch (RuntimeException e) { return Json.obj(); }
    }

    /** Haalt een bestand op naar {@code doel}. Geeft de naam, of null als er geen bestand kwam. {@code mime} is wat de website zei toen hij het aanbood. */
    static String haal(String url, String disposition, String mime, String referer, String agent, FactuurRegels.Bron bron, File doel) throws IOException {
        String[] naam = {null};
        FactuurRegels.vraag(url, referer, agent, "*/*", bron, (h, u) -> {
            String soort = h.getContentType() == null ? "" : h.getContentType().toLowerCase(Locale.ROOT), kop = h.getHeaderField("Content-Disposition");
            // Een pagina in plaats van het bestand: dan ben je bijvoorbeeld niet meer ingelogd.
            if (soort.startsWith("text/html") && (mime == null || !mime.toLowerCase(Locale.ROOT).startsWith("text/html")) && (kop == null || !kop.toLowerCase(Locale.ROOT).startsWith("attachment"))) return false;
            try (InputStream in = h.getInputStream(); OutputStream uit = new FileOutputStream(doel)) {
                byte[] buf = new byte[64 * 1024];
                long som = 0;
                for (int n; (n = in.read(buf)) > 0; ) {
                    if ((som += n) > MAX_BESTAND) throw new TeGroot();
                    uit.write(buf, 0, n);
                }
                if (som == 0) return false;
            }
            String n = FactuurRegels.naamVan(h, disposition, u);
            naam[0] = n.isEmpty() ? "bestand" + eind(soort) : n;
            return true;
        });
        return naam[0];
    }

    static final class TeGroot extends IOException { private static final long serialVersionUID = 1L; }

    /** Het eind van een bestandsnaam bij een soort bestand. */
    static String eind(String soort) {
        String s = soort.split(";")[0].trim();
        switch (s) {
            case "application/pdf": return ".pdf";
            case "text/csv": return ".csv";
            case "text/xml": case "application/xml": return ".xml";
            case "application/zip": return ".zip";
            case "application/json": return ".json";
            case "image/jpeg": return ".jpg";
            case "image/png": return ".png";
            case "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": return ".xlsx";
            case "application/vnd.ms-excel": return ".xls";
            default: return "";
        }
    }

    /** De naam voor een bestand dat de pagina zelf maakte. */
    static String naamBij(String naam, String soort) {
        String n = FactuurRegels.schoon(naam == null ? "" : naam);
        return n.isEmpty() ? "bestand" + eind(soort) : n.indexOf('.') < 0 && !eind(soort).isEmpty() ? n + eind(soort) : n;
    }

    /** Als een gewone browser: sommige inlogpagina's weigeren een venster in een app. {@code breed}: de website zoals op een computer. */
    static String agent(String eigen, boolean breed) {
        String a = eigen.replace("; wv)", ")").replaceAll("Version/[0-9.]+ ", "");
        return breed ? a.replaceFirst("\\([^)]*\\)", "(X11; Linux x86_64)").replace(" Mobile", "") : a;
    }

    static String soortVan(byte[] b, String mime) {
        if (mime != null && !mime.isEmpty() && !mime.startsWith("application/octet-stream")) return mime;
        try { String s = URLConnection.guessContentTypeFromStream(new java.io.ByteArrayInputStream(b)); return FactuurRegels.isPdf(b) ? "application/pdf" : s == null ? "" : s; } catch (IOException e) { return ""; }
    }
}
