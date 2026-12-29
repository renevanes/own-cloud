package nl.eigencloud.app;

/**
 * Waarom de telefoon een nieuwe versie van de app niet installeerde. Google laat telefoons stap voor stap alleen nog apps installeren én bijwerken van makers
 * die bij Google bekend zijn (android/signing/GOOGLE.md). De app meldt alleen wat voor weigering het was: de uitleg met wat je kunt doen
 * staat in web/shared/updateweigering.js en komt uit je cloud, zodat die ook nog klopt als de app zelf niet meer bij te werken is.
 * Zonder Android-klassen, zodat het te testen is (WeigeringTest).
 */
final class Weigering {
    /** Android zegt erbij dat de maker niet bekend is bij Google. */
    static final String MAKER = "maker";
    /** De controle van Google op de telefoon hield hem tegen zonder te zeggen waarom; zo gaat het op Android 16 en ouder. */
    static final String CONTROLE = "controle";
    /** De controle kon niet: geen internet, of er kwam geen antwoord. Dan ligt het niet aan de app. */
    static final String INTERNET = "internet", LATER = "later";

    /** PackageInstaller.EXTRA_DEVELOPER_VERIFICATION_FAILURE_REASON (sinds Android 16 QPR2), met de waarden van DEVELOPER_VERIFICATION_FAILED_REASON_*. */
    static final String REDEN = "android.content.pm.extra.DEVELOPER_VERIFICATION_FAILURE_REASON";
    private static final int REDEN_ONBEKEND = 0, REDEN_INTERNET = 1, REDEN_MAKER = 2;

    /** Elke poging is een hele download, en hier helpt een andere versie niet. Dus één keer per dag, ook als er intussen nieuwere zijn. */
    static final long OPNIEUW = 24 * 60 * 60_000L;

    final String soort;
    /** Wanneer, en welke versie van de app er toen op stond: staat er een andere op, dan is er toch een doorgekomen. */
    final long om, versie;

    Weigering(String soort, long om, long versie) {
        this.soort = soort;
        this.om = om;
        this.versie = versie;
    }

    /** Wat voor weigering dit was, of null als de controle er niets mee te maken had. reden: -1 als Android er geen geeft. */
    static String soort(int reden, String bericht) {
        if (reden == REDEN_MAKER) return MAKER;
        if (reden == REDEN_INTERNET) return INTERNET;
        if (reden == REDEN_ONBEKEND || zegt(bericht, "INSTALL_FAILED_VERIFICATION_TIMEOUT")) return LATER;
        return reden > REDEN_MAKER || zegt(bericht, "INSTALL_FAILED_VERIFICATION_FAILURE") ? CONTROLE : null;
    }

    private static boolean zegt(String bericht, String code) { return bericht != null && bericht.contains(code); }

    /** In één zin. status: PackageInstaller.STATUS_FAILURE_*, voor als het niet aan de controle lag. */
    static String zin(String soort, int status, String bericht) {
        if (MAKER.equals(soort) || CONTROLE.equals(soort)) return "Google houdt de nieuwe versie tegen. Je app en je cloud blijven gewoon werken.";
        if (INTERNET.equals(soort)) return "Google kon de nieuwe versie niet controleren, want je telefoon had geen internet.";
        if (LATER.equals(soort)) return "Google kon de nieuwe versie nu niet controleren. De app probeert het later opnieuw.";
        switch (status) {
            case 2: return "Je telefoon staat niet toe dat deze app iets installeert.";
            case 3: return "Het installeren is afgebroken.";
            case 6: return "Er is te weinig ruimte op je telefoon voor de nieuwe versie.";
            default: return "Installeren mislukt: " + bericht;
        }
    }

    /** Heeft opnieuw proberen pas zin als er iets verandert, bij Google of op de telefoon? */
    boolean houdtTegen() { return MAKER.equals(soort) || CONTROLE.equals(soort); }

    boolean wacht(long nu) { return houdtTegen() && !UpdateRegel.tijd(nu, om, OPNIEUW); }

    /** Zoals het bewaard wordt. */
    @Override public String toString() { return soort + "|" + om + "|" + versie; }

    /** Terug uit {@link #toString}; null als er niets bewaard is of als er sindsdien een andere versie op kwam. */
    static Weigering lees(String bewaard, long versieNu) {
        String[] d = bewaard == null ? new String[0] : bewaard.split("\\|");
        return d.length == 3 && Long.parseLong(d[2]) == versieNu ? new Weigering(d[0], Long.parseLong(d[1]), versieNu) : null;
    }
}
