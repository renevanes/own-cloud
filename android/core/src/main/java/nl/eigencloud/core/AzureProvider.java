package nl.eigencloud.core;

import java.io.IOException;
import java.math.BigInteger;
import java.security.GeneralSecurityException;
import java.security.KeyPairGenerator;
import java.security.interfaces.RSAPublicKey;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.regex.Pattern;

/**
 * Microsoft Azure: servers through Azure Resource Manager (adapters/azure.ts), only regions in the EU. Config: tenantId,
 * clientId, clientSecret, subscriptionId, diskGb?.
 *
 * <p>Every server gets its own resource group "eigen-cloud-&lt;cluster&gt;-&lt;node&gt;" with everything that belongs to it
 * (network, firewall, IP address, disk), made at once from a template. Removing it is removing the group, so nothing
 * that costs money stays behind. Azure has no S3 storage.
 */
public final class AzureProvider implements Provider {
    /** Time between polls of a running deployment, and how many (azureTiming; tests set pollMs to 0). */
    public static volatile long pollMs = 3000;
    public static volatile int polls = 200;

    static final Adapters.Adapter ADAPTER = new Adapters.Adapter("azure",
            new Adapters.Servers(AzureProvider::new, AzureProvider::fetchSizes, AzureProvider::check), false, null);

    /** Region → country; the first one is used for "Sleutels controleren". */
    static final Map<String, Object> REGIONS = Json.obj("westeurope", "NL", "belgiumcentral", "BE", "germanywestcentral", "DE", "francecentral", "FR", "northeurope", "IE",
            "swedencentral", "SE", "denmarkeast", "DK", "polandcentral", "PL", "austriaeast", "AT", "italynorth", "IT", "spaincentral", "ES");

    private static final String LOGIN_HELP = "Microsoft weigert deze gegevens. Controleer tenant-ID, client-ID en clientgeheim (de waarde, niet het ID ervan). Een clientgeheim verloopt na hooguit twee jaar; maak dan een nieuw.";
    private static final String ACCESS_HELP = "Deze app mag niet bij dit abonnement. Azure-portal → Abonnementen → je abonnement → Toegangsbeheer (IAM) → roltoewijzing toevoegen → rol Inzender (Contributor) voor de app. Controleer ook het abonnements-ID.";
    private static final String GROUPS = "2021-04-01", COMPUTE = "2024-07-01", NETWORK = "2024-05-01", SKUS = "2021-07-01", PREFIX = "eigen-cloud-";

    private final Map<String, Object> cfg;

    public AzureProvider(Map<String, Object> cfg) { this.cfg = cfg; }

    @Override public String name() { return "azure"; }

    @Override public String country(String region) { String c = Json.str(REGIONS, region); return c == null ? "NL" : c; }

    // ───────── Logging in and requests ─────────

    /** An access token until a moment (ms). Shared with {@link GoogleProvider}. */
    static final class Token {
        final String token;
        final long until;

        Token(String token, long until) {
            this.token = token;
            this.until = until;
        }

        /** From an OAuth answer {access_token, expires_in}; five minutes margin. */
        static Token of(Object json) {
            Object s = Json.path(json, "expires_in");
            return new Token(Json.str(json, "access_token"), System.currentTimeMillis() + (long) ((s == null ? 3600 : Catalog.d(s)) - 300) * 1000);
        }
    }

    /** An answer to {@link #send}: json is null when it is not JSON. */
    static final class Sent {
        final int status;
        final Object json;

        Sent(int status, Object json) {
            this.status = status;
            this.json = json;
        }

        boolean ok() { return KeyCheck.good(status); }
    }

    /** One request that answers normally at every status (send in adapters/http.ts). */
    static Sent send(String method, String url, Map<String, String> headers, String body) throws IOException {
        Http.Response r = Http.request(method, url, headers, body == null ? null : Bytes.utf8(body), ProviderApi.TIMEOUT_MS);
        Object json = null;
        try { json = r.body.length == 0 ? null : Json.parse(r.text()); } catch (IllegalArgumentException e) { /* no JSON */ }
        return new Sent(r.status, json);
    }

