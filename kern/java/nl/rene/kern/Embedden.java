package nl.rene.kern;

import android.content.Context;
import android.content.pm.ProviderInfo;
import android.net.Uri;
import android.os.Bundle;

import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.Locale;
import java.util.concurrent.CountDownLatch;

/**
 * Teksten omzetten naar getallen (embedden) met één model voor al je apps. Eén app heeft het model en biedt het aan
 * ({@link EmbedAanbieder}); andere apps vragen het met {@link #vraag}. Zo staat het model (honderden MB) maar één keer op
 * de telefoon en in het geheugen. Alles blijft op de telefoon: er gaat niets naar internet.
 *
 * Wie mag vragen: dezelfde app, of een app die de aanbieder met naam én SHA-256 van zijn ondertekeningscertificaat
 * toelaat ({@link #toestaan}). Een andere app op de telefoon krijgt GEWEIGERD.
 *
 * De vragende app controleert op zijn beurt de aanbieder: pakketnaam en certificaat ({@link #vraag}), zodat zijn
 * teksten nooit naar een andere app gaan die dezelfde naam voor de provider opeist.
 *
 * De vragende app zet in zijn manifest (Android 11+ ziet hij de aanbieder anders niet):
 * {@code <queries><provider android:authorities="<pakket van de aanbieder>.kern.embedden" /></queries>}
 */
public final class Embedden {
    private Embedden() { }

    /** De naam van de methode in {@code ContentResolver.call}. */
    public static final String METHODE = "embed";
    /** Achter het pakket van de aanbieder: {@code <pakket>.kern.embedden}. */
    public static final String ACHTER = ".kern.embedden";

    public static final int MAX_TEKSTEN = 64;
    public static final int MAX_TEKST = 4000;
    public static final int MAX_SAMEN = 64000;
    public static final int MIN_DIMS = 32, MAX_DIMS = 1024;

    // Foutcodes (vaste woorden, geen tekst uit de motor: daar kunnen paden in staan)
    public static final String GEEN_AANBIEDER = "geen_aanbieder";
    public static final String GEWEIGERD = "geweigerd";
    public static final String UIT = "uit";
    public static final String GEEN_MODEL = "geen_model";
    public static final String ONGELDIG = "ongeldig";
    public static final String MISLUKT = "mislukt";
    /** Het model is nu bezig met iets van de aanbiedende app zelf (die gaat voor); later opnieuw proberen. */
    public static final String BEZIG = "bezig";
    /** {@link #vraag} op de hoofddraad: niet toegestaan (het model laden kan lang duren). */
    public static final String HOOFDDRAAD = "hoofddraad";

    /** Wat de aanbiedende app doet: de teksten door zijn model halen. */
    public interface Motor {
        /** Het model (vectoren van een ander model zijn niet te vergelijken). */
        String model(Context c);
        /** Eén vector van precies dims getallen per tekst; een {@link Fout} voor een bekende reden. */
        List<float[]> embed(Context c, List<String> teksten, int dims) throws Exception;
    }

    /** Mag het nu (bijv. een schakelaar "andere apps mogen dit gebruiken")? */
    public interface Mag { boolean nu(Context c); }

    /** Een bekende reden, met een foutcode van hierboven. */
    public static final class Fout extends Exception {
        public final String code;
        public Fout(String code) { super(code); this.code = code; }
    }

    /** Het antwoord voor de vragende app. */
    public static final class Uitkomst {
        public final List<float[]> vectoren;
        public final String model;
        /** "" = gelukt, anders een foutcode. */
        public final String fout;
        Uitkomst(List<float[]> v, String model, String fout) { this.vectoren = v; this.model = model; this.fout = fout; }
        public boolean gelukt() { return fout.isEmpty(); }
    }

    static final class Toegang {
        final String pakket, sha256;
        Toegang(String pakket, String sha256) { this.pakket = pakket; this.sha256 = sha256; }
    }

    private static volatile Motor motor;
    private static volatile Mag mag;
    /** Open zodra de aanbieder klaar is: Android maakt de provider al vóór Application.onCreate. */
    static final CountDownLatch KLAAR = new CountDownLatch(1);
    private static final List<Toegang> TOEGANG = Collections.synchronizedList(new ArrayList<>());

    /** Aanbieden: zet de motor (in Application.onCreate). Zonder motor antwoordt de aanbieder GEEN_MODEL. */
    public static void aanbieden(Motor m, Mag aan) { motor = m; mag = aan; KLAAR.countDown(); }

    static Motor motor() { return motor; }
    static boolean magNu(Context c) { Mag m = mag; try { return m == null || m.nu(c); } catch (Throwable t) { return false; } }

    /** Een andere app toelaten (vóór {@link #aanbieden}): pakketnaam en SHA-256 van zijn certificaat (met of zonder dubbele punten). */
    public static void toestaan(String pakket, String sha256) {
        String h = hex(sha256);
        if (pakket == null || pakket.isEmpty() || h == null) throw new IllegalArgumentException("pakket of vingerafdruk ongeldig");
        TOEGANG.add(new Toegang(pakket, h));
    }

