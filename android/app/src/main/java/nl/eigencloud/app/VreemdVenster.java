package nl.eigencloud.app;

import java.util.regex.Pattern;

/**
 * Een app van iemand anders draait in een afgesloten venster op de pagina van je cloud (src/apps/venster.ts). Android zet de brug van een
 * webweergave in élk venster op de pagina, ook in zo'n afgesloten venster, en zegt er niet bij wie iets vraagt. Daarom doet de brug niets zolang
 * er zo'n venster open staat. Dat begint als het venster zijn inhoud opvraagt, dus voordat er iets van die app draait, en houdt pas op als de app
 * zelf op de pagina heeft gezien dat het venster weg is ({@link #KIJK}); wat de pagina of het venster zegt telt niet.
 *
 * Zonder Android-klassen, zodat het te testen is (VreemdVensterTest).
 */
final class VreemdVenster {
    private static final Pattern PAD = Pattern.compile("/+api/+apps/+[^/]+/+venster/*");
    /** Draait alleen in de pagina zelf: "true" zolang er zo'n venster staat. */
    static final String KIJK = "[...document.querySelectorAll('iframe')].some(f=>/\\/api\\/apps\\/[^\\/]+\\/venster/.test(f.src))";
    /** Zo vaak wordt gekeken of het weg is. */
    static final long RONDE = 400;

    private int beurt;
    private boolean open;

    /** Een venster (niet de pagina zelf) vraagt dit adres op. Geeft true als het van een app van iemand anders is. */
    synchronized boolean gevraagd(String pad) {
        if (pad == null || !PAD.matcher(pad).matches()) return false;
        beurt++;
        open = true;
        return true;
    }

    synchronized boolean open() { return open; }

    synchronized int beurt() { return beurt; }

    /** Het antwoord op {@link #KIJK}, gevraagd bij {@code beurt}. Ging er intussen weer een venster open, dan zegt dit antwoord niets meer. */
    synchronized void gezien(int beurt, String antwoord) {
        if (beurt == this.beurt && "false".equals(antwoord)) open = false;
    }
}
