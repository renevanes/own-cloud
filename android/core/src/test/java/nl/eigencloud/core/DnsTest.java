package nl.eigencloud.core;

import java.io.File;
import java.util.Arrays;
import java.util.List;
import java.util.Map;

/** De DNS-stap in de gedeelde console-code tegen een nep-API, met DNS-over-HTTPS zoals op de telefoon (telefoon/dns.ts). */
public class DnsTest {
    private static ConsoleApi.Kern kern;

    /** POST /api/dns met deze configuratie; de nieuwe configuratie komt terug onder "config". */
    private static Map<String, Object> koppel(Map<String, Object> c, String mode, String token) throws Exception {
        Map<String, Object> nieuwste = Json.obj();
        Map<String, Object> r = kern.vraag(Json.obj("method", "POST", "path", "/api/dns", "body", Json.obj("mode", mode, "token", token), "config", c, "launch", null, "omgeving", Json.obj()), (was, nieuw) -> nieuwste.putAll(nieuw));
        if (Json.num(r, "status").intValue() == 200) r.put("config", nieuwste.isEmpty() ? c : nieuwste);
        return r;
    }

    private static Map<String, Object> config(String domain) { return Json.obj("domain", domain, "dns", Json.list(), "providers", Json.obj(), "stores", Json.list(), "console", Json.obj()); }

    private static void fout(String tekst, Map<String, Object> c, String mode, String token, String wat) throws Exception {
        Map<String, Object> r = koppel(c, mode, token);
        T.eq(400L, r.get("status"), wat);
        T.check(Json.str(r, "body", "error").contains(tekst), wat + ": " + Json.str(r, "body", "error"));
        T.check(r.get("config") == null, wat + ": niets bewaard");
    }

    public static void main(String[] args) {
        T.main("DnsTest", () -> {
            kern = T.kern(new ConsoleApi(new File("bestaat-niet"), null, null)).kern;
            final Map<String, List<String>> dohRecords = new java.util.HashMap<>();
            dohRecords.put("vanes.nl NS", Arrays.asList("NS1.deSEC.io.", "ns2.desec.org"));
            dohRecords.put("other.nl NS", Arrays.asList("hydrogen.ns.hetzner.com."));
            try (FakeApi api = new FakeApi()) {
                Endpoints.DESEC = api.base() + "/desec";
                Endpoints.HETZNER = api.base() + "/hz";
                Endpoints.DOH = new String[] {api.base() + "/kapot", api.base() + "/doh"};
                api.json("^GET /kapot", 500, Json.obj())
                        // DoH (RFC 8484, binair): vanes.nl bij deSEC, other.nl bij Hetzner. De eerste resolver is stuk.
                        .on("^GET /doh\\?dns=", c -> DohFake.reply(c, dohRecords))
                        .json("^GET /desec/domains/vanes\\.nl/$", 404, Json.obj())
                        .json("^POST /desec/domains/$", 201, Json.obj("name", "vanes.nl"))
                        .json("^GET /desec/domains/fout\\.nl/$", 401, Json.obj())
                        .json("^GET /hz/zones\\?name=other\\.nl$", 200, Json.parse("{\"zones\":[{\"authoritative_nameservers\":{\"assigned\":[\"hydrogen.ns.hetzner.com\",\"oxygen.ns.hetzner.com\"]}}]}"))
                        .json("^GET /hz/zones\\?name=leeg\\.nl$", 200, Json.parse("{\"zones\":[]}"));

                Map<String, Object> r = koppel(config("vanes.nl"), "desec", " tok "), c = Json.map(r, "config");
                T.eq("{\"ok\":true,\"ns\":[\"ns1.desec.io\",\"ns2.desec.org\"],\"delegated\":true}", Json.stringify(r.get("body")), "deSEC result");
                T.eq("Token tok", api.find("GET /desec/domains/vanes").headers.get("authorization"), "deSEC auth header");
                T.eq("{\"name\":\"vanes.nl\"}", api.find("POST /desec/domains/").rawBody, "deSEC domain created");
                T.eq("[{\"type\":\"desec\",\"name\":\"desec\",\"token\":\"tok\",\"zone\":\"vanes.nl\"}]", Json.stringify(c.get("dns")), "dns config stored");
                T.eq("desec", Json.str(c, "console", "dnsMode"), "dnsMode");
                T.eq("tok", Json.str(koppel(c, "desec", "••••tok"), "config", "dns", 0, "token"), "masked token reuses stored token");
                fout("deSEC accepteert dit token niet", config("fout.nl"), "desec", "x", "deSEC bad token");
                fout("Vul je API-token in", config("fout.nl"), "hetzner", null, "token required");

                r = koppel(config("other.nl"), "hetzner", "ht");
                T.eq("{\"ok\":true,\"ns\":[\"hydrogen.ns.hetzner.com\",\"oxygen.ns.hetzner.com\"],\"delegated\":false}", Json.stringify(r.get("body")), "Hetzner: not yet delegated");
                T.eq("Bearer ht", api.find("GET /hz/zones").headers.get("authorization"), "Hetzner auth");
                fout("Maak eerst de zone leeg.nl aan", config("leeg.nl"), "hetzner", "t", "Hetzner zone missing");
                fout("Hetzner accepteert dit token niet", config("zzz.nl"), "hetzner", "t", "Hetzner error");

                // Hetzner token reused from the linked servers key; unknown modes refused.
                Map<String, Object> hp = config("other.nl");
                hp.put("providers", Json.obj("hetzner", Json.obj("token", "server-tok")));
                T.eq("[{\"type\":\"hetzner\",\"name\":\"hetzner\",\"token\":\"server-tok\",\"zone\":\"other.nl\"}]", Json.stringify(Json.path(koppel(hp, "hetzner", null), "config", "dns")), "Hetzner DNS reuses the servers token");
                fout("Kies een DNS-aanbieder", hp, "upcloud", "x", "UpCloud has no DNS");
                fout("Kies een DNS-aanbieder", hp, "local", "x", "local refused");
                r = koppel(c, "manual", null);
                T.eq("{\"ok\":true,\"ns\":null,\"delegated\":null}", Json.stringify(r.get("body")), "manual mode");
                T.eq("[]", Json.stringify(Json.path(r, "config", "dns")), "manual clears dns");
            } finally {
                Endpoints.reset();
            }
        });
    }
}