    /** De vingerafdrukken die voor dit pakket gelden (leeg = niet toegelaten). */
    static List<String> vingerafdrukken(String pakket) {
        List<String> uit = new ArrayList<>();
        synchronized (TOEGANG) { for (Toegang t : TOEGANG) if (t.pakket.equals(pakket)) uit.add(t.sha256); }
        return uit;
    }

    /** 64 hexcijfers in hoofdletters, dubbele punten en spaties weg; anders null. */
    static String hex(String s) {
        if (s == null) return null;
        String h = s.replace(":", "").replace(" ", "").toUpperCase(Locale.ROOT);
        if (h.length() != 64) return null;
        for (int i = 0; i < 64; i++) { char ch = h.charAt(i); if (!((ch >= '0' && ch <= '9') || (ch >= 'A' && ch <= 'F'))) return null; }
        return h;
    }

    /** Klopt de vraag? "" = ja, anders ONGELDIG. */
    static String controleer(List<String> teksten, int dims) {
        if (teksten == null || teksten.isEmpty() || teksten.size() > MAX_TEKSTEN) return ONGELDIG;
        if (dims < MIN_DIMS || dims > MAX_DIMS) return ONGELDIG;
        long samen = 0;
        for (String t : teksten) {
            if (t == null || t.length() > MAX_TEKST) return ONGELDIG;
            samen += t.length();
        }
        return samen > MAX_SAMEN ? ONGELDIG : "";
    }

    /** Vectoren in één rij (Binder vervoert één float[] efficiënt). */
    static float[] plat(List<float[]> v, int dims) throws Fout {
        float[] uit = new float[v.size() * dims];
        for (int i = 0; i < v.size(); i++) {
            float[] r = v.get(i);
            if (r == null || r.length != dims) throw new Fout(MISLUKT);
            System.arraycopy(r, 0, uit, i * dims, dims);
        }
        return uit;
    }

    static List<float[]> rijen(float[] plat, int n, int dims) {
        if (plat == null || n <= 0 || dims <= 0 || plat.length != n * dims) return null;
        List<float[]> uit = new ArrayList<>();
        for (int i = 0; i < n; i++) { float[] r = new float[dims]; System.arraycopy(plat, i * dims, r, 0, dims); uit.add(r); }
        return uit;
    }

    static Bundle vraagBundel(List<String> teksten, int dims) {
        Bundle b = new Bundle();
        b.putStringArrayList("teksten", new ArrayList<>(teksten));
        b.putInt("dims", dims);
        return b;
    }

    /**
     * Teksten laten omzetten door de app die het model heeft: aanbieder = zijn pakketnaam, sha256Aanbieder = de
     * SHA-256 van zijn ondertekeningscertificaat (de teksten gaan alleen naar precies die app). Niet op de hoofddraad:
     * het model laden kan even duren. Geeft altijd een uitkomst, ook bij een fout.
     */
    public static Uitkomst vraag(Context c, String aanbieder, String sha256Aanbieder, List<String> teksten, int dims) {
        String f = controleer(teksten, dims);
        if (!f.isEmpty()) return new Uitkomst(null, "", f);
        String h = hex(sha256Aanbieder);
        if (aanbieder == null || h == null) return new Uitkomst(null, "", ONGELDIG);
        if (Doorgeven.opHoofddraad()) return new Uitkomst(null, "", HOOFDDRAAD);
        try {
            ProviderInfo pi = c.getPackageManager().resolveContentProvider(aanbieder + ACHTER, 0);
            if (pi == null) return new Uitkomst(null, "", GEEN_AANBIEDER);
            if (!aanbieder.equals(pi.packageName) || !EmbedAanbieder.heeftCertificaat(c.getPackageManager(), pi.packageName, h))
                return new Uitkomst(null, "", GEWEIGERD); // een andere app met dezelfde naam: daar gaat niets heen
            Bundle r = c.getContentResolver().call(Uri.parse("content://" + aanbieder + ACHTER), METHODE, null, vraagBundel(teksten, dims));
            return uitAntwoord(r, teksten.size(), dims);
        } catch (SecurityException e) {
            return new Uitkomst(null, "", GEWEIGERD);
        } catch (IllegalArgumentException e) {
            return new Uitkomst(null, "", GEEN_AANBIEDER); // "Unknown authority": net weggehaald
        } catch (Throwable t) {
            return new Uitkomst(null, "", MISLUKT);
        }
    }

    static Uitkomst uitAntwoord(Bundle r, int n, int dims) {
        if (r == null) return new Uitkomst(null, "", MISLUKT); // de aanbieder is er wel, maar het antwoord niet (gestopt)
        String fout = r.getString("fout", "");
        if (!fout.isEmpty()) return new Uitkomst(null, "", fout);
        List<float[]> v = rijen(r.getFloatArray("v"), n, dims);
        if (v == null) return new Uitkomst(null, "", MISLUKT);
        return new Uitkomst(v, r.getString("model", ""), "");
    }
}
