package nl.eigencloud.app;

import java.util.Arrays;
import java.util.HashSet;
import java.util.Set;

public final class BewaarplekRegelsTest {
    static void check(boolean ok, String wat) { if (!ok) throw new AssertionError(wat); }

    public static void main(String[] args) {
        for (String t : new String[] {"a.zip.rt-tmp", "a.zip.rt-old", "x.rtb.part", "0001.blok.part"}) check(BewaarplekRegels.tijdelijk(t), t);
        for (String t : new String[] {"backup.rtb", "part", "sms.xml", "0001.blok"}) check(!BewaarplekRegels.tijdelijk(t), t);

        check(BewaarplekRegels.naam("SMS backup").equals("SMS backup"), "gewone naam blijft");
        check(BewaarplekRegels.naam("a/b\\c\nd").equals("a_b_c_d"), "strepen en stuurtekens");
        check(BewaarplekRegels.naam("..").equals("bestand") && BewaarplekRegels.naam(" ").equals("bestand") && BewaarplekRegels.naam(null).equals("bestand"), "lege naam");
        check(BewaarplekRegels.naam("e\u0301.txt").equals("\u00e9.txt"), "zelfde schrijfwijze als de cloud");
        char[] lang = new char[300];
        Arrays.fill(lang, 'x');
        String kort = BewaarplekRegels.naam(new String(lang) + ".rtb");
        check(kort.length() == 240 && kort.endsWith("x.rtb"), "lange naam houdt zijn eind");

        check(BewaarplekRegels.ouder("Pixel 8/SMS/a").equals("Pixel 8/SMS") && BewaarplekRegels.ouder("Pixel 8").isEmpty(), "ouder");
        check(BewaarplekRegels.laatste("Pixel 8/SMS/a").equals("a") && BewaarplekRegels.samen("", "a").equals("a") && BewaarplekRegels.samen("a", "b").equals("a/b"), "stukken");
        check(BewaarplekRegels.diepte("") == 0 && BewaarplekRegels.diepte("a/b/c") == 3, "diepte");
        check(BewaarplekRegels.onder("Pixel 8", "Pixel 8/a") && !BewaarplekRegels.onder("Pixel 8", "Pixel 8 Pro/a") && !BewaarplekRegels.onder("a", "a") && BewaarplekRegels.onder("", "a"), "eronder");

        Set<String> m = new HashSet<>(Arrays.asList("Pixel 8", "Pixel 8/SMS", "Pixel 8/Versleuteld/blokken", "Pixel 8 Pro/x"));
        check(BewaarplekRegels.kinderen(m, "").toString().equals("[Pixel 8, Pixel 8 Pro]"), "telefoons");
        check(BewaarplekRegels.kinderen(m, "Pixel 8").toString().equals("[SMS, Versleuteld]"), "mappen, ook als er alleen iets dieper staat");

        check(BewaarplekRegels.vrij("a.zip", n -> false).equals("a.zip"), "vrij");
        check(BewaarplekRegels.vrij("a.zip", n -> n.equals("a.zip") || n.equals("a (1).zip")).equals("a (2).zip"), "bezet");
        check(BewaarplekRegels.verhuisd("p/a/b", "p/a", "p/c").equals("p/c/b") && BewaarplekRegels.verhuisd("p/a", "p/a", "p/c").equals("p/c") && BewaarplekRegels.verhuisd("p/ab", "p/a", "p/c").equals("p/ab"), "map hernoemen");
    }
}
