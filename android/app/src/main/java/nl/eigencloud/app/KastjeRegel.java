package nl.eigencloud.app;

import java.net.InetAddress;
import java.net.UnknownHostException;
import java.util.Locale;
import java.util.Map;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

import nl.eigencloud.core.Json;

/** Wat de app moet weten over een kastje thuis (kastje/LEESMIJ.md) zonder dat er een telefoon aan te pas komt: adressen, de link en de controlecode. */
final class KastjeRegel {
    private KastjeRegel() {}

    private static final Pattern IP = Pattern.compile("(\\d{1,3})\\.(\\d{1,3})\\.(\\d{1,3})\\.(\\d{1,3})(?::(\\d{1,5}))?");
    private static final String TEKENS = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
    /** Onder de poorten die Android zelf uitdeelt, anders kan een ander gesprek hem net bezet houden. */
    private static final int EERSTE = 20_000, AANTAL = 12_000;

    static boolean vinger(String s) { return s != null && s.matches("[0-9a-f]{64}"); }

    /** "192.168.1.20" of "192.168.1.20:443" als dat een adres in huis is, anders null. Zo kan een link de app nooit naar een server op internet sturen. */
    static String adres(String s) {
        Matcher m = IP.matcher(s == null ? "" : s.trim());
        if (!m.matches()) return null;
        byte[] b = new byte[4];
        for (int i = 0; i < 4; i++) {
            int n = Integer.parseInt(m.group(i + 1));
            if (n > 255) return null;
            b[i] = (byte) n;
        }
        int poort = m.group(5) == null ? 443 : Integer.parseInt(m.group(5));
        try {
            InetAddress a = InetAddress.getByAddress(b);
            return poort < 1 || poort > 65535 || !ThuisAdres.is(a) ? null : a.getHostAddress() + (poort == 443 ? "" : ":" + poort);
        } catch (UnknownHostException e) { return null; }
    }

    private static Object lijf(String antwoord) {
        int leeg = antwoord.indexOf("\r\n\r\n");
        try { return leeg < 0 ? null : Json.parse(antwoord.substring(leeg + 4).trim()); } catch (RuntimeException e) { return null; }
    }

    /** Wat een kastje over zichzelf zegt (kastje/host/kastje.py, {@code vertel}), of null als dit geen kastje is. */
    @SuppressWarnings("unchecked")
    static Map<String, Object> stand(String antwoord) {
        Object o = antwoord.matches("(?s)HTTP/1\\.1 200 .*") ? lijf(antwoord) : null;
        return o instanceof Map && Json.str(o, "fase") != null ? (Map<String, Object>) o : null;
    }

    /** Hoe het aanmelden ging: null als het lukte, anders een woord dat het scherm kent (web/features/kastjes.js). */
    static String aangemeld(String antwoord) {
        if (antwoord.matches("(?s)HTTP/1\\.1 200 .*")) return null;
        String fout = Json.str(lijf(antwoord), "fout");
        return fout != null && fout.matches("[a-z]{1,20}") ? fout : "antwoord";
    }

    static String host(String adres) { return adres.replaceFirst(":\\d+$", ""); }

    static int poort(String adres) { int i = adres.indexOf(':'); return i < 0 ? 443 : Integer.parseInt(adres.substring(i + 1)); }

    /** Wat iemand intypt bij het adres: "192.168.1.20", "https://192.168.1.20/" of "eigencloud.local". null: dit is geen kastje. */
    static String getypt(String s) {
        String kaal = s == null ? "" : s.trim().toLowerCase(Locale.ROOT).replaceFirst("^https://", "").replaceFirst("/.*$", "");
        return local(kaal) ? kaal : adres(kaal);
    }

    static boolean local(String s) { return s != null && s.matches("[a-z0-9-]{1,63}\\.local"); }

    /** Acht tekens uit de vingerafdruk, om te vergelijken met het scherm van het kastje; kastje/host/kastje.py rekent hem net zo uit. */
    static String code(String vinger) {
        long n = Long.parseLong(vinger.substring(0, 10), 16);
        StringBuilder s = new StringBuilder();
        for (int i = 7; i >= 0; i--) { s.append(TEKENS.charAt((int) (n >> (5 * i)) & 31)); if (i == 4) s.append(' '); }
        return s.toString();
    }

    /**
     * Waar dit kastje in de app te vinden is: een adres op de telefoon zelf ({@link KastjeLijn}). Elk kastje een eigen nummer, want wat de
     * app onthoudt (zoals je inlog) hoort bij het adres zonder poort.
     */
    static String hier(int nr, int gok) { return "http://127.0." + (77 + nr / 250) + "." + (1 + nr % 250) + ":" + (EERSTE + Math.floorMod(gok, AANTAL)); }
}
