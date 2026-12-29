package nl.eigencloud.core;

import java.util.ArrayList;
import java.util.Collections;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Teksten van de app in een andere taal. De code maakt gewoon de Nederlandse zin; vlak voordat hij in beeld komt zoeken we hem
 * hier terug. Zit er een waarde in ("Nog 3 dagen"), dan past hij op het patroon "Nog {0} dagen". Zelfde regels als
 * src/taal/berichten.ts (scripts/golden.ts vergelijkt ze). De vertalingen komen uit taal/ en gaan bij het bouwen de app in
 * (scripts/taal-app.ts).
 */
public final class Vertaler {
    /** Nederlands: elke tekst blijft wat hij is. */
    public static final Vertaler GEEN = new Vertaler(Locale.forLanguageTag("nl-NL"));

    private static final class Patroon {
        final Pattern re;
        final String naar, kern;
        final int woorden, lengte;
        final boolean open;

        Patroon(String van, String naar) {
            this.naar = naar;
            String vast = VAK.matcher(van).replaceAll(" "), langste = "";
            int n = 0;
            for (Matcher m = WOORD.matcher(vast); m.find(); ) n++;
            for (String w : vast.split("\\s+")) if (w.length() > langste.length()) langste = w;
            woorden = n;
            lengte = vast.length();
            kern = langste;
            open = van.startsWith("{") && VAK.matcher(van).lookingAt();
            StringBuilder s = new StringBuilder();
            int op = 0;
            for (Matcher m = VAK.matcher(van); m.find(); op = m.end()) s.append(vast(van.substring(op, m.start()))).append("([\\s\\S]*?)");
            re = Pattern.compile(s.append(vast(van.substring(op))).toString());
        }

        private static String vast(String s) { return s.isEmpty() ? "" : Pattern.quote(s).replace(" ", "\\E[\\s\\u00a0]\\Q"); }
    }

    private static final Pattern VAK = Pattern.compile("\\{(\\d+)\\}"), WOORD = Pattern.compile("\\p{L}{2,}"), LETTERS = Pattern.compile("\\p{L}+"),
            MEER_WOORDEN = Pattern.compile("\\S\\s\\S"), CIJFER = Pattern.compile("\\d"), GETAL = Pattern.compile("\\D{0,3}\\d{1,3}(?:\\.\\d{3})*(?:,\\d+)?(?:\\s?[\\p{L}%/ ]{0,20})?"),
            EENHEID = Pattern.compile("(\\d[\\d.,]* )(\\p{L}+)"), ZINNEN = Pattern.compile("(?<=[.;:!?])\\s+|\\n+| · "),
            BLOK = Pattern.compile("(?s)<!--.*?-->|<(style|script)\\b.*?</\\1>|<(?!/?(?:b|strong|em|i|a|code|u)\\b)[a-z/!][^>]*>", Pattern.CASE_INSENSITIVE),
            TAG = Pattern.compile("<(/?)([a-z]++)\\b([^<>]*+)>", Pattern.CASE_INSENSITIVE); // nooit terugzoeken: ook lange tekst zonder > is zo klaar

    /** Velden met tekst van de app zelf, in elk antwoord. */
    private static final Set<String> ALTIJD = Set.of("error", "blocked", "reason", "refusal", "help", "uitleg", "fout", "last_error", "lastError", "apparaat", "statusLabel", "statusLabels", "roleLabel", "soortLabel");
    /** Hier staat een code ("uit") of een hele zin; alleen de zin vertalen. */
    private static final Set<String> ZIN = Set.of("blocker", "waiting", "fatal", "stopped");
    /** Titels en namen; alleen waar geen gegevens van mensen staan. */
    private static final Set<String> NAMEN = Set.of("title", "titel", "group", "label", "naam", "name", "detail", "message", "tekst", "note", "action", "city", "onderdeel", "onderdelen", "text",
            "wat", "kosten", "vat", "where", "waarom", "owner", "keyHelp", "hint", "country", "blockers", "steps", "missing");