    static String form(String... kv) {
        StringBuilder b = new StringBuilder();
        for (int i = 0; i + 1 < kv.length; i += 2) b.append(i == 0 ? "" : "&").append(kv[i]).append('=').append(Bytes.encodeURIComponent(kv[i + 1]));
        return b.toString();
    }

    private static final Map<String, Token> TOKENS = new ConcurrentHashMap<>();

    /** Access token for the app (client credentials). */
    private static String token(Map<String, Object> f) throws IOException {
        String url = Endpoints.AZURE_LOGIN + "/" + Bytes.encodeURIComponent(Adapters.fieldJs(f, "tenantId")) + "/oauth2/v2.0/token";
        String id = Adapters.fieldJs(f, "clientId"), secret = Adapters.fieldJs(f, "clientSecret"), key = Bytes.sha256Hex(Bytes.utf8(url + "\n" + id + "\n" + secret));
        Token hit = TOKENS.get(key);
        if (hit != null && hit.until > System.currentTimeMillis()) return hit.token;
        Sent r = send("POST", url, Http.headers("content-type", "application/x-www-form-urlencoded"),
                form("client_id", id, "client_secret", secret, "grant_type", "client_credentials", "scope", "https://management.azure.com/.default"));
        if (!r.ok() || !Json.truthy(Json.str(r.json, "access_token"))) {
            throw new IOException(r.status >= 400 && r.status < 500 ? LOGIN_HELP : "Azure: inloggen lukt nu niet (fout " + r.status + ")");
        }
        Token t = Token.of(r.json);
        TOKENS.put(key, t);
        return t.token;
    }

    /** The deepest explanation in an error answer: Azure often wraps the real cause in details (azureReason). */
    static Object reason(Object e) {
        for (int i = 0; i < 10 && !Json.listAt(e, "details").isEmpty(); i++) e = Json.path(e, "details", 0);
        return e;
    }

    private static String describe(Object e, String fallback) {
        String code = Json.str(e, "code"), message = Json.str(e, "message");
        return "Azure: " + (Json.truthy(message) ? message : fallback) + (Json.truthy(code) ? " [" + code + "]" : "");
    }

    private static String root(Map<String, Object> f) { return Endpoints.AZURE + "/subscriptions/" + Bytes.encodeURIComponent(Adapters.fieldJs(f, "subscriptionId")); }

    /** Request below the subscription; {@code path} starts with "/". */
    private static Sent arm(Map<String, Object> f, String method, String path, Object body, int... okStatus) throws IOException {
        Sent r = send(method, root(f) + path, Http.headers("authorization", "Bearer " + token(f), "content-type", "application/json"), body == null ? null : Json.stringify(body));
        boolean ok = r.ok();
        for (int s : okStatus) if (s == r.status) ok = true;
        if (!ok) {
            Object e = reason(Json.path(r.json, "error"));
            String code = Json.str(e, "code");
            if ("AuthorizationFailed".equals(code) || "SubscriptionNotFound".equals(code) || "InvalidSubscriptionId".equals(code)) throw new IOException("Azure: " + ACCESS_HELP);
            throw new IOException(describe(e, "fout " + r.status));
        }
        return r;
    }

    private static byte[] part(byte[] b) { return Bytes.concat(new byte[] {(byte) (b.length >> 24), (byte) (b.length >> 16), (byte) (b.length >> 8), (byte) b.length}, b); }

