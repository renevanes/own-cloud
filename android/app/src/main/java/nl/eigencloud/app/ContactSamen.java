package nl.eigencloud.app;

import java.time.DateTimeException;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.TreeSet;
import java.util.function.UnaryOperator;

import nl.eigencloud.core.Json;

/**
 * Houdt een contact onder het account Eigen Cloud op de telefoon en in de cloud gelijk (zonder Android-klassen, zodat het los te testen is;
 * lezen en schrijven doet {@link ContactsSync}).
 *
 * Er zijn steeds drie standen: wat er nu op de telefoon staat, wat er nu in de cloud staat, en de basis: wat er de vorige keer aan allebei
 * de kanten stond. Zo is te zien wie wat wijzigde. De regel waar het om draait: van de telefoon gaat alleen iets weg als de cloud het
 * had. Wat de cloud niet heeft (nog niet, of omdat hij er geen plek voor heeft) blijft op de telefoon staan en staat in {@link Plan#hier}.
 *
 * Een stand is een kaart met naam, emails, phones, adressen, verjaardag, bedrijf en notitie, in de vorm van de cloud (src/contacten/kaart.ts).
 */
final class ContactSamen {
    private ContactSamen() {}

    static final String NAAM = "vnd.android.cursor.item/name", MAIL = "vnd.android.cursor.item/email_v2", NUMMER = "vnd.android.cursor.item/phone_v2",
            ADRES = "vnd.android.cursor.item/postal-address_v2", DATUM = "vnd.android.cursor.item/contact_event", BEDRIJF = "vnd.android.cursor.item/organization",
            NOTITIE = "vnd.android.cursor.item/note", FOTO = "vnd.android.cursor.item/photo", GROEP = "vnd.android.cursor.item/group_membership";
    private static final int VERJAARDAG = 3;

    static final List<String> LIJSTEN = Arrays.asList("emails", "phones", "adressen"), LOS = Arrays.asList("naam", "verjaardag", "bedrijf", "notitie");
    /** Hoeveel de cloud er van één soort aanneemt (src/dav.ts). */
    private static final Map<String, Integer> HOOGSTENS = Map.of("emails", 30, "phones", 30, "adressen", 10);
    /** De delen van een adres, en in welke kolom Android ze zet. De toevoeging staat bij de wijk: een eigen plek heeft Android er niet voor. */
    private static final String[] ADRESDELEN = {"straat", "postbus", "extra", "plaats", "regio", "postcode", "land"};
    private static final int[] ADRESKOLOM = {4, 5, 6, 7, 8, 9, 10};

    /** Eén gegeven van een contact op de telefoon; {@code data[1]} is DATA1, enzovoort. */
    static final class Rij {
        final long id;
        final String mime;
        final String[] data;

        Rij(long id, String mime, String... data1) {
            this.id = id;
            this.mime = mime == null ? "" : mime;
            this.data = new String[11];
            for (int i = 0; i < data1.length && i < 10; i++) data[i + 1] = data1[i];
        }

        String tekst(int kolom) { return ContactSamen.tekst(data[kolom]); }

        int soort() { try { return Integer.parseInt(tekst(2)); } catch (NumberFormatException e) { return 0; } }

        boolean gevuld(int van, int tot) {
            for (int i = van; i <= tot; i++) if (!tekst(i).isEmpty()) return true;
            return false;
        }
    }

    /** Wat er op de telefoon moet gebeuren. {@code rij} 0 is een nieuw gegeven; {@code waarden} null haalt het weg. */
    static final class Stap {
        final long rij;
        final String mime;
        final Map<String, Object> waarden;

        Stap(long rij, String mime, Map<String, Object> waarden) { this.rij = rij; this.mime = mime; this.waarden = waarden; }
    }

    static final class Plan {
        final List<Stap> stappen = new ArrayList<>();
        /** Soorten gegevens die alleen op de telefoon staan. */
        final Set<String> hier = new TreeSet<>();
        /** Wat daardoor niet op de telefoon staat zoals de cloud het heeft. */
        final Set<String> anders = new HashSet<>();
    }

