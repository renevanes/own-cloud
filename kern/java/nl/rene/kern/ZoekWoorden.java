package nl.rene.kern;

import java.util.ArrayList;
import java.util.List;
import java.util.Locale;

/**
 * Zoeken op losse woorden (wens van Rene, 12-12-2026): een treffer moet alle woorden bevatten, in elke volgorde
 * ("manager wachtwoord" vindt ook "Wachtwoord manager"). Eén woord werkt zoals altijd: de tekst bevat het.
 * Zuiver (geen Android), getest in ZoekWoordenTest. De interface rangschikt daarna op relevantie (gsScore).
 */
public final class ZoekWoorden {

    private ZoekWoorden() { }

    /** De losse woorden van de zoekvraag, in kleine letters, zonder dubbele. */
    public static String[] woorden(String q) {
        List<String> uit = new ArrayList<>();
        if (q == null) return new String[0];
        for (String w : q.trim().toLowerCase(Locale.ROOT).split("\\s+")) if (!w.isEmpty() && !uit.contains(w)) uit.add(w);
        return uit.toArray(new String[0]);
    }

    /** Of de tekst alle woorden van de zoekvraag bevat (ongeacht hoofdletters). Een lege vraag past nergens. */
    public static boolean past(String tekst, String q) {
        if (tekst == null) return false;
        String[] w = woorden(q);
        if (w.length == 0) return false;
        String t = tekst.toLowerCase(Locale.ROOT);
        for (String x : w) if (!t.contains(x)) return false;
        return true;
    }

    /** Het langste woord: om in een database al grof te filteren (LIKE), daarna past() in Java. */
    public static String langste(String q) {
        String best = "";
        for (String w : woorden(q)) if (w.length() > best.length()) best = w;
        return best;
    }
}