    /** Azure wants a login key even though SSH is closed. The secret half is thrown away at once: nobody can log in with it. */
    static String throwawaySshKey() throws IOException {
        try {
            KeyPairGenerator g = KeyPairGenerator.getInstance("RSA");
            g.initialize(2048);
            RSAPublicKey k = (RSAPublicKey) g.generateKeyPair().getPublic();
            BigInteger e = k.getPublicExponent(), n = k.getModulus();
            return "ssh-rsa " + Bytes.base64(Bytes.concat(part(Bytes.utf8("ssh-rsa")), part(e.toByteArray()), part(n.toByteArray()))) + " eigen-cloud";
        } catch (GeneralSecurityException e) {
            throw new IOException("Sleutel maken mislukt", e);
        }
    }

    private static String id(String type, String... names) { return "[resourceId('" + type + "', '" + String.join("', '", names) + "')]"; }

    private static Object rule(String name, long priority, String protocol, String portKey, Object ports) {
        return Json.obj("name", name, "properties", Json.obj("priority", priority, "direction", "Inbound", "access", "Allow", "protocol", protocol,
                "sourceAddressPrefix", "*", "sourcePortRange", "*", "destinationAddressPrefix", "*", portKey, ports));
    }

    /** The template with everything of one server (azureTemplate). The start script is a secure parameter, so not in Azure's log. */
    static Map<String, Object> template(CreateSpec s, String sshKey, int diskGb) {
        String nsg = "Microsoft.Network/networkSecurityGroups", vnet = "Microsoft.Network/virtualNetworks", ip = "Microsoft.Network/publicIPAddresses", nic = "Microsoft.Network/networkInterfaces";
        Object tags = Json.obj("cluster", s.cluster, "node", s.nodeId, "kind", s.kind);
        List<Object> ports = new ArrayList<>();
        for (int p : AwsProvider.OPEN_PORTS) ports.add(String.valueOf(p));
        return Json.obj(
                "$schema", "https://schema.management.azure.com/schemas/2019-04-01/deploymentTemplate.json#",
                "contentVersion", "1.0.0.0",
                "parameters", Json.obj("userData", Json.obj("type", "securestring")),
                "resources", Json.list(
                        Json.obj("type", nsg, "name", "eigen", "apiVersion", NETWORK, "location", s.region, "tags", tags, "properties", Json.obj("securityRules", Json.list(
                                rule("eigen-cloud", 100, "Tcp", "destinationPortRanges", ports), rule("ping", 110, "Icmp", "destinationPortRange", "*")))),
                        Json.obj("type", vnet, "name", "eigen", "apiVersion", NETWORK, "location", s.region, "tags", tags, "properties", Json.obj(
                                "addressSpace", Json.obj("addressPrefixes", Json.list("10.70.0.0/24")), "subnets", Json.list(Json.obj("name", "eigen", "properties", Json.obj("addressPrefix", "10.70.0.0/24"))))),
                        Json.obj("type", ip, "name", "eigen", "apiVersion", NETWORK, "location", s.region, "tags", tags, "sku", Json.obj("name", "Standard"),
                                "properties", Json.obj("publicIPAllocationMethod", "Static", "publicIPAddressVersion", "IPv4")),
                        Json.obj("type", nic, "name", "eigen", "apiVersion", NETWORK, "location", s.region, "tags", tags,
                                "dependsOn", Json.list(id(nsg, "eigen"), id(vnet, "eigen"), id(ip, "eigen")),
                                "properties", Json.obj("networkSecurityGroup", Json.obj("id", id(nsg, "eigen")), "ipConfigurations", Json.list(Json.obj("name", "eigen", "properties", Json.obj(
                                        "primary", true, "privateIPAllocationMethod", "Dynamic", "subnet", Json.obj("id", id(vnet + "/subnets", "eigen", "eigen")), "publicIPAddress", Json.obj("id", id(ip, "eigen"))))))),
                        Json.obj("type", "Microsoft.Compute/virtualMachines", "name", "eigen", "apiVersion", COMPUTE, "location", s.region, "tags", tags, "dependsOn", Json.list(id(nic, "eigen")),
                                "properties", Json.obj(
                                        "hardwareProfile", Json.obj("vmSize", s.size),
                                        "storageProfile", Json.obj(
                                                "imageReference", Json.obj("publisher", "Canonical", "offer", "ubuntu-24_04-lts", "sku", "server", "version", "latest"),
                                                "osDisk", Json.obj("createOption", "FromImage", "deleteOption", "Delete", "diskSizeGB", (long) diskGb, "managedDisk", Json.obj("storageAccountType", "StandardSSD_LRS"))),
                                        "osProfile", Json.obj(
                                                "computerName", hostName(s), "adminUsername", "eigen", "customData", "[parameters('userData')]",
                                                "linuxConfiguration", Json.obj("disablePasswordAuthentication", true, "ssh", Json.obj("publicKeys", Json.list(Json.obj("path", "/home/eigen/.ssh/authorized_keys", "keyData", sshKey))))),
                                        "networkProfile", Json.obj("networkInterfaces", Json.list(Json.obj("id", id(nic, "eigen"), "properties", Json.obj("deleteOption", "Delete"))))))),
                "outputs", Json.obj("ipv4", Json.obj("type", "string", "value", "[reference(resourceId('Microsoft.Network/publicIPAddresses', 'eigen')).ipAddress]")));
    }

