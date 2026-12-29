package nl.eigencloud.app;

import java.time.LocalDate;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

import nl.eigencloud.core.Json;

/** Een webtaak nadoen op de telefoon tegen een nagebootste pagina: dezelfde regels als test/webtaken-browser.test.ts voor de server. */
public final class WebtaakSpelTest {
    static void is(Object goed, Object echt) { if (!String.valueOf(goed).equals(String.valueOf(echt))) throw new AssertionError("verwacht " + goed + ", kreeg " + echt); }

    static final class Nep implements WebtaakSpel.Pagina, WebtaakSpel.Omgang {
        final List<String> log = new ArrayList<>();
        final Map<String, String> antwoord = new LinkedHashMap<>(), gelezen = new LinkedHashMap<>();
        String stand = "{\"klaar\":true}";
        Boolean zegt = null;
        boolean ja, levert = true;
        int begonnen, binnen;

        @Override public Map<String, Object> robot(String wat) {
            String f = wat.substring(0, wat.indexOf('('));
            if (!f.equals("cookies") && !f.equals("stand")) log.add(wat.length() > 90 ? f + (ja ? "+ja" : "") + wat.substring(wat.lastIndexOf('}') + 1) : wat);
            if (f.equals("klik") && antwoord.getOrDefault("zoek", "").contains("bestand")) { begonnen++; if (levert) binnen++; }
            return Json.asMap(Json.parse(antwoord.getOrDefault(f, f.equals("zoek") ? "{\"n\":1,\"tekst\":\"Knop\"}" : f.equals("staatEr") ? "{\"ja\":true}" : "{\"ok\":true,\"waarde\":\"111 kWh\"}")));
        }
        @Override public void ga(String adres) { log.add("ga " + adres); }
        @Override public Map<String, Object> rust() { return Json.asMap(Json.parse(stand)); }
        @Override public void ja(boolean mag) { ja = mag; }
        @Override public int begonnen() { return begonnen; }
        @Override public int binnen() { return binnen; }
        @Override public boolean haaltOp() { return false; }
        @Override public LocalDate dag() { return LocalDate.of(2026, 12, 29); }
        @Override public void bij(int stap) { }
        @Override public Boolean akkoord(String tekst) { log.add("vraag " + tekst); return zegt; }
        @Override public void gelezen(String naam, String waarde) { gelezen.put(naam, waarde); }

        /** Geeft de reden, met de stap erachter; "" is gelukt. */
        WebtaakSpel s;

        String speel(String stappen) throws Exception {
            s = new WebtaakSpel(this, this);
            s.tussen = 1; s.zoek = 30; s.haal = 30; s.tel = 5;
            log.clear();
            try { s.speel(Json.listAt(Json.parse("{\"s\":" + stappen.replace("DOEL", "{\"rol\":\"knop\",\"plek\":\"button<main\",\"nr\":0,\"tekst\":\"Een knop met een heel lange tekst erop\"}") + "}"), "s")); return ""; } catch (WebtaakSpel.Mis e) { return e.reden + " " + s.stap; }
        }
    }

    public static void main(String[] args) throws Exception {
        String open = "{\"doe\":\"open\",\"adres\":\"https://x.nl/\"},", klik = "{\"doe\":\"klik\",\"wat\":DOEL}";
        Nep p = new Nep();
        is("", p.speel("[" + open + klik + ",{\"doe\":\"vul\",\"wat\":DOEL,\"dag\":\"vorige-begin\",\"vorm\":\"jjjj-mm-dd\"},{\"doe\":\"kies\",\"wat\":DOEL,\"tekst\":\"Gas\"},{\"doe\":\"wacht\",\"tekst\":\"Klaar\"},{\"doe\":\"lees\",\"wat\":DOEL,\"naam\":\"Verbruik\"}]"));
        is("[ga https://x.nl/, zoek,\"deze\"), klik), zoek,\"deze\"), vul,\"2026-11-01\",false), zoek,\"deze\"), kies,\"Gas\"), staatEr(\"Klaar\"), zoek,\"deze\"), lees)]", p.log);
        is("{Verbruik=111 kWh}", p.gelezen);

        // Iets versturen: nooit zonder ja, ook als alleen de knop van nu dat zegt.
        p.antwoord.put("zoek", "{\"n\":1,\"tekst\":\"Bestellen\",\"vraag\":true}");
        is("akkoord 2", p.speel("[" + open + klik + "]"));
        if (p.log.toString().contains("klik")) throw new AssertionError("er is toch getikt: " + p.log);
        p.zegt = false;
        is("nee 2", p.speel("[" + open + klik + "]"));
        p.zegt = true;
        is("", p.speel("[" + open + klik + "]"));
        is("[ga https://x.nl/, zoek,\"deze\"), vraag Bestellen, klik+ja)]", p.log);
        p.antwoord.clear();
        p.zegt = null;
        p.antwoord.put("enterVraagt", "{\"vraag\":true,\"tekst\":\"Versturen\"}");
        is("akkoord 2", p.speel("[" + open + "{\"doe\":\"vul\",\"wat\":DOEL,\"tekst\":\"x\",\"enter\":true}]"));
        is("", p.speel("[" + open + "{\"doe\":\"vul\",\"wat\":DOEL,\"tekst\":\"x\"}]"));

        // Iets is anders dan bij het voordoen.
        p.antwoord.put("zoek", "{\"n\":0,\"waarom\":\"geen\"}");
        is("knop 2", p.speel("[" + open + klik + "]"));
        // Wat er dan wel staat, gaat mee naar je cloud: daar wijst iemand aan wat het nu is.
        List<Object> stap = Json.listAt(Json.parse("{\"s\":[{\"doe\":\"open\"},{\"doe\":\"download\",\"welke\":\"alle\",\"wat\":{\"rol\":\"link\"}}]}"), "s");
        p.antwoord.put("kandidaten", "{\"lijst\":[{\"tekst\":\"Nota's\"}]}");
        p.log.clear();
        is("[{tekst=Nota's}]", p.s.kandidaten(stap, "knop"));
        is("[kandidaten({\"rol\":\"link\"},\"alle\")]", p.log);
        is("[]", p.s.kandidaten(stap, "website"));
        is("[]", p.s.kandidaten(List.of(), "knop"));
        is("veld 2", p.speel("[" + open + "{\"doe\":\"vul\",\"wat\":DOEL,\"tekst\":\"x\"}]"));
        p.antwoord.put("zoek", "{\"n\":0,\"waarom\":\"twijfel\"}");
        is("twijfel 2", p.speel("[" + open + klik + "]"));
        is("knop 1", p.speel("[{\"doe\":\"iets-nieuws\"}]"));
        p.stand = "{\"klaar\":true,\"aanmelden\":true}";
        is("inloggen 1", p.speel("[" + open + klik + "]"));
        p.stand = "{\"klaar\":true,\"mens\":true}";
        is("mens 1", p.speel("[" + open + klik + "]"));
        p.stand = "{\"klaar\":true}";

        // Bestanden: alles uit de lijst, of zeggen dat het niet lukte.
        p.antwoord.put("zoek", "{\"n\":3,\"tekst\":\"bestand\"}");
        String haal = "{\"doe\":\"download\",\"wat\":DOEL,\"welke\":\"alle\"}";
        is("", p.speel("[" + open + haal + "]"));
        is(3, p.binnen);
        p.levert = false;
        is("bestand 2", p.speel("[" + open + haal + "]"));
    }
}
