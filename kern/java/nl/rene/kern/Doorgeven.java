package nl.rene.kern;

import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;

/**
 * Iets (een melding, feedback) doorgeven aan een eigen doorgeefadres (bijv. een kleine worker): een https-adres
 * dat de app zelf kiest en dat het verder zet (bijv. als issue in een privé repository), zodat er geen sleutel op de
 * telefoon hoeft. Een tweede bestemming naast {@link Statistiek} (privé repository met een sleutel).
 *
 * Alleen https, geen doorverwijzingen (het verzoek gaat nooit naar een ander adres), begrensd in grootte en tijd, met
 * de kop X-App = het merk uit {@link Updater#app()}. Niet op de hoofddraad aanroepen. Wat erin staat bepaalt de app;
 * dezelfde privacyregels als voor het foutlogboek gelden (geen namen, nummers of berichten van anderen).
 */
public final class Doorgeven {
    private Doorgeven() { }

    public static final int MAX_BYTES = 64 * 1024, VERBINDEN_MS = 10_000, LEZEN_MS = 15_000;

    /** Zuiver: een bruikbaar doorgeefadres (https, een gewone naam (geen IP-adres), geen gebruiker of wachtwoord erin, geen fragment). */
    public static boolean adresOk(String u) {
        if (u == null || u.length() > 300) return false;
        return u.matches("https://([a-z0-9]([a-z0-9-]*[a-z0-9])?\\.)+[a-z]{2,63}(:[0-9]{1,5})?(/[A-Za-z0-9._~%/-]*)?(\\?[A-Za-z0-9._~%=&-]*)?");
    }

    /** Stuurt json naar het adres; true bij een antwoord 2xx. Nooit een foutmelding van buiten terug. */
    public static boolean stuur(String adres, String json) {
        if (opHoofddraad()) return false; // nooit op de hoofddraad
        if (!adresOk(adres) || json == null) return false;
        byte[] b = json.getBytes(StandardCharsets.UTF_8);
        if (b.length > MAX_BYTES) return false;
        HttpURLConnection c = null;
        try {
            c = (HttpURLConnection) new URL(adres).openConnection();
            c.setInstanceFollowRedirects(false);
            c.setUseCaches(false);
            c.setRequestMethod("POST"); c.setDoOutput(true);
            c.setConnectTimeout(VERBINDEN_MS); c.setReadTimeout(LEZEN_MS);
            c.setFixedLengthStreamingMode(b.length);
            c.setRequestProperty("Content-Type", "application/json; charset=utf-8");
            String merk = merk();
            if (merk != null) c.setRequestProperty("X-App", merk);
            try (OutputStream o = c.getOutputStream()) { o.write(b); }
            int code = c.getResponseCode();
            try (InputStream in = code < 400 ? c.getInputStream() : c.getErrorStream()) {
                if (in != null) { byte[] buf = new byte[4096]; int n = 0, r; while (n < 64 * 1024 && (r = in.read(buf)) > 0) n += r; }
            } catch (Exception ignored) { }
            return code / 100 == 2;
        } catch (Throwable e) {
            return false;
        } finally { if (c != null) c.disconnect(); }
    }

    private static boolean opHoofddraad() {
        try { return android.os.Looper.getMainLooper() != null && android.os.Looper.myLooper() == android.os.Looper.getMainLooper(); }
        catch (Throwable e) { return false; }
    }

    private static String merk() { try { return Updater.app().merk; } catch (Throwable e) { return null; } }
}
