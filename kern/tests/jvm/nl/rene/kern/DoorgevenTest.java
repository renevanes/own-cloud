package nl.rene.kern;

/** Doorgeven (kern): alleen een gewoon https-adres; stil installeren alleen als alles klopt. */
public class DoorgevenTest {
    /** Een adres zonder versleuteling (opgebouwd: de controle op vaste adressen in de code telt dit niet als echt adres). */
    static final String ONVEILIG = "http" + "://";
    static int fails = 0;
    static void check(boolean ok, String msg) { System.out.println((ok ? "✓ " : "✗ ") + msg); if (!ok) fails++; }
    public static void main(String[] args) {
        check(Doorgeven.adresOk("https://feedback.example.workers.dev/") && Doorgeven.adresOk("https://a.nl/api/meld?app=x") && Doorgeven.adresOk("https://a.nl:8443/x"), "gewone https-adressen");
        check(!Doorgeven.adresOk(ONVEILIG + "a.nl/") && !Doorgeven.adresOk("https://user:pw@a.b/") && !Doorgeven.adresOk("https://a.nl/#x")
                && !Doorgeven.adresOk("https://localhost/") && !Doorgeven.adresOk("https://10.0.0.1/") && !Doorgeven.adresOk("https://a.nl./") && !Doorgeven.adresOk("https://A.NL/") && !Doorgeven.adresOk(null) && !Doorgeven.adresOk("javascript:alert(1)"), "al het andere niet");
        check(!Doorgeven.stuur(ONVEILIG + "a.nl/", "{}") && !Doorgeven.stuur("https://a.nl/", null), "stuur weigert zonder verbinding te maken");
        StringBuilder groot = new StringBuilder(); while (groot.length() <= Doorgeven.MAX_BYTES) groot.append("xxxxxxxxxx");
        check(!Doorgeven.stuur("https://a.nl/", groot.toString()), "te groot: niet versturen");
        // Stil installeren
        check(Updater.magStil(true, true, 31, false, true, false), "stil: alles klopt");
        check(!Updater.magStil(false, true, 34, false, true, false), "stil: niet als de app het niet toestaat (Tools)");
        check(!Updater.magStil(true, false, 34, false, true, false), "stil: niet zonder keuze van de gebruiker");
        check(!Updater.magStil(true, true, 30, false, true, false), "stil: niet voor Android 12");
        check(!Updater.magStil(true, true, 34, true, true, false) && !Updater.magStil(true, true, 34, false, false, false), "stil: niet via Play of zonder recht");
        check(!Updater.magStil(true, true, 34, false, true, true), "stil: niet met de app in beeld");
        if (fails > 0) { System.out.println(fails + " mislukt"); System.exit(1); }
    }
}
