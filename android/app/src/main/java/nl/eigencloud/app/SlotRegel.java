package nl.eigencloud.app;

/** Wanneer gaat het slot van de app weer dicht? Los van Android, dus gewoon te testen ({@link Appslot} gebruikt het). */
final class SlotRegel {
    private SlotRegel() {}

    /** Even naar de camera of de bestandskiezer, door de app zelf geopend: zo lang hoef je daarna niet opnieuw te ontgrendelen. */
    static final long UITSTAP = 5 * 60_000L;
    /** De keuzes bij Instellingen, Telefoon, in minuten; 0 is elke keer. */
    private static final int[] KEUZES = {0, 1, 5, 15};

    /**
     * De app komt weer in beeld. {@code weg}: sinds wanneer hij uit beeld was, 0 als hij niet weg was. {@code nu}: dezelfde klok
     * (die loopt door als de telefoon slaapt en is niet te verzetten). {@code na}: het gekozen aantal minuten.
     */
    static boolean dicht(long weg, long nu, long na, boolean uitstap) {
        return weg != 0 && nu - weg >= Math.max(na * 60_000L, uitstap ? UITSTAP : 0);
    }

    /** Een onbekende keuze wordt de strengste. */
    static long keuze(long minuten) {
        for (int k : KEUZES) if (k == minuten) return k;
        return 0;
    }
}
