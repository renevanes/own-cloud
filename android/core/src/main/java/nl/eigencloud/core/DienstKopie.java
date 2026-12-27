package nl.eigencloud.core;

import java.io.IOException;
import java.util.Map;

/** De herstelkopie van een kluis die alleen voor een Dienst is (saveDienstCopy in src/console/aanbieder.ts). */
final class DienstKopie {
    private DienstKopie() {}

    private static volatile String laatste = "";

    /**
     * Zonder eigen cloud is er geen opslag voor de herstelkopie: hij gaat, dicht met de hoofdsleutel zoals bij een cloud, als admin-config.enc
     * in de back-upbucket van de Dienst. Alleen als er iets veranderde.
     */
    static void bewaar(Map<String, Object> c) throws IOException {
        if (!Json.truthy(Json.path(c, "console", "alleenDienst")) || !Json.truthy(c.get("masterKey"))) return;
        Map<String, Object> bk = Json.map(c, "console", "aanbieder", "backup");
        if (bk == null || !Json.truthy(bk.get("bucket")) || !Json.truthy(bk.get("accessKey")) || !Json.truthy(bk.get("secretKey"))) return;
        Map<String, Object> vast = Json.copy(c);
        Json.map(vast, "console", "aanbieder").remove("lastHealth");
        String h = Bytes.sha256Hex(Bytes.utf8(Json.stringify(vast)));
        if (h.equals(laatste)) return;
        new S3Store(Json.obj("name", "dienst-backup", "type", "s3", "purpose", "backup", "endpoint", bk.get("endpoint"), "region", bk.get("region"),
                "bucket", bk.get("bucket"), "accessKey", bk.get("accessKey"), "secretKey", bk.get("secretKey")))
                .put("admin-config.enc", EigenCrypto.sealJson(ClusterConfig.keysFor(c).manifest, c, "admin-config"));
        laatste = h;
    }
}
