package nl.rene.kern;

import java.util.concurrent.atomic.AtomicBoolean;

/** Doorwerken telt het werk dat door moet lopen; elk begin hoort bij precies één einde, ook na een fout. */
public final class DoorwerkenTest {
    static void check(boolean ok, String message) { if (!ok) throw new AssertionError(message); }

    public static void main(String[] args) throws Exception {
        check(Doorwerken.bezig() == 0, "niets bezig");
        Doorwerken.Klaar a = Doorwerken.begin("proef"), b = Doorwerken.begin("proef");
        check(Doorwerken.bezig() == 2, "telt op");
        a.close(); a.close();
        check(Doorwerken.bezig() == 1, "twee keer sluiten telt één keer");
        b.close();
        check(Doorwerken.bezig() == 0, "alles klaar");

        // Het scherm Bezig: wat loopt en wat net klaar is, alleen soort en tijden.
        Doorwerken.Klaar c = Doorwerken.begin("kluis-add");
        String j = Doorwerken.json();
        check(j.contains("\"loopt\":[{\"soort\":\"kluis-add\",\"sinds\":"), "loopt: " + j);
        c.close();
        j = Doorwerken.json();
        check(j.contains("\"loopt\":[]") && j.contains("\"klaar\":[{\"soort\":\"kluis-add\""), "klaar: " + j);
        for (int i = 0; i < 15; i++) Doorwerken.begin("x\"" + i).close();
        j = Doorwerken.json();
        check(j.split("\"soort\"", -1).length - 1 == Doorwerken.KLAAR_MAX, "hooguit KLAAR_MAX: " + j);
        check(j.contains("x\\\"14"), "aanhalingsteken ontsnapt: " + j);

        // door(): het werk draait, telt mee zolang het loopt, en een fout (ook een Error) laat de teller niet hangen.
        AtomicBoolean binnen = new AtomicBoolean();
        Doorwerken.door("proef", () -> binnen.set(Doorwerken.bezig() == 1)).run();
        check(binnen.get() && Doorwerken.bezig() == 0, "telt tijdens het werk");
        Thread t = new Thread(Doorwerken.door("proef", () -> { throw new OutOfMemoryError("proef"); }), "proef");
        AtomicBoolean doorgegeven = new AtomicBoolean();
        t.setUncaughtExceptionHandler((th, e) -> doorgegeven.set(true));
        t.start(); t.join(5000);
        check(!doorgegeven.get() && Doorwerken.bezig() == 0, "een fout stopt alleen het werk en telt af");

        // Voortgang houdt de app wakker tot close (ook als er nooit een stap kwam).
        Voortgang v = new Voortgang(json -> { }, "proef", 1, () -> 0L);
        check(Doorwerken.bezig() == 0, "een Voortgang zonder van() telt niet");
        v.close();
        System.out.println("DoorwerkenTest ok");
    }
}
