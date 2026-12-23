package nl.eigencloud.core;

import java.io.IOException;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.regex.Pattern;

/** UpCloud (Finland; zones in Amsterdam, Frankfurt …). Config: token, or username + password; template?, sshKey?. */
public final class UpCloudProvider implements Provider {
    /** The registry entry (servers and storage; UpCloud has no DNS service). */
    static final Adapters.Adapter ADAPTER = new Adapters.Adapter("upcloud", new Adapters.Servers(UpCloudProvider::new, UpCloudProvider::fetchSizes, UpCloudProvider::check), true, null);

    private final Map<String, Object> cfg;
    private String base;
    private long pollDelayMs = 3000;

    /** {@code api} in cfg: another base URL, e.g. the server proxy of an Eigen Cloud Dienst (upcBase in upcloud.ts). */
    public UpCloudProvider(Map<String, Object> cfg) { this.cfg = cfg; this.base = base(cfg); }

    /** Base URL for these fields: {@code api} (the Dienst's server proxy) or the real API. */
    static String base(Map<String, Object> f) {
        String api = f == null ? null : Json.str(f, "api");
        return (api != null && !api.isEmpty() ? api : Endpoints.UPCLOUD).replaceAll("/+$", "");
    }

    /** Overrides the API base URL (tests). */
    public UpCloudProvider baseUrl(String base) {
        this.base = base;
        return this;
    }

    /** Delay between state polls in destroy() (default 3 s). */
    public UpCloudProvider pollDelay(long ms) {
        this.pollDelayMs = ms;
        return this;
    }

    @Override public String name() { return "upcloud"; }

    private Map<String, String> h() {
        return Http.headers("authorization", auth(cfg), "content-type", "application/json");
    }

    /** Token (Bearer) or username and password (Basic). */
    static String auth(Map<String, Object> cfg) {
        return Json.truthy(cfg.get("token")) ? "Bearer " + Json.jsString(cfg.get("token"))
                : "Basic " + Bytes.base64(Bytes.utf8(jsOrUndefined(cfg.get("username")) + ":" + jsOrUndefined(cfg.get("password"))));
    }

    private static String jsOrUndefined(Object v) { return v == null ? "undefined" : Json.jsString(v); }

    @Override public String country(String region) { return Bytes.head(region, 2).toUpperCase(Locale.ROOT); }

    private String template() throws IOException {
        String want = cfg.get("template") != null ? Json.jsString(cfg.get("template")) : "Ubuntu Server 24.04";
        Object json = ProviderApi.call("GET", base + "/storage/template", h(), null).json;
        for (Object s : Json.listAt(json, "storages", "storage")) {
            String title = Json.str(s, "title");
            if (title != null && title.contains(want)) return Json.jsString(Json.path(s, "uuid"));
        }
        throw new IOException("UpCloud: template " + want + " niet gevonden");
    }

    @Override
    public ServerInfo create(CreateSpec s) throws IOException {
        String tpl = template();
        Map<String, Object> login = Json.obj("username", "root", "create_password", "no");
        if (Json.truthy(cfg.get("sshKey"))) login.put("ssh_keys", Json.obj("ssh_key", Json.list(cfg.get("sshKey"))));
        Map<String, Object> server = Json.obj(
                "zone", s.region, "title", s.cluster + "-" + s.nodeId, "hostname", s.nodeId + "." + s.cluster, "plan", s.size, "metadata", "yes", "user_data", s.userData,
                "labels", Json.obj("label", Json.list(Json.obj("key", "cluster", "value", s.cluster), Json.obj("key", "node", "value", s.nodeId), Json.obj("key", "kind", "value", s.kind))),
                "storage_devices", Json.obj("storage_device", Json.list(Json.obj("action", "clone", "storage", tpl, "title", "root", "size", 25L, "tier", "maxiops", "encrypted", "yes"))),
                "networking", Json.obj("interfaces", Json.obj("interface", Json.list(
                        Json.obj("type", "public", "ip_addresses", Json.obj("ip_address", Json.list(Json.obj("family", "IPv4")))),
                        Json.obj("type", "public", "ip_addresses", Json.obj("ip_address", Json.list(Json.obj("family", "IPv6")))),
                        Json.obj("type", "utility", "ip_addresses", Json.obj("ip_address", Json.list(Json.obj("family", "IPv4"))))))),
                "login_user", login);
        Object json = ProviderApi.call("POST", base + "/server", h(), Json.stringify(Json.obj("server", server))).json;
        ServerInfo info = new ServerInfo();
        info.serverId = Json.str(json, "server", "uuid");
        for (Object ip : Json.listAt(json, "server", "ip_addresses", "ip_address")) {
            if (!"public".equals(Json.str(ip, "access"))) continue;
            if ("IPv4".equals(Json.str(ip, "family")) && info.ipv4 == null) info.ipv4 = Json.str(ip, "address");
            if ("IPv6".equals(Json.str(ip, "family")) && info.ipv6 == null) info.ipv6 = Json.str(ip, "address");
        }
        info.country = country(s.region);
        return info;
    }

