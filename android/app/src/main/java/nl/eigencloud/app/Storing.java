package nl.eigencloud.app;

/** Wanneer is "geen antwoord" een storing? Zonder Android-klassen, zodat het te testen is (StoringTest). */
final class Storing {
    private Storing() {}

    /** Een herstart of een update duurt een paar minuten; pas daarna is het een storing. */
    static final long NA_MS = 30 * 60_000L;
    /** Zat er meer tijd tussen twee pogingen, dan weten we niet of het al die tijd mis was (telefoon uit of offline). */
    static final long GAT_MS = 3 * 3600_000L;

    /** Sinds wanneer de cloud niet antwoordt, na weer een mislukte poging op {@code nu}. 0 = tot nu toe ging het goed. */
    static long sinds(long sinds, long vorige, long nu) {
        return sinds <= 0 || sinds > nu || vorige > nu || nu - vorige > GAT_MS ? nu : sinds;
    }

    static boolean melden(long sinds, long nu, boolean alGemeld) { return !alGemeld && sinds > 0 && nu - sinds >= NA_MS; }

    /** Antwoordde de cloud zelf? Een fout van 500 of hoger komt van de webserver terwijl de cloud erachter weg is. */
    static boolean weg(int status) { return status == 0 || status >= 500; }
}