    // ───────── Een stand lezen ─────────

    static Map<String, Object> leeg() { return Json.obj("naam", "", "emails", Json.list(), "phones", Json.list(), "adressen", Json.list(), "verjaardag", "", "bedrijf", "", "notitie", ""); }

    /** Eén contact uit het antwoord van de cloud. Een oudere cloud stuurt geen {@code details}: dan zijn er alleen een mailadres en een nummer. */
    static Map<String, Object> vanCloud(Map<String, Object> contact) {
        Map<String, Object> uit = leeg(), d = Json.map(contact, "details");
        uit.put("naam", tekst(contact.get("name")));
        if (d == null) {
            for (String[] v : new String[][]{{"emails", "email"}, {"phones", "phone"}}) {
                String w = tekst(contact.get(v[1]));
                if (!w.isEmpty()) lijst(uit, v[0]).add(Json.obj("waarde", w, "soort", ""));
            }
            return uit;
        }
        for (String veld : LIJSTEN) {
            for (Object o : Json.listAt(d, veld)) {
                Map<String, Object> item = Json.obj();
                for (String k : veld.equals("adressen") ? ADRESDELEN : new String[]{"waarde"}) item.put(k, tekst(Json.str(o, k)));
                item.put("soort", tekst(Json.str(o, "soort")));
                lijst(uit, veld).add(item);
            }
        }
        for (String veld : LOS) if (!veld.equals("naam")) uit.put(veld, tekst(d.get(veld)));
        return uit;
    }

    /** Bij welk gegeven van de cloud deze rij hoort, of null als de cloud er geen plek voor heeft. */
    private static String veld(Rij r) {
        switch (r.mime) {
            case NAAM: return "naam";
            case MAIL: return "emails";
            case NUMMER: return "phones";
            case ADRES: return "adressen";
            case DATUM: return r.soort() == VERJAARDAG ? "verjaardag" : null;
            case BEDRIJF: return "bedrijf";
            case NOTITIE: return "notitie";
            default: return null;
        }
    }

    /** De rij zoals de cloud hem bewaart: tekst, of voor een lijst een kaart. null als er niets in staat, of iets wat de cloud niet zou snappen. */
    private static Object item(Rij r, String veld) {
        String w = r.tekst(1);
        if (veld.equals("verjaardag")) w = dag(w);
        if (LOS.contains(veld)) return w.isEmpty() ? null : w;
        if (!veld.equals("adressen")) {
            String kaal = tekst(w.replaceFirst("(?i)^(?:tel|mailto):", ""));
            return kaal.isEmpty() ? null : Json.obj("waarde", kaal, "soort", soortVan(veld, r.soort()));
        }
        Map<String, Object> a = Json.obj();
        for (int i = 0; i < ADRESDELEN.length; i++) a.put(ADRESDELEN[i], r.tekst(ADRESKOLOM[i]));
        if (!r.gevuld(4, 10)) { // sommige apps vullen alleen het adres in één stuk in
            if (w.isEmpty()) return null;
            a.put("straat", w.replaceAll("\\s*\\n\\s*", ", "));
        }
        a.put("soort", soortVan(veld, r.soort()));
        return a;
    }

    /** Is het niet langer dan de cloud aanneemt (src/dav.ts)? */
    private static boolean past(String veld, Object item) {
        int max = veld.equals("naam") ? 1000 : veld.equals("bedrijf") ? 500 : veld.equals("notitie") ? 20_000 : veld.equals("emails") ? 320 : veld.equals("phones") ? 100 : 300;
        if (item instanceof String) return ((String) item).length() <= max;
        for (Object deel : Json.asMap(item).values()) if (tekst(deel).length() > max) return false;
        return true;
    }

    /** Staat er iets in wat iemand zou missen? Het nummer van een groep of het soort telefoon telt niet als inhoud. */
    private static boolean gevuld(Rij r) { return r.mime.equals(ADRES) ? r.gevuld(1, 1) || r.gevuld(4, 10) : r.gevuld(1, 1); }

