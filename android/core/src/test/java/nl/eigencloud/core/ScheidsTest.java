package nl.eigencloud.core;

import java.nio.file.Files;
import java.nio.file.Paths;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;

/** De regels waarmee de telefoon meestemt: precies dezelfde antwoorden en dezelfde bewaarde stand als de proeven met nagebootste clouds. */
public final class ScheidsTest {
    public static void main(String[] args) {
        T.main("ScheidsTest", () -> {
            Object reeksen = Json.parse(Bytes.utf8(Files.readAllBytes(Paths.get(System.getenv("SCHEIDS_JSON")))));
            int nr = 0;
            for (Object reeks : Json.asList(reeksen)) {
                long[] klok = { Json.num(reeks, "begin").longValue() };
                String[] bewaard = { null };
                Scheidsrechter s = new Scheidsrechter("t", () -> klok[0], (j) -> bewaard[0] = j, null);
                int stap = 0;
                for (Object x : Json.listAt(reeks, "stappen")) {
                    String waar = "reeks " + nr + " stap " + stap++;
                    klok[0] = Json.num(x, "klok").longValue();
                    if (Json.truthy(Json.path(x, "herstart"))) s = new Scheidsrechter("t", () -> klok[0], (j) -> bewaard[0] = j, bewaard[0]);
                    else T.eq(Json.stringify(Json.path(x, "uit")), Json.stringify(s.antwoord(Json.map(x, "m"))), waar);
                    T.eq(Json.stringify(Json.path(x, "stand")), s.stand(), waar + ": de stand");
                    if (bewaard[0] != null) T.eq(s.stand(), bewaard[0], waar + ": wat er bewaard is");
                }
                nr++;
            }
            T.eq(200, nr, "alle reeksen");

            // Lukt bewaren niet, dan komt er geen antwoord; en daarna is hij niet soepeler geworden.
            List<String> weg = new ArrayList<>();
            boolean[] vol = { false };
            long[] klok = { 0 };
            Scheidsrechter s = new Scheidsrechter("t", () -> klok[0], (j) -> { if (vol[0]) throw new java.io.IOException("schijf vol"); weg.add(j); }, null);
            Map<String, Object> hoor = Json.parseObject("{\"type\":\"append\",\"term\":1,\"leaderId\":\"a\",\"durableSeq\":0,\"members\":[{\"id\":\"a\",\"voter\":true},{\"id\":\"b\",\"voter\":true},{\"id\":\"t\",\"voter\":true}]}");
            T.eq(true, s.antwoord(hoor).get("ok"), "de eerste keer");
            klok[0] = 60_000;
            vol[0] = true;
            Map<String, Object> b = Json.parseObject("{\"type\":\"vote\",\"term\":2,\"candidateId\":\"b\",\"lastSeq\":1}");
            T.throwsWith("schijf vol", () -> s.antwoord(b), "geen stem die niet bewaard is");
            T.throwsWith("schijf vol", () -> s.antwoord(b), "ook niet als dezelfde vraag nog eens komt");
            vol[0] = false;
            klok[0] = 120_000;
            T.eq(false, s.antwoord(Json.parseObject("{\"type\":\"vote\",\"term\":2,\"candidateId\":\"a\",\"lastSeq\":1}")).get("granted"), "in dezelfde ronde geen ander");
        });
    }
}
