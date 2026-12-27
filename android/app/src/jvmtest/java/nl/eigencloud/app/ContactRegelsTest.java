package nl.eigencloud.app;

import java.util.Map;

import nl.eigencloud.app.ContactRegels.Kaart;
import nl.eigencloud.core.Json;

public final class ContactRegelsTest {
    static void gelijk(Object is, Object moet) { if (!String.valueOf(moet).equals(String.valueOf(is))) throw new AssertionError("moet " + moet + " zijn, is " + is); }

    static Kaart anna() {
        Kaart k = new Kaart(5, "1a2b");
        k.naam = "Anna"; k.nummer(" 0612345678 ", 2); k.nummer("", 1); k.mail("anna@x.test", 2); k.groep("Vrienden"); k.groep("Familie"); k.groep("Familie"); k.groep(null);
        return k;
    }

    public static void main(String[] args) {
        for (String[] s : new String[][]{{null, "telefoon"}, {"", "telefoon"}, {"com.google", "google"}, {"com.android.sim", "sim"}, {"vnd.sec.contact.sim2", "sim"}, {"USIM Account", "sim"}, {"com.simplemobiletools.contacts", "anders"},
                {"vnd.sec.contact.phone", "telefoon"}, {"com.osp.app.signin", "samsung"}, {"com.microsoft.office.outlook.USER_ACCOUNT", "microsoft"}, {"at.bitfire.davdroid.address_book", "anders"}}) gelijk(ContactRegels.soort(s[0]), s[1]);
        gelijk(ContactRegels.kopie("com.whatsapp"), true); gelijk(ContactRegels.kopie("com.google"), false); gelijk(ContactRegels.kopie(null), false);
        gelijk(ContactRegels.vooraf("google"), true); gelijk(ContactRegels.vooraf("sim"), false);
        gelijk(ContactRegels.rekening(null, null), "|"); gelijk(ContactRegels.rekening("com.google", "a@b.c"), "com.google|a@b.c");

        Kaart k = anna();
        Map<String, Object> m = k.voorCloud("r:5", null);
        gelijk(m.get("sleutel"), "s:1a2b"); gelijk(m.get("eerder"), "r:5"); gelijk(m.containsKey("foto"), false); gelijk(new Kaart(5, null).sleutel, "r:5");
        gelijk(Json.stringify(m.get("details")), "{\"emails\":[{\"waarde\":\"anna@x.test\",\"soort\":\"work\"}],\"phones\":[{\"waarde\":\"0612345678\",\"soort\":\"cell\"}],\"adressen\":[],\"verjaardag\":\"\",\"bedrijf\":\"\",\"notitie\":\"\",\"groepen\":[\"Familie\",\"Vrienden\"]}");

        // De vingerafdruk is steeds dezelfde, en verandert bij elke wijziging, ook van alleen de foto.
        gelijk(k.hash(), anna().hash()); gelijk(k.hash().matches("[0-9a-f]{16}"), true);
        Kaart f = anna(); f.fotoMerk = "x"; gelijk(f.hash().equals(k.hash()), false);

        Kaart zonder = new Kaart(1, null); gelijk(zonder.heet(), ""); zonder.nummer("030", 1); gelijk(zonder.heet(), "030"); zonder.mail("x@y.z", 3); gelijk(zonder.heet(), "x@y.z"); zonder.bedrijf = "Bakker"; gelijk(zonder.heet(), "Bakker");

        // Lang genoeg om door de cloud geweigerd te worden: korter, en nooit middenin een teken.
        Kaart lang = new Kaart(1, null); lang.naam = "a".repeat(999) + "\uD83D\uDE00"; gelijk(lang.heet().length(), 999); lang.mail("a".repeat(321), 1); gelijk(lang.emails.size(), 0);
        for (int i = 0; i < 40; i++) { lang.nummer("06" + i, 2); lang.adres("Straat " + i, null, "Utrecht", null, null, null, null, 1); lang.groep("g" + i); }
        gelijk(lang.phones.size() + "/" + lang.adressen.size() + "/" + lang.groepen.size(), "30/10/20");

        Kaart a = new Kaart(1, null); a.adres(null, null, null, null, null, "Nederland", "Dorpsstraat 1\n3511 AA Utrecht", 2); a.adres("", "", "", "", "", "", "", 1);
        gelijk(a.adressen.size(), 1); gelijk(Json.str(a.adressen.get(0), "straat"), "Dorpsstraat 1, 3511 AA Utrecht"); gelijk(Json.str(a.adressen.get(0), "soort"), "work");
        a.verjaardag("--04-12"); a.verjaardag("1985-04-12"); gelijk(a.verjaardag, "--04-12"); a = new Kaart(1, null); a.verjaardag("12 april 1985"); a.verjaardag("1985-04-12T00:00:00.000Z"); gelijk(a.verjaardag, "1985-04-12");
    }
}
