package nl.rene.kern;

/** Scherm en Snelkoppeling (kern): de zuivere delen; waarden uit de interface begrensd. */
public class SchermTest {
    static int fails = 0;
    static void check(boolean ok, String msg) { System.out.println((ok ? "✓ " : "✗ ") + msg); if (!ok) fails++; }
    public static void main(String[] args) {
        check(Scherm.kleur("#ffffff") == 0xFFFFFFFF && Scherm.kleur("#80112233") == 0x80112233, "kleur: #rrggbb en #aarrggbb");
        check(Scherm.kleur("red") == null && Scherm.kleur("#fff") == null && Scherm.kleur(null) == null && Scherm.kleur("#gggggg") == null && Scherm.kleur("#ffffff;x") == null, "kleur: al het andere = null");
        check(Scherm.licht(0xFFFFFFFF) && Scherm.licht(0xFFFFE082) && !Scherm.licht(0xFF000000) && !Scherm.licht(0xFF1E5AA8), "licht of donker");
        check(Scherm.trilMs(-5) == 1 && Scherm.trilMs(10_000) == Scherm.MAX_TRIL && Scherm.trilMs(50) == 50, "trillen begrensd");
        check("abc".equals(Snelkoppeling.korteNaam("abcdef", "x", 3)) && "x".equals(Snelkoppeling.korteNaam("  ", "x", 3)) && "".equals(Snelkoppeling.korteNaam(null, null, 3)), "korte naam");
        check("ab".equals(Snelkoppeling.korteNaam("ab\uD83D\uDE00", "x", 3)), "korte naam knipt geen emoji doormidden");
        check(Snelkoppeling.geldigeId("tool-radio_1") && !Snelkoppeling.geldigeId("a b") && !Snelkoppeling.geldigeId("") && !Snelkoppeling.geldigeId(null) && !Snelkoppeling.geldigeId("../x"), "id: letters, cijfers, - en _");
        if (fails > 0) { System.out.println(fails + " mislukt"); System.exit(1); }
    }
}
