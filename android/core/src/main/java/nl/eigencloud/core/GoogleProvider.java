package nl.eigencloud.core;

import java.io.IOException;
import java.security.GeneralSecurityException;
import java.security.KeyFactory;
import java.security.PrivateKey;
import java.security.Signature;
import java.security.spec.PKCS8EncodedKeySpec;
import java.util.ArrayList;
import java.util.Base64;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.regex.Pattern;

/**
 * Google Cloud: servers through the Compute Engine API v1 (adapters/google.ts), only locations in the EU. Config:
 * serviceAccount (the whole JSON key file of a service account), diskGb?. Storage is S3 ({@link S3Store}, HMAC keys).
 */
public final class GoogleProvider implements Provider {
    /** Time between polls of a running operation, and how many (googleTiming; tests set pollMs to 0). */
    public static volatile long pollMs = 2000;
    public static volatile int polls = 150;

    static final Adapters.Adapter ADAPTER = new Adapters.Adapter("google",
            new Adapters.Servers(GoogleProvider::new, GoogleProvider::fetchSizes, GoogleProvider::check), true, null);

    /** Zone → country; the first one is used for "Sleutels controleren". */
    static final Map<String, Object> ZONES = Json.obj("europe-west4-a", "NL", "europe-west4-b", "NL", "europe-west4-c", "NL", "europe-west1-b", "BE", "europe-west3-a", "DE", "europe-west9-a", "FR",
            "europe-north1-a", "FI", "europe-central2-a", "PL", "europe-west8-a", "IT", "europe-southwest1-a", "ES");

    private static final String TAG = "eigen-cloud";
    private static final String FILE_HELP = "Dit is geen sleutelbestand van Google. Open het JSON-bestand dat je bij Sleutels hebt gedownload en plak de hele inhoud, van { tot en met }.";
    private static final String LOGIN_HELP = "Google herkent deze sleutel niet (meer). Maak een nieuwe: Google Cloud-console → IAM en beheer → Serviceaccounts → je account → Sleutels → Sleutel toevoegen (JSON).";
    private static final String RIGHTS_HELP = "Dit serviceaccount mag dit niet. Geef het in IAM en beheer → IAM de rol Compute-beheerder (Compute Admin).";
    private static final String API_HELP = "De Compute Engine API staat nog uit in dit project. Zet hem aan: Google Cloud-console → API's en services → Compute Engine API → Inschakelen (er moet een betaalrekening aan het project hangen).";

    /** The parts of the key file that count; addresses in the file are not used. */
    static final class Account {
        String project, email, key;
    }

    private final Map<String, Object> cfg;
    private boolean ready;

    public GoogleProvider(Map<String, Object> cfg) { this.cfg = cfg; }

    @Override public String name() { return "google"; }

    @Override public String country(String zone) { String c = Json.str(ZONES, zone); return c == null ? "NL" : c; }

    // ───────── Logging in and requests ─────────

    static Account account(Map<String, Object> f) throws IOException {
        Object j = null;
        try { j = Json.parse(Adapters.field(f, "serviceAccount")); } catch (IllegalArgumentException e) { /* no JSON */ }
        Account a = new Account();
        a.project = Json.str(j, "project_id");
        a.email = Json.str(j, "client_email");
        a.key = Json.str(j, "private_key");
        if (!"service_account".equals(Json.str(j, "type")) || !Json.truthy(a.project) || !Json.truthy(a.email) || a.key == null || !a.key.contains("BEGIN PRIVATE KEY")) throw new IOException(FILE_HELP);
        return a;
    }

    private static final Map<String, AzureProvider.Token> TOKENS = new ConcurrentHashMap<>();

    private static String b64(byte[] b) { return Base64.getUrlEncoder().withoutPadding().encodeToString(b); }

