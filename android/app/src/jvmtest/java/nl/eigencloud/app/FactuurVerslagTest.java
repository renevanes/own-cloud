package nl.eigencloud.app;

import java.util.ArrayList;
import java.util.List;

import nl.eigencloud.core.Json;

/** Het verslag dat iemand kan doorgeven: waar het stopte, en nooit iets van wat er op de pagina stond. */
public final class FactuurVerslagTest {
    static void check(boolean ok, String wat) { if (!ok) throw new AssertionError(wat); }

    public static void main(String[] args) {
        check("mijn.kpn.com/facturen/…/details".equals(FactuurVerslag.plek("https://mijn.kpn.com/facturen/20261201/details?klant=12&naam=Jansen")), FactuurVerslag.plek("https://mijn.kpn.com/facturen/20261201/details?klant=12"));
        check("login.test/…".equals(FactuurVerslag.plek("https://login.test/jan@huis.test")) && "x.test/#/login".equals(FactuurVerslag.plek("https://x.test/#/login")) && FactuurVerslag.plek("about:blank").startsWith("een pagina"), "kenmerken eruit");

        check("x.test/…".equals(FactuurVerslag.plek("https://x.test/#token=abc")) && "x.test/a".equals(FactuurVerslag.plek("https://x.test/a" + "?".repeat(200_000) + "\n")), "ook een vreemd adres");

        FactuurVerslag v = new FactuurVerslag();
        for (int i = 0; i < 100; i++) v.pagina("https://mijn.kpn.com/login?n=" + i, Json.obj("pw", true, "user", true, "fout", "Hallo Jansen", "titel", "Jansen"));
        List<Object> knoppen = new ArrayList<>();
        knoppen.add(Json.obj("tekst", "Factuur Jansen 12"));
        v.lijst("https://mijn.kpn.com/facturen", Json.obj("knoppen", knoppen, "meer", true));
        v.download(false);
        v.gestopt("geen-pdf", "", "https://mijn.kpn.com/facturen", "knop: Download");
        String t = v.tekst("1.0");
        check(t.equals("Facturen ophalen, app 1.0\npagina mijn.kpn.com/login, wachtwoord, gebruikersnaam\nlijst op mijn.kpn.com/facturen: 1 knoppen, meer tonen\ner kwam iets dat geen pdf is\ngestopt (geen-pdf) op mijn.kpn.com/facturen\nknop: Download"), t);
        check(!t.contains("Jansen"), "geen namen");
    }
}
