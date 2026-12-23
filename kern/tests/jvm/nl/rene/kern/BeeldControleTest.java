package nl.rene.kern;

/** Leeg scherm herkennen: overal één kleur = leeg; tekst, een plaatje of een verloop = niet leeg. */
public class BeeldControleTest {
    static int fails = 0;
    static void check(boolean ok, String what) { System.out.println((ok ? "✓ " : "✗ ") + what); if (!ok) fails++; }

    static int[] vlak(int kleur, int n) { int[] p = new int[n]; java.util.Arrays.fill(p, kleur); return p; }

    public static void main(String[] a) {
        int s = BeeldControle.SPELING;
        check(BeeldControle.egaal(vlak(0xFF000000, 108 * 237), s), "helemaal zwart = leeg");
        check(BeeldControle.egaal(vlak(0xFF111619, 500), s), "donkere achtergrond zonder iets = leeg");
        check(BeeldControle.egaal(vlak(0xFFF4F5F6, 500), s), "lichte achtergrond zonder iets = leeg");

        int[] ruis = vlak(0xFF000000, 500);
        ruis[17] = 0xFF050403; ruis[400] = 0xFF080808;
        check(BeeldControle.egaal(ruis, s), "kleine ruis telt niet");

        int[] tekst = vlak(0xFF121212, 108 * 237);
        tekst[5000] = 0xFF9A9A9A; // één verkleinde letter van witte tekst
        check(!BeeldControle.egaal(tekst, s), "één lichtere pixel (tekst) = niet leeg");

        int[] blauw = vlak(0xFF121212, 500);
        blauw[250] = 0xFF12122A;
        check(!BeeldControle.egaal(blauw, s), "afwijking in één kleurkanaal = niet leeg");

        int[] verloop = new int[256];
        for (int i = 0; i < 256; i++) verloop[i] = 0xFF000000 | (i << 16) | (i << 8) | i;
        check(!BeeldControle.egaal(verloop, s), "verloop van zwart naar wit = niet leeg");

        check(!BeeldControle.egaal(new int[0], s), "niets gekopieerd = niet leeg (weten we niet)");
        check(!BeeldControle.egaal(null, s), "geen kopie = niet leeg");

        // Wat er te zien was, in vaste woorden voor het logboek
        check("achtergrondkleur".equals(BeeldControle.kleurSoort(0xFF111619, 0xFF111619)), "effen in de achtergrondkleur");
        check("achtergrondkleur".equals(BeeldControle.kleurSoort(0xFF000000, 0xFF000000)), "zwart thema: zwart is de achtergrondkleur");
        check("zwart".equals(BeeldControle.kleurSoort(0xFF000000, 0xFFF4F5F6)), "zwart bij een licht thema");
        check("zwart".equals(BeeldControle.kleurSoort(0xFF040404, 0xFF111619 + 0x00303030)), "bijna zwart telt als zwart");
        check("wit".equals(BeeldControle.kleurSoort(0xFFFFFFFF, 0xFF111619)), "wit");
        check("andere kleur".equals(BeeldControle.kleurSoort(0xFF8040C0, 0xFF111619)), "andere kleur");

        System.out.println(fails == 0 ? "Alles goed" : fails + " mislukt");
        if (fails > 0) System.exit(1);
    }
}