    /** Ook wat naast het gegeven zelf staat: een functie zonder bedrijf, of alleen hoe je de naam uitspreekt. */
    private static boolean ietsIn(Rij r) { return gevuld(r) || r.mime.equals(BEDRIJF) && r.gevuld(4, 9) || r.mime.equals(NAAM) && r.gevuld(2, 9); }

    /** Een datum zoals Android hem geeft, als JJJJ-MM-DD of --MM-DD. Leeg als de cloud er geen dag in zou zien (dagVan in src/contacten/kaart.ts). */
    static String dag(String s) {
        String d = s.trim().replaceFirst("[T ].*$", "");
        if (!d.matches("(?:\\d{4}-?|--)\\d{2}-?\\d{2}")) return "";
        String cijfers = d.replace("-", ""), md = cijfers.substring(cijfers.length() - 4), jaar = d.startsWith("--") ? "" : cijfers.substring(0, 4);
        if (jaar.equals("1604")) jaar = ""; // zo schrijven sommige telefoons "geen jaar"
        try {
            LocalDate.of(jaar.isEmpty() ? 2000 : Integer.parseInt(jaar), Integer.parseInt(md.substring(0, 2)), Integer.parseInt(md.substring(2)));
        } catch (DateTimeException e) {
            return "";
        }
        return (jaar.isEmpty() ? "-" : jaar) + "-" + md.substring(0, 2) + "-" + md.substring(2);
    }

    private static String soortVan(String veld, int type) {
        return veld.equals("phones") ? ContactRegels.soortNummer(type) : veld.equals("emails") && type == 4 ? "cell" : ContactRegels.soortAdres(type);
    }

    /** Een nummer zonder soort heet op de telefoon Mobiel, zoals altijd. */
    private static int typeVan(String veld, String soort) {
        if (veld.equals("phones")) return soort.equals("home") ? 1 : soort.equals("work") ? 3 : 2;
        return soort.equals("home") ? 1 : soort.equals("work") ? 2 : veld.equals("emails") && soort.equals("cell") ? 4 : 3;
    }

    private static boolean pastSoort(String veld, int type, String soort) { return soort.equals(soortVan(veld, type)) || typeVan(veld, soort) == type; }

    /** Waaraan twee gegevens in een lijst hetzelfde zijn: alles behalve thuis, werk of mobiel. */
    private static String sleutel(Object item) {
        StringBuilder b = new StringBuilder();
        for (Map.Entry<String, Object> e : Json.asMap(item).entrySet()) if (!e.getKey().equals("soort")) b.append(e.getValue()).append('\u0001');
        return b.toString();
    }

    /** Wat er op de telefoon staat, voor zover de cloud het kan bewaren. Past iets niet (een notitie van 30.000 tekens), dan telt daar de basis. */
    static Map<String, Object> vanTelefoon(List<Rij> rijen, Map<String, Object> basis) {
        Map<String, Object> uit = leeg();
        Set<String> teGroot = new HashSet<>(), vast = new HashSet<>();
        for (Rij r : rijen) {
            String veld = veld(r);
            if (veld == null) continue;
            Object item = item(r, veld);
            boolean los = LOS.contains(veld);
            Map<String, Object> m = Json.asMap(item), was = los || item == null ? null : zoek(lijst(basis, veld), sleutel(item));
            // Staat er iets uit de basis, dan is dat niet veranderd, ook als een andere app er nog een naast zette.
            if (los && item != null && item.equals(tekst(basis.get(veld)))) { uit.put(veld, item); vast.add(veld); continue; }
            if (item == null || was == null && !past(veld, item)) { if (gevuld(r)) teGroot.add(veld); continue; }
            if (los) { if (!vast.contains(veld) && tekst(uit.get(veld)).isEmpty()) uit.put(veld, item); continue; }
            if (was != null && pastSoort(veld, r.soort(), tekst(was.get("soort")))) m.put("soort", was.get("soort"));
            if (zoek(lijst(uit, veld), sleutel(item)) == null) lijst(uit, veld).add(item);
        }
        for (String veld : LOS) if (teGroot.contains(veld) && tekst(uit.get(veld)).isEmpty()) uit.put(veld, basis.get(veld));
        return uit;
    }

