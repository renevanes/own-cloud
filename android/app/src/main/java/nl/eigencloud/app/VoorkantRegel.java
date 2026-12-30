package nl.eigencloud.app;

import nl.eigencloud.core.Json;

import java.util.List;
import java.util.Map;
import java.util.regex.Pattern;

/**
 * Wat er op de voorkant van de app staat ({@link Voorkant}): welke foto, in welke kleuren, en hoeveel schaduw de letters erop nodig hebben. Dezelfde regels als het
 * inlogscherm van je cloud (web/shared/voorkant.js en fotokleur.js). Je cloud stuurt je keuze mee met het thema; zonder is het een foto in groen. Los van Android, dus gewoon te testen.
 */
final class VoorkantRegel {
    private VoorkantRegel() {}

    private static final String[] DELEN = {"ochtend", "dag", "avond", "nacht"}, VRIJ = {"pastelzee", "sherburne", "duin", "zonnester"};
    private static final int LICHTST = 0xff94ddbe, DONKERST = 0xff001e13, WIT = 0xffffffff, INKT = 0xff0b1622;
    private static final Pattern FOTO = Pattern.compile("[a-z]{3,16}");
    /** Zo goed moet een regel te lezen zijn, en zoveel wit waas mag er achter donkere letters. */
    private static final double EIS = 5.4, LICHTJES = 0.16;

    private static int deel(int uur) { return uur < 5 || uur >= 21 ? 3 : uur < 9 ? 0 : uur < 17 ? 1 : 2; }

    static String groet(int uur) { return uur < 6 ? "Goedenacht" : uur < 12 ? "Goedemorgen" : uur < 18 ? "Goedemiddag" : "Goedenavond"; }

    private static Map<String, Object> keuze(String thema) { return Json.map(ThemaRegel.lees(thema), "voorkant"); }

    /** "kleur" (in één kleur), "foto" (zoals hij is), "donker" (gedimd) of "geen". */
    static String hoe(String thema) {
        String hoe = Json.str(keuze(thema), "hoe");
        return "foto".equals(hoe) || "donker".equals(hoe) || "geen".equals(hoe) ? hoe : "kleur";
    }

    /** De naam van de foto bij dit uur; hij zit in de app. */
    static String foto(String thema, int uur) {
        String naam = Json.str(Json.map(keuze(thema), "fotos"), DELEN[deel(uur)]);
        return naam != null && FOTO.matcher(naam).matches() ? naam : VRIJ[deel(uur)];
    }

    /** Voor het beginscherm in de app zelf (www/start.html). */
    static Map<String, Object> nu(String thema, int uur) { return Json.obj("hoe", hoe(thema), "foto", foto(thema, uur)); }

    /** De lichtste (0) en de donkerste (1) kleur van een foto in één kleur. */
    static int tint(String thema, int welke) {
        Map<String, Object> k = keuze(thema);
        Object tint = k == null ? null : k.get("tint"), kleur = tint instanceof List && ((List<?>) tint).size() == 2 ? ((List<?>) tint).get(welke) : null;
        Integer eigen = kleur instanceof String ? ThemaRegel.kleur((String) kleur) : null;
        return eigen != null ? eigen : welke == 0 ? LICHTST : DONKERST;
    }

    /** Hoe licht de foto blijft: in het donker gedimd. */
    static float dim(String hoe, boolean donker) { return donker ? 0.66f : "donker".equals(hoe) ? 0.9f : 1f; }

    /** Voor een ColorMatrix: gedimd, en bij "kleur" grijs gemaakt en daarna van de donkerste naar de lichtste kleur. */
    static float[] matrix(String thema, boolean donker) {
        String hoe = hoe(thema);
        float d = dim(hoe, donker);
        if (!"kleur".equals(hoe)) return new float[]{d, 0, 0, 0, 0, 0, d, 0, 0, 0, 0, 0, d, 0, 0, 0, 0, 0, 1, 0};
        float[] uit = new float[20], grijs = {0.2126f, 0.7152f, 0.0722f};
        int licht = tint(thema, 0), diep = tint(thema, 1);
        for (int i = 0; i < 3; i++) {
            int l = licht >> 16 - 8 * i & 255, b = diep >> 16 - 8 * i & 255;
            for (int j = 0; j < 3; j++) uit[i * 5 + j] = grijs[j] * d * l / 255f * (255 - b) / 255f;
            uit[i * 5 + 4] = b;
        }
        uit[18] = 1;
        return uit;
    }

