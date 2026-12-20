package nl.rene.kern;

import java.util.ArrayList;
import java.util.List;

/** Tekst in zinnen knippen voor voorlezen (zuiver). */
public final class Zinnen {
    private Zinnen() { }
    public static final String EINDE = ".!?…", SLUIT = "\"'”’)»]";

    /**
     * Zinnen vanaf `from` als [begin, eind) in de oorspronkelijke tekst, zonder witruimte eromheen en hooguit `max`
     * tekens (langer: knippen bij een spatie, anders hard). Een zin eindigt bij een regeleinde of bij .!?… gevolgd door
     * witruimte of het einde (eventueel na een aanhalingsteken of haakje), dus "3.5" en "www.x.nl" blijven heel.
     */
    public static List<int[]> plekken(String text, int from, int max) {
        List<int[]> out = new ArrayList<>();
        int n = text.length(), s = Math.max(0, Math.min(from, n)), i = s;
        while (i < n) {
            char c = text.charAt(i);
            if (c == '\n') { voegToe(out, text, s, i, max); s = ++i; continue; }
            if (EINDE.indexOf(c) >= 0) {
                int j = i + 1;
                while (j < n && EINDE.indexOf(text.charAt(j)) >= 0) j++;
                while (j < n && SLUIT.indexOf(text.charAt(j)) >= 0) j++;
                if (j >= n || Character.isWhitespace(text.charAt(j))) { voegToe(out, text, s, j, max); s = j; }
                i = j; continue;
            }
            i++;
        }
        voegToe(out, text, s, n, max);
        return out;
    }

    static void voegToe(List<int[]> out, String text, int s, int e, int max) {
        while (s < e && Character.isWhitespace(text.charAt(s))) s++;
        while (e > s && Character.isWhitespace(text.charAt(e - 1))) e--;
        while (e - s > max) {
            int cut = s + max;
            for (int k = s + max; k > s + max / 2; k--) if (Character.isWhitespace(text.charAt(k - 1))) { cut = k; break; }
            if (cut == s + max && Character.isHighSurrogate(text.charAt(cut - 1))) cut--;
            int ce = cut;
            while (ce > s && Character.isWhitespace(text.charAt(ce - 1))) ce--;
            out.add(new int[]{s, ce});
            s = cut;
            while (s < e && Character.isWhitespace(text.charAt(s))) s++;
        }
        if (e > s) out.add(new int[]{s, e});
    }

    /** Hele zinnen samengevoegd tot stukken van hooguit max tekens (voor de spraakmotor). */
    public static List<String> stukken(String text, int max) {
        List<String> out = new ArrayList<>();
        if (text == null) return out;
        StringBuilder cur = new StringBuilder();
        for (int[] s : plekken(text, 0, max)) {
            String part = text.substring(s[0], s[1]);
            if (cur.length() > 0 && cur.length() + 1 + part.length() > max) { out.add(cur.toString()); cur.setLength(0); }
            if (cur.length() > 0) cur.append(' ');
            cur.append(part);
        }
        if (cur.length() > 0) out.add(cur.toString());
        return out;
    }
}
