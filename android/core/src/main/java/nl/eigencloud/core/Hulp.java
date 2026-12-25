package nl.eigencloud.core;

import java.io.IOException;
import java.time.LocalDate;
import java.time.ZoneOffset;
import java.util.Map;

/**
 * Alleen hulp van een aanbieder, bij een cloud die je zelf regelt (src/console/hulp.ts). Servers, opslag en adres blijven op jouw naam;
 * de aanbieder krijgt geen sleutel. {@code dienst.hulp} is de code waarmee je cloud meldt of de techniek goed werkt.
 */
public final class Hulp {
    private Hulp() { }

    public static final String ALLEEN_HULP = "alleen-hulp";

    public static boolean heeftHulp(Map<String, Object> c) {
        return ALLEEN_HULP.equals(Json.path(c, "console", "dienst", "bundle")) && Json.truthy(Json.path(c, "console", "dienst", "orderId"));
    }

    public static Map<String, Object> bestellen(String base, Map<String, Object> c, Map<String, Object> b) throws IOException {
        Map<String, Object> d = Json.map(c, "console", "dienst");
        if (!Json.truthy(Json.path(c, "console", "done"))) throw new IllegalArgumentException("Maak eerst je cloud");
        if (d == null || !Json.truthy(d.get("token"))) throw new IllegalArgumentException("Log eerst in bij je aanbieder");
        if (Json.truthy(d.get("orderId")) && !heeftHulp(c)) throw new IllegalArgumentException("Je hebt al een abonnement bij een aanbieder");
        if (Json.truthy(d.get("hulp"))) throw new IllegalArgumentException("Je hebt al hulp van een aanbieder");
        if (b == null || !Json.truthy(b.get("acceptTerms"))) throw new IllegalArgumentException("Ga akkoord met de voorwaarden om verder te gaan");
        Object r = Extras.dienstCall(base, "POST", "/v1/orders/alleen-hulp", Json.obj("domain", c.get("domain"), "acceptTerms", true), Json.str(d, "token"));
        d.put("orderId", Json.str(r, "orderId"));
        d.put("bundle", ALLEEN_HULP);
        d.put("applied", false);
        return Json.obj("ok", true, "orderId", Json.str(r, "orderId"), "checkoutUrl", Json.str(r, "checkoutUrl"));
    }

    /** Hoe staat het ervoor? Is er betaald, dan koppelen we je cloud. Is het voorbij, dan vergeten we het abonnement. */
    public static Map<String, Object> stand(String base, Map<String, Object> c) throws IOException {
        Map<String, Object> d = Json.map(c, "console", "dienst");
        if (!heeftHulp(c) || !Json.truthy(d.get("token"))) return Json.obj("status", "geen", "gewijzigd", false);
        String token = Json.str(d, "token"), pad = "/v1/orders/" + Json.str(d, "orderId");
        Object st = Extras.dienstCall(base, "GET", pad, null, token);
        String status = Json.str(st, "status"), tot = Json.str(st, "endsAt");
        if ("cancelled".equals(status) && (tot == null || tot.isEmpty() || tot.compareTo(LocalDate.now(ZoneOffset.UTC).toString()) <= 0)) {
            d.remove("orderId");
            d.remove("bundle");
            d.remove("hulp");
            return Json.obj("status", "geen", "gewijzigd", true);
        }
        if ("ready".equals(status) && !Json.truthy(d.get("hulp"))) {
            d.put("hulp", Json.str(Extras.dienstCall(base, "GET", pad + "/koppeling", null, token), "token"));
            return Json.obj("status", "ready", "gewijzigd", true);
        }
        return Json.obj("status", status, "gewijzigd", false);
    }
}
