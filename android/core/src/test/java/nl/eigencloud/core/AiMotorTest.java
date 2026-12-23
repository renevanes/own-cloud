package nl.eigencloud.core;

import java.io.File;
import java.io.IOException;
import java.util.List;

/** De motor als kindproces, tegen de nagebootste motor die ook de servertests gebruiken (zelfde protocol). */
final class AiMotorTest {
    static List<Object> berichten(String tekst) { return Json.list(Json.obj("role", "system", "content", "Wees kort."), Json.obj("role", "user", "content", tekst)); }

    public static void main(String[] a) { T.main("AiMotorTest", AiMotorTest::proef); }

    private static void proef() throws Exception {
        File bin = new File("test/helpers/nep-motor.mjs").getAbsoluteFile(), hier = new File(".");
        AiMotor m = AiMotor.start(bin, hier, new File("geen"), 2, true);
        StringBuilder sb = new StringBuilder();
        T.check(!m.vraag(berichten("- Tandarts café € 15\nVraag: wat is er?"), 100, 0.3, sb::append), "gewoon klaar");
        T.eq("Dit vond ik:\n- Tandarts café € 15", sb.toString(), "antwoord met leestekens");

        StringBuilder traag = new StringBuilder();
        T.check(m.vraag(berichten("Vraag: traag"), 100, 0.3, (t) -> { traag.append(t); if (traag.length() == 18) m.stop(); }), "afgebroken");
        T.check(traag.length() < 100, "stopt snel: " + traag.length());
        sb.setLength(0);
        m.vraag(berichten("Vraag: en nu?"), 100, 0.3, sb::append);
        T.eq("Dat kan ik niet vinden.", sb.toString(), "na stoppen gewoon verder");

        try { m.vraag(berichten("Vraag: crash"), 100, 0.3, (t) -> { }); T.check(false, "crash gemeld"); }
        catch (IOException e) { T.check(e.getMessage().contains("te weinig geheugen"), "crash: " + e.getMessage()); }
        T.check(!m.leeft(), "dood na crash");

        try { AiMotor.start(new File("/bin/false"), hier, new File("geen"), 1, false); T.check(false, "fout bij starten"); }
        catch (IOException e) { T.check(e.getMessage() != null, "start mislukt met uitleg"); }

        AiMotor n = AiMotor.start(bin, hier, new File("geen"), 1, false);
        n.sluit();
        T.check(!n.leeft(), "gesloten");
    }
}
