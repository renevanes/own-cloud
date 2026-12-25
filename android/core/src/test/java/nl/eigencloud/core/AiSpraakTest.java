package nl.eigencloud.core;

import java.io.File;
import java.io.IOException;

/** Een ingesproken vraag naar tekst, tegen het nagebootste spraakprogramma dat ook de servertests gebruiken. */
final class AiSpraakTest {
    public static void main(String[] a) { T.main("AiSpraakTest", AiSpraakTest::proef); }

    private static void proef() throws Exception {
        File bin = new File("test/helpers/nep-spraak.mjs").getAbsoluteFile(), hier = new File(".");
        byte[] toon = new byte[32_000];
        for (int i = 1; i < toon.length; i += 2) toon[i] = (byte) (i % 4 == 1 ? 40 : -40);
        T.eq("Wat is de code van de wifi in het vakantiehuis?", AiSpraak.versta(bin, hier, new File("model"), toon, "nl", 2), "vraag");
        T.eq("", AiSpraak.versta(bin, hier, new File("model"), new byte[32_000], "nl", 2), "stilte geeft geen verzonnen tekst");
        try { AiSpraak.versta(bin, hier, new File("stuk"), toon, "nl", 2); T.check(false, "fout gemeld"); }
        catch (IOException e) { T.check(e.getMessage().contains("lukte niet"), "uitleg: " + e.getMessage()); }
        T.eq("Ja. Ja. Nee.", AiSpraak.opschonen("Ja.\nJa.\nJa.\nBedankt voor het kijken!\nNee."), "herhaling");
        T.eq(512, AiSpraak.venster(3, 190_000_000), "kort"); T.eq(756, AiSpraak.venster(10, 190_000_000), "langer"); T.eq(0, AiSpraak.venster(25, 190_000_000), "alles"); T.eq(0, AiSpraak.venster(3, 60_000_000), "klein model");
    }
}