    /** Exchanges a signed JWT (RS256) for an access token of one hour, only for Compute Engine. */
    private static String token(Account a) throws IOException {
        String url = Endpoints.GOOGLE_TOKEN, key = Bytes.sha256Hex(Bytes.utf8(url + "\n" + a.email + "\n" + a.key));
        AzureProvider.Token hit = TOKENS.get(key);
        if (hit != null && hit.until > System.currentTimeMillis()) return hit.token;
        long iat = System.currentTimeMillis() / 1000;
        String head = b64(Bytes.utf8("{\"alg\":\"RS256\",\"typ\":\"JWT\"}")) + "." + b64(Bytes.utf8(Json.stringify(Json.obj("iss", a.email, "scope", "https://www.googleapis.com/auth/compute",
                "aud", "https://oauth2.googleapis.com/token", "iat", iat, "exp", iat + 3600))));
        String signature;
        try {
            byte[] der = Base64.getMimeDecoder().decode(a.key.replaceAll("-----[A-Z ]+-----", ""));
            PrivateKey k = KeyFactory.getInstance("RSA").generatePrivate(new PKCS8EncodedKeySpec(der));
            Signature s = Signature.getInstance("SHA256withRSA");
            s.initSign(k);
            s.update(Bytes.utf8(head));
            signature = b64(s.sign());
        } catch (GeneralSecurityException | IllegalArgumentException e) {
            throw new IOException(FILE_HELP);
        }
        AzureProvider.Sent r = AzureProvider.send("POST", url, Http.headers("content-type", "application/x-www-form-urlencoded"),
                AzureProvider.form("grant_type", "urn:ietf:params:oauth:grant-type:jwt-bearer", "assertion", head + "." + signature));
        if (!r.ok() || !Json.truthy(Json.str(r.json, "access_token"))) {
            throw new IOException(r.status >= 400 && r.status < 500 ? LOGIN_HELP : "Google: inloggen lukt nu niet (fout " + r.status + ")");
        }
        AzureProvider.Token t = AzureProvider.Token.of(r.json);
        TOKENS.put(key, t);
        return t.token;
    }

    private static final Pattern API_OFF = Pattern.compile("has not been used in project|is disabled", Pattern.CASE_INSENSITIVE);

    private static String reason(int status, Object json) {
        String m = Json.str(json, "error", "message") == null ? "" : Json.str(json, "error", "message");
        if (API_OFF.matcher(m).find()) return API_HELP;
        if (status == 403 && m.toLowerCase(Locale.ROOT).contains("permission")) return RIGHTS_HELP + " (" + Bytes.head(m, 160) + ")";
        return m.isEmpty() ? "fout " + status : m;
    }

    private static String root(Account a) { return Endpoints.GOOGLE + "/projects/" + Bytes.encodeURIComponent(a.project); }

    /** Request within the project; {@code path} starts with "/". */
    private static AzureProvider.Sent gce(Account a, String method, String path, Object body, int... okStatus) throws IOException {
        AzureProvider.Sent r = AzureProvider.send(method, root(a) + path, Http.headers("authorization", "Bearer " + token(a), "content-type", "application/json"), body == null ? null : Json.stringify(body));
        boolean ok = r.ok();
        for (int s : okStatus) if (s == r.status) ok = true;
        if (!ok) throw new IOException("Google: " + reason(r.status, r.json));
        return r;
    }

    /** Waits until an operation is done. {@code scope} is "/global" or "/zones/&lt;zone&gt;". */
    private static void waitOp(Account a, String scope, Object op) throws IOException {
        for (int i = 0; i < polls; i++) {
            if ("DONE".equals(Json.str(op, "status"))) {
                Object e = Json.path(op, "error", "errors", 0);
                if (e == null) return;
                String code = Json.str(e, "code"), message = Json.str(e, "message");
                throw new IOException("Google: " + (message != null ? message : code) + (Json.truthy(code) ? " [" + code + "]" : ""));
            }
            ProviderApi.sleep(pollMs);
            op = gce(a, "GET", scope + "/operations/" + Json.str(op, "name"), null).json;
        }
        throw new IOException("Google: de opdracht duurt te lang");
    }

    /** Labels at Google: lower case, digits, dashes, at most 63 characters. */
    private static String label(String s) { return Bytes.head(s.toLowerCase(Locale.ROOT).replaceAll("[^a-z0-9_-]", "-"), 63); }

