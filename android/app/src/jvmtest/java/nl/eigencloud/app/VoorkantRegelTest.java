package nl.eigencloud.app;

/** De voorkant van de app: welke foto, welke kleuren, en letters die je op elke foto kunt lezen. */
public final class VoorkantRegelTest {
    static void check(boolean ok, String wat) { if (!ok) throw new AssertionError(wat); }

    private static final String KEUZE = "{\"voorkant\":{\"hoe\":\"foto\",\"fotos\":{\"ochtend\":\"rotsduin\",\"dag\":\"nevelberg\",\"avond\":\"../kluis\",\"nacht\":7},\"tint\":[\"#c0a0ff\",\"#100020\"]}}";

    public static void main(String[] a) {
        zonderKeuzeEenFotoInGroen();
        deKeuzeUitJeCloud();
        eenFotoInEenKleur();
        lettersZijnOpElkeGrondTeLezen();
        kleurenEnLetterVanHetThema();
        System.out.println("PASS VoorkantRegelTest");
    }

    private static void zonderKeuzeEenFotoInGroen() {
        for (String leeg : new String[]{null, "", "{}", "kapot", "[]", "{\"voorkant\":7}", "{\"voorkant\":{\"hoe\":\"x\",\"tint\":[\"url(x)\",3]}}"}) {
            check(VoorkantRegel.hoe(leeg).equals("kleur"), "hoe bij " + leeg);
            check(VoorkantRegel.foto(leeg, 7).equals("pastelzee") && VoorkantRegel.foto(leeg, 12).equals("sherburne") && VoorkantRegel.foto(leeg, 19).equals("duin") && VoorkantRegel.foto(leeg, 23).equals("zonnester") && VoorkantRegel.foto(leeg, 3).equals("zonnester"), "foto bij " + leeg);
            check(VoorkantRegel.tint(leeg, 0) == 0xff94ddbe && VoorkantRegel.tint(leeg, 1) == 0xff001e13, "tint bij " + leeg);
        }
        check(VoorkantRegel.groet(5).equals("Goedenacht") && VoorkantRegel.groet(6).equals("Goedemorgen") && VoorkantRegel.groet(12).equals("Goedemiddag") && VoorkantRegel.groet(18).equals("Goedenavond"), "groet");
    }

    private static void deKeuzeUitJeCloud() {
        check(VoorkantRegel.hoe(KEUZE).equals("foto") && VoorkantRegel.foto(KEUZE, 6).equals("rotsduin") && VoorkantRegel.foto(KEUZE, 10).equals("nevelberg"), "de keuze");
        check(VoorkantRegel.foto(KEUZE, 18).equals("duin") && VoorkantRegel.foto(KEUZE, 22).equals("zonnester"), "alleen een gewone naam wordt een bestand");
        check(VoorkantRegel.tint(KEUZE, 0) == 0xffc0a0ff && VoorkantRegel.tint(KEUZE, 1) == 0xff100020, "tint");
        // Alleen een keuze voor de voorkant, verder geen thema: de rest van de app ziet eruit zoals altijd.
        check(ThemaRegel.css(KEUZE).isEmpty() && ThemaRegel.achtergrond(KEUZE, false) == null && ThemaRegel.boven(KEUZE, true) == null && ThemaRegel.donker(KEUZE, true) && !ThemaRegel.donker(KEUZE, false), "geen thema");
    }

    private static int door(float[] m, int kleur) {
        int uit = 0xff;
        for (int i = 0; i < 3; i++) uit = uit << 8 | Math.round(m[i * 5] * (kleur >> 16 & 255) + m[i * 5 + 1] * (kleur >> 8 & 255) + m[i * 5 + 2] * (kleur & 255) + m[i * 5 + 4]);
        return uit;
    }

    private static void eenFotoInEenKleur() {
        check(door(VoorkantRegel.matrix(null, false), 0xff000000) == 0xff001e13, "zwart wordt de donkerste kleur");
        int wit = door(VoorkantRegel.matrix(null, false), 0xffffffff), grijs = door(VoorkantRegel.matrix(null, false), 0xff808080);
        check(wit == 0xff94e1c3, "wit wordt de lichtste kleur, met het donker erbij: " + Integer.toHexString(wit)); // hetzelfde als inKleur in fotokleur.js
        check((grijs >> 8 & 255) > (grijs >> 16 & 255) && (grijs >> 8 & 255) > (grijs & 255), "groen");
        check(door(VoorkantRegel.matrix(KEUZE, false), 0xff336699) == 0xff336699, "in gewone kleuren blijft hij zoals hij is");
        check(door(VoorkantRegel.matrix(KEUZE, true), 0xffffffff) == 0xffa8a8a8, "gedimd in het donker");
    }

    private static void lettersZijnOpElkeGrondTeLezen() {
        for (int r = 0; r < 256; r += 51) for (int g = 0; g < 256; g += 51) for (int b = 0; b < 256; b += 51) for (int erbij : new int[]{0xff000000, 0xffffffff, 0xff808080}) {
            int kleur = 0xff000000 | r << 16 | g << 8 | b;
            VoorkantRegel.Letters l = VoorkantRegel.letters(new int[]{kleur, erbij, kleur});
            for (int k : new int[]{kleur, erbij}) {
                double c = VoorkantRegel.contrast(VoorkantRegel.meng(k, l.waas | 0xff000000, (l.waas >>> 24) / 255.0), l.kleur);
                check(c >= 4.5, Integer.toHexString(kleur) + " naast " + Integer.toHexString(erbij) + ": " + c);
            }
        }
        VoorkantRegel.Letters wit = VoorkantRegel.letters(new int[]{0xffffffff}), zwart = VoorkantRegel.letters(new int[]{0xff000000});
        check(wit.kleur == 0xff0b1622 && wit.waas >>> 24 == 0 && zwart.kleur == 0xffffffff && zwart.waas >>> 24 == 0, "geen schaduw waar dat niet hoeft");
        check(VoorkantRegel.letters(new int[0]).kleur == 0xffffffff, "nog niets te zien");
    }

    private static void kleurenEnLetterVanHetThema() {
        String thema = "{\"licht\":{\"--accent\":\"#1f5fbf\",\"--hoek-knop\":\"22px\",\"--font\":\"\\\"Source Serif\\\", Georgia, serif\"},\"donker\":{\"--font\":\"system-ui, sans-serif\"}}";
        check(VoorkantRegel.kleur(thema, false, "--accent") == 0xff1f5fbf && VoorkantRegel.kleur(thema, true, "--accent") == 0xff52c9a0 && VoorkantRegel.kleur(null, false, "--panel") == 0xffffffff, "kleur");
        check(ThemaRegel.maat(thema, false, "--hoek-knop", 10) == 22 && ThemaRegel.maat(thema, true, "--hoek-knop", 10) == 10, "hoeken");
        check(VoorkantRegel.letter(null, false).equals("geist") && VoorkantRegel.letter(thema, false).equals("schreef") && VoorkantRegel.letter(thema, true).equals("apparaat"), "letter");
        for (boolean donker : new boolean[]{false, true}) for (String[] op : new String[][]{{"--text", "--panel"}, {"--danger", "--panel"}, {"--accent", "--panel"}, {"--accent-ink", "--accent"}, {"--text", "--bg"}})
            check(VoorkantRegel.contrast(VoorkantRegel.kleur(null, donker, op[0]), VoorkantRegel.kleur(null, donker, op[1])) >= 4.5, op[0] + " op " + op[1]);
    }
}
