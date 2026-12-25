package nl.eigencloud.app;

import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.Set;

import nl.eigencloud.core.Json;

/** De hele lijst ophalen, inclusief trage wijzigingen, gelijke paginagroottes en teruggaan uit een factuur. */
public class FactuurLijstTest {
    static int fails;
    static void check(boolean ok, String wat) { System.out.println((ok ? "✓ " : "✗ ") + wat); if (!ok) fails++; }
    static Map<String, Object> lijst(int van, int tot, boolean meer, boolean volgende) throws Exception {
        List<Object> l = new ArrayList<>();
        for (int i = van; i <= tot; i++) l.add(Json.obj("i", i - van, "sleutel", "factuur-" + i));
        return Json.obj("knoppen", l, "kenmerk", van + "-" + tot, "meer", meer, "volgende", volgende);
    }
    static FactuurLijst.Stap stabiel(FactuurLijst l, Map<String, Object> s, long nu) {
        l.bekijk(s, nu); return l.bekijk(s, nu + FactuurLijst.STABIEL);
    }
    static FactuurLijst nieuw(int max) { return new FactuurLijst(max, Set.of(), false, 0); }
    static void download(FactuurLijst l) { while (l.index < l.knoppen.size()) { if (!l.beginKnop()) break; l.index++; } }

