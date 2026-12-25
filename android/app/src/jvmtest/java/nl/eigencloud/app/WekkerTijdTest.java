package nl.eigencloud.app;

import java.util.Calendar;
import java.util.GregorianCalendar;
import java.util.TimeZone;

public final class WekkerTijdTest {
    static final TimeZone NL = TimeZone.getTimeZone("Europe/Amsterdam");

    static void check(boolean ok, String wat) { if (!ok) throw new AssertionError(wat); }

    static long op(int jaar, int maand, int dag, int uur, int minuut) { Calendar c = new GregorianCalendar(NL); c.clear(); c.set(jaar, maand - 1, dag, uur, minuut); return c.getTimeInMillis(); }

    public static void main(String[] args) {
        long vrijdag = op(2026, 12, 25, 6, 59);
        check(WekkerTijd.volgende(vrijdag, NL, 7, 0, 0) == op(2026, 12, 25, 7, 0), "één keer, vandaag nog");
        check(WekkerTijd.volgende(op(2026, 12, 25, 7, 0), NL, 7, 0, 0) == op(2026, 12, 26, 7, 0), "net geweest: morgen");
        check(WekkerTijd.volgende(op(2026, 12, 25, 7, 0), NL, 7, 0, 31) == op(2026, 12, 28, 7, 0), "op werkdagen: na vrijdag komt maandag");
        check(WekkerTijd.volgende(op(2026, 12, 25, 7, 0), NL, 7, 0, 16) == op(2027, 1, 1, 7, 0), "alleen vrijdag: een week later");
        check(WekkerTijd.volgende(vrijdag, NL, 7, 0, 64) == op(2026, 12, 27, 7, 0), "zondag");
        check(WekkerTijd.volgende(op(2026, 10, 24, 22, 0), NL, 7, 0, 0) == op(2026, 10, 25, 7, 0) && op(2026, 10, 25, 7, 0) - op(2026, 10, 24, 22, 0) == 10 * 3_600_000L, "wintertijd: een uur langer slapen");
        check(WekkerTijd.volgende(op(2027, 3, 27, 22, 0), NL, 7, 0, 0) - op(2027, 3, 27, 22, 0) == 8 * 3_600_000L, "zomertijd");
        long gat = WekkerTijd.volgende(op(2027, 3, 27, 22, 0), NL, 2, 30, 0);
        check(gat > op(2027, 3, 28, 1, 0) && gat <= op(2027, 3, 28, 4, 0), "een tijd die niet bestaat gaat toch af");
        check(WekkerTijd.volume(0) < 0.05f && WekkerTijd.volume(30_000) < 0.5f && WekkerTijd.volume(60_000) == 1f && WekkerTijd.volume(999_999) == 1f, "steeds harder, tot gewoon");
    }
}