    @Override
    public void destroy(String uuid) throws IOException {
        ProviderApi.Result r = ProviderApi.call("POST", base + "/server/" + uuid + "/stop", h(),
                Json.stringify(Json.obj("stop_server", Json.obj("stop_type", "hard", "timeout", "60"))), 400, 404, 409);
        if (r.status == 404) return;
        for (int i = 0; i < 100; i++) {
            ProviderApi.Result st = ProviderApi.call("GET", base + "/server/" + uuid, h(), null, 404);
            if (st.status == 404 || "stopped".equals(Json.str(st.json, "server", "state"))) break;
            // A server that was just made is busy first (maintenance) and refuses to stop: ask again once it runs.
            if (i % 5 == 4 && "started".equals(Json.str(st.json, "server", "state"))) {
                ProviderApi.call("POST", base + "/server/" + uuid + "/stop", h(), Json.stringify(Json.obj("stop_server", Json.obj("stop_type", "hard", "timeout", "60"))), 400, 404, 409);
            }
            ProviderApi.sleep(pollDelayMs);
        }
        ProviderApi.call("DELETE", base + "/server/" + uuid + "?storages=1&backups=delete", h(), null, 404);
    }

    @Override
    public List<ServerRef> list(String cluster) throws IOException {
        Object json = ProviderApi.call("GET", base + "/server?label=" + Bytes.encodeURIComponent("cluster=" + cluster), h(), null).json;
        List<ServerRef> out = new ArrayList<>();
        for (Object s : Json.listAt(json, "servers", "server")) {
            String node = "";
            for (Object l : Json.listAt(s, "labels", "label")) {
                if ("node".equals(Json.str(l, "key"))) { node = Json.str(l, "value"); break; }
            }
            out.add(new ServerRef(Json.str(s, "uuid"), node));
        }
        return out;
    }

    @Override public boolean supportsPtr() { return false; }

    @Override public void setPtr(ServerInfo server, String hostname) { /* not supported */ }

    private static final Pattern PLAN = Pattern.compile("^\\d+xCPU-\\d+GB$");

    /** Monthly price in euro per plan in a zone, like upcloudPrices in upcloud.ts: cents per hour, at most 672 hours. */
    private static Map<String, Double> prices(Map<String, Object> cfg, String zone) {
        Map<String, Double> out = new HashMap<>();
        Object j;
        try {
            j = Catalog.getJson(base(cfg) + "/price", Http.headers("authorization", auth(cfg)));
        } catch (IOException | RuntimeException e) {
            return out; // e.g. the server proxy of a Dienst: price unknown
        }
        for (Object z : Json.listAt(j, "prices", "zone")) {
            if (!zone.equals(Json.str(z, "name"))) continue;
            for (Map.Entry<String, Object> e : Json.asMap(z).entrySet()) {
                Object p = e.getKey().startsWith("server_plan_") ? Json.path(e.getValue(), "price") : null;
                if (p instanceof Number) out.put(e.getKey().substring("server_plan_".length()), Math.round(((Number) p).doubleValue() * 672) / 100.0);
            }
        }
        return out;
    }

    /** Plans with their monthly price (null when unknown), smallest first. */
    public static List<Catalog.SizeOption> fetchSizes(Map<String, Object> cfg, String region) throws IOException {
        List<Catalog.SizeOption> out = new ArrayList<>();
        Object j = Catalog.getJson(base(cfg) + "/plan", Http.headers("authorization", auth(cfg)));
        Map<String, Double> prices = prices(cfg, region);
        for (Object p : Json.listAt(j, "plans", "plan")) {
            String name = Json.str(p, "name");
            if (name == null || !PLAN.matcher(name).find()) continue;
            double ram = Catalog.d(Json.path(p, "memory_amount")) / 1024;
            Object cores = Json.path(p, "core_number");
            out.add(new Catalog.SizeOption(name, Json.jsString(cores) + " vCPU, " + Json.numberToString(ram) + " GB", ram, Catalog.d(cores), prices.get(name)));
        }
        Catalog.sortByRamCpus(out);
        return out;
    }

    // ───────── Sleutels controleren (read-only; upcloudCheck in adapters/upcloud.ts) ─────────

    /**
     * GET /account (log in), /server (view servers) and /plan (sizes; this link gives no prices). UpCloud does not show
     * what a token may do (API tokens always have API access); that shows when starting.
     */
    public static List<Object> check(Map<String, Object> f) {
        Map<String, String> h = Http.headers("authorization", auth(f));
        String base = base(f);
        KeyCheck.Look a = KeyCheck.look(base + "/account", h);
        String[] rest = {"servers", KeyCheck.SERVERS, "sizes", KeyCheck.SIZES, "rights", KeyCheck.RIGHTS};
        if (a.status == 401) return KeyCheck.loginFailed("UpCloud herkent deze sleutel niet. Maak een nieuw token: UpCloud Hub → Account → API-tokens.", rest);
        if (a.status == 403) return KeyCheck.loginFailed("UpCloud staat API-toegang voor dit account niet toe. Zet bij Account → Permissions 'API-toegang' aan.", rest);
        if (!a.good()) return KeyCheck.loginFailed(KeyCheck.failText(a), rest);
        KeyCheck.Look s = KeyCheck.look(base + "/server", h);
        KeyCheck.Look p = KeyCheck.look(base + "/plan", h);
        return Json.list(KeyCheck.row("login", KeyCheck.LOGIN, true),
                s.good() ? KeyCheck.row("servers", KeyCheck.SERVERS, true)
                        : s.status == 403 ? KeyCheck.row("servers", KeyCheck.SERVERS, false, "Dit account mag geen servers bekijken. Geef het toegang: UpCloud Hub → People → Permissions.")
                        : KeyCheck.row("servers", KeyCheck.SERVERS, false, KeyCheck.failText(s)),
                p.good() ? KeyCheck.row("sizes", KeyCheck.SIZES, true, KeyCheck.count(p.json, "plans", "plan") + " formaten") : KeyCheck.row("sizes", KeyCheck.SIZES, false, KeyCheck.failText(p)),
                KeyCheck.row("rights", KeyCheck.RIGHTS, null, KeyCheck.RIGHTS_HIDDEN));
    }
}
