package nl.eigencloud.core;

import java.io.File;
import java.io.FileInputStream;
import java.nio.file.Files;
import java.util.List;
import java.util.Map;

/**
 * Een kluis alleen voor een eigen Dienst: maken, de herstelkopie in de back-upbucket, later toch een cloud erbij; wat je cloud voor de Dienst
 * in de DNS zet, en links naar het beheer. Het opzetten zelf is gedeelde code (test/aanbieder-*.test.ts, test/telefoonkern.test.ts).
 */
public class DienstKluisTest {
    private static ConsoleApi api;

    private static Map<String, Object> call(int status, String method, String path, Object body) {
        ConsoleApi.Reply r = api.handle(method, path, body == null ? "" : Json.stringify(body));
        T.eq(status, r.status, method + " " + path + " → " + status + (r.status != status ? " (" + r.body + ")" : ""));
        return Json.parseObject(r.body);
    }

    public static void main(String[] args) {
        T.main("DienstKluisTest", () -> {
            Catalog cat;
            try (FileInputStream in = new FileInputStream(System.getProperty("catalog.file"))) { cat = Catalog.load(in); }
            String zin = "vier losse woorden hier";
            api = T.kern(new ConsoleApi(new File(Files.createTempDirectory("dienst-kluis").toFile(), "kluis.json"), cat, null));
            T.check(Json.str(call(400, "POST", "/api/setup/aanbieder", Json.obj("passphrase", "kort")), "error").contains("12"), "te korte zin");
            call(200, "POST", "/api/setup/aanbieder", Json.obj("passphrase", zin));
            call(409, "POST", "/api/setup/aanbieder", Json.obj("passphrase", zin));
            Map<String, Object> st = call(200, "GET", "/api/state", null);
            T.eq("[true,true,\"sleutel\",false,null]", Json.stringify(Json.list(st.get("vault"), st.get("unlocked"), st.get("step"), st.get("done"), st.get("domain"))), "state");
            T.eq(true, call(200, "GET", "/api/config", null).get("alleenDienst"), "alleenDienst");
            List<Object> groepen = Json.listAt(call(200, "GET", "/api/key", null), "groups");
            call(200, "POST", "/api/key/confirm", Json.obj("g3", groepen.get(2), "g7", groepen.get(6)));
            call(200, "POST", "/api/aanbieder/bedrijf", Json.obj("name", "ESAPE", "address", "Coolsingel 1\n3011 AD Rotterdam", "kvk", "12345678", "email", "support@esape.nl"));
            T.eq("ESAPE", Json.str(call(200, "GET", "/api/aanbieder", null), "company", "name"), "de gedeelde code schreef in deze kluis");

            // Zodra er een back-upbucket is, staat daar de herstelkopie, en die opent met de herstelsleutel.
            Map<String, Object> bk = Json.obj("name", "b", "type", "s3", "purpose", "backup", "endpoint", T.env("MOTO_URL"), "region", "us-east-1", "bucket", "dienst-kluis", "accessKey", "a", "secretKey", "b");
            S3Store bucket = new S3Store(bk);
            bucket.createBucket(false);
            Json.map(api.vault.config(), "console", "aanbieder").put("backup", bk);
            call(200, "POST", "/api/aanbieder/bedrijf", Json.obj("name", "ESAPE 2", "email", "support@esape.nl"));
            byte[] kopie = null;
            for (int i = 0; i < 100 && kopie == null; i++) { kopie = bucket.getBuffer("admin-config.enc"); if (kopie == null) Thread.sleep(50); }
            T.check(kopie != null, "herstelkopie in de back-upbucket");
            T.eq("ESAPE 2", Json.str(EigenCrypto.openJson(ClusterConfig.keysFor(api.vault.config()).manifest, kopie, "admin-config"), "console", "aanbieder", "company", "name"), "de kopie klopt");

            // Toch een eigen cloud
            call(400, "POST", "/api/setup/cloud", Json.obj("domain", "vanes.nl", "mailbox", "rene", "appPassword", "kort"));
            T.eq("regelen", call(200, "POST", "/api/setup/cloud", Json.obj("domain", "vanes.nl", "mailbox", "rene", "appPassword", "mijn-cloud-wachtwoord", "alertEmail", "rene@elders.example")).get("step"), "volgende stap");
            Map<String, Object> cfg = call(200, "GET", "/api/config", null);
            T.eq("[false,\"vanes.nl\",\"rene@vanes.nl\",\"vanes\"]", Json.stringify(Json.list(cfg.get("alleenDienst"), cfg.get("domain"), cfg.get("mailFrom"), cfg.get("cluster"))), "cloud erbij");
            call(409, "POST", "/api/setup/cloud", Json.obj("domain", "x.nl", "mailbox", "a", "appPassword", "mijn-cloud-wachtwoord"));

            // Cloud met DNS en een eigen koppeling voor de Dienst: de cloud haalt alleen namen buiten die zone weg.
            Map<String, Object> c = Json.obj("domain", "vanes.nl", "console", Json.obj("aanbieder", Json.obj("url", "https://dienst.vanes.nl", "server", Json.obj("ipv4", "192.0.2.1"),
                    "dnsRemove", Json.list("oud"), "adressen", Json.obj("host", "adressen.vanes.nl"))));
            T.eq("[{\"sub\":\"oud\",\"type\":\"A\",\"value\":\"\"},{\"sub\":\"oud\",\"type\":\"AAAA\",\"value\":\"\"},{\"sub\":\"dienst\",\"type\":\"A\",\"value\":\"192.0.2.1\"},{\"sub\":\"dienst\",\"type\":\"AAAA\",\"value\":\"\"},"
                    + "{\"sub\":\"adressen\",\"type\":\"A\",\"value\":\"192.0.2.1\"},{\"sub\":\"adressen\",\"type\":\"AAAA\",\"value\":\"\"}]", Json.stringify(Admin.aanbiederDns(c)), "de cloud publiceert");
            Json.map(c, "console", "aanbieder").put("dns", Json.obj("zone", "vanes.nl"));
            T.eq("[]", Json.stringify(Admin.aanbiederDns(c)), "alles onder de eigen koppeling");
            Json.map(c, "console", "aanbieder").put("dns", Json.obj("zone", "dienst.vanes.nl"));
            T.eq("[{\"sub\":\"oud\",\"type\":\"A\",\"value\":\"\"},{\"sub\":\"oud\",\"type\":\"AAAA\",\"value\":\"\"},{\"sub\":\"adressen\",\"type\":\"A\",\"value\":\"\"},{\"sub\":\"adressen\",\"type\":\"AAAA\",\"value\":\"\"}]",
                    Json.stringify(Admin.aanbiederDns(c)), "alleen namen buiten die zone");

            // Diepe links naar het beheer
            T.eq("klanten", BeheerLink.page("https://dienst.esape.nl/beheer#/klanten"), "met schuine streep");
            T.eq("klanten", BeheerLink.page("https://dienst.esape.nl/beheer#klanten"), "zonder schuine streep");
            T.eq("klant/ord_12", BeheerLink.page("https://x/beheer#/klant/ord_12"), "met een nummer");
            T.eq("klanten?q=vanes", BeheerLink.page("https://x/beheer#/klanten?q=vanes"), "met een zoekvraag");
            T.eq("", BeheerLink.page("https://x/beheer#/onbekend"), "onbekende pagina");
            T.eq("", BeheerLink.page("https://x/beheer#/klanten\"><script>"), "niets vreemds");
            T.eq("", BeheerLink.page("https://x/beheer"), "geen pagina");
            T.eq("https://x/beheer/#/aanbod", BeheerLink.url("https://x", "aanbod"), "adres met pagina");
            T.eq("https://x/beheer/", BeheerLink.url("https://x", ""), "adres zonder pagina");
        });
    }
}
