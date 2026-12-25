package nl.eigencloud.app;

import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.atomic.AtomicInteger;

import nl.eigencloud.core.Json;

/**
 * Door de lijst met facturen op een website lopen: wachten tot hij geladen is, uitklappen, de volgende pagina, en teruggaan naar waar
 * je was. Zonder WebView, zodat het te testen is (FactuurLijstTest). Overgenomen uit René Tools.
 */
final class FactuurLijst {
    enum Stap { WACHT, DOWNLOAD, MEER, VOLGENDE, KLAAR, FOUT }

    static final long TIMEOUT = 30_000, STABIEL = 1000;
    final int max;
    /** Knoppen die een vorige keer al een factuur gaven. Was de lijst toen helemaal bekeken, dan stoppen we bij een pagina zonder iets nieuws. */
    private final Set<String> gehad;
    private final boolean eerderVolledig;
    private boolean ietsNieuws;
    final List<String> pad = new ArrayList<>();
    private final List<String> acties = new ArrayList<>();
    List<Object> knoppen = new ArrayList<>();
    int index, aantal;
    volatile int downloadToken;
    private final AtomicInteger afgerond = new AtomicInteger();
    String kenmerk = "", fout = "";
    private String kandidaat = "", vanaf = "", actie = "";
    private long sinds, gelijkSinds;
    private boolean onderweg, verwerkt;
    boolean herstellen, volledig;

    FactuurLijst(int max, Set<String> gehad, boolean eerderVolledig, long nu) {
        this.max = max;
        this.gehad = new HashSet<>(gehad);
        this.eerderVolledig = eerderVolledig;
        wacht(nu);
    }

    void wacht(long nu) { sinds = nu; kandidaat = ""; gelijkSinds = nu; }

    void paginaKlaar(long nu) { verwerkt = true; wacht(nu); }

    void herstel(long nu) { herstellen = true; onderweg = false; wacht(nu); }

    void geklikt(Stap stap, String bron, long nu) {
        actie = stap == Stap.MEER ? "meer" : "volgende";
        vanaf = bron;
        onderweg = true;
        wacht(nu);
    }

    private Stap mis(String reden) { fout = reden; return Stap.FOUT; }

    static String sleutel(Object knop) { String s = Json.str(knop, "sleutel"); return s == null ? "" : s; }

    private static boolean waar(Map<String, Object> s, String naam) { return Json.truthy(s.get(naam)); }

    /** Wat er nu moet gebeuren, na een momentopname van de pagina (__fr.lijst). */
    Stap bekijk(Map<String, Object> s, long nu) {
        List<Object> l = Json.asList(s.get("knoppen"));
        String k = Json.str(s, "kenmerk");
        if (l == null || l.isEmpty() || k == null || k.isEmpty() || waar(s, "bezig") || (onderweg && k.equals(vanaf))) {
            kandidaat = "";
            return nu - sinds >= TIMEOUT ? mis("laden") : Stap.WACHT;
        }
        if (!k.equals(kandidaat)) { kandidaat = k; gelijkSinds = nu; }
        if (nu - gelijkSinds < STABIEL) return nu - sinds >= TIMEOUT ? mis("laden") : Stap.WACHT;
        onderweg = false;
        if (herstellen) {
            if (k.equals(kenmerk)) { knoppen = l; herstellen = false; return Stap.DOWNLOAD; }
            int p = pad.indexOf(k);
            if (p < 0 || p + 1 >= pad.size()) return mis("herstel");
            return "meer".equals(acties.get(p + 1)) ? Stap.MEER : Stap.VOLGENDE;
        }
        if (verwerkt) {
            if (!kenmerk.equals(k)) return mis("gewijzigd");
            boolean verder = waar(s, "meer") || waar(s, "volgende");
            if (verder && (ietsNieuws || !eerderVolledig)) {
                if (aantal >= max) return mis("limiet");
                if (pad.size() >= 100) return mis("herhalen");
                return waar(s, "meer") ? Stap.MEER : Stap.VOLGENDE;
            }
            volledig = true;
            return Stap.KLAAR;
        }
        if (pad.contains(k)) return mis("herhalen");
        // Toon meer voegt meestal achteraan toe; de eerste regels zijn dan al gedaan.
        int begin = 0;
        if ("meer".equals(actie) && l.size() > knoppen.size()) {
            while (begin < knoppen.size() && sleutel(knoppen.get(begin)).equals(sleutel(l.get(begin)))) begin++;
            if (begin != knoppen.size()) begin = 0;
        }
        knoppen = l;
        index = begin;
        kenmerk = k;
        ietsNieuws = false;
        for (int i = begin; i < l.size(); i++) if (!gehad.contains(sleutel(l.get(i)))) ietsNieuws = true;
        pad.add(k);
        acties.add(actie);
        actie = "";
        return Stap.DOWNLOAD;
    }

    /** Knoppen overslaan die een vorige keer al een factuur gaven. */
    void slaBekendeOver() { while (index < knoppen.size() && gehad.contains(sleutel(knoppen.get(index)))) index++; }

    /** Voor elke echte poging, ook als er geen pdf komt. */
    boolean beginKnop() {
        if (aantal >= max) { fout = "limiet"; return false; }
        aantal++;
        downloadToken++;
        return true;
    }

    /** Alleen het antwoord op de laatste knop rondt die knop af. */
    void resultaat(int token) { if (token > 0 && token == downloadToken) afgerond.set(token); }

    boolean ontvangen() { return downloadToken > 0 && afgerond.get() == downloadToken; }

    void volgendeLijst() { verwerkt = false; }
}