    private static String hostName(CreateSpec s) {
        return Bytes.head((s.cluster + "-" + s.nodeId).toLowerCase(Locale.ROOT).replaceAll("[^a-z0-9-]", "-"), 63).replaceAll("-+$", "");
    }

    // ───────── Servers ─────────

    @Override
    public ServerInfo create(CreateSpec s) throws IOException {
        String group = PREFIX + hostName(s), path = "/resourcegroups/" + group;
        arm(cfg, "PUT", path + "?api-version=" + GROUPS, Json.obj("location", s.region, "tags", Json.obj("cluster", s.cluster, "node", s.nodeId, "kind", s.kind)));
        try {
            String deploy = path + "/providers/Microsoft.Resources/deployments/eigen?api-version=" + GROUPS;
            Object json = arm(cfg, "PUT", deploy, Json.obj("properties", Json.obj("mode", "Incremental", "template", template(s, throwawaySshKey(), Math.max(30, AwsProvider.diskGb(cfg, 32))),
                    "parameters", Json.obj("userData", Json.obj("value", Bytes.base64(Bytes.utf8(s.userData))))))).json;
            for (int i = 0; ; i++) {
                String state = Json.str(json, "properties", "provisioningState");
                if ("Succeeded".equals(state)) {
                    ServerInfo info = new ServerInfo();
                    info.serverId = group;
                    info.ipv4 = Json.str(json, "properties", "outputs", "ipv4", "value");
                    if (!Json.truthy(info.ipv4)) throw new IOException("Azure: de server kreeg geen publiek adres");
                    info.country = country(s.region);
                    return info;
                }
                if ("Failed".equals(state) || "Canceled".equals(state)) throw new IOException(describe(reason(Json.path(json, "properties", "error")), "de server maken mislukte"));
                if (i >= polls) throw new IOException("Azure: de server maken duurt te lang");
                ProviderApi.sleep(pollMs);
                json = arm(cfg, "GET", deploy, null).json;
            }
        } catch (IOException e) {
            // Leave nothing half done: the IP address and the disk cost money without a server too.
            try { destroy(group); } catch (IOException e2) { e.addSuppressed(e2); }
            throw e;
        }
    }

    @Override
    public void destroy(String serverId) throws IOException {
        if (!serverId.startsWith(PREFIX)) throw new IOException("Azure: dit is geen server van Eigen Cloud");
        String path = "/resourcegroups/" + Bytes.encodeURIComponent(serverId) + "?api-version=" + GROUPS;
        Sent r = arm(cfg, "DELETE", path + "&forceDeletionTypes=Microsoft.Compute%2FvirtualMachines", null, 404, 409);
        if (r.status != 409) return;
        // 409: already being removed, or somebody locked the group. The latter is an error.
        Sent g = arm(cfg, "GET", path, null, 404);
        if (g.status != 404 && !"Deleting".equals(Json.str(g.json, "properties", "provisioningState"))) {
            String why = Json.str(reason(Json.path(r.json, "error")), "message");
            throw new IOException("Azure wil " + serverId + " niet weghalen: " + (Json.truthy(why) ? why : "staat er een vergrendeling op?"));
        }
    }

