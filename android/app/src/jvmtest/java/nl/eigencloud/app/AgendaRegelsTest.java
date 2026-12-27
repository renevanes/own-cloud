package nl.eigencloud.app;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.List;

import nl.eigencloud.app.AgendaRegels.Reeks;
import nl.eigencloud.core.agenda.AgendaEvent;

public final class AgendaRegelsTest {
    static void gelijk(Object is, Object moet) { if (!String.valueOf(moet).equals(String.valueOf(is))) throw new AssertionError("moet " + moet + " zijn, is " + is); }

    static AgendaEvent afspraak(String uid, String titel, Long keer) {
        AgendaEvent e = new AgendaEvent();
        e.uid = uid; e.title = titel; e.recurrenceId = keer; e.start = 1_767_600_000_000L; e.end = e.start + 3_600_000; e.tz = "Europe/Amsterdam";
        return e;
    }

    public static void main(String[] args) {
        // Een gedeelde Google-agenda is dezelfde, onder welk account hij ook staat.
        gelijk(AgendaRegels.nummer("com.google", "a@gmail.test", "Club@group.test", "Club"), "com.google|club@group.test");
        gelijk(AgendaRegels.nummer("com.google", "b@gmail.test", "club@group.test", "Anders"), "com.google|club@group.test");
        gelijk(AgendaRegels.nummer("LOCAL", null, null, "Mijn agenda"), "LOCAL|||Mijn agenda");
        gelijk(AgendaRegels.nummer("LOCAL", "x".repeat(500), null, "a").length(), 70);
        gelijk(AgendaRegels.vanzelf("nl.dutch#holiday@group.v.calendar.google.com"), true); gelijk(AgendaRegels.vanzelf("addressbook#contacts@group.v.calendar.google.com"), true);
        gelijk(AgendaRegels.vanzelf("rene@gmail.test"), false); gelijk(AgendaRegels.vanzelf(null), false);

        AgendaEvent sport = afspraak("sport", "Sporten", null), later = afspraak("sport", "Sporten, later", 1_768_204_800_000L); sport.rrule = "FREQ=WEEKLY";
        List<AgendaEvent> l = new ArrayList<>(Arrays.asList(later, afspraak("tand", "Tandarts", null), sport));
        List<Reeks> r = AgendaRegels.reeksen(l);
        gelijk(r.size(), 2); gelijk(r.get(0).id + " " + r.get(1).id, "sport tand"); gelijk(r.get(0).ics.split("BEGIN:VEVENT").length, 3);
        gelijk(r.get(0).ics.indexOf("RRULE:FREQ=WEEKLY\r\nEND:VEVENT") < r.get(0).ics.indexOf("RECURRENCE-ID"), true); gelijk(r.get(0).versie.matches("[0-9a-f]{16}"), true);

        // De volgorde op de telefoon doet er niet toe, een wijziging wel.
        String merk = AgendaRegels.merk(r); Collections.reverse(l); gelijk(AgendaRegels.merk(AgendaRegels.reeksen(l)), merk);
        later.title = "Sporten, toch niet"; List<Reeks> nu = AgendaRegels.reeksen(l); gelijk(AgendaRegels.merk(nu).equals(merk), false); gelijk(nu.get(0).versie.equals(r.get(0).versie), false); gelijk(nu.get(1).versie, r.get(1).versie);

        AgendaEvent leeg = afspraak("u".repeat(400), " ", null); leeg.description = "a".repeat(59_999) + "\uD83D\uDE00"; Reeks x = AgendaRegels.reeksen(new ArrayList<>(Collections.singletonList(leeg))).get(0);
        gelijk(x.id.length(), 64); gelijk(x.ics.contains("SUMMARY:(geen titel)"), true); gelijk(leeg.description.length(), 59_999);
    }
}
