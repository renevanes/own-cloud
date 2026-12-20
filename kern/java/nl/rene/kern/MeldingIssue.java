package nl.rene.kern;

import android.content.Context;
import org.json.JSONArray;
import org.json.JSONObject;

/**
 * Melden of voorstellen → een issue (keuze van Rene, 11-12-2026): na Versturen maakt Tools van de melding een issue in
 * dezelfde eigen privé repository (nooit in de openbare repository van de app). Claude pakt het alleen op als Rene erom
 * vraagt in de chat, zet de stand met labels (bezig, vraag, klaar, versie-X.Y) en sluit het issue als het klaar is; de app
 * leest die stand terug (Eerdere meldingen). De hele melding blijft het bestand in melding/; het issue heeft de kop, wat
 * Rene schreef en een verwijzing naar dat bestand.
 *
 * Bestemming: nu GitHub via Statistiek.issues. Komt er later een eigen server tussen (meer gebruikers), dan is dat een
 * andere bestemming met dezelfde twee stappen: maak (code, soort, tekst) → nummer, en stand () → nummer → stand.
 */
public final class MeldingIssue {
    private MeldingIssue() { }

    public static final String LABEL = "melding";
    public static final int MAX_BODY = 6000;

    /** Titel: [Soort] en het begin van wat Rene schreef (al opgeschoond). */
    public static String titel(String soort, String omschrijving) {
        String s = Melding.soort(soort), k = omschrijving == null ? "" : omschrijving.replaceAll("\\s+", " ").trim();
        if (k.length() > 70) k = k.substring(0, 70) + "…";
        String kop = "idee".equals(s) ? "Idee" : "verbetering".equals(s) ? "Verbetering" : "uitbreiding".equals(s) ? "Uitbreiding" : "Probleem";
        return "[" + kop + "] " + (k.isEmpty() ? "melding" : k);
    }

    /** Inhoud van het issue: de melding tot aan de gegevens van de tool en het logboek, plus waar de rest staat. */
    public static String body(String code, String tekst, String pad) {
        String t = tekst == null ? "" : tekst;
        int i = t.indexOf("\n== ");
        if (i > 0) t = t.substring(0, i);
        if (t.length() > MAX_BODY) t = t.substring(0, MAX_BODY) + "\n…";
        return "```\n" + t.replace("```", "'''").trim() + "\n```\n\nDe hele melding (met de gegevens van de tool en het foutlogboek): `" + pad + "`\n\n"
                + "Pak dit op als Rene erom vraagt (zie AGENTS.md, \"Melden of voorstellen\"). Labels: bezig, vraag, klaar, versie-X.Y; sluit het issue als het klaar is.\n\n"
                + "Code: " + code + "\n";
    }

    public static JSONArray labels(String soort) { return new JSONArray().put(LABEL).put("soort:" + Melding.soort(soort)); }

    /** De stand van één issue zoals de app hem toont: wacht, bezig, vraag, klaar of dicht (gesloten zonder klaar). */
    public static JSONObject stand(JSONObject issue) {
        JSONObject uit = new JSONObject();
        try {
            boolean open = "open".equals(issue.optString("state"));
            String stand = open ? "wacht" : "dicht", versie = "";
            JSONArray l = issue.optJSONArray("labels");
            boolean bezig = false, vraag = false, klaar = false;
            for (int i = 0; l != null && i < l.length(); i++) {
                JSONObject x = l.optJSONObject(i);
                String n = x == null ? l.optString(i) : x.optString("name");
                if ("bezig".equals(n)) bezig = true;
                else if ("vraag".equals(n)) vraag = true;
                else if ("klaar".equals(n)) klaar = true;
                else if (n.matches("versie-\\d{1,3}\\.\\d{1,5}")) versie = n.substring(7);
            }
            if (klaar) stand = "klaar"; else if (open && vraag) stand = "vraag"; else if (open && bezig) stand = "bezig";
            uit.put("stand", stand).put("versie", versie).put("nr", issue.optInt("number"));
        } catch (Exception ignored) { }
        return uit;
    }

    /** Uit de lijst van GitHub: nummer → stand. */
    public static JSONObject standen(String json) {
        JSONObject uit = new JSONObject();
        try {
            JSONArray a = new JSONArray(json);
            for (int i = 0; i < a.length(); i++) {
                JSONObject x = a.optJSONObject(i);
                if (x == null || x.has("pull_request") || x.optInt("number") <= 0) continue;
                uit.put(String.valueOf(x.optInt("number")), stand(x));
            }
        } catch (Exception ignored) { }
        return uit;
    }

    /** Maakt het issue; geeft {nr} of {fout}. Lukt het met labels niet (422), dan nog één keer zonder. */
    public static JSONObject maak(Context c, String code, String soort, String omschrijving, String tekst, String pad) {
        JSONObject uit = new JSONObject();
        try {
            JSONObject in = new JSONObject().put("title", titel(soort, omschrijving)).put("body", body(code, tekst, pad)).put("labels", labels(soort));
            String[] r = Statistiek.issues(c, "POST", "issues", in.toString());
            if ("422".equals(r[0])) { in.remove("labels"); r = Statistiek.issues(c, "POST", "issues", in.toString()); }
            int nr = r[1] == null ? 0 : new JSONObject(r[1]).optInt("number");
            if (nr > 0) uit.put("nr", nr); else uit.put("fout", r[2].isEmpty() ? "Issue maken lukte niet" : r[2]);
        } catch (Exception e) { try { uit.put("fout", "Issue maken lukte niet"); } catch (Exception ignored) { } }
        return uit;
    }

    /** De stand van de meldingen (de nieuwste 50 issues met het label melding): {standen: {nr: …}} of {fout}. */
    public static JSONObject lees(Context c) {
        JSONObject uit = new JSONObject();
        try {
            String[] r = Statistiek.issues(c, "GET", "issues?labels=" + LABEL + "&state=all&per_page=50", null);
            if (r[1] == null) uit.put("fout", r[2].isEmpty() ? "Lezen lukte niet" : r[2]);
            else uit.put("standen", standen(r[1])).put("repo", Statistiek.repo(c));
        } catch (Exception ignored) { }
        return uit;
    }
}