    @Override
    public List<ServerRef> list(String cluster) throws IOException {
        List<ServerRef> out = new ArrayList<>();
        String path = "/resourcegroups?api-version=" + GROUPS + "&$filter=" + quote(Bytes.encodeURIComponent("tagName eq 'cluster' and tagValue eq '" + cluster.replace("'", "''") + "'"));
        while (!path.isEmpty()) {
            Object json = arm(cfg, "GET", path, null).json;
            for (Object g : Json.listAt(json, "value")) {
                String name = Json.str(g, "name"), node = Json.str(g, "tags", "node");
                if (name != null && name.startsWith(PREFIX) && cluster.equals(Json.str(g, "tags", "cluster")) && !"Deleting".equals(Json.str(g, "properties", "provisioningState"))) out.add(new ServerRef(name, node == null ? "" : node));
            }
            // Only fetch the next page from Azure itself: the token goes along.
            String next = Json.str(json, "nextLink") == null ? "" : Json.str(json, "nextLink");
            int at = next.toLowerCase(Locale.ROOT).indexOf("/resourcegroups?");
            path = at > 0 && next.startsWith(Endpoints.AZURE + "/") ? next.substring(at) : "";
        }
        return out;
    }

    /** encodeURIComponent keeps the quote; a URL query has it escaped. */
    private static String quote(String s) { return s.replace("'", "%27"); }

    @Override public boolean supportsPtr() { return false; }

    @Override public void setPtr(ServerInfo server, String hostname) { /* not supported */ }

    // ───────── Sizes and prices ─────────

    private static final Pattern SIZE = Pattern.compile("^Standard_(B[248]a[lt]?s_v2|D[248]as_v5)$");
    private static final String[] PRODUCTS = {"Virtual Machines Basv2 Series", "Virtual Machines Dasv5 Series"};
    /** What Azure charges separately per server and month: a fixed IPv4 address and a 32 GB disk (see EXTRA_MONTH in azure.ts). */
    private static final double EXTRA_MONTH = 0.0046 * 730 + 2.19;

    /** Public price list in euro, no key needed. Fails quietly: then the price is unknown. */
    private static Map<String, Double> prices(String region) {
        Map<String, Double> out = new HashMap<>();
        for (String product : PRODUCTS) {
            Object j;
            try {
                j = Catalog.getJson(Endpoints.AZURE_PRICES + "?currencyCode=%27EUR%27&$filter=" + quote(Bytes.encodeURIComponent("armRegionName eq '" + region + "' and productName eq '" + product + "' and priceType eq 'Consumption'")), null);
            } catch (IOException | RuntimeException e) {
                continue;
            }
            for (Object i : Json.listAt(j, "Items")) {
                String sku = Json.str(i, "skuName");
                if (!"EUR".equals(Json.str(i, "currencyCode")) || !region.equals(Json.str(i, "armRegionName")) || !product.equals(Json.str(i, "productName")) || !"Consumption".equals(Json.str(i, "type"))
                        || !"1 Hour".equals(Json.str(i, "unitOfMeasure")) || (sku != null && (sku.contains("Spot") || sku.contains("Low Priority")))) continue;
                out.put(Json.str(i, "armSkuName"), Catalog.jsRound((Catalog.d(Json.path(i, "retailPrice")) * 730 + EXTRA_MONTH) * 100) / 100);
            }
        }
        return out;
    }