    /** Zonder naam heet een contact naar wat er wel in staat. Leeg: er staat niets in. */
    static String heet(Map<String, Object> stand, List<Rij> rijen, String naamloos) {
        for (String veld : new String[]{"naam", "bedrijf"}) if (!tekst(stand.get(veld)).isEmpty()) return tekst(stand.get(veld));
        for (String veld : new String[]{"emails", "phones"}) if (!lijst(stand, veld).isEmpty()) return Json.str(lijst(stand, veld).get(0), "waarde");
        String over = "";
        for (Rij r : rijen) {
            if (r.mime.equals(FOTO)) { if (over.isEmpty()) over = naamloos; continue; }
            if (r.mime.equals(GROEP) || !ietsIn(r)) continue;
            String regel = r.tekst(1).replaceFirst("(?s)\\n.*$", "").trim();
            return regel.isEmpty() || regel.length() > 200 ? naamloos : regel;
        }
        return over;
    }

    // ───────── Wat er naar de cloud gaat ─────────

    /**
     * De stand van de cloud, met wat er op de telefoon veranderde. Is hetzelfde gegeven aan twee kanten anders gewijzigd, dan wint de cloud en
     * komt wat er op de telefoon stond in de notitie. Welke gegevens dat waren komt in {@code opgelost}.
     */
    static Map<String, Object> samen(Map<String, Object> basis, Map<String, Object> telefoon, Map<String, Object> cloud, Set<String> opgelost, UnaryOperator<String> taal) {
        Map<String, Object> uit = leeg();
        List<String> bij = new ArrayList<>();
        for (String veld : LIJSTEN) uit.put(veld, lijstSamen(lijst(basis, veld), lijst(telefoon, veld), lijst(cloud, veld), HOOGSTENS.get(veld)));
        for (String veld : LOS) {
            String b = tekst(basis.get(veld)), p = tekst(telefoon.get(veld)), k = tekst(cloud.get(veld));
            boolean botst = !p.equals(b) && !k.equals(b) && !p.equals(k) && !p.isEmpty() && !k.isEmpty();
            uit.put(veld, p.equals(b) || p.isEmpty() && !k.equals(b) || botst ? k : p);
            if (!botst) continue;
            opgelost.add(veld);
            bij.add(veld.equals("notitie") ? p : taal.apply(veld.equals("naam") ? "Naam op de telefoon:" : veld.equals("bedrijf") ? "Bedrijf op de telefoon:" : "Verjaardag op de telefoon:") + " " + p);
        }
        String notitie = tekst(uit.get("notitie"));
        for (String s : bij) if (!notitie.contains(s)) notitie += (notitie.isEmpty() ? "" : "\n\n") + s;
        if (notitie.length() <= 20_000) uit.put("notitie", notitie); else opgelost.clear(); // dan blijft het op de telefoon staan
        return uit;
    }

    /**
     * Wat op de telefoon anders blijft staan dan in de cloud (te lang, of je mag het contact niet wijzigen), onthoudt van welke waarde het
     * afweek. Anders lijkt het de volgende ronde een nieuwe wijziging, en gaat het over die van de cloud heen.
     */
    static Map<String, Object> onthoud(Map<String, Object> basis, Set<String> anders) {
        Map<String, Object> uit = Json.obj(), echt = echteBasis(basis);
        for (String veld : anders) uit.put(veld, tekst(echt.get(veld)));
        return uit;
    }

    static Map<String, Object> echteBasis(Map<String, Object> basis) {
        Map<String, Object> uit = new LinkedHashMap<>(basis), botst = Json.map(basis, "botst");
        if (botst != null) uit.putAll(botst);
        uit.remove("botst");
        return uit;
    }

