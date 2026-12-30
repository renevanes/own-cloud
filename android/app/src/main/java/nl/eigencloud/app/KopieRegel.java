package nl.eigencloud.app;

import java.io.File;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

import nl.eigencloud.core.kopie.KopieRonde;

/** Wanneer de kopie op deze telefoon weer aan de beurt is, en hoelang er een apart blijft staan. Zonder Android-klassen, zodat het te testen is (KopieRegelTest). */
final class KopieRegel {
    private KopieRegel() {}

    private static final long UUR = 3_600_000L, DAG = 24 * UUR;

    /**
     * {@code klaar}: wanneer hij voor het laatst helemaal klaar was (0 = nog nooit). Android roept ons alleen aan de lader en op wifi. Het liefst 's nachts;
     * lukt dat een paar nachten niet, dan ook overdag. De eerste keer meteen, want zolang is er nog geen kopie.
     */
    static boolean beurt(long nu, int uur, long klaar, boolean perWeek) {
        if (klaar <= 0 || klaar > nu) return true;
        long oud = nu - klaar, elke = perWeek ? 7 * DAG : DAG;
        boolean nacht = uur >= 22 || uur < 7;
        return oud >= elke - 6 * UUR && nacht || oud >= elke + DAG;
    }

    /** Gaat er iets weg als je van {@code was} naar {@code nu} gaat, en van de {@code bytes} die er staan nog hooguit {@code max} (0 = geen grens) mag blijven? */
    static boolean minder(String was, String nu, long max, long bytes) {
        List<String> wil = Arrays.asList(nu.split(","));
        for (String d : was.split(",")) if (!d.isEmpty() && !wil.contains(d) && !(d.equals("klein") && wil.contains("fotos"))) return true;
        return max > 0 && max < bytes;
    }

    // ───────── Een kopie die apart staat ─────────

    private static final String VOOR = "kopie-bewaard-";
    private static final Pattern APART = Pattern.compile(VOOR + "(\\d{13})-\\d+");

    static String naam(long nu, int nr) { return VOOR + nu + "-" + nr; }

    /** Tot wanneer hij blijft staan. */
    static long tot(String naam) {
        Matcher m = APART.matcher(naam);
        return m.matches() ? Long.parseLong(m.group(1)) + KopieRonde.WACHT_MS : 0;
    }

    /** Is het zover? */
    static boolean voorbij(String naam, long nu) { return nu >= tot(naam); }

    /** De kopieën die apart staan, de nieuwste eerst. */
    static List<File> apart(File[] l) {
        List<File> uit = new ArrayList<>();
        if (l != null) for (File f : l) if (APART.matcher(f.getName()).matches() && f.isDirectory()) uit.add(f);
        uit.sort((a, b) -> Long.compare(tot(b.getName()), tot(a.getName())));
        return uit;
    }
}