    /** De notatie van datums en getallen. */
    public final Locale streek;
    private final Map<String, String> heel = new HashMap<>(), datum = new HashMap<>();
    private final List<Patroon> patronen = new ArrayList<>();
    private final boolean punt;

    private Vertaler(Locale streek) {
        this.streek = streek;
        punt = !String.format(streek, "%.1f", 1.5).contains(",");
    }

    /** Uit {"streek": "en-GB", "tekst": {…}, "datum": {…}}. */
    public static Vertaler van(String json) {
        Object o = Json.parse(json);
        Vertaler v = new Vertaler(Locale.forLanguageTag(Json.str(o, "streek")));
        for (Map.Entry<?, ?> e : ((Map<?, ?>) Json.path(o, "datum")).entrySet()) v.datum.put((String) e.getKey(), (String) e.getValue());
        for (Map.Entry<?, ?> e : ((Map<?, ?>) Json.path(o, "tekst")).entrySet()) {
            String van = (String) e.getKey(), naar = (String) e.getValue();
            v.heel.put(van, naar);
            if (VAK.matcher(van).find() && WOORD.matcher(VAK.matcher(van).replaceAll(" ")).find()) v.patronen.add(new Patroon(van, naar));
        }
        v.patronen.sort((a, b) -> b.lengte - a.lengte); // de langste zin past het precieste
        return v;
    }

    /** Een tekst van de app zelf, ook als hij kort is ("Klaar"). Nooit voor een onderwerp of naam van iemand. */
    public String tekst(String s) { return bericht(s, true); }

    /** {@code los}: ook korte teksten en patronen. Alleen waar zeker geen gegevens van iemand staan. */
    public String bericht(String s, boolean los) {
        if (this == GEEN || s == null) return s;
        String kern = s.trim();
        if (kern.isEmpty()) return s;
        int a = s.indexOf(kern);
        return s.substring(0, a) + zoek(kern, los, 0) + s.substring(a + kern.length());
    }

    private String waarde(String s, int diep) {
        String kern = s.trim();
        if (kern.isEmpty()) return s;
        String t = kern;
        if (CIJFER.matcher(kern).find() && kern.length() < 60) {
            t = vervang(LETTERS, t, m -> datum.getOrDefault(m.group(), m.group()));
            if (punt && GETAL.matcher(t).matches()) t = t.replace('.', '\0').replace(',', '.').replace('\0', ',');
            Matcher m = EENHEID.matcher(t);
            if (m.matches()) t = m.group(1) + heel.getOrDefault(m.group(2), m.group(2)); // "21 minuten"
        }
        if (t.equals(kern)) t = zoek(kern, true, diep + 1);
        int a = s.indexOf(kern);
        return s.substring(0, a) + t + s.substring(a + kern.length());
    }

    private String zoek(String s, boolean los, int diep) {
        String h = heel.get(s);
        if (h != null && (los || MEER_WOORDEN.matcher(s).find())) return h;
        if (diep > 4 || s.length() > 4000 || !WOORD.matcher(s).find()) return s;
        for (Patroon p : patronen) {
            if (p.lengte > s.length() + 20 || (p.woorden < 3 && (!los || (p.open && s.length() > 60))) || !s.contains(p.kern)) continue;
            Matcher m = p.re.matcher(s);
            if (m.matches()) return vervang(VAK, p.naar, x -> { int n = Integer.parseInt(x.group(1)) + 1; return n <= m.groupCount() ? waarde(m.group(n), diep) : ""; });
        }
        // Een opsomming in een ingevulde waarde: "voornaam, achternaam".
        if (diep > 0 && s.contains(", ") && !s.contains(".") && !s.contains("!") && !s.contains("?")) {
            List<String> d = new ArrayList<>();
            for (String x : s.split(", ", -1)) d.add(heel.containsKey(x) || x.isEmpty() ? heel.get(x) : klein(heel.get(Character.toUpperCase(x.charAt(0)) + x.substring(1))));
            if (!d.contains(null)) return String.join(", ", d);
        }
        // Twee zinnen achter elkaar: elk apart.
        Matcher m = ZINNEN.matcher(s);
        if (!m.find()) return s;
        StringBuilder uit = new StringBuilder();
        int op = 0;
        do { uit.append(zoek(s.substring(op, m.start()), los, diep + 1)).append(m.group()); op = m.end(); } while (m.find());
        return uit.append(zoek(s.substring(op), los, diep + 1)).toString();
    }

