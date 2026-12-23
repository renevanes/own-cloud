package nl.eigencloud.core;

import java.util.List;
import java.util.Map;

/** De vertaler geeft dezelfde zinnen als de server (src/taal/berichten.ts), en kent de teksten van de app zelf. */
final class VertalerTest {
    public static void main(String[] a) { T.main("VertalerTest", VertalerTest::proef); }

    private static void proef() throws Exception {
        Object g = Json.path(T.golden(), "vertaler");
        Vertaler v = Vertaler.van(Json.stringify(Json.path(g, "boek")));
        for (Object o : Json.listAt(g, "zinnen")) T.eq(Json.str(o, "out"), v.bericht(Json.str(o, "in"), Json.truthy(Json.path(o, "los"))), "zin: " + Json.str(o, "in"));
        for (Object o : Json.listAt(g, "pagina")) T.eq(Json.str(o, "out"), v.pagina(Json.str(o, "in")), "herstelblad");

        Vertaler app = Vertaler.van(Json.stringify(Json.path(g, "app")));
        T.eq("The app crashed 3 times", app.tekst("De app liep 3 keer vast"), "aantal");
        T.eq("Fingerprint", Vertaler.GEEN.tekst("Fingerprint"), "Nederlands blijft");
        T.eq("That did not work; unlock with your recovery key", app.tekst("Dat lukte niet; ontgrendel met je herstelsleutel"), "woord in een zin");
        T.eq("Setup failed: No internet", app.tekst("Instellen mislukt: Geen internet"), "zin in een zin");
        T.eq("Not ready yet: recovery key stored, storage connected", app.tekst("Nog niet klaar: herstelsleutel bewaard, opslag gekoppeld"), "opsomming");
        T.eq(null, app.tekst(null), "leeg");

        // Gegevens van iemand blijven staan; de uitleg en de fout niet.
        Map<String, Object> m = Json.map(app.antwoord(Json.obj("titel", "Klaar", "error", "Geen internet", "blocker", "uit", "waiting", "Log in in de app", "items", List.of(Json.obj("titel", "Taken"))), false));
        T.eq("Klaar", m.get("titel"), "titel van iemand");
        T.eq("No internet", m.get("error"), "fout");
        T.eq("uit", m.get("blocker"), "een code blijft");
        T.eq("Sign in to the app", m.get("waiting"), "uitleg");
        T.eq("Taken", Json.str(m, "items", 0, "titel"), "in een lijst");
        T.eq("{\"titel\":\"Done\",\"n\":1}", app.json("{\"titel\":\"Klaar\",\"n\":1}", true), "eigen antwoord");
        T.eq("geen json", app.json("geen json", true), "geen json");
    }
}
