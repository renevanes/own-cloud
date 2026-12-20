package nl.rene.kern;

import android.content.Context;
import android.content.SharedPreferences;
import android.os.Build;

import org.json.JSONArray;
import org.json.JSONObject;

import java.security.SecureRandom;
import java.text.SimpleDateFormat;
import java.util.ArrayList;
import java.util.Date;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;

/**
 * Melden of voorstellen (wens van Rene, 11-12-2026; dezelfde dag breder: ook een idee, verbetering of uitbreiding): vanaf elk scherm een probleem of voorstel beschrijven, zodat Claude het kan nazoeken,
 * zonder schermafdrukken of persoonlijke gegevens. Een melding bevat: wat Rene schreef (opgeschoond zoals het logboek),
 * het scherm en de weg ernaartoe (alleen namen van schermen en tabbladen), versie en toestel, de recente regels uit het
 * foutlogboek (opgeschoond) en, per tool, de opbouw van de gegevens in kenmerken (FacturenMelding): geen namen, adressen,
 * nummers, bedragen of tekst. Rene ziet eerst precies de tekst die weggaat; pas na Versturen gaat die (en alleen die) naar
 * zijn eigen privé repository (Statistiek.zet, map melding/). De korte code (M-XXXXX) plakt hij in de chat met Claude.
 */
public final class Melding {
    private Melding() { }

    public static final int MAX_TEKST = 3000, MAX_LOG = 20_000, MAX_TOOL = 80_000, MAX_KLAAR = 5, MAX_LIJST = 30;
    public static final long LOG_UREN = 48;
    private static final String TEKENS = "23456789ABCDEFGHJKMNPQRSTUVWXYZ";
    private static final SecureRandom RND = new SecureRandom();
    /** Klaargezette meldingen (code → tekst), alleen in het geheugen: wat Rene bekeek is precies wat er weggaat. */
    private static final Map<String, String> KLAAR = new LinkedHashMap<>();
    private static final Map<String, String> SOORT = new LinkedHashMap<>();

    public static String nieuweCode() {
        StringBuilder b = new StringBuilder("M-");
        for (int i = 0; i < 5; i++) b.append(TEKENS.charAt(RND.nextInt(TEKENS.length())));
        return b.toString();
    }

    /** Soorten melding (wens van Rene, 11-12-2026: ook een idee, verbetering of uitbreiding). Onbekend = probleem. */
    public static final String[] SOORTEN = {"probleem", "idee", "verbetering", "uitbreiding"};
    public static String soort(String s) {
        for (String x : SOORTEN) if (x.equals(s)) return x;
        return "probleem";
    }
    /** De kop boven wat Rene schreef, en wat Claude ermee doet. Vast Nederlands: dit leest Claude, niet Rene. */
    public static String kop(String soort) {
        switch (soort(soort)) {
            case "idee": return "Idee of suggestie (Rene):";
            case "verbetering": return "Wat beter kan (Rene):";
            case "uitbreiding": return "Wat erbij moet (Rene):";
            default: return "Wat er misgaat (Rene):";
        }
    }
    public static String opdracht(String soort) {
        switch (soort(soort)) {
            case "idee": return "Werk het idee uit tot een voorstel en vraag Rene wat onduidelijk is.";
            case "verbetering": return "Bekijk hoe het nu werkt en stel een verbetering voor; bouw na Renes keuze.";
            case "uitbreiding": return "Werk de uitbreiding uit (wat, waar in de app, wat er nodig is) en vraag Rene wat onduidelijk is.";
            default: return "Zoek de oorzaak en los het op, met een test.";
        }
    }

    public static boolean codeOk(String code) { return code != null && code.matches("M-[" + TEKENS + "]{5}"); }

    /** Een naam van een scherm, tabblad of tool: alleen kleine letters, cijfers, - en _. */
    public static String id(String s) {
        String t = s == null ? "" : s.toLowerCase(Locale.ROOT).replaceAll("[^a-z0-9_-]", "");
        return t.length() > 40 ? t.substring(0, 40) : t;
    }

    /** Wat Rene schreef: begrensd en opgeschoond zoals het logboek (e-mail, nummers, adressen, bestandsnamen eruit). */
    public static String omschrijving(String s) {
        String t = s == null ? "" : s.trim();
        if (t.length() > MAX_TEKST) t = t.substring(0, MAX_TEKST) + " …";
        return Logboek.schoon(t).trim();
    }