    // ───────── Servers ─────────

    /** One firewall rule "eigen-cloud" in the default network, only for servers with that tag. */
    private void firewall(Account a) throws IOException {
        if (ready) return;
        if (gce(a, "GET", "/global/firewalls/" + TAG, null, 404).status == 404) {
            List<Object> ports = new ArrayList<>();
            for (int p : AwsProvider.OPEN_PORTS) ports.add(String.valueOf(p));
            AzureProvider.Sent r = gce(a, "POST", "/global/firewalls", Json.obj(
                    "name", TAG, "description", "Eigen Cloud: mail, web en verkeer tussen de servers", "network", "global/networks/default", "direction", "INGRESS",
                    "sourceRanges", Json.list("0.0.0.0/0"), "targetTags", Json.list(TAG),
                    "allowed", Json.list(Json.obj("IPProtocol", "tcp", "ports", ports), Json.obj("IPProtocol", "icmp"))), 409);
            if (r.status != 409) waitOp(a, "/global", r.json);
        }
        ready = true;
    }

    @Override
    public ServerInfo create(CreateSpec s) throws IOException {
        Account a = account(cfg);
        String zone = s.region, scope = "/zones/" + zone;
        firewall(a);
        String name = (s.cluster + "-" + s.nodeId).toLowerCase(Locale.ROOT).replaceAll("[^a-z0-9-]", "-").replaceAll("^(?![a-z])", "e");
        name = Bytes.head(name, 63).replaceAll("-+$", "");
        Object op = gce(a, "POST", scope + "/instances", Json.obj(
                "name", name, "machineType", "zones/" + zone + "/machineTypes/" + s.size,
                "labels", Json.obj("cluster", label(s.cluster), "node", label(s.nodeId), "kind", s.kind),
                "tags", Json.obj("items", Json.list(TAG)),
                "disks", Json.list(Json.obj("boot", true, "autoDelete", true, "initializeParams", Json.obj(
                        "sourceImage", "projects/ubuntu-os-cloud/global/images/family/ubuntu-2404-lts-amd64", "diskSizeGb", String.valueOf(AwsProvider.diskGb(cfg, 25)), "diskType", "zones/" + zone + "/diskTypes/pd-balanced"))),
                "networkInterfaces", Json.list(Json.obj("network", "global/networks/default", "accessConfigs", Json.list(Json.obj("type", "ONE_TO_ONE_NAT", "name", "External NAT")))),
                // cloud-init reads "user-data" once; "startup-script" would run again at every start.
                "metadata", Json.obj("items", Json.list(Json.obj("key", "user-data", "value", s.userData), Json.obj("key", "block-project-ssh-keys", "value", "TRUE"))),
                "shieldedInstanceConfig", Json.obj("enableSecureBoot", true, "enableVtpm", true, "enableIntegrityMonitoring", true))).json;
        ServerInfo info = new ServerInfo();
        info.serverId = zone + "/" + name;
        try {
            waitOp(a, scope, op);
            info.ipv4 = Json.str(gce(a, "GET", scope + "/instances/" + name, null).json, "networkInterfaces", 0, "accessConfigs", 0, "natIP");
            if (!Json.truthy(info.ipv4)) throw new IOException("Google: de server kreeg geen publiek adres");
        } catch (IOException e) {
            try { destroy(info.serverId); } catch (IOException e2) { e.addSuppressed(e2); }
            throw e;
        }
        info.country = country(zone);
        return info;
    }

    @Override
    public void destroy(String serverId) throws IOException {
        String[] p = serverId.split("/", -1);
        gce(account(cfg), "DELETE", "/zones/" + p[0] + "/instances/" + (p.length > 1 ? p[1] : "undefined"), null, 404);
    }

