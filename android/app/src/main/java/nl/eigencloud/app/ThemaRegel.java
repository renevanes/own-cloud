package nl.eigencloud.app;

import nl.eigencloud.core.Json;

import java.util.Map;
import java.util.regex.Pattern;

/**
 * Het thema dat iemand in zijn cloud koos, voor de schermen die in de app zelf zitten (de Kluis, Beheer, Op deze telefoon) en voor de balken
 * van de telefoon. De webpagina geeft de uitgerekende waarden, in licht en in donker (web/features/thema.js). Los van Android, dus gewoon te testen.
 *
 * Die waarden komen van een server en gaan naar een scherm met geheimen. Daarom komt er alleen door wat precies een kleur, een maat of een
 * lettertype is; de opmaak zelf schrijven we hier. Van een skin komt alleen de naam mee: hoe die eruitziet staat in shared/skins.css, in de app.
 */
final class ThemaRegel {
    private ThemaRegel() {}

    private static final Pattern NAAM = Pattern.compile("--[a-z]{2,8}(-[a-z]{1,8})?"), KLEUR = Pattern.compile("#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})"), MAAT = Pattern.compile("[0-9]{1,2}px"), SKIN = Pattern.compile("[a-z]{3,12}");
    private static final Pattern LETTER = Pattern.compile("(\"[A-Za-z0-9 ]{1,40}\"|[A-Za-z-]{1,20})(, ?(\"[A-Za-z0-9 ]{1,40}\"|[A-Za-z-]{1,20})){0,4}");

    /** Komt achter shared/tokens.css. Leeg als er geen thema is, of als er iets niet klopt: dan zien de schermen er gewoon uit zoals altijd. */
    static String css(String json) {
        Map<String, Object> thema = lees(json);
        String licht = tokens(thema, "licht", "light"), donker = tokens(thema, "donker", "dark"), stand = Json.str(thema, "stand");
        if (licht.isEmpty() || donker.isEmpty()) return "";
        // Een scherm met een eigen keuze voor licht of donker (Beheer, Weergave en regio) zet die in data-thema, en die gaat voor.
        if ("licht".equals(stand)) return "\n:root:not([data-thema=donker]){" + licht + "}\n:root[data-thema=donker]{" + donker + "}\n";
        if ("donker".equals(stand)) return "\n:root:not([data-thema=licht]){" + donker + "}\n:root[data-thema=licht]{" + licht + "}\n";
        return "\n:root{" + licht + "}\n@media (prefers-color-scheme: dark){:root:not([data-thema=licht]){" + donker + "}}\n:root[data-thema=donker]{" + donker + "}\n";
    }

    /** De pagina met de naam van de skin erop, zoals web/shared/begin.js dat in de webapp doet. */
    static String pagina(String html, String json) {
        String skin = Json.str(lees(json), "skin");
        return skin == null || !SKIN.matcher(skin).matches() ? html : html.replaceFirst("<html\\b", "<html data-skin=\"" + skin + "\"");
    }

    /** Zijn de schermen nu donker? {@code nacht}: de telefoon zelf staat op donker. */
    static boolean donker(String json, boolean nacht) {
        String stand = Json.str(lees(json), "stand");
        return "donker".equals(stand) || (nacht && !"licht".equals(stand));
    }

    /** De kleur achter de balken van de telefoon, of null zonder thema. */
    static Integer achtergrond(String json, boolean nacht) { return kleur(json, nacht, "--bg"); }

    /** De kleur achter de statusbalk als je stijl een donkere bovenbalk heeft (met witte letters), of null: dan is hij zoals de achtergrond. */
    static Integer boven(String json, boolean nacht) { return kleur(json, nacht, "--rand"); }

    private static Integer kleur(String json, boolean nacht, String naam) { return token(json, donker(json, nacht), naam); }

    /** Eén kleur uit het thema, of null. */
    static Integer token(String json, boolean donker, String naam) { return kleur(waarde(json, donker, naam)); }

    static String waarde(String json, boolean donker, String naam) { return Json.str(lees(json), donker ? "donker" : "licht", naam); }

    /** Een maat uit het thema, zoals de hoeken van een knop. */
    static int maat(String json, boolean donker, String naam, int anders) {
        String w = waarde(json, donker, naam);
        return w != null && MAAT.matcher(w).matches() ? Integer.parseInt(w.substring(0, w.length() - 2)) : anders;
    }

    /** Een kleur zoals de webpagina hem schrijft, of null als het geen kleur is. */
    static Integer kleur(String kleur) {
        if (kleur == null || !KLEUR.matcher(kleur).matches()) return null;
        String k = kleur.substring(1);
        if (k.length() == 3) k = "" + k.charAt(0) + k.charAt(0) + k.charAt(1) + k.charAt(1) + k.charAt(2) + k.charAt(2);
        return 0xff000000 | Integer.parseInt(k, 16);
    }

    /** Is dit zo licht dat er donkere knoppen op horen? */
    static boolean licht(int kleur) { return 0.2126 * (kleur >> 16 & 255) + 0.7152 * (kleur >> 8 & 255) + 0.0722 * (kleur & 255) > 127; }

    /** Het laatst gelezen thema: een scherm vraagt er veel kleuren achter elkaar uit. Wie het krijgt verandert er niets aan. */
    private static volatile Gelezen vorig = new Gelezen(null, null);

    private static final class Gelezen {
        final String json;
        final Map<String, Object> thema;

        Gelezen(String json, Map<String, Object> thema) { this.json = json; this.thema = thema; }
    }

    static Map<String, Object> lees(String json) {
        if (json == null || json.isEmpty()) return null;
        Gelezen g = vorig;
        if (json.equals(g.json)) return g.thema;
        Map<String, Object> thema;
        try { thema = Json.asMap(Json.parse(json)); } catch (RuntimeException e) { thema = null; }
        vorig = new Gelezen(json, thema);
        return thema;
    }

    private static String tokens(Map<String, Object> thema, String soort, String schema) {
        Map<String, Object> waarden = Json.map(thema, soort);
        if (waarden == null || waarden.isEmpty()) return "";
        StringBuilder uit = new StringBuilder();
        for (Map.Entry<String, Object> e : waarden.entrySet()) {
            if (!(e.getValue() instanceof String) || !NAAM.matcher(e.getKey()).matches()) continue;
            String w = (String) e.getValue();
            if (("--font".equals(e.getKey()) ? LETTER : KLEUR).matcher(w).matches() || MAAT.matcher(w).matches()) uit.append(e.getKey()).append(':').append(w).append(';');
        }
        return uit.length() == 0 ? "" : uit.append("color-scheme:").append(schema).append(';').toString();
    }
}