    /**
     * De hele melding. in = {tekst, tool, scherm, spoor: [schermen], tabs: ["lijst=tab"], item: {soort, id},
     * logboek: bool, gegevens: bool}. log = het foutlogboek (of ""), tool = wat de tool meegeeft (of "").
     */
    public static String tekst(String code, JSONObject in, long nu, String toestel, String log, String toolTekst) {
        StringBuilder b = new StringBuilder();
        b.append("Melding ").append(code).append(" · " + Kern.naam() + " ").append(Updater.app().naam).append(" (").append(Updater.app().code).append("), onderdeel ").append(Updater.app().nativeLevel)
                .append("\nTijd: ").append(Statistiek.iso(nu)).append("\nToestel: ").append(toestel).append("\n\n");
        String soort = soort(in.optString("soort"));
        b.append("Soort: ").append(soort).append("\nVoor Claude: ").append(opdracht(soort)).append("\n\n");
        b.append(kop(soort)).append("\n").append(omschrijving(in.optString("tekst"))).append("\n\n");
        b.append("Tool: ").append(id(in.optString("tool"))).append("\nScherm: ").append(id(in.optString("scherm")));
        JSONArray spoor = in.optJSONArray("spoor");
        if (spoor != null && spoor.length() > 0) {
            List<String> s = new ArrayList<>();
            for (int i = 0; i < spoor.length() && i < 12; i++) { String x = id(spoor.optString(i)); if (!x.isEmpty()) s.add(x); }
            b.append("\nWeg ernaartoe: ").append(String.join(" → ", s));
        }
        JSONArray tabs = in.optJSONArray("tabs");
        if (tabs != null && tabs.length() > 0) {
            List<String> s = new ArrayList<>();
            for (int i = 0; i < tabs.length() && i < 12; i++) {
                String[] d = tabs.optString(i).split("=", 2);
                if (d.length == 2 && !id(d[0]).isEmpty() && !id(d[1]).isEmpty()) s.add(id(d[0]) + "=" + id(d[1]));
            }
            if (!s.isEmpty()) b.append("\nTabbladen: ").append(String.join(", ", s));
        }
        b.append("\n");
        if (toolTekst != null && !toolTekst.isEmpty()) {
            String t = toolTekst.length() > MAX_TOOL ? toolTekst.substring(0, MAX_TOOL) + "\n…(afgekapt)" : toolTekst;
            b.append("\n== Gegevens van de tool (alleen kenmerken) ==\n").append(t);
            if (!t.endsWith("\n")) b.append('\n');
        }
        if (log != null && !log.isEmpty()) b.append("\n== Foutlogboek, laatste ").append(LOG_UREN).append(" uur (opgeschoond) ==\n").append(log);
        return b.toString();
    }

    /** De regels van het foutlogboek van de laatste LOG_UREN uur, opgeschoond, hooguit MAX_LOG tekens (de nieuwste). */
    public static String logVanaf(String log, String vanaf) {
        List<String> m = Logboek.meldingen(log);
        StringBuilder b = new StringBuilder();
        List<String> stukken = new ArrayList<>();
        int n = 0;
        for (int i = m.size() - 1; i >= 0; i--) {
            String x = m.get(i);
            if (x.length() >= 19 && x.substring(0, 19).compareTo(vanaf) < 0) break;
            if (x.length() > 2000) x = x.substring(0, 2000) + "\n…(ingekort)";
            if (n + x.length() > MAX_LOG) { b.append("…(oudere regels weggelaten)\n\n"); break; }
            stukken.add(x); n += x.length() + 2;
        }
        for (int i = stukken.size() - 1; i >= 0; i--) b.append(stukken.get(i)).append("\n\n");
        return b.length() == 0 ? "" : Logboek.schoon(b.toString());
    }

    /** Wat een tool meegeeft. Nieuwe tool = een eigen klasse die alleen kenmerken geeft (zoals FacturenMelding in Tools) en een regel in Kern.Omgeving.meldingTool van de app. */
    public static String tool(Context c, String tool, JSONObject item) {
        String soort = item == null ? "" : id(item.optString("soort")), wat = item == null ? "" : item.optString("id");
        Kern.Omgeving o = Kern.omgeving();
        return o == null ? "" : o.meldingTool(c, id(tool), soort, wat);
    }

    /** Wat er meegaat als Rene het aanvinkt: eerst wat het scherm zelf geeft (ID-kopie: IdKopieMelding), anders de tool. */
    public static String gegevens(Context c, JSONObject in) {
        JSONObject scherm = in.optJSONObject("schermGegevens");
        if (scherm != null) {
            Kern.Omgeving o = Kern.omgeving();
            String s = o == null ? null : o.meldingScherm(id(in.optString("scherm")), scherm);
            if (s != null) return s;
        }
        return tool(c, in.optString("tool"), in.optJSONObject("item"));
    }

    /** Maakt de melding klaar (niet op de hoofdthread: leest het dossier). {code, tekst}. */
    public static JSONObject maak(Context c, JSONObject in) {
        String code = nieuweCode();
        long nu = System.currentTimeMillis();
        String log = "";
        if (in.optBoolean("logboek", true)) {
            try {
                String hele;
                Kern.Omgeving o = Kern.omgeving(); hele = o == null ? "" : o.logboek(c);
                log = logVanaf(hele, new SimpleDateFormat("yyyy-MM-dd HH:mm:ss", Locale.US).format(new Date(nu - LOG_UREN * 3_600_000L)));
            } catch (Throwable e) { log = "(lezen lukte niet)\n"; }
        }
        String toolTekst = in.optBoolean("gegevens", false) ? gegevens(c, in) : "";
        String toestel = Build.MANUFACTURER + " " + Build.MODEL + " · Android " + Build.VERSION.RELEASE + " (API " + Build.VERSION.SDK_INT + ")";
        String tekst = tekst(code, in, nu, toestel, log, toolTekst);
        synchronized (KLAAR) {
            KLAAR.put(code, tekst);
            SOORT.put(code, soort(in.optString("soort")));
            while (SOORT.size() > MAX_KLAAR) SOORT.remove(SOORT.keySet().iterator().next());
            while (KLAAR.size() > MAX_KLAAR) KLAAR.remove(KLAAR.keySet().iterator().next());
        }
        JSONObject uit = new JSONObject();
        try { uit.put("code", code).put("tekst", tekst).put("vraag", in.optInt("vraag")); } catch (Exception ignored) { }
        return uit;
    }

