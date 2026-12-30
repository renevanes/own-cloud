// Niet vertaald (JAVA_OVERSLAAN in src/taal/nakijken.ts): een verslag om door te geven, geen scherm.
package nl.eigencloud.app;

import java.util.LinkedHashSet;
import java.util.Map;
import java.util.Set;

import nl.eigencloud.core.Json;

/**
 * Hoe het ophalen ging op een echte website, voor als het niet lukt en je het wilt doorgeven. Alleen waar hij was, wat voor velden er stonden en hoe
 * de knoppen heten, zonder cijfers en mailadressen. Een knop kan je eigen naam dragen; daarom zie je het eerst en kopieer je het zelf (FactuurVerslagTest).
 */
final class FactuurVerslag {
    private static final int MAX = 60;
    private final Set<String> regels = new LinkedHashSet<>(); // dezelfde stand niet elke tel opnieuw

    private void zet(String regel) { if (regels.size() < MAX) regels.add(regel); }

    private static String als(Map<String, Object> m, String veld, String woord) { return Json.truthy(m.get(veld)) ? ", " + woord : ""; }

    /** Waar een pagina staat: zonder vraagdeel, en zonder stukken waar een nummer of kenmerk in kan staan. */
    static String plek(String url) {
        String h = FactuurRegels.host(url);
        if (h.isEmpty()) return "een pagina zonder https";
        StringBuilder uit = new StringBuilder(h);
        String pad = url.trim().replaceAll("(?i)^https://[^/?#]*", "");
        int vraag = pad.indexOf('?');
        for (String deel : (vraag < 0 ? pad : pad.substring(0, vraag)).split("/"))
            if (!deel.isEmpty()) uit.append('/').append(deel.length() > 24 || kenmerk(deel) ? "…" : deel);
        return uit.toString();
    }

    private static boolean kenmerk(String deel) { return deel.chars().anyMatch(c -> Character.isDigit(c) || c == '@' || c == '%' || c == '='); }

    void pagina(String url, Map<String, Object> st) { zet("pagina " + plek(url) + als(st, "pw", "wachtwoord") + als(st, "user", "gebruikersnaam") + als(st, "code", "code") + als(st, "knop", "inlogknop") + als(st, "uit", "uitlogknop")); }

    void vinkjes(String n) { zet("vinkjes om te onthouden aangezet: " + n); }

    void menu(boolean gevonden) { zet(gevonden ? "facturen in het menu aangetikt" : "geen facturen in het menu"); }

    void lijst(String url, Map<String, Object> s) { zet("lijst op " + plek(url) + ": " + Json.listAt(s, "knoppen").size() + " knoppen" + als(s, "meer", "meer tonen") + als(s, "volgende", "volgende bladzijde") + als(s, "bezig", "laadt nog")); }

    void factuurpagina(String url, String gelukt) { zet("factuurpagina " + plek(url) + ", downloadknop: " + gelukt); }

    void download(boolean pdf) { zet(pdf ? "er kwam een pdf" : "er kwam iets dat geen pdf is"); }

    /** De laatste regel mag er altijd bij: waar en waarom hij stopte, en hoe de knoppen daar heten. */
    void gestopt(String reden, String fout, String url, String knoppen) { regels.add("gestopt (" + reden + (fout.isEmpty() ? "" : ", " + fout) + ") op " + plek(url) + "\n" + knoppen); }

    String tekst(String versie) { return "Facturen ophalen, app " + versie + "\n" + String.join("\n", regels); }
}