    private static List<Object> lijstSamen(List<Object> basis, List<Object> telefoon, List<Object> cloud, int max) {
        List<Object> uit = new ArrayList<>(), erbij = new ArrayList<>();
        for (Object o : telefoon) if (zoek(basis, sleutel(o)) == null && zoek(cloud, sleutel(o)) == null) erbij.add(o);
        for (Object o : cloud) {
            Map<String, Object> was = zoek(basis, sleutel(o)), nu = zoek(telefoon, sleutel(o));
            if (was != null && nu == null) { // op de telefoon weggehaald, of daar anders geschreven: dan op dezelfde plek
                if (!erbij.isEmpty()) uit.add(erbij.remove(0));
                continue;
            }
            Map<String, Object> m = new LinkedHashMap<>(Json.asMap(o));
            if (was != null && !tekst(was.get("soort")).equals(tekst(nu.get("soort"))) && keer(basis, o) == 1 && keer(cloud, o) == 1) m.put("soort", nu.get("soort"));
            uit.add(m);
        }
        for (Object o : erbij) if (uit.size() < max) uit.add(o);
        return uit;
    }

    /** Alleen wat er verandert, zodat een contact dat via een andere weg meer heeft dan de cloud van een app aanneemt niet wordt geweigerd. */
    static Map<String, Object> verschil(Map<String, Object> cloud, Map<String, Object> nieuw) {
        Map<String, Object> uit = Json.obj();
        for (Map.Entry<String, Object> e : nieuw.entrySet()) if (!e.getKey().equals("naam") && !Json.stringify(e.getValue()).equals(Json.stringify(cloud.get(e.getKey())))) uit.put(e.getKey(), e.getValue());
        return uit;
    }

    /** Voor een oudere cloud: die kent per contact een naam, een mailadres en een nummer. */
    static Map<String, Object> alleenEerste(Map<String, Object> stand) {
        Map<String, Object> uit = leeg();
        uit.put("naam", stand.get("naam"));
        for (String veld : new String[]{"emails", "phones"}) if (!lijst(stand, veld).isEmpty()) uit.put(veld, Json.list(Json.obj("waarde", eerste(stand, veld), "soort", "")));
        return uit;
    }

    static String eerste(Map<String, Object> stand, String veld) { return lijst(stand, veld).isEmpty() ? "" : tekst(Json.str(lijst(stand, veld).get(0), "waarde")); }

    static boolean gelijk(Map<String, Object> a, Map<String, Object> b) { return verschil(a, b).isEmpty() && tekst(a.get("naam")).equals(tekst(b.get("naam"))); }

    // ───────── Wat er op de telefoon verandert ─────────

    static Plan plan(List<Rij> rijen, Map<String, Object> basis, Map<String, Object> cloud) {
        Plan plan = new Plan();
        Map<String, List<Rij>> per = new LinkedHashMap<>();
        for (Rij r : rijen) {
            String veld = veld(r);
            if (veld != null) per.computeIfAbsent(veld, (k) -> new ArrayList<>()).add(r);
            else if (!r.mime.equals(FOTO) && gevuld(r)) plan.hier.add(elders(r.mime));
        }
        for (String veld : LOS) los(plan, veld, per.getOrDefault(veld, new ArrayList<>()), tekst(basis.get(veld)), tekst(cloud.get(veld)));
        for (String veld : LIJSTEN) lijst(plan, veld, per.getOrDefault(veld, new ArrayList<>()), lijst(basis, veld), lijst(cloud, veld));
        return plan;
    }

