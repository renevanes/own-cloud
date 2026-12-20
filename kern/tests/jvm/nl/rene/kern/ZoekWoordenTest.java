package nl.rene.kern;

/** Zoeken op losse woorden: alle woorden, in elke volgorde, ongeacht hoofdletters. */
public class ZoekWoordenTest {
    static int fails = 0;
    static void check(boolean ok, String what) { System.out.println((ok ? "✓ " : "✗ ") + what); if (!ok) fails++; }

    public static void main(String[] a) {
        check(ZoekWoorden.past("Wachtwoord manager", "wachtwoord manager"), "precies de zin past");
        check(ZoekWoorden.past("Wachtwoord manager", "manager wachtwoord"), "andere volgorde past ook");
        check(ZoekWoorden.past("Mijn Wachtwoordmanager", "manager wachtwoord"), "woorden mogen in één woord staan");
        check(!ZoekWoorden.past("Je wachtwoord is gewijzigd", "wachtwoord manager"), "een woord ontbreekt: geen treffer");
        check(ZoekWoorden.past("Je WACHTWOORD is gewijzigd", "wachtwoord"), "één woord, hoofdletters maken niet uit");
        check(ZoekWoorden.past("a  b", "  b   a "), "extra spaties tellen niet");
        check(!ZoekWoorden.past("iets", "   "), "lege vraag past nergens");
        check(!ZoekWoorden.past(null, "x"), "geen tekst: geen treffer");
        check(ZoekWoorden.woorden("Ja ja JA nee").length == 2, "dubbele woorden één keer");
        check("wachtwoord".equals(ZoekWoorden.langste("manager wachtwoord de")), "langste woord voor de grove filter");
        check("".equals(ZoekWoorden.langste(" ")), "lege vraag: geen langste woord");
        if (fails > 0) { System.out.println(fails + " mislukt"); System.exit(1); }
    }
}
