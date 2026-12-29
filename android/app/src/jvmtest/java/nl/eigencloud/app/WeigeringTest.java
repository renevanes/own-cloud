package nl.eigencloud.app;

public final class WeigeringTest {
    static void check(boolean ok, String wat) { if (!ok) throw new AssertionError(wat); }

    public static void main(String[] args) {
        // Zoals Android 17 het zegt (PackageInstallerSession): de reden staat los, het bericht begint met de code.
        String nee = "INSTALL_FAILED_VERIFICATION_FAILURE: Verifier rejected the installation";
        check(Weigering.MAKER.equals(Weigering.soort(2, nee)), "maker niet bekend bij Google");
        check(Weigering.INTERNET.equals(Weigering.soort(1, "INSTALL_FAILED_VERIFICATION_FAILURE: Verification cannot be completed because of unavailable network.")), "geen internet is geen weigering");
        check(Weigering.LATER.equals(Weigering.soort(0, nee)) && Weigering.LATER.equals(Weigering.soort(-1, "INSTALL_FAILED_VERIFICATION_TIMEOUT")), "geen antwoord");
        check(Weigering.CONTROLE.equals(Weigering.soort(-1, nee)), "een oudere Android geeft geen reden");
        check(Weigering.CONTROLE.equals(Weigering.soort(9, nee)), "een reden die we nog niet kennen");
        check(Weigering.soort(-1, "INSTALL_FAILED_ABORTED: User rejected permissions") == null && Weigering.soort(-1, null) == null, "zelf afgebroken, of iets anders");

        check(Weigering.zin(Weigering.MAKER, 3, nee).contains("Google houdt") && !Weigering.zin(Weigering.MAKER, 3, nee).contains("INSTALL"), "gewone taal");
        check(Weigering.zin(null, 6, "x").contains("te weinig ruimte") && Weigering.zin(null, 3, "x").contains("afgebroken"), "andere oorzaken ook");
        check(Weigering.zin(null, 5, "INSTALL_FAILED_UPDATE_INCOMPATIBLE").contains("UPDATE_INCOMPATIBLE"), "wat we niet kennen blijft te zien");

        long uur = 60 * 60_000L, om = 1_000 * uur;
        Weigering w = Weigering.lees(new Weigering(Weigering.MAKER, om, 7).toString(), 7);
        check(w != null && w.soort.equals(Weigering.MAKER) && w.om == om, "bewaren en teruglezen");
        check(w.wacht(om + 23 * uur) && !w.wacht(om + 24 * uur) && !w.wacht(om - uur), "één keer per dag, ook na een teruggezette klok");
        check(!new Weigering(Weigering.INTERNET, om, 7).wacht(om + 1), "lag het aan het internet, dan gelden de gewone tijden");
        check(Weigering.lees(w.toString(), 8) == null && Weigering.lees(null, 7) == null, "staat er een andere versie op, dan is het voorbij");
    }
}
