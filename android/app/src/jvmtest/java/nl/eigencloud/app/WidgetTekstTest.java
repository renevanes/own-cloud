package nl.eigencloud.app;

import java.util.Arrays;
import java.util.Collections;
import java.util.List;
import java.util.Set;
import java.util.TimeZone;

import nl.eigencloud.core.Json;
import nl.eigencloud.core.Vertaler;

/** Test van de tekst op de widgets (draait in android/kern-test.sh). Het is woensdag 23 december 2026, 14:00 in Amsterdam. */
public final class WidgetTekstTest {
    private static final long UUR = 3600_000L, NU = 1_798_030_800_000L, DAG_UTC = 1_797_984_000_000L; // 23-12 13:00 en 00:00 UTC

    private static void is(Object echt, Object verwacht) { if (!String.valueOf(verwacht).equals(String.valueOf(echt))) throw new AssertionError("verwacht <" + verwacht + "> maar kreeg <" + echt + ">"); }

    private static Object af(int id, String titel, long begin, long eind, boolean heel, int agenda) {
        return Json.obj("id", id, "titel", titel, "begin", begin, "eind", eind, "heel", heel, "agenda", agenda, "kleur", "#112233");
    }

    private static Object taak(int id, String titel, String datum) { return Json.obj("id", id, "titel", titel, "datum", datum); }

    public static void main(String[] a) {
        WidgetTekst w = new WidgetTekst(NU, TimeZone.getTimeZone("Europe/Amsterdam"), true);
        List<Object> dag = Arrays.asList(
                af(1, "Voorbij", NU - 2 * UUR, NU - UUR, false, 1), af(2, "Bezig", NU - UUR, NU + UUR, false, 1),
                af(3, "Tandarts", NU + 2 * UUR, NU + 3 * UUR, false, 1), af(4, "Geheim", NU + 4 * UUR, NU + 5 * UUR, false, 9),
                af(5, "Kerst", DAG_UTC + 48 * UUR, DAG_UTC + 96 * UUR, true, 1), af(6, "Vrij", DAG_UTC, DAG_UTC + 24 * UUR, true, 1),
                af(7, "Gisteren hele dag", DAG_UTC - 24 * UUR, DAG_UTC, true, 1), af(8, "Nachttrein", NU + 9 * UUR, NU + 17 * UUR, false, 1),
                af(9, "Volgende week", NU + 8 * 24 * UUR, NU + 8 * 24 * UUR + UUR, false, 1), af(10, "Ontbijt", NU + 19 * UUR, NU + 20 * UUR, false, 1));
        StringBuilder s = new StringBuilder();
        for (WidgetTekst.Regel r : w.agenda(dag, Set.of(9L), false)) s.append(r.titel).append(": ").append(r.onder).append("\n");
        is(s, "Vrij: Hele dag\nBezig: Nu, tot 15:00\nTandarts: 16:00 tot 17:00\nNachttrein: 23:00 tot 07:00\nOntbijt: Morgen, 09:00 tot 10:00\nKerst: Vr 25 dec, tot en met za 26 dec\n");
        for (WidgetTekst.Regel r : w.agenda(dag, Set.of(), true)) is(r.titel, "Afspraak");
        is(w.agenda(dag, Set.of(9L), false).get(2).link, "#meldingen/agenda/3/" + (NU + 2 * UUR));
        is(w.volgende(dag), NU + UUR);
        is(w.volgende(Collections.emptyList()), w.dag(1));
        is(w.dag(1) - w.dag(0), 24 * UUR);
        // De nacht waarin de klok teruggaat duurt een dag 25 uur (zondag 25 oktober 2026).
        WidgetTekst herfst = new WidgetTekst(1_792_922_400_000L, TimeZone.getTimeZone("Europe/Amsterdam"), true);
        is(herfst.dag(1) - herfst.dag(0), 25 * UUR);

        List<Object> t = Arrays.asList(taak(1, "Belasting", "2026-12-20"), taak(2, "Vuilnis", "2026-12-23"), taak(3, "Cadeau", "2026-12-24"), taak(4, "Ooit", null));
        s.setLength(0);
        for (WidgetTekst.Regel r : w.taken(t, Set.of("2:2026-12-23", "4:null"))) s.append(r.klaar ? "x " : "- ").append(r.titel).append(": ").append(r.onder.split("\\.")[0]).append("\n");
        is(s, "- Belasting: Te laat, zo 20 dec\nx Vuilnis: Klaar\n- Cadeau: Morgen\nx Ooit: Klaar\n");
        is(w.aantallen(t, 12).get(0).titel + ", " + w.aantallen(t, 12).get(0).onder, "2 taken voor vandaag, 12 open in totaal");
        is(w.aantallen(Collections.emptyList(), 0).get(0).titel, "Niets voor vandaag");

        is(WidgetTekst.duur(65) + " " + WidgetTekst.duur(5) + " " + WidgetTekst.duur(1440), "1:05 0:05 24:00");
        is(w.oud(NU - UUR), null);
        is(w.oud(NU - 4 * UUR), "Van 10:00");
        is(w.oud(NU - 24 * UUR), "Van gisteren");

        Vertaler en = Vertaler.van("{\"streek\":\"en-GB\",\"datum\":{},\"tekst\":{\"Gisteren\":\"Yesterday\",\"Morgen\":\"Tomorrow\",\"Van {0}\":\"From {0}\",\"Te laat, {0}\":\"Overdue, {0}\",\"{0} taken voor vandaag\":\"{0} tasks for today\",\"{0} open in totaal\":\"{0} open in total\",\"{0} tot {1}\":\"{0} to {1}\"}}");
        WidgetTekst e = new WidgetTekst(NU, TimeZone.getTimeZone("Europe/Amsterdam"), true, en);
        is(e.oud(NU - 24 * UUR), "From yesterday");
        is(e.taken(t, Set.of()).get(0).onder, "Overdue, Sun 20 Dec");
        is(e.taken(t, Set.of()).get(2).onder, "Tomorrow");
        is(e.aantallen(t, 12).get(0).titel + ", " + e.aantallen(t, 12).get(0).onder, "2 tasks for today, 12 open in total");
        is(e.agenda(Collections.singletonList(af(3, "Tandarts", NU + 2 * UUR, NU + 3 * UUR, false, 1)), Set.of(), false).get(0).onder, "16:00 to 17:00");
        System.out.println("PASS WidgetTekstTest");
    }
}