    /** De kleur van de letters, en die van de schaduw erachter (doorzichtig als er geen nodig is). */
    static final class Letters {
        final int kleur, waas;

        Letters(int kleur, int waas) { this.kleur = kleur; this.waas = waas; }
    }

    /**
     * Inkt als dat hier zo goed als vanzelf te lezen is, en anders wit: donkere schaduw valt op een foto niet op, een wit waas wel. Gerekend naar de plek waar de letters het
     * slechtst te lezen zijn. {@code vak}: de foto achter de groet, zoals hij op het scherm staat.
     */
    static Letters letters(int[] vak) {
        if (vak.length == 0) return new Letters(WIT, 0);
        int lichtst = vak[0], donkerst = vak[0];
        long r = 0, g = 0, b = 0;
        for (int k : vak) {
            if (licht(k) > licht(lichtst)) lichtst = k;
            if (licht(k) < licht(donkerst)) donkerst = k;
            r += k >> 16 & 255; g += k >> 8 & 255; b += k & 255;
        }
        int schaduw = diep((double) r / vak.length, (double) g / vak.length, (double) b / vak.length);
        double wit = nodig(lichtst, WIT, schaduw), inkt = nodig(donkerst, INKT, WIT);
        return inkt <= LICHTJES && inkt < wit ? new Letters(INKT, dekking(WIT, inkt)) : new Letters(WIT, dekking(schaduw, wit));
    }

    /** Een heel donkere tint van de foto zelf, zodat een blauwe lucht blauw blijft waar er schaduw op ligt. */
    private static int diep(double r, double g, double b) {
        double laagst = Math.min(r, Math.min(g, b)) * 0.8, top = Math.max(1, Math.max(r, Math.max(g, b)) - laagst);
        return 0xff000000 | (int) Math.round((r - laagst) / top * 58) << 16 | (int) Math.round((g - laagst) / top * 58) << 8 | (int) Math.round((b - laagst) / top * 58);
    }

    private static double nodig(int grond, int letter, int schaduw) {
        double a = 0;
        while (a < 0.94 && contrast(meng(grond, schaduw, a), letter) < EIS) a += 0.02;
        return a;
    }

    static int dekking(int kleur, double a) { return kleur & 0xffffff | (int) Math.round(Math.min(1, a) * 255) << 24; }

    static int meng(int a, int b, double deel) {
        int uit = 0xff;
        for (int s = 16; s >= 0; s -= 8) uit = uit << 8 | (int) Math.round((a >> s & 255) + ((b >> s & 255) - (a >> s & 255)) * deel);
        return uit;
    }

    /** Hoe sterk twee kleuren van elkaar afsteken, zoals WCAG het rekent. */
    static double contrast(int a, int b) {
        double x = licht(a), y = licht(b);
        return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
    }

    private static double licht(int k) { return 0.2126 * lineair(k >> 16 & 255) + 0.7152 * lineair(k >> 8 & 255) + 0.0722 * lineair(k & 255); }

    private static double lineair(int n) {
        double s = n / 255.0;
        return s <= 0.04045 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
    }

    /** Een kleur van je thema, of die van de app zelf zolang er geen thema is. */
    static int kleur(String thema, boolean donker, String naam) {
        Integer eigen = ThemaRegel.token(thema, donker, naam);
        if (eigen != null) return eigen;
        switch (naam) {
            case "--panel": return donker ? 0xff141b19 : 0xffffffff;
            case "--bg": return donker ? 0xff0c1110 : 0xfff3f5f4;
            case "--text": return donker ? 0xffe8efec : 0xff101916;
            case "--muted": return donker ? 0xff97a7a1 : 0xff5a6763;
            case "--accent": return donker ? 0xff52c9a0 : 0xff0c6b4e;
            case "--accent-ink": return donker ? 0xff05231a : 0xffffffff;
            case "--danger": return donker ? 0xfff28479 : 0xffc0342a;
            default: return 0xff0c6b4e; // --merk
        }
    }

    /** Het soort letter van je thema: "schreef", "apparaat" of "geist" (die van Eigen Cloud). Een ander lettertype zit niet in dit deel van de app. */
    static String letter(String thema, boolean donker) {
        String font = ThemaRegel.waarde(thema, donker, "--font");
        if (font == null || font.contains("Geist")) return "geist";
        return font.endsWith("sans-serif") ? "apparaat" : font.endsWith("serif") ? "schreef" : "geist";
    }
}