    private static void los(Plan plan, String veld, List<Rij> rijen, String basis, String cloud) {
        Rij plek = null;
        boolean klaar = cloud.isEmpty(), eigen = false;
        for (Rij r : rijen) if (cloud.equals(item(r, veld))) klaar = true;
        boolean stondEr = klaar && !cloud.isEmpty();
        for (Rij r : rijen) {
            Object item = item(r, veld);
            boolean rest = veld.equals("bedrijf") && r.gevuld(4, 9), weg = false;
            if (item == null && !gevuld(r)) { if (plek == null) plek = r; }
            else if (stondEr && cloud.equals(item)) { /* staat er al */ }
            else if (basis.equals(item)) { if (!klaar && (plek == null || !gevuld(plek))) plek = r; else weg = true; }
            else { eigen = true; plan.hier.add(veld); }
            if (weg) plan.stappen.add(new Stap(r.id, r.mime, rest ? kolommen(1, null) : null));
            if (rest) plan.hier.add("functie");
            if (veld.equals("naam") && r.gevuld(7, 9)) plan.hier.add("uitspraak");
        }
        // Staat er iets wat de cloud niet heeft, dan blijft dat zo staan: twee namen of verjaardagen naast elkaar kan niet.
        if (klaar) return;
        if (eigen && (plek == null || !gevuld(plek))) { plan.anders.add(veld); return; }
        Map<String, Object> waarden = kolommen(1, cloud);
        if (veld.equals("verjaardag")) waarden.put("data2", VERJAARDAG);
        plan.stappen.add(new Stap(plek == null ? 0 : plek.id, mime(veld), waarden));
    }

    private static void lijst(Plan plan, String veld, List<Rij> rijen, List<Object> basis, List<Object> cloud) {
        List<Object> nog = new ArrayList<>(cloud);
        List<Rij> over = new ArrayList<>();
        // Eerst wat helemaal klopt, dan pas wat alleen van soort veranderde: hetzelfde nummer kan er thuis en op het werk staan.
        for (Rij r : rijen) {
            Object item = item(r, veld), zelfde = null;
            if (item != null) for (Object o : nog) if (sleutel(o).equals(sleutel(item)) && pastSoort(veld, r.soort(), tekst(Json.str(o, "soort")))) { zelfde = o; break; }
            if (r.soort() == 0 && !r.tekst(3).isEmpty()) plan.hier.add("soort");
            if (zelfde != null) nog.remove(zelfde); else over.add(r);
        }
        for (Rij r : over) {
            Object item = item(r, veld);
            if (item == null) { if (gevuld(r)) plan.hier.add(veld); continue; }
            Map<String, Object> anders = zoek(nog, sleutel(item));
            if (anders != null) {
                nog.remove(anders);
                plan.stappen.add(new Stap(r.id, r.mime, kolommen(2, typeVan(veld, tekst(anders.get("soort"))), 3, null)));
            } else if (zoek(cloud, sleutel(item)) == null) {
                if (zoek(basis, sleutel(item)) != null) plan.stappen.add(new Stap(r.id, r.mime, null)); else plan.hier.add(veld);
            }
        }
        for (Object o : nog) {
            Map<String, Object> waarden = kolommen(2, typeVan(veld, tekst(Json.str(o, "soort"))));
            if (!veld.equals("adressen")) waarden.put("data1", Json.str(o, "waarde"));
            else for (int i = 0; i < ADRESDELEN.length; i++) if (!tekst(Json.str(o, ADRESDELEN[i])).isEmpty()) waarden.put("data" + ADRESKOLOM[i], Json.str(o, ADRESDELEN[i]));
            plan.stappen.add(new Stap(0, mime(veld), waarden));
        }
    }

    private static Map<String, Object> kolommen(Object... kolomEnWaarde) {
        Map<String, Object> uit = new LinkedHashMap<>();
        for (int i = 0; i < kolomEnWaarde.length; i += 2) uit.put("data" + kolomEnWaarde[i], kolomEnWaarde[i + 1]);
        return uit;
    }

    private static String mime(String veld) {
        switch (veld) {
            case "naam": return NAAM;
            case "emails": return MAIL;
            case "phones": return NUMMER;
            case "adressen": return ADRES;
            case "verjaardag": return DATUM;
            case "bedrijf": return BEDRIJF;
            default: return NOTITIE;
        }
    }

