package nl.eigencloud.app;

public final class VreemdVensterTest {
    private static void is(boolean goed, String wat) { if (!goed) throw new AssertionError(wat); }

    public static void main(String[] a) {
        VreemdVenster v = new VreemdVenster();
        for (String pad : new String[]{null, "", "/", "/api/apps", "/api/apps/12", "/api/apps/12/opslag", "/api/bestanden/12/venster", "/x/api/apps/12/venster"}) is(!v.gevraagd(pad) && !v.open(), "gewoon adres: " + pad);
        is(v.gevraagd("/api/apps/12/venster") && v.open(), "een app van iemand anders");
        int eerst = v.beurt();
        v.gezien(eerst, "true");
        is(v.open(), "staat er nog");
        v.gezien(eerst, "null");
        is(v.open(), "geen duidelijk antwoord telt niet");
        is(v.gevraagd("/api/apps/13/venster"), "nog een");
        v.gezien(eerst, "false");
        is(v.open(), "een antwoord van voor het tweede venster telt niet");
        v.gezien(v.beurt(), "false");
        is(!v.open(), "weg");
        System.out.println("ok");
    }
}
