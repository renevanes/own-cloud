package nl.eigencloud.app;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.TreeSet;

import nl.eigencloud.app.ContactSamen.Foto;
import nl.eigencloud.app.ContactSamen.Plan;
import nl.eigencloud.app.ContactSamen.Rij;
import nl.eigencloud.app.ContactSamen.Stap;
import nl.eigencloud.core.Json;

/** Een nagebootste telefoon en cloud, met dezelfde stappen als ContactsSync: wat er veranderde naar de cloud, en daarna de stand van de cloud op de telefoon. */
public final class ContactSamenTest {
    static void gelijk(Object is, Object moet) { if (!String.valueOf(moet).equals(String.valueOf(is))) throw new AssertionError("moet " + moet + " zijn, is " + is); }

    static final class Proef {
        final List<Rij> telefoon = new ArrayList<>();
        Map<String, Object> cloud = ContactSamen.leeg(), basis = ContactSamen.leeg();
        Set<String> hier = new TreeSet<>();
        boolean kijken = false, oudeCloud = false;
        int volgende = 1, verstuurd = 0;

        Proef() { cloud.put("naam", "Anna"); }

        Rij erbij(String mime, String... data) { Rij r = new Rij(volgende++, mime, data); telefoon.add(r); return r; }

        void weg(String mime, String waarde) { if (!telefoon.removeIf((r) -> r.mime.equals(mime) && waarde.equals(r.data[1]))) throw new AssertionError("niet op de telefoon: " + waarde); }

        /** Wat een oudere cloud terugstuurt: alleen naam, mailadres en nummer. */
        Map<String, Object> antwoord() {
            Map<String, Object> d = Json.copy(cloud);
            Map<String, Object> uit = Json.obj("name", d.remove("naam"), "email", ContactSamen.eerste(cloud, "emails"), "phone", ContactSamen.eerste(cloud, "phones"));
            if (!oudeCloud) uit.put("details", d);
            return uit;
        }

        Proef ronde() {
            if (!kijken) {
                Map<String, Object> b = ContactSamen.echteBasis(basis), t = ContactSamen.vanTelefoon(telefoon, b), was = ContactSamen.vanCloud(antwoord());
                String naam = ContactSamen.heet(t, telefoon, "Zonder naam");
                Set<String> opgelost = new HashSet<>();
                Map<String, Object> nieuw = ContactSamen.samen(b, t, was, opgelost, (s) -> s);
                if ("".equals(nieuw.get("naam"))) nieuw.put("naam", naam.isEmpty() ? was.get("naam") : naam);
                if (oudeCloud) { nieuw = ContactSamen.alleenEerste(nieuw); opgelost.clear(); }
                if (!ContactSamen.gelijk(was, nieuw)) {
                    verstuurd++;
                    if (oudeCloud) { cloud.put("naam", nieuw.get("naam")); for (String v : new String[]{"emails", "phones"}) if (!Json.listAt(nieuw, v).isEmpty()) cloud.put(v, nieuw.get(v)); }
                    else { cloud.put("naam", nieuw.get("naam")); cloud.putAll(ContactSamen.verschil(was, nieuw)); }
                }
                for (String veld : opgelost) b.put(veld, t.get(veld));
                basis = b;
            }
            Map<String, Object> stand = ContactSamen.vanCloud(antwoord());
            Plan plan = ContactSamen.plan(telefoon, basis, stand);
            for (Stap s : plan.stappen) pasToe(s);
            stand.put("botst", ContactSamen.onthoud(basis, plan.anders));
            basis = Json.parseObject(Json.stringify(stand));
            hier = plan.hier;
            gelijk(ContactSamen.merk(ContactSamen.vanTelefoon(telefoon, basis), basis, hier), ContactSamen.merk(ContactSamen.vanCloud(antwoord()), ContactSamen.leeg(), new HashSet<>()));
            return this;
        }

        /** Een ronde waarna er niets meer te doen is: anders blijft de app elke ronde hetzelfde sturen of schrijven. */
        Proef rust() {
            ronde();
            int n = verstuurd; String t = tekst(), h = hier.toString(), c = Json.stringify(cloud);
            for (int i = 0; i < 3; i++) ronde();
            gelijk(verstuurd, n); gelijk(tekst(), t); gelijk(hier, h); gelijk(Json.stringify(cloud), c);
            return this;
        }

