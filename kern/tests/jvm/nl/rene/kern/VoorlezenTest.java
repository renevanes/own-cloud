package nl.rene.kern;

import java.util.List;

/** Voorlezen (kern): alleen stemmen die zonder internet werken (tenzij de app anders kiest), ingebouwd eerst; zinnen. */
public class VoorlezenTest {
    static int fails = 0;
    static void check(boolean ok, String msg) { System.out.println((ok ? "✓ " : "✗ ") + msg); if (!ok) fails++; }
    static int sc(String lang, String want, boolean net, boolean netF, boolean niet, boolean emb, int q, int l) { return Voorlezen.score(lang, want, net, netF, niet, emb, q, l, true); }
    public static void main(String[] args) {
        check(sc("nl", "nl", true, false, false, true, 400, 100) == -1, "stem die internet nodig heeft: nooit");
        check(sc("nl", "nl", false, true, false, true, 400, 100) == -1, "netwerksynthese: nooit");
        check(sc("nl", "nl", false, false, true, true, 400, 100) == -1, "nog te downloaden stem: nooit");
        check(sc("en", "nl", false, false, false, true, 400, 100) == -1 && sc(null, "nl", false, false, false, true, 400, 100) == -1, "alleen de gevraagde taal");
        int embedded = sc("nl", "nl", false, false, false, true, 100, 400), other = sc("nl", "nl", false, false, false, false, 500, 0);
        check(embedded > other && other >= 0, "ingebouwde stem gaat voor, ook boven een betere andere");
        check(sc("nl", "nl", false, false, false, true, 400, 100) > sc("nl", "nl", false, false, false, true, 300, 100), "daarna kwaliteit");
        check(sc("NL", "nl", false, false, false, false, 300, 300) >= 0, "taalcode zonder hoofdlettergevoeligheid");
        // Een app die internetstemmen toestaat: mag, maar een stem op de telefoon gaat altijd voor
        int netStem = Voorlezen.score("nl", "nl", true, false, false, false, 500, 0, false), lokaal = Voorlezen.score("nl", "nl", false, false, false, false, 100, 400, false);
        check(netStem >= 0 && lokaal > netStem, "internetstem alleen als de app het toestaat, en dan na een stem op de telefoon");
        check(Voorlezen.score("nl", "nl", false, false, true, true, 500, 0, false) == -1, "ook dan nooit een stem die nog gedownload moet worden");
        // Opties begrensd
        Voorlezen.Opties o = new Voorlezen.Opties(null, 9f, null, true, 0);
        check("nl".equals(o.taal) && o.snelheid == 2f && "".equals(o.stem), "opties: taal standaard nl, snelheid hooguit 2");
        check(new Voorlezen.Opties("en", 0.1f, "x", true, 0).snelheid == 0.5f && new Voorlezen.Opties("en", Float.NaN, "", true, 0).snelheid == 1f, "snelheid minstens 0,5; ongeldig = 1");
        // id#stuk#zin
        int[] d = Voorlezen.deel("a#b#3#1", "a#b");
        check(d != null && d[0] == 3 && d[1] == 1, "deel: id met # erin");
        check(Voorlezen.deel("x#3#1", "y") == null && Voorlezen.deel("y#3", "y") == null && Voorlezen.deel("y#a#1", "y") == null && Voorlezen.deel(null, "y") == null, "deel: andere beurt of onzin = null");
        // Zinnen
        List<String> p = Zinnen.stukken("Een. Twee. Drie.", 10);
        check(p.size() == 2 && p.get(0).equals("Een. Twee.") && p.get(1).equals("Drie."), "zinnen samengevoegd tot max: " + p);
        StringBuilder lang = new StringBuilder(); for (int i = 0; i < 300; i++) lang.append("Zin nummer ").append(i).append(". ");
        boolean klein = true; for (String s : Zinnen.stukken(lang.toString(), 500)) if (s.length() > 500) klein = false;
        check(klein && Zinnen.stukken("", 500).isEmpty() && Zinnen.stukken(null, 500).isEmpty(), "lange tekst in stukken; lege tekst geen stukken");
        List<int[]> z = Zinnen.plekken("Kost 3.5 euro. Zie www.x.nl!\nKlaar", 0, 220);
        check(z.size() == 3, "3.5 en www.x.nl blijven heel, regeleinde knipt: " + z.size());
        if (fails > 0) { System.out.println(fails + " mislukt"); System.exit(1); }
    }
}