    @Override
    public List<ServerRef> list(String cluster) throws IOException {
        Account a = account(cfg);
        List<ServerRef> out = new ArrayList<>();
        String page = "", want = label(cluster);
        do {
            Object json = gce(a, "GET", "/aggregated/instances?filter=" + Bytes.encodeURIComponent("labels.cluster=" + want) + (page.isEmpty() ? "" : "&pageToken=" + Bytes.encodeURIComponent(page)), null).json;
            Map<String, Object> items = Json.map(json, "items");
            if (items != null) for (Map.Entry<String, Object> z : items.entrySet()) {
                for (Object i : Json.listAt(z.getValue(), "instances")) {
                    if (!want.equals(Json.str(i, "labels", "cluster")) || !Json.listAt(i, "tags", "items").contains(TAG) || "STOPPING".equals(Json.str(i, "status"))) continue;
                    String node = Json.str(i, "labels", "node");
                    out.add(new ServerRef(z.getKey().replaceFirst("^zones/", "") + "/" + Json.str(i, "name"), node == null ? "" : node));
                }
            }
            page = Json.str(json, "nextPageToken") == null ? "" : Json.str(json, "nextPageToken");
        } while (!page.isEmpty());
        return out;
    }

    @Override public boolean supportsPtr() { return false; }

    @Override public void setPtr(ServerInfo server, String hostname) { /* only after proving the domain at Google */ }

    // ───────── Sizes ─────────

    private static final Pattern SIZE = Pattern.compile("^e2-(micro|small|medium|standard-[248])$");

    /** E2, the affordable series. Google only has prices per part (processor, memory): monthly is null. */
    public static List<Catalog.SizeOption> fetchSizes(Map<String, Object> f, String zone) throws IOException {
        Account a = account(f);
        List<Catalog.SizeOption> out = new ArrayList<>();
        String page = "";
        do {
            Object json = gce(a, "GET", "/zones/" + zone + "/machineTypes?maxResults=500" + (page.isEmpty() ? "" : "&pageToken=" + Bytes.encodeURIComponent(page)), null).json;
            for (Object t : Json.listAt(json, "items")) {
                String name = Json.str(t, "name");
                if (name == null || !SIZE.matcher(name).find() || Json.truthy(Json.path(t, "deprecated"))) continue;
                double cpus = Catalog.d(Json.path(t, "guestCpus")), ram = Catalog.d(Json.path(t, "memoryMb")) / 1024;
                out.add(new Catalog.SizeOption(name, AwsProvider.sizeLabel(cpus, ram), ram, cpus, null));
            }
            page = Json.str(json, "nextPageToken") == null ? "" : Json.str(json, "nextPageToken");
        } while (!page.isEmpty());
        if (out.isEmpty()) throw new IOException("Google geeft hier geen geschikte formaten");
        AwsProvider.sortSizes(out);
        return out;
    }

    // ───────── Sleutels controleren (read-only; googleCheck in adapters/google.ts) ─────────

    public static List<Object> check(Map<String, Object> f) {
        Account a;
        String token;
        try {
            a = account(f);
            token = token(a);
        } catch (IOException e) {
            return KeyCheck.loginFailed(e.getMessage(), "servers", KeyCheck.SERVERS, "sizes", KeyCheck.SIZES, "rights", KeyCheck.RIGHTS);
        }
        KeyCheck.Look s = KeyCheck.look(root(a) + "/aggregated/instances?maxResults=1", Http.headers("authorization", "Bearer " + token));
        Map<String, Object> sizes;
        try {
            sizes = KeyCheck.row("sizes", KeyCheck.SIZES, true, fetchSizes(f, ZONES.keySet().iterator().next()).size() + " formaten; prijzen geeft Google niet per server door");
        } catch (IOException e) {
            sizes = KeyCheck.row("sizes", KeyCheck.SIZES, false, e.getMessage());
        }
        return Json.list(KeyCheck.row("login", KeyCheck.LOGIN, true),
                s.good() ? KeyCheck.row("servers", KeyCheck.SERVERS, true) : KeyCheck.row("servers", KeyCheck.SERVERS, false, Json.truthy(Json.path(s.json, "error")) ? reason(s.status, s.json) : KeyCheck.failText(s)),
                sizes, KeyCheck.row("rights", KeyCheck.RIGHTS, null, KeyCheck.RIGHTS_HIDDEN));
    }
}
