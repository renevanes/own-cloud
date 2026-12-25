package nl.eigencloud.app;

import java.text.Normalizer;
import java.util.Collection;
import java.util.TreeSet;
import java.util.function.Predicate;

/** Namen en mappen van {@link Bewaarplek}. Zonder Android-klassen, zodat het te testen is (BewaarplekRegelsTest). */
final class BewaarplekRegels {
    private BewaarplekRegels() {}

    /** Zo heten bestanden waar een app nog mee bezig is (René Tools, en wat downloaders gebruiken). Die gaan niet naar de cloud. */
    private static final String[] TIJDELIJK = {".rt-tmp", ".rt-old", ".rt-part", ".part", ".tmp", ".crdownload"};
    /** Zoveel mappen diep kan het, net als in de cloud (src/appbackups/routes.ts). */
    static final int DIEP = 20;

    static boolean tijdelijk(String naam) {
        for (String t : TIJDELIJK) if (naam.endsWith(t)) return true;
        return false;
    }

    /** Een naam die ook in de cloud mag: geen schuine strepen, geen stuurtekens, niet te lang. */
    static String naam(String invoer) {
        String s = Normalizer.normalize(invoer == null ? "" : invoer, Normalizer.Form.NFC).replaceAll("[\\x00-\\x1f\\x7f/\\\\]", "_");
        if (s.trim().isEmpty() || s.equals(".") || s.equals("..")) return "bestand";
        if (s.length() <= 240) return s;
        int punt = s.lastIndexOf('.');
        String eind = punt > 0 && s.length() - punt <= 20 ? s.substring(punt) : "";
        int tot = 240 - eind.length();
        return s.substring(0, Character.isHighSurrogate(s.charAt(tot - 1)) ? tot - 1 : tot) + eind;
    }

    static String ouder(String pad) { int i = pad.lastIndexOf('/'); return i < 0 ? "" : pad.substring(0, i); }

    static String laatste(String pad) { return pad.substring(pad.lastIndexOf('/') + 1); }

    static String samen(String map, String naam) { return map.isEmpty() ? naam : map + "/" + naam; }

    static int diepte(String pad) { return pad.isEmpty() ? 0 : pad.split("/").length; }

    /** Ligt {@code pad} ergens onder {@code map}? De map zelf telt niet. */
    static boolean onder(String map, String pad) { return map.isEmpty() ? !pad.isEmpty() : pad.startsWith(map + "/"); }

    /** De namen van de mappen die direct in {@code in} liggen; {@code mappen} zijn alle mappen die ergens voorkomen. */
    static TreeSet<String> kinderen(Collection<String> mappen, String in) {
        TreeSet<String> uit = new TreeSet<>();
        for (String m : mappen) {
            if (!onder(in, m)) continue;
            String rest = in.isEmpty() ? m : m.substring(in.length() + 1);
            int i = rest.indexOf('/');
            uit.add(i < 0 ? rest : rest.substring(0, i));
        }
        return uit;
    }

    /** Bestaat de naam al, dan "naam (1).zip", zoals Android dat zelf ook doet. */
    static String vrij(String naam, Predicate<String> bezet) {
        if (!bezet.test(naam)) return naam;
        int punt = naam.lastIndexOf('.');
        String voor = punt > 0 ? naam.substring(0, punt) : naam, na = punt > 0 ? naam.substring(punt) : "";
        for (int i = 1; ; i++) if (!bezet.test(voor + " (" + i + ")" + na)) return voor + " (" + i + ")" + na;
    }

    /** Het pad na het hernoemen van de map {@code van} in {@code naar}. */
    static String verhuisd(String pad, String van, String naar) { return pad.equals(van) ? naar : onder(van, pad) ? naar + pad.substring(van.length()) : pad; }
}
