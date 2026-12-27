package nl.eigencloud.app;

import java.util.ArrayList;
import java.util.List;
import java.util.function.Predicate;

/**
 * Wanneer gaat het slot van de app weer dicht? Los van Android, dus gewoon te testen ({@link Appslot} gebruikt het). Alle tijden komen van
 * dezelfde klok, die doorloopt als de telefoon slaapt en niet te verzetten is.
 *
 * Weggaan telt vanaf het moment dat iemand vertrekt. Dat een scherm uit beeld is meldt Android soms pas seconden later, of nooit als je
 * dan alweer terug bent; daar hangt het slot dus niet alleen van af.
 */
final class SlotRegel {
    /** Even naar de camera of de bestandskiezer, door de app zelf geopend: zo lang hoef je daarna niet opnieuw te ontgrendelen. */
    static final long UITSTAP = 5 * 60_000L;
    /** Zo snel na het openen van de camera, een bestandskiezer of een eigen scherm hoort het vertrek daarbij. */
    private static final long VERTREK = 5_000L;
    /** De keuzes bij Instellingen, Telefoon, in minuten; 0 is elke keer. */
    private static final int[] KEUZES = {0, 1, 5, 15};

    private final List<Object> inBeeld = new ArrayList<>();
    private boolean open, uitstap;
    private long weg;
    /** De brug van de webpagina's opent soms een scherm vanaf een andere draad. */
    private volatile long naarBuiten, eroverheen;

    boolean open() { return open; }

    void ontgrendeld() {
        open = true;
        weg = naarBuiten = eroverheen = 0;
    }

    /** De app opent zelf de camera, de bestandskiezer of iets dergelijks: daarna niet meteen weer op slot. */
    void uitstap(long nu) { naarBuiten = nu; }

    /** De app opent zelf een eigen scherm, of een venster van Android over dit scherm heen: dat is geen vertrek. */
    void eroverheen(long nu) { eroverheen = nu; }

    /** Er komt iets anders voor dit scherm, omdat iemand dat wil: naar het beginscherm, een andere app, of iets wat de app zelf opent. */
    void verlaat(long nu) {
        boolean zelf = eroverheen != 0 && nu - eroverheen < VERTREK;
        eroverheen = 0;
        if (!zelf) weg(nu);
    }

    /** Vanaf nu ben je weg. Wie al weg was, blijft weg sinds toen. */
    void weg(long nu) {
        if (weg != 0) return;
        weg = nu;
        uitstap = naarBuiten != 0 && nu - naarBuiten < VERTREK;
        naarBuiten = 0;
    }

    /** Het venster dat over het scherm heen lag is beantwoord: je was niet weg. */
    void beantwoord() { weg = 0; }

    /** Dit scherm komt in beeld. */
    void gestart(Object scherm) {
        inBeeld.add(scherm);
        naarBuiten = eroverheen = 0;
    }

    /** Dit scherm staat vooraan: wat gesloten is telt niet meer mee, ook al heeft Android het nog niet opgeruimd. */
    void vooraan(Predicate<Object> gesloten) { inBeeld.removeIf(gesloten); }

    /** Dit scherm is uit beeld. {@code draait}: het komt meteen terug, in een andere vorm. */
    void gestopt(Object scherm, boolean draait, long nu) {
        if (inBeeld.remove(scherm) && inBeeld.isEmpty() && !draait) weg(nu);
    }

    /** De app is (weer) in beeld. {@code na}: het gekozen aantal minuten. */
    void terug(long nu, long na) {
        if (weg != 0 && nu - weg >= Math.max(na * 60_000L, uitstap ? UITSTAP : 0)) open = false;
        weg = 0;
    }

    /** Een onbekende keuze wordt de strengste. */
    static long keuze(long minuten) {
        for (int k : KEUZES) if (k == minuten) return k;
        return 0;
    }
}