    private static String elders(String mime) {
        switch (mime) {
            case "vnd.android.cursor.item/nickname": return "bijnaam";
            case "vnd.android.cursor.item/website": return "website";
            case "vnd.android.cursor.item/im": return "chat";
            case "vnd.android.cursor.item/sip_address": return "bellen";
            case "vnd.android.cursor.item/relation": return "relatie";
            case DATUM: return "datum";
            case GROEP: return "groep";
            default: return "anders";
        }
    }

    /** Zoals het in een zin staat. */
    static String heetSoort(String soort) {
        switch (soort) {
            case "naam": return "een naam";
            case "emails": return "een mailadres";
            case "phones": return "een nummer";
            case "adressen": return "een adres";
            case "verjaardag": return "een verjaardag";
            case "bedrijf": return "een bedrijf";
            case "notitie": return "een notitie";
            case "foto": return "een foto";
            case "functie": return "een functie of afdeling";
            case "soort": return "een eigen woord voor het soort nummer of adres";
            case "uitspraak": return "hoe je een naam uitspreekt";
            case "bijnaam": return "een bijnaam";
            case "website": return "een website";
            case "chat": return "een chatadres";
            case "bellen": return "een adres om via internet te bellen";
            case "relatie": return "een relatie";
            case "datum": return "een andere datum dan de verjaardag";
            case "groep": return "een groep";
            default: return "iets van een andere app";
        }
    }

    /** Kan de cloud dit later misschien wel bewaren, bijvoorbeeld na een nieuwe versie? */
    static boolean probeerWeer(String hier) {
        for (String s : hier.split(",")) if (LIJSTEN.contains(s) || LOS.contains(s) || s.equals("foto")) return true;
        return false;
    }

    // ───────── De foto ─────────

    enum Foto { HOUD, ZET, WEG, HIER }

    /**
     * @param nu    vingerafdruk van de foto die nu op de telefoon staat, leeg zonder foto
     * @param basis die van de foto die wij er neerzetten
     * @param cloud de foto die nu in de cloud staat, en {@code was} die van de vorige keer
     */
    static Foto foto(String nu, String basis, String cloud, String was) {
        boolean eigen = !nu.isEmpty() && !nu.equals(basis);
        if (eigen) return Foto.HIER;
        if (cloud.isEmpty()) return nu.isEmpty() ? Foto.HOUD : Foto.WEG;
        return cloud.equals(was) && !nu.isEmpty() ? Foto.HOUD : Foto.ZET;
    }

    // ───────── Zelfcontrole ─────────

    /** Dezelfde tekst als de twee kanten hetzelfde hebben. Wat alleen op de telefoon staat telt niet mee: dat is geen verschil, en staat in {@code hier}. */
    static String merk(Map<String, Object> stand, Map<String, Object> basis, Set<String> hier) {
        StringBuilder b = new StringBuilder();
        for (String veld : LOS) b.append(tekst((hier.contains(veld) ? basis : stand).get(veld))).append('\n');
        for (String veld : LIJSTEN) {
            Set<String> l = new TreeSet<>();
            for (Object o : lijst(stand, veld)) if (!hier.contains(veld) || zoek(lijst(basis, veld), sleutel(o)) != null) l.add(sleutel(o));
            b.append(l).append('\n');
        }
        return b.toString();
    }

    private static int keer(List<Object> l, Object item) { int n = 0; for (Object o : l) if (sleutel(o).equals(sleutel(item))) n++; return n; }

    private static Map<String, Object> zoek(List<Object> l, String sleutel) {
        for (Object o : l) if (sleutel(o).equals(sleutel)) return Json.asMap(o);
        return null;
    }

    private static List<Object> lijst(Map<String, Object> stand, String veld) { return Json.listAt(stand, veld); }

    /** Zonder witruimte eromheen, ook niet de harde spatie die bij plakken meekomt: zo doet de cloud het ook. Een regeleinde is altijd hetzelfde teken. */
    private static String tekst(Object o) { return o == null ? "" : Json.jsString(o).replaceAll("\\r\\n?|[\u2028\u2029]", "\n").replaceAll("^[\\s\\p{Z}\ufeff]+|[\\s\\p{Z}\ufeff]+$", ""); }
}