    public static String klaar(String code) { synchronized (KLAAR) { String t = KLAAR.get(code); return t == null ? "" : t; } }

    public static void vergeet(String code) { synchronized (KLAAR) { KLAAR.remove(code); SOORT.remove(code); } }
    public static String soortVan(String code) { synchronized (KLAAR) { String s = SOORT.get(code); return s == null ? "probleem" : s; } }

    /** Waar het in de repository komt: melding/<tijd UTC>-<installatie>-<code>.txt. */
    public static String pad(long nu, String installId, String code) {
        String naam = Statistiek.path(nu, installId);
        return "melding/" + naam.substring(naam.lastIndexOf('/') + 1).replace(".json", "") + "-" + code + ".txt";
    }

    /** Verstuurt precies de klaargezette tekst. "" bij succes, anders de reden. Niet op de hoofdthread. */
    public static String stuur(Context c, String code, String tool, String kort) { return stuur(c, code, tool, kort, null); }

    /**
     * Verstuurt de melding (het bestand in melding/) en maakt er daarna een issue van in dezelfde privé repository
     * (MeldingIssue). Lukt het issue niet (bijv. de sleutel mag geen issues maken), dan is de melding wel verstuurd; uit krijgt
     * dan issueFout, anders issue (het nummer).
     */
    public static String stuur(Context c, String code, String tool, String kort, JSONObject uit) {
        if (!codeOk(code)) return "Deze melding is er niet meer";
        String tekst = klaar(code), soort = soortVan(code);
        if (tekst.isEmpty()) return "Deze melding is er niet meer";
        long nu = System.currentTimeMillis();
        String pad = pad(nu, Statistiek.installId(c), code);
        String r = Statistiek.zet(c, pad, tekst, "Melding " + code);
        if (r.isEmpty()) {
            vergeet(code);
            Diagnose.noteer(c, nu, "melding", tekst.length());
            JSONObject is = MeldingIssue.maak(c, code, soort, omschrijving(kort), tekst, pad);
            int nr = is.optInt("nr");
            onthoud(c, code, nu, tool, kort, soort, nr);
            try { if (uit != null) { if (nr > 0) uit.put("issue", nr); else uit.put("issueFout", is.optString("fout")); } } catch (Exception ignored) { }
            Kern.log(c, "MELDING", "verstuurd: " + code + " (" + soort + ")" + (nr > 0 ? ", issue gemaakt" : ", geen issue: " + is.optString("fout")));
        }
        return r;
    }

    /** Het lijstje van verstuurde meldingen op deze telefoon (niet in backups): code, tijd, tool en het begin van de omschrijving. */
    public static void onthoud(Context c, String code, long nu, String tool, String kort, String soort, int issue) {
        SharedPreferences p = Statistiek.prefs(c);
        synchronized (Melding.class) {
            JSONArray oud = lijst(p.getString("meldingen", "")), uit = new JSONArray();
            try {
                String k = omschrijving(kort);
                if (k.length() > 80) k = k.substring(0, 80) + "…";
                uit.put(new JSONObject().put("code", code).put("t", nu).put("tool", id(tool)).put("kort", k).put("soort", soort(soort)));
                if (issue > 0) uit.getJSONObject(0).put("issue", issue);
                for (int i = 0; i < oud.length() && uit.length() < MAX_LIJST; i++) uit.put(oud.get(i));
            } catch (Exception ignored) { }
            p.edit().putString("meldingen", uit.toString()).apply();
        }
    }

    public static JSONArray lijst(String bewaard) {
        try { return bewaard == null || bewaard.isEmpty() ? new JSONArray() : new JSONArray(bewaard); } catch (Exception e) { return new JSONArray(); }
    }

    /** {klaar: bestemming ingesteld, kan (niet in de Play-versie), repo, lijst} */
    public static JSONObject staat(Context c) {
        JSONObject uit = new JSONObject();
        try {
            JSONObject s = Statistiek.state(c);
            uit.put("klaar", !s.optString("repo").isEmpty() && s.optBoolean("token")).put("repo", s.optString("repo"))
                    .put("kan", Kern.mag(c, "statistiek")).put("lijst", lijst(Statistiek.prefs(c).getString("meldingen", "")));
        } catch (Exception ignored) { }
        return uit;
    }
}
