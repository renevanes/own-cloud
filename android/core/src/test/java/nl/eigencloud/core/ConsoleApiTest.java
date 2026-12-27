package nl.eigencloud.core;

import java.io.File;
import java.nio.file.Files;
import java.util.List;
import java.util.Map;

/**
 * Het deel van de beheerconsole dat alleen op de telefoon zit: de kluis maken, openen, op slot, wissen en bijwerken met wat de gedeelde code verandert,
 * en wie wat mag vragen. Wat de console verder doet staat in de tests van de gedeelde code (test/console*.test.ts, test/telefoon*.test.ts).
 */
public class ConsoleApiTest {
    private static final String ZIN = "vier losse woorden hier";
    private static ConsoleApi api;

    private static Map<String, Object> call(int status, String method, String path, Object body) {
        ConsoleApi.Reply r = api.handle(method, path, body == null ? "" : Json.stringify(body));
        T.eq(status, r.status, method + " " + path + " → " + status + (r.status != status ? " (" + r.body + ")" : ""));
        Object j = Json.parse(r.body);
        return j instanceof Map ? Json.asMap(j) : Json.obj("_", j);
    }

    private static String fout(int status, String method, String path, Object body) { return String.valueOf(call(status, method, path, body).get("error")); }

    public static void main(String[] args) {
        T.main("ConsoleApiTest", () -> {
            // Wat de gedeelde code verandert komt in de kluis; wat intussen door iets anders veranderde blijft staan.
            Map<String, Object> was = Json.parseObject("{\"a\":{\"x\":1,\"weg\":2},\"b\":[1],\"c\":3}"), echt = Json.copy(was);
            Json.map(echt, "a").put("intussen", true);
            echt.put("c", 4L);
            Verschil.neemOver(echt, was, Json.parseObject("{\"a\":{\"x\":5},\"b\":[1,2],\"c\":3,\"d\":{\"e\":null}}"));
            T.eq("{\"a\":{\"x\":5,\"intussen\":true},\"b\":[1,2],\"c\":4,\"d\":{\"e\":null}}", Json.stringify(echt), "Verschil");

            File bestand = new File(Files.createTempDirectory("console-api").toFile(), "beheer/kluis.json");
            api = new ConsoleApi(bestand, T.kern());

            // ── Nog geen kluis ──
            Map<String, Object> st = call(200, "GET", "/api/state", null);
            T.eq("[false,false,true]", Json.stringify(Json.list(st.get("vault"), st.get("unlocked"), st.get("phone"))), "nieuwe telefoon");
            T.check(!Json.listAt(st, "offers", "servers").isEmpty(), "aanbieders in de lijst");
            T.eq("De kluis is op slot", fout(401, "GET", "/api/config", null), "zonder kluis geen gegevens");
            T.eq(401, api.handle("GET", "/api/bestaat-niet", "").status, "op slot verraadt hij ook niet wat er bestaat");

            // ── Maken ──
            Map<String, Object> nieuw = Json.obj("domain", "https://Vanes.test/", "mailbox", "rene", "appPassword", "mijn-cloud-wachtwoord", "alertEmail", "rene@elders.example", "passphrase", "kort");
            T.check(fout(400, "POST", "/api/setup/create", nieuw).contains("12 tekens"), "te korte wachtwoordzin");
            T.check(!bestand.exists(), "na een fout is er geen kluis");
            nieuw.put("passphrase", ZIN);
            call(200, "POST", "/api/setup/create", nieuw);
            String ruw = new String(Files.readAllBytes(bestand.toPath()), "UTF-8");
            T.check(!ruw.contains("vanes") && !ruw.contains("rene@"), "het bestand is versleuteld");
            call(409, "POST", "/api/setup/create", nieuw);
            st = call(200, "GET", "/api/state", null);
            T.eq("[true,true,false,\"vanes.test\",\"sleutel\"]", Json.stringify(Json.list(st.get("vault"), st.get("unlocked"), st.get("keyLock"), st.get("domain"), st.get("step"))), "kluis open");
            T.eq("Onbekend: GET /api/bestaat-niet", fout(404, "GET", "/api/bestaat-niet", null), "onbekende vraag");

            // ── Bewaren ──
            call(200, "POST", "/api/setup/domain", Json.obj("domain", "vanes.test", "domainMode", "own", "mailbox", "Post"));
            T.eq("post@vanes.test", call(200, "GET", "/api/config", null).get("mailFrom"), "een wijziging staat in de kluis");
            String id = Json.str(call(200, "POST", "/api/wachtwoorden", Json.obj("naam", "UpCloud", "gebruiker", "rene@elders.example", "wachtwoord", "Ab3de-fGh4j-kMn5p-qRs6t")), "id");
            T.eq("Ab3de-fGh4j-kMn5p-qRs6t", call(200, "POST", "/api/wachtwoorden/toon", Json.obj("id", id)).get("wachtwoord"), "bewaard wachtwoord");

            // De app logt zelf in met het bewaarde wachtwoord en houdt het bij na een wijziging in de cloud.
            T.eq(null, api.cloudLogin("https://cloud.vanes.test"), "zelf gekozen wachtwoord: niet bewaard");
            T.eq(false, api.updateCloudLogin("https://cloud.elders.test", "nieuw-wachtwoord-123"), "een andere cloud");
            T.eq(true, api.updateCloudLogin("https://cloud.vanes.test", "nieuw-wachtwoord-123"), "bijgewerkt");
            T.eq(true, api.updateCloudLogin("https://cloud.vanes.test", "nieuw-wachtwoord-456"), "nog eens");
            T.eq("nieuw-wachtwoord-456", api.cloudLogin("https://cloud.vanes.test"), "staat in de kluis");
            T.eq(null, api.cloudLogin("https://cloud.elders.test"), "niet voor een andere cloud");
            T.eq(2, Json.listAt(call(200, "GET", "/api/wachtwoorden", null), "items").size(), "bijgewerkt, niet erbij gezet");

            List<Object> groepen = Json.listAt(call(200, "GET", "/api/key", null), "groups");
            String blad = api.recoverySheet();
            for (Object g : groepen) T.check(blad.contains(Json.jsString(g)), "herstelblad heeft groep " + g);

            // ── Op slot, met je vingerafdruk en na een tijdje niets doen ──
            byte[] sleutel = api.vault.exportKey();
            call(200, "POST", "/api/lock", null);
            call(401, "GET", "/api/config", null);
            T.eq("[true,false,null]", Json.stringify(Json.list(call(200, "GET", "/api/state", null).get("vault"), api.vault.isUnlocked(), call(200, "GET", "/api/state", null).get("domain"))), "op slot zonder domein");
            T.throwsWith(null, () -> api.recoverySheet(), "geen herstelblad met een dichte kluis");
            T.eq(null, api.cloudLogin("https://cloud.vanes.test"), "geen wachtwoord uit een dichte kluis");
            T.eq(false, api.updateCloudLogin("https://cloud.vanes.test", "nieuw-wachtwoord-789"), "en er komt niets in");
            call(401, "POST", "/api/unlock", Json.obj("passphrase", "verkeerd wachtwoord"));
            call(200, "POST", "/api/unlock", Json.obj("passphrase", ZIN));
            api.vault.lock();
            api.vault.unlockWithKey(sleutel);
            T.eq("vanes.test", call(200, "GET", "/api/config", null).get("domain"), "open met de sleutel van de vingerafdruk");
            api.idleMs = 1;
            Thread.sleep(20);
            call(401, "GET", "/api/config", null);
            api.idleMs = 15 * 60_000L;

            // ── Wachtwoordzin vergeten ──
            call(400, "POST", "/api/vault/forget", Json.obj());
            T.check(bestand.exists(), "niet zonder bevestigen");
            call(200, "POST", "/api/vault/forget", Json.obj("confirm", true));
            T.check(!bestand.exists(), "gewist");

            // ── Een kluis alleen voor een Dienst, open met de herstelsleutel, en opnieuw beginnen ──
            call(200, "POST", "/api/setup/aanbieder", Json.obj("useKey", true));
            st = call(200, "GET", "/api/state", null);
            T.eq("[true,true,null]", Json.stringify(Json.list(st.get("unlocked"), st.get("keyLock"), st.get("domain"))), "alleen een Dienst");
            groepen = Json.listAt(call(200, "GET", "/api/key", null), "groups");
            call(200, "POST", "/api/lock", null);
            call(200, "POST", "/api/unlock", Json.obj("passphrase", String.join(" ", groepen.toArray(new String[0])).toUpperCase()));
            call(200, "POST", "/api/setup/reset", Json.obj("cleanup", false));
            T.check(!bestand.exists() && Boolean.FALSE.equals(call(200, "GET", "/api/state", null).get("vault")), "opnieuw beginnen wist de kluis");
        });
    }
}
