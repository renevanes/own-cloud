package nl.rene.kern;

/** ThemaKeuze (kern): donker of licht bij het opstarten en voor de Telefoon-skin (rooster en venster, ook over middernacht). */
public class ThemaKeuzeTest {
    static int fails = 0;
    static void check(boolean ok, String what) { System.out.println((ok ? "✓ " : "✗ ") + what); if (!ok) fails++; }

    public static void main(String[] a) {
        // Venster over middernacht: donker van 20:00 tot 07:00
        check(ThemaKeuze.inWindow(20 * 60, 1200, 420) && ThemaKeuze.inWindow(23 * 60 + 59, 1200, 420) && ThemaKeuze.inWindow(0, 1200, 420) && ThemaKeuze.inWindow(419, 1200, 420), "20:00–07:00: avond en nacht donker");
        check(!ThemaKeuze.inWindow(420, 1200, 420) && !ThemaKeuze.inWindow(12 * 60, 1200, 420) && !ThemaKeuze.inWindow(1199, 1200, 420), "20:00–07:00: overdag licht");
        // Venster binnen één dag: donker van 01:00 tot 05:00
        check(ThemaKeuze.inWindow(60, 60, 300) && ThemaKeuze.inWindow(299, 60, 300) && !ThemaKeuze.inWindow(300, 60, 300) && !ThemaKeuze.inWindow(59, 60, 300), "01:00–05:00");
        check(!ThemaKeuze.inWindow(0, 600, 600) && !ThemaKeuze.inWindow(600, 600, 600), "zelfde tijd: nooit donker");
        check(ThemaKeuze.inWindow(5, 0, 1440) && ThemaKeuze.inWindow(1439, 0, 1440), "0–1440: de hele dag donker (poolnacht)");

        // Vaste keuzes en systeem
        check(!ThemaKeuze.dark("", 0, 0, false) && ThemaKeuze.dark("", 0, 0, true), "niets ingesteld: zoals de telefoon");
        check(ThemaKeuze.dark("{\"mode\":\"system\"}", 0, 0, true) && !ThemaKeuze.dark("{\"mode\":\"system\"}", 0, 0, false), "systeem volgt de telefoon");
        check(!ThemaKeuze.dark("{\"mode\":\"light\"}", 0, 0, true), "licht, ook als de telefoon donker is");
        // Tijdelijk andersom (knop maan/zon): tot de eindtijd; bij Systeem alleen zolang de telefoon niet zelf wisselde
        String tijd = "{\"mode\":\"time\",\"win\":[1200,420],\"tmp\":[1,5000,0]}";
        check(ThemaKeuze.dark(tijd, 4000, 600, false) && !ThemaKeuze.dark(tijd, 6000, 600, false), "op tijd: tijdelijk donker tot de eindtijd, daarna weer het venster");
        String sys = "{\"mode\":\"system\",\"tmp\":[1,5000,0]}";
        check(ThemaKeuze.dark(sys, 4000, 0, false) && !ThemaKeuze.dark(sys, 6000, 0, false), "systeem: tijdelijk donker, verlopen = de telefoon");
        check(ThemaKeuze.dark(sys, 4000, 0, true), "systeem: telefoon zelf gewisseld = de telefoon (hier donker)");
        check(!ThemaKeuze.dark("{\"mode\":\"system\",\"tmp\":[0,5000,1]}", 4000, 0, false), "systeem: telefoon zelf naar licht gewisseld = licht");
        check(ThemaKeuze.dark("{\"mode\":\"system\",\"tmp\":[0,5000,1]}", 4000, 0, true) == false, "systeem: tijdelijk licht terwijl de telefoon donker is");
        check(!ThemaKeuze.dark("{\"mode\":\"light\",\"tmp\":[1,5000,0]}", 4000, 0, true), "vast licht: tijdelijk telt niet");
        String tc = ThemaKeuze.clean("{\"mode\":\"sun\",\"tmp\":[1,99,0,\"x\"]}");
        check(tc != null && !tc.contains("tmp"), "tijdelijk met verkeerde vorm valt weg");
        tc = ThemaKeuze.clean("{\"mode\":\"sun\",\"tmp\":[7,99,3]}");
        check(tc != null && tc.contains("\"tmp\":[1,99,1]"), "tijdelijk netjes overgenomen (" + tc + ")");
        check(ThemaKeuze.dark("{\"mode\":\"dark\"}", 0, 0, false), "donker, ook als de telefoon licht is");
        check(ThemaKeuze.dark("kapot{", 0, 0, true) && !ThemaKeuze.dark("kapot{", 0, 0, false), "onleesbaar: zoals de telefoon");

        // Op tijd
        String t = "{\"mode\":\"time\",\"win\":[1260,420]}";
        check(ThemaKeuze.dark(t, 0, 22 * 60, false) && !ThemaKeuze.dark(t, 0, 20 * 60 + 59, true) && !ThemaKeuze.dark(t, 0, 7 * 60, true), "op tijd: 21:00–07:00");

        // Zon: rooster met wissels, daarna het venster van de laatste dag
        long h = 3600_000L;
        String s = "{\"mode\":\"sun\",\"sched\":[[1000,1],[" + (1000 + 8 * h) + ",0],[" + (1000 + 17 * h) + ",1],[" + (1000 + 32 * h) + ",0]],\"end\":" + (1000 + 40 * h) + ",\"win\":[1020,480]}";
        check(ThemaKeuze.dark(s, 1000 + h, 0, false), "zon: nacht (na de eerste wissel)");
        check(!ThemaKeuze.dark(s, 1000 + 9 * h, 0, true), "zon: overdag licht");
        check(ThemaKeuze.dark(s, 1000 + 17 * h, 0, false), "zon: precies bij zonsondergang donker");
        check(!ThemaKeuze.dark(s, 1000 + 33 * h, 0, true), "zon: volgende ochtend licht");
        check(ThemaKeuze.dark(s, 1000 + 50 * h, 18 * 60, false) && !ThemaKeuze.dark(s, 1000 + 50 * h, 12 * 60, true), "zon: na het rooster het venster van de laatste dag");
        check(ThemaKeuze.dark(s, 500, 18 * 60, false) && !ThemaKeuze.dark(s, 500, 12 * 60, true), "zon: vóór het rooster ook het venster");

        // Controle van wat de interface doorgeeft
        check(ThemaKeuze.clean("{\"mode\":\"evil\"}") == null && ThemaKeuze.clean(null) == null && ThemaKeuze.clean("[1]") == null, "onbekende soort geweigerd");
        check(ThemaKeuze.clean("{\"mode\":\"sun\",\"sched\":[[\"x\",1]]}") == null, "rooster zonder tijden geweigerd");
        String c = ThemaKeuze.clean("{\"mode\":\"time\",\"amoled\":true,\"win\":[1260,420],\"extra\":\"weg\"}");
        check(c != null && !c.contains("extra") && c.contains("\"amoled\":true") && ThemaKeuze.dark(c, 0, 23 * 60, false), "schoon opgebouwd, zonder extra velden");
        StringBuilder big = new StringBuilder("{\"mode\":\"dark\",\"x\":\"");
        for (int i = 0; i < 20000; i++) big.append('a');
        check(ThemaKeuze.clean(big.append("\"}").toString()) == null, "te groot geweigerd");


        // Plek: grof afgerond
        check("51.92,4.48".equals(ThemaKeuze.round(51.9244, 4.4777)) && "-33.87,151.21".equals(ThemaKeuze.round(-33.8688, 151.2093)), "plek afgerond op 0,01°");
        check("".equals(ThemaKeuze.round(Double.NaN, 4)) && "".equals(ThemaKeuze.round(91, 4)), "ongeldige plek: leeg");

        if (fails > 0) { System.out.println(fails + " mislukt"); System.exit(1); }
    }
}
