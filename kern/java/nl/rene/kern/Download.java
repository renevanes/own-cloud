package nl.rene.kern;

import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.security.MessageDigest;
import java.util.function.BooleanSupplier;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Een groot bestand downloaden (kern 2.9.0; de nieuwe app en de AI-modellen van Tools): gaat met Range verder waar hij
 * gebleven was, probeert het bij een haperende verbinding een paar keer opnieuw en bewaakt de grootte. Het halve bestand
 * blijft bij een onderbreking staan, ook als de app stopt: een volgende aanroep met hetzelfde bestand gaat daar verder.
 *
 * Of het echt het goede bestand is, controleert de aanroeper daarna altijd zelf met het controlegetal ({@link #sha256});
 * die zorgt ook dat een half bestand van iets anders nooit wordt aangevuld (een eigen naam per versie en adres).
 */
public final class Download {

    private Download() { }

    /** Voortgang: bytes binnen en totaal (0 = onbekend). */
    public interface Stap {
        void stap(long klaar, long totaal);
        /** De verbinding is weg; hij probeert het zo opnieuw, vanaf klaar. Komt tijdens het wachten elke paar seconden. */
        default void wacht(long klaar, long totaal) { }
    }

    /** Afgebroken door de aanroeper ({@code stop}); het halve bestand staat er nog. */
    public static final class Gestopt extends Exception { public Gestopt() { super("Gestopt"); } }

    /** Na een paar pogingen nog steeds geen verbinding (de reden staat in getCause); het halve bestand staat er nog. */
    public static final class Offline extends Exception { public Offline(Throwable reden) { super("Geen verbinding", reden); } }

    /** Geen ruimte meer op de telefoon; het halve bestand staat er nog. */
    public static final class GeenRuimte extends Exception { public GeenRuimte(Throwable reden) { super("Te weinig opslag", reden); } }

    /** Een fout waarbij opnieuw proberen niet helpt. http = de code van de server, of 0 (het bestand zelf klopt niet). */
    public static final class Fataal extends Exception {
        public final int http;
        public Fataal(String m) { this(m, 0); }
        public Fataal(String m, int http) { super(m); this.http = http; }
    }

    /** Hoe lang wachten voor een nieuwe poging (ms); daarna geeft hij het op ({@link Offline}). */
    static final long[] WACHT = {3_000, 10_000, 30_000, 60_000};
    /** Tijdens het wachten zo vaak een teken van leven. */
    private static final long TEKEN_MS = 5_000;

    /**
     * Downloadt url naar deel; staat er al een stuk, dan gaat hij daar verder. grootte = hoe groot het bestand precies
     * hoort te zijn (0 = onbekend: dan telt wat de server zegt), max = hoe groot het hooguit mag zijn (0 = geen grens),
     * stop: true = afbreken. Komt alleen gewoon terug als het hele bestand er staat; volgt doorverwijzingen alleen naar https.
     */
    public static void haal(String url, File deel, long grootte, long max, Stap p, BooleanSupplier stop) throws Exception {
        haal(url, deel, grootte, max, p, stop, WACHT);
    }

    static void haal(String url, File deel, long grootte, long max, Stap p, BooleanSupplier stop, long[] wacht) throws Exception {
        int poging = 0;
        long verst = deel.isFile() ? deel.length() : 0;
        long[] totaal = {grootte};
        while (true) {
            if (stop.getAsBoolean()) throw new Gestopt();
            try {
                eenKeer(url, deel, grootte, max, p, stop, totaal);
                return;
            } catch (IOException e) {
                if (geenRuimte(e)) throw new GeenRuimte(e);
                // Verbinding weg of haperend: zo meteen verder waar hij was. Kwam hij verder dan ooit, dan telt het
                // opnieuw proberen weer vanaf het begin (een paar korte haperingen in een uur breken hem niet af; een
                // server die niet hervat en steeds op hetzelfde punt stopt, houdt hem ook niet eindeloos bezig).
                long er = deel.isFile() ? deel.length() : 0;
                if (er > verst) { verst = er; poging = 0; }
                if (poging >= wacht.length) throw new Offline(e);
                long tot = nu() + wacht[poging++], teken = nu();
                p.wacht(er, totaal[0]);
                while (nu() < tot) {
                    if (stop.getAsBoolean()) throw new Gestopt();
                    if (nu() - teken >= TEKEN_MS) { teken = nu(); p.wacht(er, totaal[0]); }
                    Thread.sleep(Math.max(1, Math.min(250, tot - nu())));
                }
            }
        }
    }

    /** Een klok die niet verspringt als de tijd van de telefoon verandert. */
    private static long nu() { return System.nanoTime() / 1_000_000L; }

    private static void eenKeer(String url, File deel, long grootte, long max, Stap p, BooleanSupplier stop, long[] weet) throws Exception {
        long er = deel.isFile() ? deel.length() : 0;
        if ((grootte > 0 && er > grootte) || (max > 0 && er > max)) { weg(deel); er = 0; } // groter dan het hoort: opnieuw
        if (grootte > 0 && er == grootte) { p.stap(er, grootte); return; }
        HttpURLConnection h = open(url, er);
        try {
            int code = h.getResponseCode();
            String bereik = h.getHeaderField("Content-Range");
            if (code == 416 && er > 0) {
                // Zonder vooraf bekende grootte: het hele bestand stond er al (de app stopte net na het downloaden)
                if (grootte <= 0 && bereikTotaal(bereik) == er) { p.stap(er, er); return; }
                weg(deel); // het stuk dat er stond past niet: opnieuw
                throw new IOException("opnieuw beginnen");
            }
            boolean verder = false;
            long heel = -1;
            if (code == 206) {
                heel = bereikTotaal(bereik);
                if (grootte > 0 && heel >= 0 && heel != grootte) throw new Fataal("Onverwachte grootte van de download");
                verder = er > 0 && bereikBegin(bereik) == er;
                if (!verder) { heel = -1; h.disconnect(); weg(deel); h = open(url, 0); code = h.getResponseCode(); }
            }
            if (!verder && code != 200) { // 200: de server hervat niet, van voren af aan
                if (code >= 500 || code == 429 || code == 408) throw new IOException("HTTP " + code);
                throw new Fataal("Download mislukt (HTTP " + code + ")", code);
            }
            long lengte = h.getContentLengthLong();
            long begin = verder ? er : 0;
            long totaal = grootte > 0 ? grootte : heel > 0 ? heel : lengte > 0 ? begin + lengte : 0;
            if (grootte > 0 && lengte > 0 && begin + lengte != grootte) throw new Fataal("Onverwachte grootte van de download");
            if (max > 0 && totaal > max) throw new Fataal("Download te groot");
            weet[0] = totaal;
            long klaar = begin;
            p.stap(klaar, totaal);
            try (InputStream in = h.getInputStream(); FileOutputStream uit = new FileOutputStream(deel, verder)) {
                byte[] buf = new byte[1 << 16];
                int n;
                while ((n = in.read(buf)) != -1) {
                    if (stop.getAsBoolean()) throw new Gestopt();
                    if (grootte > 0 && klaar + n > grootte) throw new Fataal("Download groter dan verwacht");
                    if (max > 0 && klaar + n > max) throw new Fataal("Download te groot");
                    uit.write(buf, 0, n);
                    klaar += n;
                    p.stap(klaar, totaal);
                }
                uit.getFD().sync();
            }
            if (totaal > 0 && klaar < totaal) throw new IOException("verbinding verbroken bij " + klaar + " van " + totaal);
        } finally { h.disconnect(); }
    }

    /** Lukt weggooien niet, dan nooit achter het oude stuk verder schrijven. */
    private static void weg(File deel) throws Fataal {
        if (!deel.delete() && deel.exists()) throw new Fataal("Oude download weggooien lukt niet");
    }

    /** Verbinding openen, doorverwijzingen zelf volgen (alleen naar https), met Range als er al een stuk is. */
    private static HttpURLConnection open(String url, long vanaf) throws Exception {
        for (int stap = 0; stap < 8; stap++) {
            HttpURLConnection h = (HttpURLConnection) new URL(url).openConnection();
            h.setInstanceFollowRedirects(false);
            h.setConnectTimeout(20_000);
            h.setReadTimeout(60_000);
            h.setUseCaches(false);
            h.setRequestProperty("User-Agent", Kern.naam().replaceAll("[^ -~]", "")); // alleen gewone tekens in een kop
            h.setRequestProperty("Accept-Encoding", "identity");
            if (vanaf > 0) h.setRequestProperty("Range", "bytes=" + vanaf + "-");
            int code = h.getResponseCode();
            String naar = h.getHeaderField("Location");
            if (code >= 300 && code < 400 && naar != null) {
                h.disconnect();
                url = new URL(new URL(url), naar).toString();
                if (!url.startsWith("https://")) throw new Fataal("Download mislukt: onveilige doorverwijzing");
                continue;
            }
            return h;
        }
        throw new Fataal("Download mislukt: te veel doorverwijzingen");
    }

    /** Is de opslag vol (ENOSPC)? Dan helpt opnieuw verbinden niet. Zuiver (getest). */
    public static boolean geenRuimte(Throwable e) {
        for (int i = 0; e != null && i < 5; i++, e = e.getCause()) {
            if (e instanceof GeenRuimte) return true;
            String m = String.valueOf(e.getMessage());
            if (m.contains("ENOSPC") || m.toLowerCase(java.util.Locale.ROOT).contains("no space left")) return true;
        }
        return false;
    }

    /** SHA-256 van een bestand, in kleine letters. */
    public static String sha256(File f) throws Exception {
        MessageDigest d = MessageDigest.getInstance("SHA-256");
        try (InputStream in = new FileInputStream(f)) {
            byte[] buf = new byte[1 << 16];
            int n;
            while ((n = in.read(buf)) != -1) d.update(buf, 0, n);
        }
        StringBuilder s = new StringBuilder();
        for (byte b : d.digest()) s.append(String.format(java.util.Locale.ROOT, "%02x", b));
        return s.toString();
    }

    /** "bytes 100-199/200" of "bytes *&#47;200" → 200; onbekend ("*") of ongeldig: -1. Zuiver (getest). */
    static long bereikTotaal(String cr) {
        if (cr == null) return -1;
        Matcher m = Pattern.compile("^bytes (?:\\d{1,18}-\\d{1,18}|\\*)/(\\d{1,18})$").matcher(cr.trim());
        return m.matches() ? Long.parseLong(m.group(1)) : -1;
    }

    /** "bytes 100-199/200" → 100; anders -1. Zuiver (getest). */
    static long bereikBegin(String cr) {
        if (cr == null) return -1;
        Matcher m = Pattern.compile("^bytes (\\d{1,18})-\\d{1,18}/(\\d{1,18}|\\*)$").matcher(cr.trim());
        return m.matches() ? Long.parseLong(m.group(1)) : -1;
    }
}
