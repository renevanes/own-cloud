package nl.eigencloud.app;

import java.text.ParseException;
import java.text.SimpleDateFormat;
import java.util.ArrayList;
import java.util.Date;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Set;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

import nl.rene.kern.Logboek;

/**
 * Hoe een melding in het foutlogboek eruitziet (zuiver, getest in FoutTekstTest). De opmaak is die van de kern
 * ({@link Logboek}): een kopregel "2026-12-22 11:08:00 [CRASH] v1.45" en daaronder de tekst. Opschonen (geen adressen,
 * nummers, sleutels of bestandsnamen) doet {@link Logboek#schoon}, al vóór het bewaren.
 */
final class FoutTekst {
    private FoutTekst() {}

    /** Zoveel oorzaken ("Caused by") en stapelregels per oorzaak: genoeg om de plek te vinden, kort genoeg om te lezen. */
    static final int OORZAKEN = 5, REGELS = 15;
    static final int MAX_TEKST = 9_000;
    private static final Pattern KOP = Pattern.compile("^(\\d{4}-\\d\\d-\\d\\d \\d\\d:\\d\\d:\\d\\d) \\[([^\\]\\n]{1,40})\\] v([^\\n]*)$");

    static final class Melding {
        final long at;
        final String soort, versie, tekst;

        Melding(long at, String soort, String versie, String tekst) { this.at = at; this.soort = soort; this.versie = versie; this.tekst = tekst; }
    }

    private static SimpleDateFormat tijd() { return new SimpleDateFormat("yyyy-MM-dd HH:mm:ss", Locale.ROOT); }

    static String melding(long at, String soort, String versie, String tekst) {
        String t = tekst == null ? "" : tekst.length() > 4 * MAX_TEKST ? tekst.substring(0, 4 * MAX_TEKST) : tekst;
        t = Logboek.schoon(t).trim();
        if (t.length() > MAX_TEKST) t = t.substring(0, MAX_TEKST) + "\n…[ingekort]";
        return tijd().format(new Date(at)) + " [" + soort + "] v" + versie + "\n" + (t.isEmpty() ? "Onbekende fout" : t) + "\n\n";
    }

    /** De fout met zijn oorzaken, elk met de eerste stapelregels. */
    static String fout(String draad, Throwable t) {
        StringBuilder b = new StringBuilder("Draad: ").append(draad).append('\n');
        Set<Throwable> gezien = new HashSet<>();
        for (int i = 0; t != null && i < OORZAKEN && gezien.add(t); i++, t = t.getCause()) {
            String bericht = String.valueOf(t);
            b.append(i == 0 ? "" : "Caused by: ").append(bericht.length() > 2_000 ? bericht.substring(0, 2_000) : bericht).append('\n');
            StackTraceElement[] st = t.getStackTrace();
            for (int k = 0; k < st.length && k < REGELS; k++) b.append("\tat ").append(st[k]).append('\n');
            if (st.length > REGELS) b.append("\t… nog ").append(st.length - REGELS).append('\n');
        }
        return b.toString();
    }

    /** Uit wat Android bewaart als de app niet reageerde: waar de hoofddraad stond (de eerste stapelregels). */
    static String hoofddraad(String trace) {
        int i = trace == null ? -1 : trace.indexOf("\"main\"");
        if (i < 0) return "";
        StringBuilder b = new StringBuilder();
        int n = 0;
        for (String regel : trace.substring(i).split("\n")) {
            String r = regel.trim();
            if (r.isEmpty() && n > 0) break;
            if (r.startsWith("at ") && n++ < REGELS) b.append("\t").append(r).append('\n');
        }
        return b.toString();
    }

    /** Leest wat {@link #melding} maakte; null als het geen melding is. */
    static Melding lees(String s) {
        int nl = s.indexOf('\n');
        Matcher m = KOP.matcher(nl < 0 ? s : s.substring(0, nl));
        if (nl < 0 || !m.matches()) return null;
        try { return new Melding(tijd().parse(m.group(1)).getTime(), m.group(2), m.group(3).trim(), s.substring(nl + 1).trim()); } catch (ParseException e) { return null; }
    }

    static List<Melding> leesAlles(String log) {
        List<Melding> uit = new ArrayList<>();
        for (String s : Logboek.meldingen(log)) { Melding m = lees(s); if (m != null) uit.add(m); }
        return uit;
    }

    /** Te groot logboek: alleen de nieuwste hele meldingen blijven, samen hooguit {@code max} tekens (altijd minstens één). */
    static String inkorten(String log, int max) {
        if (log.length() <= max) return log;
        List<String> m = Logboek.meldingen(log);
        int vanaf = m.size(), lengte = 0;
        while (vanaf > 0 && (vanaf == m.size() || lengte + m.get(vanaf - 1).length() + 2 <= max)) lengte += m.get(--vanaf).length() + 2;
        StringBuilder b = new StringBuilder();
        for (String s : m.subList(vanaf, m.size())) b.append(s).append("\n\n");
        return b.toString();
    }
}
