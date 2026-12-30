package nl.eigencloud.app;

import android.app.Activity;
import android.app.AlertDialog;
import android.content.Context;

import java.util.Map;

/**
 * De vragen over de kopie op deze telefoon ({@link Kopie}) die de app zelf stelt. Het scherm van je cloud kan ze openen, maar niet voor je beantwoorden: wat er
 * op je telefoon staat gaat alleen weg als jij daar zelf op tikt.
 */
final class KopieVraag {
    private KopieVraag() {}

    /** Stoppen met de kopie. {@code klaar}: je koos een van de twee. */
    static void stoppen(Activity a, Context c, Runnable klaar) {
        if (!Kopie.er(c)) { Kopie.vergeet(c, true); klaar.run(); return; }
        venster(a, "Stoppen met de kopie?", "Je telefoon werkt hem niet meer bij, en de sleutel gaat meteen van je telefoon. De versleutelde kopie zelf kan nog dertig dagen blijven staan. Hij gaat dan alleen open met je herstelsleutel.")
                .setPositiveButton(Taal.t(a, "Nog dertig dagen bewaren"), (d, w) -> { Kopie.vergeet(c, false); klaar.run(); })
                .setNeutralButton(Taal.t(a, "Meteen weghalen"), (d, w) -> { Kopie.vergeet(c, true); klaar.run(); })
                .setNegativeButton(Taal.t(a, "Annuleren"), null).show();
    }

    /** Een keuze waardoor er minder op de telefoon blijft. */
    static void minder(Activity a, Context c, Map<String, Object> keuze, Runnable klaar) {
        venster(a, "Minder op deze telefoon?", "Wat je niet meer meeneemt, of wat er niet meer past, gaat van deze telefoon. In je cloud verandert niets.")
                .setPositiveButton(Taal.t(a, "Ja, van de telefoon halen"), (d, w) -> { Kopie.kies(c, keuze); klaar.run(); })
                .setNegativeButton(Taal.t(a, "Annuleren"), null).show();
    }

    /** Er is ineens veel weg uit de cloud: klopt dat? */
    static void akkoord(Activity a, Context c, Runnable klaar) {
        venster(a, "Heb jij zelf veel weggehaald?", "In je cloud staat ineens veel minder dan in de kopie op deze telefoon. Deed je dat zelf, dan kan de kopie verder. Weet je het niet zeker, laat hem dan staan en kijk eerst in je cloud bij Beveiliging.")
                .setPositiveButton(Taal.t(a, "Ja, dat klopt"), (d, w) -> { Kopie.akkoord(c); klaar.run(); })
                .setNegativeButton(Taal.t(a, "Nee, laat staan"), null).show();
    }

    private static AlertDialog.Builder venster(Activity a, String titel, String tekst) {
        return new AlertDialog.Builder(a, android.R.style.Theme_DeviceDefault_Light_Dialog_Alert).setTitle(Taal.t(a, titel)).setMessage(Taal.t(a, tekst));
    }
}