    /** Sizes this subscription may use in this region, with price (server, disk and address together). */
    public static List<Catalog.SizeOption> fetchSizes(Map<String, Object> f, String region) throws IOException {
        Object json = arm(f, "GET", "/providers/Microsoft.Compute/skus?api-version=" + SKUS + "&$filter=" + quote(Bytes.encodeURIComponent("location eq '" + region + "'")), null).json;
        Map<String, Double> prices = prices(region);
        List<Catalog.SizeOption> out = new ArrayList<>();
        for (Object s : Json.listAt(json, "value")) {
            String name = Json.str(s, "name");
            if (!"virtualMachines".equals(Json.str(s, "resourceType")) || name == null || !SIZE.matcher(name).find()) continue;
            boolean closed = false;
            for (Object r : Json.listAt(s, "restrictions")) if ("Location".equals(Json.str(r, "type"))) closed = true;
            if (closed) continue;
            double cpus = Double.NaN, ram = Double.NaN;
            for (Object c : Json.listAt(s, "capabilities")) {
                if ("vCPUs".equals(Json.str(c, "name"))) cpus = Catalog.d(Json.path(c, "value"));
                if ("MemoryGB".equals(Json.str(c, "name"))) ram = Catalog.d(Json.path(c, "value"));
            }
            out.add(new Catalog.SizeOption(name, AwsProvider.sizeLabel(cpus, ram), ram, cpus, prices.get(name)));
        }
        if (out.isEmpty()) throw new IOException("Dit abonnement mag hier (nog) geen geschikte servers maken");
        AwsProvider.sortSizes(out);
        return out;
    }

    // ───────── Sleutels controleren (read-only; azureCheck in adapters/azure.ts) ─────────

    public static List<Object> check(Map<String, Object> f) {
        String token;
        try {
            token = token(f);
        } catch (IOException e) {
            return KeyCheck.loginFailed(e.getMessage(), "servers", KeyCheck.SERVERS, "sizes", KeyCheck.SIZES, "rights", KeyCheck.RIGHTS);
        }
        Map<String, String> auth = Http.headers("authorization", "Bearer " + token);
        if (!KeyCheck.look(root(f) + "/resourcegroups?api-version=" + GROUPS + "&$top=1", auth).good()) {
            String no = "Niet gecontroleerd, want het abonnement is niet te bekijken";
            return Json.list(KeyCheck.row("login", KeyCheck.LOGIN, true), KeyCheck.row("servers", KeyCheck.SERVERS, false, ACCESS_HELP),
                    KeyCheck.row("sizes", KeyCheck.SIZES, null, no), KeyCheck.row("rights", KeyCheck.RIGHTS, null, no));
        }
        Map<String, Object> sizes;
        try {
            sizes = KeyCheck.row("sizes", KeyCheck.SIZES, true, fetchSizes(f, REGIONS.keySet().iterator().next()).size() + " formaten");
        } catch (IOException e) {
            sizes = KeyCheck.row("sizes", KeyCheck.SIZES, false, e.getMessage());
        }
        KeyCheck.Look p = KeyCheck.look(root(f) + "/providers/Microsoft.Authorization/permissions?api-version=2022-04-01", auth);
        boolean all = false;
        for (Object x : Json.listAt(p.json, "value")) if (Json.listAt(x, "actions").contains("*")) all = true;
        return Json.list(KeyCheck.row("login", KeyCheck.LOGIN, true), KeyCheck.row("servers", KeyCheck.SERVERS, true), sizes,
                !p.good() ? KeyCheck.row("rights", KeyCheck.RIGHTS, null, KeyCheck.RIGHTS_HIDDEN)
                        : all ? KeyCheck.row("rights", KeyCheck.RIGHTS, true, "De app mag servers maken in dit abonnement")
                        : KeyCheck.row("rights", KeyCheck.RIGHTS, null, "De app heeft een beperkte rol; of dat genoeg is, blijkt bij het starten. De rol Inzender (Contributor) werkt zeker."));
    }
}
