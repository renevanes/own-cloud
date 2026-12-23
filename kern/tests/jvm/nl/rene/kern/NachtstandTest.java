package nl.rene.kern;

import android.app.UiModeManager;

import java.util.TimeZone;

/** Nachtstand (kern): welke nachtstand de app aan Android geeft (voor het opstartscherm) en wanneer het thema weer wisselt. */
public class NachtstandTest {
    static int fails = 0;
    static void check(boolean ok, String what) { System.out.println((ok ? "✓ " : "✗ ") + what); if (!ok) fails++; }

    public static void main(String[] a) {
        // Nachtstand: Systeem volgt de telefoon, de rest zoals de app nu is
        check(Nachtstand.gewenst("", true, 0) == UiModeManager.MODE_NIGHT_AUTO, "niets gekozen: de telefoon volgen");
        check(Nachtstand.gewenst("{\"mode\":\"system\",\"tmp\":[1,5000,0]}", true, 0) == UiModeManager.MODE_NIGHT_AUTO, "systeem (ook tijdelijk andersom): de telefoon volgen");
        check(Nachtstand.gewenst("{\"mode\":\"time\",\"win\":[1200,420]}", true, 0) == UiModeManager.MODE_NIGHT_YES, "op tijd, nu donker: nacht");
        check(Nachtstand.gewenst("{\"mode\":\"time\",\"win\":[1200,420]}", false, 0) == UiModeManager.MODE_NIGHT_NO, "op tijd, nu licht: dag");
        check(Nachtstand.gewenst("{\"mode\":\"dark\"}", true, 0) == UiModeManager.MODE_NIGHT_YES && Nachtstand.gewenst("{\"mode\":\"light\"}", false, 0) == UiModeManager.MODE_NIGHT_NO, "vast donker en vast licht");
        check(Nachtstand.gewenst("kapot{", false, 0) == UiModeManager.MODE_NIGHT_AUTO, "onleesbaar: de telefoon volgen");

        check(Nachtstand.gewenst("{\"mode\":\"time\"}", true, 0) == UiModeManager.MODE_NIGHT_AUTO, "op tijd zonder venster: de telefoon volgen (geen vastgezette lus)");
        check(Nachtstand.gewenst("{\"mode\":\"sun\",\"sched\":[[10,1]],\"end\":100}", false, 50) == UiModeManager.MODE_NIGHT_NO
                && Nachtstand.gewenst("{\"mode\":\"sun\",\"sched\":[[10,1]],\"end\":100}", false, 200) == UiModeManager.MODE_NIGHT_AUTO, "zon: met geldig rooster vast, verlopen zonder venster de telefoon");

        TimeZone ams = TimeZone.getTimeZone("Europe/Amsterdam");
        // Geen wissel: systeem, licht, donker
        check(Nachtstand.volgende("", 0, ams) == 0 && Nachtstand.volgende("{\"mode\":\"system\"}", 0, ams) == 0
                && Nachtstand.volgende("{\"mode\":\"dark\",\"tmp\":[0,9000,0]}", 0, ams) == 0, "geen wissel bij systeem, licht en donker");

        // Op tijd, donker van 20:00 tot 07:00 (Amsterdamse tijd)
        String t = "{\"mode\":\"time\",\"win\":[1200,420]}";
        long r1930 = Regio.toMillis(ams, "2026-11-30", "19:30") + 15_000;
        check(Nachtstand.volgende(t, r1930, ams) == Regio.toMillis(ams, "2026-11-30", "20:00"), "19:30:15 → 20:00");
        check(Nachtstand.volgende(t, Regio.toMillis(ams, "2026-11-30", "23:00"), ams) == Regio.toMillis(ams, "2026-12-01", "07:00"), "23:00 → 07:00 (over middernacht)");
        check(Nachtstand.volgende(t, Regio.toMillis(ams, "2026-11-30", "20:00"), ams) == Regio.toMillis(ams, "2026-12-01", "07:00"), "precies 20:00 → de volgende is 07:00");
        // Zomertijd: de nacht van 28 op 29 maart 2026 duurt een uur korter; 07:00 blijft 07:00 op de klok
        check(Nachtstand.volgende(t, Regio.toMillis(ams, "2026-03-28", "20:00"), ams) == Regio.toMillis(ams, "2026-03-29", "07:00"), "zomertijd: 07:00 op de klok");
        check(Nachtstand.volgende("{\"mode\":\"time\",\"win\":[600,600]}", 0, ams) == 0, "zelfde tijd: nooit een wissel");
        long m = 60_000L;
        check(Nachtstand.volgende("{\"mode\":\"time\",\"win\":[1200,420],\"tmp\":[1," + (r1930 + 5 * m) + ",0]}", r1930, ams) == r1930 + 5 * m, "tijdelijk: de eindtijd eerst");

        // Zon: het rooster, en daarna weer het venster
        long h = 3600_000L, b = Regio.toMillis(ams, "2026-11-30", "00:00");
        String s = "{\"mode\":\"sun\",\"sched\":[[" + b + ",1],[" + (b + 8 * h) + ",0],[" + (b + 17 * h) + ",1]],\"end\":" + (b + 20 * h) + ",\"win\":[1020,480]}";
        check(Nachtstand.volgende(s, b + h, ams) == b + 8 * h, "zon: de volgende wissel uit het rooster");
        check(Nachtstand.volgende(s, b + 18 * h, ams) == b + 20 * h, "zon: na de laatste wissel het einde van het rooster");
        check(Nachtstand.volgende(s, Regio.toMillis(ams, "2026-12-02", "16:00"), ams) == Regio.toMillis(ams, "2026-12-02", "17:00"), "zon: na het rooster het venster (16:00 → 17:00)");
        check(Nachtstand.volgende(s, b - h, ams) == b, "zon: vóór het rooster de eerste wissel");

        System.out.println(fails == 0 ? "Alle Nachtstand-tests geslaagd" : fails + " mislukt");
        if (fails > 0) System.exit(1);
    }
}
