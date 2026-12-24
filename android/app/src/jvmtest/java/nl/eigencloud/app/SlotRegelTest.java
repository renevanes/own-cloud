package nl.eigencloud.app;

public final class SlotRegelTest {
    static void check(boolean ok, String wat) { if (!ok) throw new AssertionError(wat); }

    public static void main(String[] args) {
        long m = 60_000L, t = 1_000_000L;
        check(!SlotRegel.dicht(0, t, 0, false), "niet weg geweest: open blijven (ook net ontgrendeld)");
        check(SlotRegel.dicht(t, t, 0, false) && SlotRegel.dicht(t, t + 1, 0, false), "elke keer");
        check(!SlotRegel.dicht(t, t + 5 * m - 1, 5, false) && SlotRegel.dicht(t, t + 5 * m, 5, false), "na vijf minuten");
        check(!SlotRegel.dicht(t, t + 2 * m, 0, true), "terug van de camera");
        check(SlotRegel.dicht(t, t + 5 * m, 0, true), "te lang weg met de camera open");
        check(!SlotRegel.dicht(t, t + 10 * m, 15, true), "de ruimste van de twee geldt");
        check(SlotRegel.keuze(15) == 15 && SlotRegel.keuze(0) == 0 && SlotRegel.keuze(9999) == 0 && SlotRegel.keuze(-1) == 0, "onbekend is elke keer");
    }
}
