package nl.rene.kern;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.List;

/** Embedden (kern): grenzen van een vraag, vingerafdrukken, toelaten per pakket en het vervoer van de vectoren. */
public class EmbeddenTest {
    static int fails = 0;
    static void check(boolean ok, String msg) { System.out.println((ok ? "✓ " : "✗ ") + msg); if (!ok) fails++; }

    static final String CERT = "B2:4D:F5:D0:5E:3C:3C:87:82:58:FA:3E:DD:5E:4D:DB:01:FD:3B:2E:EC:F7:3C:44:C3:DA:E9:B0:E7:32:2E:0B";

    public static void main(String[] args) throws Exception {
        // Vingerafdruk
        String h = Embedden.hex(CERT);
        check(h != null && h.length() == 64 && h.equals(Embedden.hex(CERT.replace(":", "").toLowerCase())), "vingerafdruk: met of zonder dubbele punten, hoofdletters");
        check(Embedden.hex("AB:CD") == null && Embedden.hex(null) == null && Embedden.hex(CERT.replace("B2", "ZZ")) == null, "vingerafdruk: te kort of geen hex = ongeldig");
        check(EmbedAanbieder.bytes(h).length == 32 && (EmbedAanbieder.bytes(h)[0] & 0xff) == 0xB2, "vingerafdruk naar bytes");

        // Toelaten per pakket
        check(Embedden.vingerafdrukken("a.b.test").isEmpty(), "onbekend pakket: niet toegelaten");
        Embedden.toestaan("a.b.test", CERT);
        check(Embedden.vingerafdrukken("a.b.test").equals(Collections.singletonList(h)), "toegelaten pakket: zijn vingerafdruk");
        check(Embedden.vingerafdrukken("a.b.ander").isEmpty(), "ander pakket met hetzelfde certificaat telt niet");
        boolean fout = false;
        try { Embedden.toestaan("a.b.test", "niet-hex"); } catch (IllegalArgumentException e) { fout = true; }
        check(fout, "toestaan weigert een ongeldige vingerafdruk");

        // Grenzen van een vraag
        check(Embedden.controleer(Arrays.asList("hallo", "wereld"), 512).isEmpty(), "gewone vraag mag");
        check(Embedden.ONGELDIG.equals(Embedden.controleer(new ArrayList<>(), 512)) && Embedden.ONGELDIG.equals(Embedden.controleer(null, 512)), "geen teksten = ongeldig");
        check(Embedden.ONGELDIG.equals(Embedden.controleer(Collections.singletonList("x"), 8)) && Embedden.ONGELDIG.equals(Embedden.controleer(Collections.singletonList("x"), 5000)), "dims buiten de grenzen = ongeldig");
        check(Embedden.ONGELDIG.equals(Embedden.controleer(Collections.nCopies(Embedden.MAX_TEKSTEN + 1, "x"), 512)), "te veel teksten = ongeldig");
        char[] lang = new char[Embedden.MAX_TEKST + 1]; Arrays.fill(lang, 'a');
        check(Embedden.ONGELDIG.equals(Embedden.controleer(Collections.singletonList(new String(lang)), 512)), "te lange tekst = ongeldig");
        char[] blok = new char[Embedden.MAX_TEKST]; Arrays.fill(blok, 'a');
        check(Embedden.ONGELDIG.equals(Embedden.controleer(Collections.nCopies(Embedden.MAX_SAMEN / Embedden.MAX_TEKST + 1, new String(blok)), 512)), "samen te veel = ongeldig");
        check(Embedden.ONGELDIG.equals(Embedden.controleer(Arrays.asList("a", null), 512)), "lege plek in de lijst = ongeldig");

        // Vervoer: plat en terug
        List<float[]> v = Arrays.asList(new float[]{1, 2, 3}, new float[]{4, 5, 6});
        float[] p = Embedden.plat(v, 3);
        List<float[]> terug = Embedden.rijen(p, 2, 3);
        check(terug != null && Arrays.equals(terug.get(0), v.get(0)) && Arrays.equals(terug.get(1), v.get(1)), "vectoren plat en terug");
        check(Embedden.rijen(p, 3, 3) == null && Embedden.rijen(null, 1, 3) == null, "verkeerde lengte = geen vectoren");
        fout = false;
        try { Embedden.plat(Arrays.asList(new float[]{1, 2}), 3); } catch (Embedden.Fout e) { fout = Embedden.MISLUKT.equals(e.code); }
        check(fout, "een vector met het verkeerde aantal = mislukt");

        // Klaar pas na aanbieden (de provider bestaat al vóór Application.onCreate)
        check(Embedden.KLAAR.getCount() == 1, "nog niet klaar voor aanbieden");
        Embedden.aanbieden(null, null);
        check(Embedden.KLAAR.getCount() == 0, "klaar na aanbieden");
        check(!Embedden.BEZIG.equals(Embedden.MISLUKT) && !Embedden.HOOFDDRAAD.equals(Embedden.ONGELDIG), "eigen codes voor bezig en hoofddraad");

        if (fails > 0) { System.out.println(fails + " mislukt"); System.exit(1); }
    }
}
