package nl.eigencloud.app;

/** Wanneer de kopie op deze telefoon weer aan de beurt is. Zonder Android-klassen, zodat het te testen is (KopieRegelTest). */
final class KopieRegel {
    private KopieRegel() {}

    private static final long UUR = 3_600_000L, DAG = 24 * UUR;

    /**
     * {@code klaar}: wanneer hij voor het laatst helemaal klaar was (0 = nog nooit). Android roept ons alleen aan de lader en op wifi. Het liefst 's nachts;
     * lukt dat een paar nachten niet, dan ook overdag. De eerste keer meteen, want zolang is er nog geen kopie.
     */
    static boolean beurt(long nu, int uur, long klaar, boolean perWeek) {
        if (klaar <= 0 || klaar > nu) return true;
        long oud = nu - klaar, elke = perWeek ? 7 * DAG : DAG;
        boolean nacht = uur >= 22 || uur < 7;
        return oud >= elke - 6 * UUR && nacht || oud >= elke + DAG;
    }
}