        private void pasToe(Stap s) {
            Rij r = null;
            for (Rij x : telefoon) if (x.id == s.rij) r = x;
            if (s.waarden == null) { if (!telefoon.remove(r)) throw new AssertionError("rij " + s.rij + " is er niet"); return; }
            if (s.rij == 0) r = erbij(s.mime); else if (r == null) throw new AssertionError("rij " + s.rij + " is er niet");
            for (Map.Entry<String, Object> w : s.waarden.entrySet()) r.data[Integer.parseInt(w.getKey().substring(4))] = w.getValue() == null ? null : String.valueOf(w.getValue());
        }

        String tekst() {
            Set<String> uit = new TreeSet<>();
            for (Rij r : telefoon) uit.add(r.mime.replaceFirst("^.*/", "") + "=" + (r.mime.equals(ContactSamen.ADRES) ? r.tekst(4) + "," + r.tekst(7) : r.tekst(1)));
            return uit.toString();
        }

        String waarden(String veld) { List<String> l = new ArrayList<>(); for (Object o : Json.listAt(cloud, veld)) l.add(Json.str(o, "waarde") + "/" + Json.str(o, "soort")); return l.toString(); }
    }

    static Object nummer(String w, String soort) { return Json.obj("waarde", w, "soort", soort); }

    static final String WEBSITE = "vnd.android.cursor.item/website";

