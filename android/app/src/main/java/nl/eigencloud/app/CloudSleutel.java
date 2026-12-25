package nl.eigencloud.app;

/**
 * Onder welke naam een instelling van de app staat. Een app kan met meer clouds verbonden zijn ({@link Clouds}); wat bij één cloud
 * hoort (inloggen, tot waar de foto's zijn, welke meldingen je al zag) staat voor elke cloud apart. De eerste cloud houdt de
 * kale naam, zodat een telefoon die al verbonden was gewoon verder gaat; de volgende krijgen hun nummer ervoor.
 *
 * Alles hoort bij een cloud, behalve wat hieronder staat. Vergeet je hier iets, dan is dat hooguit een instelling die je per cloud
 * kunt kiezen, en komen er nooit gegevens van de ene cloud in de andere.
 */
final class CloudSleutel {
    private CloudSleutel() {}

    /** Hoort bij de telefoon zelf. Met een sterretje: alles wat zo begint. */
    private static final String[] TELEFOON = {"clouds.*", "cloud.voorkeuze.uit", "taal", "slot", "slot.na", "updates", "autoInstall", "update.*", "whatsnew.*",
            "fouten", "fouten.*", "dienst.*", "invite.*", "ai.*", "bio.*", "agenda.*", "takeout.*", "speler.*"};
    /** Begint als iets van de telefoon, maar gaat over één cloud. */
    private static final String PER_CLOUD = "agenda.skipFollowed";

    static boolean vanTelefoon(String naam) {
        if (naam.equals(PER_CLOUD)) return false;
        for (String t : TELEFOON) if (t.endsWith("*") ? naam.startsWith(t.substring(0, t.length() - 1)) : naam.equals(t)) return true;
        return false;
    }

    static String van(int nr, String naam) { return nr == 0 || vanTelefoon(naam) ? naam : voor(nr) + naam; }

    /** Hoort deze (volledige) naam bij deze cloud? Voor het opruimen na loskoppelen. */
    static boolean bij(int nr, String volledig) {
        if (nr != 0) return volledig.startsWith(voor(nr));
        return !vanTelefoon(volledig) && !volledig.matches("c\\d+\\|.*");
    }

    private static String voor(int nr) { return "c" + nr + "|"; }
}
