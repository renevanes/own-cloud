package nl.eigencloud.core;

import java.nio.file.Files;
import java.nio.file.Paths;
import java.util.List;

/** De modellenlijst in de app: beide bestanden samen, en welk model een ander opvolgt (dezelfde gevallen als test/assistent-modellen.test.ts). */
final class AiModellenTest {
    public static void main(String[] a) { T.main("AiModellenTest", AiModellenTest::proef); }

    private static void proef() throws Exception {
        List<Object> echt = AiModellen.lijst(new String(Files.readAllBytes(Paths.get("motor/modellen.json")), "UTF-8"), new String(Files.readAllBytes(Paths.get("kern/ai-modellen.json")), "UTF-8"));
        T.eq(3, echt.size(), "drie modellen");
        T.eq("mini", Json.str(echt.get(0), "id"), "eigen id");
        T.eq("Qwen3.5 0.8B", Json.str(echt.get(0), "versie"), "versie uit de kern");
        T.eq(579615840L, Json.num(echt.get(0), "grootte").longValue(), "grootte uit de kern");
        for (Object m : echt) T.check(Json.str(m, "vervangt") == null, "het model dat we niet aanbieden telt niet");

        String kern = "[" + model("a", "") + "," + model("b", "a") + "," + model("c", "b") + "," + model("d", "c") + "]";
        List<Object> l = AiModellen.lijst("[" + eigen("een", "a", 1000) + "," + eigen("drie", "c", 2000) + "," + eigen("vier", "d", 9000) + "]", kern);
        T.eq("een", Json.str(l.get(1), "vervangt"), "over een overgeslagen model heen");
        T.eq("drie", Json.str(l.get(2), "vervangt"), "direct");
        T.check(AiModellen.opvolger(l, l.get(0), 1500) == null, "past niet");
        T.eq("drie", Json.str(AiModellen.opvolger(l, l.get(0), 4000), "id"), "de nieuwste die past");
        T.eq("vier", Json.str(AiModellen.opvolger(l, l.get(0), 9000), "id"), "de nieuwste");
        T.check(AiModellen.opvolger(l, l.get(2), 9000) == null, "niets nieuwers");
        try { AiModellen.lijst("[" + eigen("x", "weg", 1) + "]", kern); T.check(false, "onbekend model geweigerd"); }
        catch (IllegalArgumentException e) { T.check(e.getMessage().contains("weg"), "noemt het model"); }
    }

    private static String model(String s, String vervangt) { return "{\"sleutel\":\"" + s + "\",\"versie\":\"" + s + "\",\"soort\":\"taal\"" + (vervangt.isEmpty() ? "" : ",\"vervangt\":\"" + vervangt + "\"") + "}"; }
    private static String eigen(String id, String model, int totaal) { return "{\"id\":\"" + id + "\",\"model\":\"" + model + "\",\"totaal\":" + totaal + "}"; }
}
