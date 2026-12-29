package nl.eigencloud.app;

public final class KopieRegelTest {
    static final long UUR = 3_600_000L, DAG = 24 * UUR, NU = 1_798_000_000_000L;

    static void beurt(boolean moet, int uur, long geleden, boolean week, String wat) {
        if (KopieRegel.beurt(NU, uur, NU - geleden, week) != moet) throw new AssertionError(wat);
    }

    public static void main(String[] args) {
        if (!KopieRegel.beurt(NU, 14, 0, false)) throw new AssertionError("de eerste keer meteen, ook overdag");
        if (!KopieRegel.beurt(NU, 14, NU + DAG, false)) throw new AssertionError("de klok is teruggezet: dan telt het vorige tijdstip niet");
        beurt(false, 2, 3 * UUR, false, "vannacht al gedaan");
        beurt(true, 2, 23 * UUR, false, "de volgende nacht weer");
        beurt(true, 23, 20 * UUR, false, "ook vroeg in de nacht");
        beurt(false, 14, 30 * UUR, false, "overdag wacht hij op de nacht");
        beurt(true, 14, 2 * DAG, false, "een nacht gemist: dan ook overdag");
        beurt(false, 2, 5 * DAG, true, "elke week is niet elke nacht");
        beurt(true, 2, 7 * DAG - 5 * UUR, true, "na een week weer");
        beurt(false, 14, 7 * DAG, true, "ook dan liefst 's nachts");
        beurt(true, 14, 8 * DAG, true, "en anders een dag later overdag");
    }
}