    public static void main(String[] args) {
        // Alles wat je op de telefoon toevoegt staat daarna aan twee kanten.
        Proef p = new Proef();
        p.cloud.put("phones", Json.list(nummer("0611111111", "cell")));
        p.rust();
        gelijk(p.tekst(), "[name=Anna, phone_v2=0611111111]");
        p.erbij(ContactSamen.NUMMER, "030 123", "1"); p.erbij(ContactSamen.NUMMER, "020 456", "3"); p.erbij(ContactSamen.MAIL, "a@x.test", "2"); p.erbij(ContactSamen.MAIL, "b@x.test", "1");
        p.erbij(ContactSamen.ADRES, "Dorpsstraat 1\n3511 AA Utrecht", "1", null, "Dorpsstraat 1", null, null, "Utrecht", null, "3511 AA", "Nederland");
        p.erbij(ContactSamen.DATUM, "1985-04-12", "3"); p.erbij(ContactSamen.NOTITIE, "Regel 1\r\nRegel 2"); p.erbij(ContactSamen.BEDRIJF, "Bakker", "1");
        p.rust();
        gelijk(p.waarden("phones"), "[0611111111/cell, 030 123/home, 020 456/work]"); gelijk(p.waarden("emails"), "[a@x.test/work, b@x.test/home]");
        gelijk(Json.stringify(p.cloud.get("adressen")), "[{\"straat\":\"Dorpsstraat 1\",\"postbus\":\"\",\"extra\":\"\",\"plaats\":\"Utrecht\",\"regio\":\"\",\"postcode\":\"3511 AA\",\"land\":\"Nederland\",\"soort\":\"home\"}]");
        gelijk(p.cloud.get("verjaardag"), "1985-04-12"); gelijk(p.cloud.get("notitie"), "Regel 1\nRegel 2"); gelijk(p.cloud.get("bedrijf"), "Bakker"); gelijk(p.hier, "[]");
        gelijk(p.telefoon.size(), 10); gelijk(p.verstuurd, 1);

        // Wijzigen en weghalen gaan ook mee, op dezelfde plek in de lijst.
        p.weg(ContactSamen.NUMMER, "030 123"); p.erbij(ContactSamen.NUMMER, "030 999", "1"); p.weg(ContactSamen.MAIL, "b@x.test"); p.weg(ContactSamen.DATUM, "1985-04-12");
        p.rust();
        gelijk(p.waarden("phones"), "[0611111111/cell, 030 999/home, 020 456/work]"); gelijk(p.waarden("emails"), "[a@x.test/work]"); gelijk(p.cloud.get("verjaardag"), "");

        // Van de cloud naar de telefoon, ook wat daar weg is.
        p.cloud.put("phones", Json.list(nummer("0611111111", "work"), nummer("0800", ""))); p.cloud.put("verjaardag", "--05-06"); p.cloud.put("notitie", ""); p.cloud.put("adressen", Json.list()); p.cloud.put("naam", "Anna de Vries");
        p.rust();
        gelijk(p.tekst(), "[contact_event=--05-06, email_v2=a@x.test, name=Anna de Vries, organization=Bakker, phone_v2=0611111111, phone_v2=0800]");
        gelijk(p.telefoon.stream().filter((r) -> "0611111111".equals(r.data[1])).findFirst().get().soort(), 3);

        // Aan twee kanten iets anders erbij: allebei blijft. Hetzelfde gegeven anders: de cloud wint, en dat van de telefoon staat in de notitie.
        p.cloud.put("phones", Json.list(nummer("0611111111", "work"), nummer("0800", ""), nummer("0900", ""))); p.erbij(ContactSamen.NUMMER, "0700", "2");
        p.cloud.put("bedrijf", "Slager"); p.weg(ContactSamen.BEDRIJF, "Bakker"); p.erbij(ContactSamen.BEDRIJF, "Kapper", "1");
        p.rust();
        gelijk(p.waarden("phones"), "[0611111111/work, 0800/, 0900/, 0700/cell]"); gelijk(p.cloud.get("bedrijf"), "Slager"); gelijk(p.cloud.get("notitie"), "Bedrijf op de telefoon: Kapper");
        gelijk(p.tekst().contains("organization=Slager"), true); gelijk(p.tekst().contains("Kapper"), true);

        // Waar de cloud geen plek voor heeft, blijft op de telefoon staan en wordt genoemd, ook als er in de cloud iets verandert.
        p = new Proef(); p.rust();
        p.erbij(WEBSITE, "https://x.test"); p.erbij("vnd.android.cursor.item/nickname", "Annie"); p.erbij(ContactSamen.DATUM, "2010-06-01", "1"); p.erbij(ContactSamen.BEDRIJF, "Bakker", "1", null, "Chef", "Taart");
        p.erbij(ContactSamen.NUMMER, "0123", "0", "Vakantiehuis"); p.erbij("vnd.android.cursor.item/van.een.app", "iets");
        p.rust();
        gelijk(p.hier, "[anders, bijnaam, datum, functie, soort, website]"); gelijk(p.cloud.get("bedrijf"), "Bakker"); gelijk(p.waarden("phones"), "[0123/]");
        p.cloud.put("naam", "Annie"); p.cloud.put("bedrijf", ""); p.rust();
        gelijk(p.tekst(), "[contact_event=2010-06-01, name=Annie, nickname=Annie, organization=, phone_v2=0123, van.een.app=iets, website=https://x.test]");
        gelijk(p.telefoon.stream().filter((r) -> r.mime.equals(ContactSamen.BEDRIJF)).findFirst().get().tekst(4), "Chef");
        for (String soort : p.hier) gelijk(ContactSamen.heetSoort(soort).startsWith("een ") || soort.equals("anders"), true);

        // Een notitie die niet past blijft staan. Wijzigt de cloud daarna, dan gaat die van de telefoon er niet overheen.
        String lang = "x".repeat(20_001);
        p = new Proef(); p.erbij(ContactSamen.NOTITIE, lang); p.rust();
        gelijk(p.cloud.get("notitie"), ""); gelijk(p.hier, "[notitie]");
        p.cloud.put("notitie", "van de cloud"); p.rust();
        gelijk(p.cloud.get("notitie"), "van de cloud"); gelijk(p.tekst().contains(lang), true);
        p = new Proef(); p.cloud.put("notitie", "oud"); p.rust();
        p.cloud.put("notitie", "c".repeat(15_000)); p.weg(ContactSamen.NOTITIE, "oud"); p.erbij(ContactSamen.NOTITIE, "t".repeat(15_000)); p.rust();
        gelijk(p.cloud.get("notitie"), "c".repeat(15_000)); gelijk(p.tekst().contains("ttt"), true); gelijk(p.hier, "[notitie]");

        // Meer dan de cloud aanneemt: de rest blijft op de telefoon.
        p = new Proef(); for (int i = 0; i < 33; i++) p.erbij(ContactSamen.NUMMER, "06" + (100 + i), "2");
        p.rust();
        gelijk(Json.listAt(p.cloud, "phones").size(), 30); gelijk(p.telefoon.size(), 34); gelijk(p.hier, "[phones]"); gelijk(ContactSamen.probeerWeer("phones"), true); gelijk(ContactSamen.probeerWeer("website"), false); gelijk(ContactSamen.probeerWeer(""), false);

        // Een contact dat je alleen mag bekijken: wat je op de telefoon wijzigt blijft daar, en gaat nooit over de cloud heen als je later wel mag.
        p = new Proef(); p.kijken = true; p.cloud.put("notitie", "gedeeld"); p.cloud.put("phones", Json.list(nummer("0611", "cell"))); p.rust();
        p.weg(ContactSamen.NOTITIE, "gedeeld"); p.erbij(ContactSamen.NOTITIE, "van mij"); p.erbij(ContactSamen.NUMMER, "0622", "2"); p.rust();
        gelijk(p.hier, "[notitie, phones]"); gelijk(p.tekst(), "[name=Anna, note=van mij, phone_v2=0611, phone_v2=0622]");
        p.cloud.put("notitie", "gedeeld 2"); p.rust(); p.kijken = false; p.rust();
        gelijk(p.cloud.get("notitie"), "gedeeld 2\n\nvan mij"); gelijk(p.waarden("phones"), "[0611/cell, 0622/cell]"); gelijk(p.hier, "[]");

        // Een oudere cloud kent één mailadres en één nummer. De rest wacht op de telefoon tot de cloud nieuwer is.
        p = new Proef(); p.oudeCloud = true; p.erbij(ContactSamen.NUMMER, "0611", "2"); p.erbij(ContactSamen.NUMMER, "0622", "1"); p.erbij(ContactSamen.NOTITIE, "bewaar mij"); p.rust();
        gelijk(p.waarden("phones"), "[0611/]"); gelijk(p.hier, "[notitie, phones]"); gelijk(p.tekst(), "[name=Anna, note=bewaar mij, phone_v2=0611, phone_v2=0622]");
        p.oudeCloud = false; p.rust();
        gelijk(p.waarden("phones"), "[0611/, 0622/home]"); gelijk(p.cloud.get("notitie"), "bewaar mij"); gelijk(p.hier, "[]");

        // Van een oudere app: op de telefoon stonden alleen de naam, het eerste mailadres en het eerste nummer. De rest van de cloud komt erbij.
        p = new Proef(); p.cloud.put("phones", Json.list(nummer("0611", "work"), nummer("0622", "home"))); p.cloud.put("notitie", "uit de cloud");
        p.erbij(ContactSamen.NAAM, "Anna"); p.erbij(ContactSamen.NUMMER, "0611", "2"); p.basis = ContactSamen.vanTelefoon(p.telefoon, ContactSamen.leeg());
        p.rust();
        gelijk(p.verstuurd, 0); gelijk(p.tekst(), "[name=Anna, note=uit de cloud, phone_v2=0611, phone_v2=0622]"); gelijk(p.waarden("phones"), "[0611/work, 0622/home]");
        // Wijzigde je het net voor het bijwerken van de app, met een onbekende basis, dan komt alles bij elkaar.
        p = new Proef(); p.cloud.put("phones", Json.list(nummer("0611", "work"))); p.erbij(ContactSamen.NAAM, "Anna"); p.erbij(ContactSamen.NUMMER, "0622", "2"); p.erbij(ContactSamen.NOTITIE, "nieuw"); p.rust();
        gelijk(p.waarden("phones"), "[0611/work, 0622/cell]"); gelijk(p.cloud.get("notitie"), "nieuw");

        // Geplakte tekst: wat de cloud anders zou opslaan dan de telefoon, mag niet dubbel komen.
        p = new Proef(); p.erbij(ContactSamen.NUMMER, "tel:+31 6\u00a0", "2"); p.erbij(ContactSamen.NOTITIE, "\u00a0a\u2028b\n"); p.erbij(ContactSamen.MAIL, " a@x.test ", "3"); p.rust();
        gelijk(p.waarden("phones"), "[+31 6/cell]"); gelijk(p.cloud.get("notitie"), "a\nb"); gelijk(p.telefoon.size(), 4);
        // Wat de cloud al had van ergens anders en langer is dan een app mag sturen, komt één keer op de telefoon en blijft in de cloud.
        p = new Proef(); p.cloud.put("emails", Json.list(nummer("a".repeat(400), ""))); p.cloud.put("notitie", lang); p.rust(); gelijk(p.telefoon.size(), 3); gelijk(p.verstuurd, 0); gelijk(p.hier, "[]");

        // Hetzelfde nummer thuis en op het werk, en een andere volgorde op de telefoon: er verandert niets.
        p = new Proef(); p.cloud.put("phones", Json.list(nummer("030", "home"), nummer("030", "work"))); p.rust(); java.util.Collections.reverse(p.telefoon); p.rust();
        gelijk(p.verstuurd, 0); gelijk(p.waarden("phones"), "[030/home, 030/work]"); gelijk(p.telefoon.size(), 3);
        // Een andere app zette een tweede notitie erbij: die blijft, en de eerste ook.
        p = new Proef(); p.cloud.put("notitie", "een"); p.rust(); p.telefoon.add(0, new Rij(99, ContactSamen.NOTITIE, "twee")); p.rust();
        gelijk(p.cloud.get("notitie"), "een"); gelijk(p.hier, "[notitie]"); p.cloud.put("notitie", "drie"); p.rust();
        gelijk(p.cloud.get("notitie"), "drie"); gelijk(p.tekst(), "[name=Anna, note=drie, note=twee]");

        // Een contact zonder naam heet naar wat erin staat; zonder iets erin hoeft het niet mee.
        for (String[] s : new String[][]{{ContactSamen.NOTITIE, "Loodgieter\nbelt terug", "Loodgieter"}, {ContactSamen.BEDRIJF, "Bakker", "Bakker"}, {ContactSamen.NUMMER, "030", "030"}, {ContactSamen.FOTO, null, "Zonder naam"}, {ContactSamen.NOTITIE, " ", ""}, {ContactSamen.GROEP, "7", ""}}) {
            List<Rij> r = Arrays.asList(new Rij(1, s[0], s[1])); gelijk(ContactSamen.heet(ContactSamen.vanTelefoon(r, ContactSamen.leeg()), r, "Zonder naam"), s[2]);
        }
        List<Rij> functie = Arrays.asList(new Rij(1, ContactSamen.BEDRIJF, null, "1", null, "Chef")); gelijk(ContactSamen.heet(ContactSamen.vanTelefoon(functie, ContactSamen.leeg()), functie, "Zonder naam"), "Zonder naam");

        // De naam weghalen op de telefoon: dan heet het contact naar de rest.
        p = new Proef(); p.erbij(ContactSamen.NUMMER, "030", "1"); p.rust(); p.weg(ContactSamen.NAAM, "Anna"); p.rust(); gelijk(p.cloud.get("naam"), "030"); gelijk(p.tekst(), "[name=030, phone_v2=030]");

        for (String[] d : new String[][]{{"1985-04-12", "1985-04-12"}, {"19850412", "1985-04-12"}, {"--04-12", "--04-12"}, {"--0412", "--04-12"}, {"1604-02-29", "--02-29"}, {"1985-04-12T00:00:00Z", "1985-04-12"}, {"1985-02-30", ""}, {"12 april", ""}, {"", ""}}) gelijk(ContactSamen.dag(d[0]), d[1]);
        p = new Proef(); p.erbij(ContactSamen.DATUM, "12 april", "3"); p.rust(); gelijk(p.hier, "[verjaardag]"); gelijk(p.telefoon.size(), 2);

        // De foto: wat hier zelf gekozen is gaat nooit weg voor een andere.
        gelijk(ContactSamen.foto("", "", "", ""), Foto.HOUD); gelijk(ContactSamen.foto("", "", "c", ""), Foto.ZET); gelijk(ContactSamen.foto("h", "h", "c", "c"), Foto.HOUD); gelijk(ContactSamen.foto("h", "h", "d", "c"), Foto.ZET);
        gelijk(ContactSamen.foto("h", "h", "", "c"), Foto.WEG); gelijk(ContactSamen.foto("eigen", "h", "d", "c"), Foto.HIER); gelijk(ContactSamen.foto("eigen", "", "", ""), Foto.HIER);
    }
}