    public static void main(String[] args) throws Exception {
        Map<String, Object> a = lijst(1, 5, true, false), b = lijst(1, 10, true, false), c = lijst(1, 12, false, false);
        FactuurLijst l = nieuw(50);
        check(stabiel(l, a, 0) == FactuurLijst.Stap.DOWNLOAD, "eerste lijst eerst downloaden");
        download(l); l.paginaKlaar(2000);
        check(stabiel(l, a, 2000) == FactuurLijst.Stap.MEER && l.aantal == 5, "pas daarna Toon meer");
        l.geklikt(FactuurLijst.Stap.MEER, l.kenmerk, 4000); l.volgendeLijst();
        check(l.bekijk(a, 6500) == FactuurLijst.Stap.WACHT && !l.volledig, "na 2,5 seconde zonder groei blijven wachten");
        check(stabiel(l, b, 9000) == FactuurLijst.Stap.DOWNLOAD && l.index == 5, "pas na vijf seconden laden verder; eerste vijf niet dubbel");
        download(l); l.paginaKlaar(11000); stabiel(l, b, 11000);
        l.geklikt(FactuurLijst.Stap.MEER, l.kenmerk, 13000); l.volgendeLijst();
        check(stabiel(l, c, 14000) == FactuurLijst.Stap.DOWNLOAD && l.index == 10, "een tweede keer uitklappen");
        download(l); l.paginaKlaar(16000);
        check(stabiel(l, c, 16000) == FactuurLijst.Stap.KLAAR && l.volledig && l.aantal == 12, "alle twaalf gedownload: pas nu volledig");

        Map<String, Object> p1 = lijst(1, 10, false, true), p2 = lijst(11, 20, false, true), p3 = lijst(21, 22, false, false);
        l = nieuw(50); stabiel(l, p1, 0); download(l); l.paginaKlaar(2000);
        check(stabiel(l, p1, 2000) == FactuurLijst.Stap.VOLGENDE, "volgende pagina na downloaden");
        l.geklikt(FactuurLijst.Stap.VOLGENDE, l.kenmerk, 4000); l.volgendeLijst();
        check(stabiel(l, p2, 5000) == FactuurLijst.Stap.DOWNLOAD && l.index == 0, "tien andere regels tellen als nieuwe pagina");
        l.beginKnop(); l.index++;
        l.herstel(7000);
        check(stabiel(l, p1, 8000) == FactuurLijst.Stap.VOLGENDE, "teruggaan zet paginering terug: juiste pad opnieuw volgen");
        l.geklikt(FactuurLijst.Stap.VOLGENDE, Json.str(p1, "kenmerk"), 10000);
        check(stabiel(l, p2, 11000) == FactuurLijst.Stap.DOWNLOAD && l.index == 1 && l.aantal == 11, "juiste pagina hersteld zonder downloadindex kwijt te raken");
        download(l); l.paginaKlaar(13000); stabiel(l, p2, 13000);
        l.geklikt(FactuurLijst.Stap.VOLGENDE, l.kenmerk, 15000); l.volgendeLijst();
        stabiel(l, p3, 16000); download(l); l.paginaKlaar(18000);
        check(stabiel(l, p3, 18000) == FactuurLijst.Stap.KLAAR && l.aantal == 22, "ook laatste korte pagina verwerkt");

        l = nieuw(50); stabiel(l, a, 0); download(l); l.paginaKlaar(2000); stabiel(l, a, 2000);
        l.geklikt(FactuurLijst.Stap.MEER, l.kenmerk, 4000); l.volgendeLijst();
        check(l.bekijk(a, 34000) == FactuurLijst.Stap.FOUT && l.fout.equals("laden") && !l.volledig, "klik zonder resultaat wordt laadfout, geen volledige periode");

        l = nieuw(10); stabiel(l, p1, 0); download(l); l.paginaKlaar(2000);
        check(stabiel(l, p1, 2000) == FactuurLijst.Stap.FOUT && l.fout.equals("limiet") && !l.volledig, "maximum met vervolgpagina is onvolledig");
        l = nieuw(10); stabiel(l, lijst(1, 12, false, false), 0); download(l);
        check(l.aantal == 10 && !l.beginKnop() && l.fout.equals("limiet") && !l.volledig, "ook maximum midden in een pagina is onvolledig");
        l = nieuw(10); Map<String, Object> exact = lijst(1, 10, false, false); stabiel(l, exact, 0); download(l); l.paginaKlaar(2000);
        check(stabiel(l, exact, 2000) == FactuurLijst.Stap.KLAAR, "precies maximum zonder vervolg is volledig");

        l = nieuw(50); stabiel(l, p1, 0); download(l); l.paginaKlaar(2000); stabiel(l, p1, 2000);
        l.geklikt(FactuurLijst.Stap.VOLGENDE, l.kenmerk, 4000); l.volgendeLijst(); stabiel(l, p2, 5000); download(l); l.paginaKlaar(7000); stabiel(l, p2, 7000);
        l.geklikt(FactuurLijst.Stap.VOLGENDE, l.kenmerk, 9000); l.volgendeLijst();
        check(stabiel(l, p1, 10000) == FactuurLijst.Stap.FOUT && l.fout.equals("herhalen"), "paginering die rondjes loopt stopt met een reden");
        l = nieuw(50); stabiel(l, a, 0); download(l); l.paginaKlaar(2000); stabiel(l, a, 2000);
        l.geklikt(FactuurLijst.Stap.MEER, l.kenmerk, 4000); l.volgendeLijst(); stabiel(l, c, 5000); l.index = 7; l.herstel(7000);
        check(stabiel(l, a, 8000) == FactuurLijst.Stap.MEER, "ook uitklappen na teruggaan herstellen");
        l.geklikt(FactuurLijst.Stap.MEER, Json.str(a, "kenmerk"), 10000);
        check(stabiel(l, c, 11000) == FactuurLijst.Stap.DOWNLOAD && l.index == 7, "verder bij juiste knop na uitklappen");

        l = nieuw(50);
        Map<String, Object> druk = lijst(1, 5, false, false); druk.put("bezig", true);
        check(l.bekijk(druk, 0) == FactuurLijst.Stap.WACHT && l.bekijk(druk, 30000) == FactuurLijst.Stap.FOUT, "laadindicator kan geen schijnbaar volledige lijst opleveren");

        l = nieuw(50);
        l.beginKnop(); int eerste = l.downloadToken; l.resultaat(eerste);
        check(l.ontvangen(), "eerste downloadresultaat rondt de eigen knop af");
        l.beginKnop(); int tweede = l.downloadToken;
        l.resultaat(eerste); l.resultaat(eerste);
        check(!l.ontvangen(), "late dubbele callbacks van de vorige knop ronden de volgende niet af");
        l.resultaat(tweede);
        check(l.ontvangen(), "pas het resultaat van de tweede knop rondt die af");

        // Een volgende keer: wat al binnen is slaan we over, en bij een pagina zonder iets nieuws zijn we klaar.
        java.util.Set<String> gehad = new java.util.HashSet<>();
        for (int i = 3; i <= 20; i++) gehad.add("factuur-" + i);
        l = new FactuurLijst(50, gehad, true, 0); stabiel(l, p1, 0); l.slaBekendeOver();
        check(l.index == 0, "een nieuwe factuur bovenaan wordt opgehaald");
        l.beginKnop(); l.index++; l.beginKnop(); l.index++; l.slaBekendeOver();
        check(l.index == 10 && l.aantal == 2, "de acht bekende facturen worden overgeslagen");
        l.paginaKlaar(2000);
        check(stabiel(l, p1, 2000) == FactuurLijst.Stap.VOLGENDE, "er was iets nieuws: ook de volgende pagina bekijken");
        l.geklikt(FactuurLijst.Stap.VOLGENDE, l.kenmerk, 4000); l.volgendeLijst(); stabiel(l, p2, 5000); l.slaBekendeOver(); l.paginaKlaar(7000);
        check(stabiel(l, p2, 7000) == FactuurLijst.Stap.KLAAR && l.volledig, "een hele pagina zonder iets nieuws: klaar");
        l = new FactuurLijst(50, gehad, false, 0); stabiel(l, p2, 0); l.slaBekendeOver(); l.paginaKlaar(2000);
        check(stabiel(l, p2, 2000) == FactuurLijst.Stap.VOLGENDE, "was de lijst nog nooit helemaal bekeken, dan toch verder");
        if (fails > 0) throw new AssertionError(fails + " controles mislukt");
    }
}
