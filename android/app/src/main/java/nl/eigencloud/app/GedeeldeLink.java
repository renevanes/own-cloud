package nl.eigencloud.app;

import java.util.regex.Matcher;
import java.util.regex.Pattern;

/** De link in een gedeelde tekst: apps sturen er vaak een titel of een zin omheen. */
final class GedeeldeLink {
    private static final Pattern LINK = Pattern.compile("https?://[^\\s<>\"\u201c\u201d]+", Pattern.CASE_INSENSITIVE);
    final String url, titel;

    private GedeeldeLink(String url, String titel) {
        this.url = url;
        this.titel = titel;
    }

    /** null als er geen link in staat. */
    static GedeeldeLink uit(CharSequence tekst, CharSequence onderwerp) {
        if (tekst == null) return null;
        String alles = tekst.length() > 20_000 ? tekst.subSequence(0, 20_000).toString() : tekst.toString();
        Matcher m = LINK.matcher(alles);
        if (!m.find()) return null;
        String url = m.group();
        // Leestekens van de zin eromheen horen er niet bij; een haakje alleen als het in de link zelf openging.
        for (;;) {
            char c = url.charAt(url.length() - 1);
            if (".,;:!?'\u2019*".indexOf(c) < 0 && !(c == ')' && url.indexOf('(') < 0) && !(c == ']' && url.indexOf('[') < 0)) break;
            url = url.substring(0, url.length() - 1);
        }
        if (url.length() > 4000 || url.length() < 11) return null;
        String titel = onderwerp == null ? "" : onderwerp.toString().replaceAll("\\s+", " ").trim();
        if (LINK.matcher(titel).find()) titel = "";
        return new GedeeldeLink(url, titel.length() > 200 ? titel.substring(0, 200) : titel);
    }
}
