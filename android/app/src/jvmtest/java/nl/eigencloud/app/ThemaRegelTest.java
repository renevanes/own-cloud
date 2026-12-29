package nl.eigencloud.app;

public final class ThemaRegelTest {
    static void check(boolean ok, String wat) { if (!ok) throw new AssertionError(wat); }

    private static String thema(String stand) {
        return "{\"stand\":\"" + stand + "\",\"licht\":{\"--bg\":\"#edf5fa\",\"--accent\":\"#0b6394\",\"--radius-s\":\"14px\",\"--font\":\"\\\"Source Serif 4\\\", Georgia, serif\"},\"donker\":{\"--bg\":\"#000\",\"--accent\":\"#68b3e9\"}}";
    }

    public static void main(String[] a) {
        zonderThemaVerandertErNiets();
        deTelefoonBepaaltLichtOfDonker();
        eenVasteKeuzeGaatVoor();
        alleenKleurenMatenEnLettersKomenErdoor();
        vanEenSkinKomtAlleenDeNaamOpDePagina();
    }

    private static void vanEenSkinKomtAlleenDeNaamOpDePagina() {
        String html = "<!doctype html>\n<html lang=\"nl\"><body>&lt;html</body></html>";
        check(ThemaRegel.pagina(html, "{\"skin\":\"glas\"}").equals(html.replace("<html lang", "<html data-skin=\"glas\" lang")), "de naam van de skin");
        for (String geen : new String[]{null, "", "{}", "{\"skin\":null}", "{\"skin\":\"\"}", "{\"skin\":\"x\\\" onload=\\\"y\"}", "{\"skin\":\"Glas\"}", "{\"skin\":7}"}) check(ThemaRegel.pagina(html, geen).equals(html), "skin bij " + geen);
    }

    private static void zonderThemaVerandertErNiets() {
        for (String leeg : new String[]{null, "", "geen json", "[]", "{}", "{\"licht\":{\"--bg\":\"#ffffff\"}}"}) {
            check(ThemaRegel.css(leeg).isEmpty(), "css bij " + leeg);
            check(ThemaRegel.donker(leeg, true) && !ThemaRegel.donker(leeg, false), "donker bij " + leeg);
        }
        check(ThemaRegel.achtergrond(null, false) == null && ThemaRegel.achtergrond("{}", true) == null, "achtergrond");
        String stijl = "{\"stand\":\"auto\",\"licht\":{\"--bg\":\"#fafafa\",\"--rand\":\"#17352c\"},\"donker\":{\"--bg\":\"#101010\",\"--rand\":\"red\"}}";
        check(ThemaRegel.boven(stijl, false) == 0xff17352c && ThemaRegel.boven(stijl, true) == null && ThemaRegel.boven(null, false) == null, "de statusbalk bij een stijl met een donkere bovenbalk");
        check(ThemaRegel.kleur("#64a4e1") == 0xff64a4e1 && ThemaRegel.kleur("") == null && ThemaRegel.kleur(null) == null && ThemaRegel.kleur("rgb(1,2,3)") == null, "de lucht achter de statusbalk");
        check(ThemaRegel.licht(0xff64a4e1) && !ThemaRegel.licht(0xff1c1f4d), "donkere knoppen op een lichte lucht");
    }

    private static void deTelefoonBepaaltLichtOfDonker() {
        String css = ThemaRegel.css(thema("auto"));
        check(css.contains(":root{--bg:#edf5fa;--accent:#0b6394;--radius-s:14px;--font:\"Source Serif 4\", Georgia, serif;color-scheme:light;}"), css);
        check(css.contains("@media (prefers-color-scheme: dark){:root:not([data-thema=licht]){--bg:#000;--accent:#68b3e9;color-scheme:dark;}}"), css);
        check(ThemaRegel.achtergrond(thema("auto"), false) == 0xffedf5fa, "licht");
        check(ThemaRegel.achtergrond(thema("auto"), true) == 0xff000000, "donker");
    }

    private static void eenVasteKeuzeGaatVoor() {
        check(ThemaRegel.donker(thema("donker"), false) && !ThemaRegel.donker(thema("licht"), true), "vast");
        check(ThemaRegel.achtergrond(thema("donker"), false) == 0xff000000 && ThemaRegel.achtergrond(thema("licht"), true) == 0xffedf5fa, "vaste kleur");
        check(ThemaRegel.css(thema("donker")).contains(":root:not([data-thema=licht]){--bg:#000") && !ThemaRegel.css(thema("donker")).contains("@media"), "donker ook op een lichte telefoon");
        check(ThemaRegel.css(thema("licht")).contains(":root:not([data-thema=donker]){--bg:#edf5fa"), "licht ook op een donkere telefoon");
    }

    private static void alleenKleurenMatenEnLettersKomenErdoor() {
        for (String w : new String[]{"url(https://x.test/a)", "#fff;}body{display:none", "red", "#12345g", "#fff}", "expression(1)", "var(--x)", "100px", "\\\"a"}) {
            String css = ThemaRegel.css("{\"stand\":\"auto\",\"licht\":{\"--accent\":\"" + w + "\",\"--font\":\"" + w + ";\",\"--bg\":\"#ffffff\"},\"donker\":{\"--bg\":\"#000000\"}}");
            check(css.contains(":root{--bg:#ffffff;color-scheme:light;}"), w + ": " + css);
        }
        check(ThemaRegel.css("{\"licht\":{\"--bg\":\"#ffffff\",\"x{}--bg\":\"#ffffff\",\"color\":\"#ffffff\"},\"donker\":{\"--bg\":\"#000000\"}}").startsWith("\n:root{--bg:#ffffff;color-scheme"), "naam");
    }
}