    /** "opslag gekoppeld": staat in de vertalingen als "Opslag gekoppeld". */
    private static String klein(String s) { return s == null ? null : Character.toLowerCase(s.charAt(0)) + s.substring(1); }

    private interface Naar { String van(Matcher m); }

    private static String vervang(Pattern p, String s, Naar naar) {
        StringBuilder uit = new StringBuilder();
        int op = 0;
        for (Matcher m = p.matcher(s); m.find(); op = m.end()) uit.append(s, op, m.start()).append(naar.van(m));
        return uit.append(s.substring(op)).toString();
    }

    /**
     * Een antwoord voor de schermen. {@code eigen}: er staat niets van mensen in (de console); dan ook titels, en elke hele zin.
     * Anders alleen foutmeldingen en uitleg.
     */
    public Object antwoord(Object v, boolean eigen) { return this == GEEN ? v : antwoord(v, eigen, ""); }

    private Object antwoord(Object v, boolean eigen, String veld) {
        if (v instanceof String) {
            boolean los = ALTIJD.contains(veld) || (eigen && NAMEN.contains(veld));
            return los || eigen || ZIN.contains(veld) ? bericht((String) v, los) : v;
        }
        if (v instanceof List) {
            List<Object> uit = new ArrayList<>();
            for (Object x : (List<?>) v) uit.add(antwoord(x, eigen, veld));
            return uit;
        }
        if (v instanceof Map) {
            Map<String, Object> uit = new LinkedHashMap<>();
            for (Map.Entry<?, ?> e : ((Map<?, ?>) v).entrySet()) uit.put((String) e.getKey(), antwoord(e.getValue(), eigen, "onderdelen".equals(veld) || "statusLabels".equals(veld) ? veld : (String) e.getKey()));
            return uit;
        }
        return v;
    }

    /** Zoals {@link #antwoord}, voor een antwoord dat al tekst is. */
    public String json(String body, boolean eigen) {
        if (this == GEEN || body == null || body.isEmpty()) return body;
        try { return Json.stringify(antwoord(Json.parse(body), eigen)); } catch (RuntimeException e) { return body; }
    }

    /** Een pagina die de app zelf maakt (het herstelblad), nadat alles is ingevuld. */
    public String pagina(String html) {
        if (this == GEEN) return html;
        StringBuilder uit = new StringBuilder();
        int op = 0;
        for (Matcher m = BLOK.matcher(html); m.find(); op = m.end()) uit.append(stuk(html.substring(op, m.start()))).append(m.group());
        return uit.append(stuk(html.substring(op))).toString().replace("<html lang=\"nl\"", "<html lang=\"" + streek.getLanguage() + "\"");
    }

    /** Tekst tussen twee blokken; een <b> of <a> hoort bij de zin, behalve als hij eromheen staat. */
    private String stuk(String s) {
        String kern = s.trim();
        if (!WOORD.matcher(TAG.matcher(kern).replaceAll(" ")).find()) return s;
        Map<String, List<String>> tags = new HashMap<>();
        String sleutel = vervang(TAG, kern, m -> {
            if (m.group(1).isEmpty()) tags.computeIfAbsent(m.group(2), k -> new ArrayList<>()).add(m.group(3));
            return "<" + m.group(1) + m.group(2) + ">";
        }).replaceAll("\\s+", " ");
        String nieuw = zoek(sleutel, true, 0);
        if (nieuw.equals(sleutel)) return s;
        String terug = vervang(TAG, nieuw, m -> {
            List<String> rest = m.group(1).isEmpty() ? tags.getOrDefault(m.group(2), Collections.emptyList()) : Collections.emptyList();
            return rest.isEmpty() ? m.group() : "<" + m.group(2) + rest.remove(0) + ">";
        });
        int a = s.indexOf(kern);
        return s.substring(0, a) + terug + s.substring(a + kern.length());
    }
}
