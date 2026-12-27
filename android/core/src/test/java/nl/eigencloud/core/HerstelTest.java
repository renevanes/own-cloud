package nl.eigencloud.core;

import java.io.File;
import java.io.FileInputStream;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.util.List;
import java.util.Map;

/**
 * Everything is gone (server and old phone); a new phone brings the cloud back with only the recovery sheet's key and the key of one
 * storage provider. The cloud, its storage (moto) and the new server are real; only the hosting provider's API is imitated
 * (scripts/android-herstel.ts, which also compares every row and file afterwards).
 */
public class HerstelTest {
    private static ConsoleApi api;

    private static Map<String, Object> call(int status, String method, String path, Object body) {
        ConsoleApi.Reply r = api.handle(method, path, body == null ? "" : Json.stringify(body));
        T.eq(status, r.status, method + " " + path + " → " + status + (r.status != status ? " (" + r.body + ")" : ""));
        return Json.asMap(Json.parse(r.body));
    }

    public static void main(String[] args) {
        T.main("HerstelTest", () -> {
            Map<String, Object> info = Json.parseObject(new String(Files.readAllBytes(new File(T.env("HERSTEL_INFO")).toPath()), StandardCharsets.UTF_8));
            Catalog cat;
            try (FileInputStream in = new FileInputStream(System.getProperty("catalog.file"))) { cat = Catalog.load(in); }
            File vault = new File(Files.createTempDirectory("nieuwe-telefoon").toFile(), "beheer/kluis.json");
            api = T.kern(new ConsoleApi(vault, cat, url -> { }));
            Endpoints.HETZNER = Json.str(info, "hetzner");

            T.eq(false, call(200, "GET", "/api/state", null).get("vault"), "a new phone knows nothing");
            // Typed from paper: capitals, spaces, dashes; and the name of the bucket is not known.
            Map<String, Object> store = Json.obj("name", "opslag", "type", "s3", "purpose", "replica", "country", "NL", "endpoint", info.get("endpoint"), "region", "us-east-1", "accessKey", "HERSTELSLEUTEL", "secretKey", "geheim");
            String key = Json.str(info, "masterKey"), typed = key.toUpperCase().replaceAll("(.{8})", "$1 - ");
            String wrong = (key.charAt(0) == 'a' ? "b" : "a") + key.substring(1);
            T.check(Json.str(call(400, "POST", "/api/setup/recover", Json.obj("masterKey", wrong, "passphrase", "", "useKey", true, "store", store)), "error").contains("past niet"), "one wrong character: clear message");
            call(200, "POST", "/api/setup/recover", Json.obj("masterKey", typed, "passphrase", "", "useKey", true, "store", store));
            T.eq("test.nl", call(200, "GET", "/api/state", null).get("domain"), "domain is back");
            call(200, "POST", "/api/wake", null);
            long end = System.currentTimeMillis() + 120_000;
            while (!Json.truthy(Json.path(call(200, "GET", "/api/status", null), "live", "leader")) && System.currentTimeMillis() < end) Thread.sleep(1000);

            Map<String, Object> c = Json.parseObject(Http.request("GET", Json.str(info, "controle"), null, null, 180_000).text());
            List<Object> errors = Json.listAt(c, "fouten");
            T.eq("[]", errors.toString(), "everything is back");
            T.check(Json.num(c, "regels").intValue() > 80 && Json.num(c, "bestanden").intValue() > 40, "enough to compare: " + c);
        });
    }
}
