package nl.rene.kern;

/**
 * Opstarttijden van het hoofdscherm vastleggen (taak Prestaties en stabiliteit): alleen namen van vaste stappen en
 * aantallen milliseconden, in logcat onder {@link #tag()} (naam van de app + "Start"; Tools: ToolsStart). De telefoontest (tests/telefoon/rooktest.sh) leest die regels
 * en zet ze bij de Metingen. Er gaat niets de telefoon uit en er staan geen gegevens in.
 */
public final class Opstart {
    /** Het label van vóór 2.3.0 (alleen nog voor bestaande code; de kern logt onder {@link #tag()}). */
    @Deprecated public static final String TAG = "ToolsStart";

    /** Het logcat-label: de naam van de app zonder spaties en tekens, met "Start" erachter (hooguit 23 tekens). */
    public static String tag() { return tag(Kern.naam()); }

    static String tag(String naam) {
        String n = naam == null ? "" : naam.replaceAll("[^A-Za-z0-9]", "");
        if (n.isEmpty()) n = "App";
        if (n.length() > 18) n = n.substring(0, 18);
        return n + "Start";
    }

    private final java.util.function.LongSupplier klok;
    private final long begin;
    private long vorige;
    private final StringBuilder stappen = new StringBuilder();

    Opstart(java.util.function.LongSupplier klok) {
        this.klok = klok;
        this.begin = this.vorige = klok.getAsLong();
    }

    /** Op de telefoon: de klok sinds het opstarten van Android (loopt niet door in diepe slaap; prima voor korte stukken). */
    public static Opstart nu() { return new Opstart(android.os.SystemClock::uptimeMillis); }

    /** Einde van een stap: de tijd sinds de vorige stap komt erbij als " naam=ms". Namen alleen vaste woorden uit de code. */
    public Opstart stap(String naam) {
        long t = klok.getAsLong();
        stappen.append(' ').append(naam).append('=').append(Math.max(0, t - vorige));
        vorige = t;
        return this;
    }

    /** Tijd sinds het begin (ms). */
    public long sinds() { return Math.max(0, klok.getAsLong() - begin); }

    /** De regel voor logcat, bijv. "onCreate voorWeb=12 web=180 laden=40 totaal=232". */
    public String regel(String wat) { return wat + stappen + " totaal=" + Math.max(0, vorige - begin); }

    /** Naar logcat (alleen getallen); nooit een fout als logcat er niet is (JVM-tests). */
    public static void log(String regel) {
        try { android.util.Log.i(tag(), regel); } catch (Throwable ignored) { }
    }
}
