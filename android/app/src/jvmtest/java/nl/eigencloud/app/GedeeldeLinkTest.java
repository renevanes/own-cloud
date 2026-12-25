package nl.eigencloud.app;

/** De link uit een gedeelde tekst halen. */
public class GedeeldeLinkTest {
    static int fails;
    static void check(String wat, String tekst, String onderwerp, String url, String titel) {
        GedeeldeLink l = GedeeldeLink.uit(tekst, onderwerp);
        boolean ok = url == null ? l == null : l != null && url.equals(l.url) && titel.equals(l.titel);
        System.out.println((ok ? "✓ " : "✗ ") + wat + (ok ? "" : ": " + (l == null ? "geen" : l.url + " | " + l.titel)));
        if (!ok) fails++;
    }

    public static void main(String[] args) {
        check("alleen een link", "https://site.nl/artikel?a=1#b", null, "https://site.nl/artikel?a=1#b", "");
        check("met een titel van de browser", "https://site.nl/a", "  Een mooi\nverhaal ", "https://site.nl/a", "Een mooi verhaal");
        check("een zin eromheen", "Lees dit eens (https://site.nl/a). Leuk!", null, "https://site.nl/a", "");
        check("haakjes in de link zelf", "https://nl.wikipedia.org/wiki/Mercurius_(planeet)", null, "https://nl.wikipedia.org/wiki/Mercurius_(planeet)", "");
        check("aanhalingstekens en een nieuwe regel", "\u201chttps://site.nl/a\u201d\nVia de app", null, "https://site.nl/a", "");
        check("de eerste van twee", "https://een.nl/ https://twee.nl/", null, "https://een.nl/", "");
        check("onderwerp is zelf een link", "https://site.nl/a", "https://site.nl/a", "https://site.nl/a", "");
        check("geen link", "gewoon tekst zonder adres", null, null, null);
        check("ander soort adres", "content://media/1 file:///etc/hosts", null, null, null);
        check("alleen het begin", "https://...", null, null, null);
        check("niets", null, "x", null, null);
        if (fails > 0) System.exit(1);
    }
}
