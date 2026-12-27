package nl.eigencloud.app;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;

import nl.eigencloud.core.Bytes;
import nl.eigencloud.core.Json;

/**
 * Hoe een contact van de telefoon naar de cloud gaat (zonder Android-klassen, zodat het los te testen is). Het lezen zelf doet
 * {@link TelefoonContacten}. De lengtes zijn die van de cloud (src/dav.ts): iets te langs zou de hele stapel laten weigeren.
 */
final class ContactRegels {
    private ContactRegels() {}

    /** Apps die van je contacten een kopie bijhouden om te laten zien wie hen ook gebruikt. Daar staat niets in dat je niet al hebt. */
    private static final Set<String> KOPIE = new HashSet<>(Arrays.asList("com.whatsapp", "com.whatsapp.w4b", "org.telegram.messenger", "org.telegram.messenger.web",
            "org.thunderdog.challegram", "org.thoughtcrime.securesms", "com.viber.voip", "com.viber.voip.account", "com.facebook.messenger", "com.facebook.auth.login", "com.skype.raider",
            "com.skype.contacts.sync", "com.google.android.apps.tachyon", "com.linkedin.android", "com.twitter.android.auth.login", "ch.threema.app", "com.imo.android.imoim", "com.wire", "im.vector.app"));

    static String rekening(String type, String naam) { return (type == null ? "" : type) + "|" + (naam == null ? "" : naam); }

    static boolean kopie(String type) { return type != null && KOPIE.contains(type); }

    /** Wat voor account het is; het scherm maakt er een naam van (web/features/telefooncontacten.js). */
    static String soort(String type) {
        if (type == null || type.isEmpty()) return "telefoon";
        String t = type.toLowerCase(java.util.Locale.ROOT);
        if (t.equals("com.google")) return "google";
        if (t.matches("(?:.*[^a-z])?u?sim(?:[^a-z].*)?")) return "sim"; // com.android.sim, vnd.sec.contact.sim2, USIM Account
        if (t.equals("vnd.sec.contact.phone") || t.contains("localphone") || t.contains("local.phone") || t.equals("com.android.contacts") || t.contains("phone storage") || t.contains(".phone.account") || t.equals("com.oppo.contacts.device")) return "telefoon";
        if (t.contains("samsung") || t.equals("com.osp.app.signin")) return "samsung";
        if (t.contains("microsoft") || t.contains("outlook") || t.contains("exchange") || t.equals("com.google.android.gm.exchange")) return "microsoft";
        return "anders";
    }

    /** Staat dit account al aangevinkt als je voor het eerst kiest? */
    static boolean vooraf(String soort) { return !soort.equals("sim") && !soort.equals("anders"); }

    /** Thuis, werk of mobiel, uit het nummer dat Android ervoor gebruikt. */
    static String soortNummer(int type) { return type == 1 ? "home" : type == 2 || type == 17 ? "cell" : type == 3 || type == 10 ? "work" : ""; }

    static String soortAdres(int type) { return type == 1 ? "home" : type == 2 ? "work" : ""; }

    private static String kort(String s, int max) {
        String t = s == null ? "" : s.trim();
        if (t.length() <= max) return t;
        return t.substring(0, Character.isHighSurrogate(t.charAt(max - 1)) ? max - 1 : max);
    }

    /** Eén contact, zoals het uit de losse rijen van de telefoon bij elkaar komt. */
    static final class Kaart {
        final long rij;
        final String sleutel;
        String naam = "", bedrijf = "", notitie = "", verjaardag = "", fotoMerk = "";
        final List<Object> emails = new ArrayList<>(), phones = new ArrayList<>(), adressen = new ArrayList<>(), groepen = new ArrayList<>();

        /** @param bron het vaste nummer dat het account zelf geeft; zonder account (of nog niet verstuurd) telt het nummer op deze telefoon. */
        Kaart(long rij, String bron) {
            this.rij = rij;
            this.sleutel = bron == null || bron.isEmpty() || bron.length() > 290 ? "r:" + rij : "s:" + bron;
        }

        void mail(String waarde, int type) { waarde(emails, waarde, soortAdres(type), 320); }

        void nummer(String waarde, int type) { waarde(phones, waarde, soortNummer(type), 100); }

        private static void waarde(List<Object> bij, String waarde, String soort, int max) {
            String w = waarde == null ? "" : waarde.trim();
            if (!w.isEmpty() && w.length() <= max && bij.size() < 30) bij.add(Json.obj("waarde", w, "soort", soort));
        }

        void adres(String straat, String postbus, String plaats, String regio, String postcode, String land, String geheel, int type) {
            boolean los = !kort(straat, 1).isEmpty() || !kort(postbus, 1).isEmpty() || !kort(plaats, 1).isEmpty() || !kort(postcode, 1).isEmpty();
            // Sommige accounts geven alleen het adres in één stuk.
            String s = los ? kort(straat, 300) : kort(geheel == null ? null : geheel.replaceAll("\\s*\\n\\s*", ", "), 300);
            if ((los || !s.isEmpty()) && adressen.size() < 10) adressen.add(Json.obj("straat", s, "postbus", kort(postbus, 300), "plaats", kort(plaats, 300), "regio", kort(regio, 300),
                    "postcode", kort(postcode, 300), "land", kort(land, 300), "soort", soortAdres(type)));
        }

        /** Een datum zoals Android hem geeft: 1985-04-12, --04-12 of 19850412, soms met een tijd erachter. Alles wat anders is, slaat de cloud over. */
        void verjaardag(String datum) {
            String d = datum == null ? "" : datum.trim().replaceFirst("[T ].*$", "");
            if (verjaardag.isEmpty() && d.matches("(\\d{4}-?|--)\\d{2}-?\\d{2}")) verjaardag = d;
        }

        void groep(String naam) {
            String g = kort(naam, 60);
            if (!g.isEmpty() && !groepen.contains(g) && groepen.size() < 20) groepen.add(g);
        }

        /** Zonder naam heet een contact naar zijn bedrijf, mailadres of nummer. Leeg: er staat niets in, dan slaan we het over. */
        String heet() {
            String n = kort(naam, 1000);
            if (n.isEmpty()) n = kort(bedrijf, 500);
            if (n.isEmpty() && !emails.isEmpty()) n = Json.str(emails.get(0), "waarde");
            if (n.isEmpty() && !phones.isEmpty()) n = Json.str(phones.get(0), "waarde");
            return n;
        }

        private Map<String, Object> details() {
            List<Object> g = new ArrayList<>(groepen);
            g.sort((a, b) -> String.valueOf(a).compareTo(String.valueOf(b)));
            return Json.obj("emails", emails, "phones", phones, "adressen", adressen, "verjaardag", verjaardag, "bedrijf", kort(bedrijf, 500), "notitie", kort(notitie, 20_000), "groepen", g);
        }

        /** Verandert als er iets aan het contact verandert, ook alleen de foto. */
        String hash() { return Bytes.sha256Hex(Bytes.utf8(Json.stringify(Json.list(heet(), details(), fotoMerk)))).substring(0, 16); }

        Map<String, Object> voorCloud(String eerder, String foto) {
            Map<String, Object> m = Json.obj("sleutel", sleutel, "hash", hash(), "naam", heet(), "details", details());
            if (eerder != null) m.put("eerder", eerder);
            if (foto != null) m.put("foto", foto);
            return m;
        }
    }
}
