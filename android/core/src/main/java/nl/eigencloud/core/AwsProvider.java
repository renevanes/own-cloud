package nl.eigencloud.core;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.net.URI;
import java.text.SimpleDateFormat;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.Comparator;
import java.util.Date;
import java.util.HashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.TimeZone;
import java.util.TreeMap;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import java.util.zip.GZIPOutputStream;

/**
 * Amazon Web Services: servers (adapters/aws.ts) through the EC2 Query API (version 2016-11-15, answers in XML), only
 * regions in the EU that every account can use. Reading is GET, changing is POST; every request is signed with
 * Signature Version 4. Config: accessKey, secretKey, diskGb?. Storage is S3 ({@link S3Store}).
 */
public final class AwsProvider implements Provider {
    public static final List<String> REGIONS = Collections.unmodifiableList(Arrays.asList("eu-central-1", "eu-west-1", "eu-west-3", "eu-north-1"));

    /** Time between polls of a starting server, and how many (awsTiming; tests set pollMs to 0). */
    public static volatile long pollMs = 2000;
    public static volatile int polls = 90;

    static final Adapters.Adapter ADAPTER = new Adapters.Adapter("aws",
            new Adapters.Servers(AwsProvider::new, AwsProvider::fetchSizes, AwsProvider::check), true, null);

    /**
     * Ports open from outside at AWS, Azure and Google (OPEN_PORTS in adapters/http.ts): mail, web and the traffic between the
     * servers (7946). What a server really uses is up to ufw on the server; SSH (22) is left out on purpose.
     */
    static final List<Integer> OPEN_PORTS = Collections.unmodifiableList(Arrays.asList(25, 80, 443, 465, 993, 7946));

    private static final String GROUP = "eigen-cloud";
    /** Canonical, the maker of Ubuntu. */
    private static final String CANONICAL = "099720109477";
    private static final String IMAGE = "ubuntu/images/hvm-ssd-gp3/ubuntu-noble-24.04-amd64-server-*";
    private static final String[] TYPES = {"t3.*", "m7i.large", "m7i.xlarge", "m7i.2xlarge"};

    private static final String KEY_HELP = "AWS herkent deze sleutel niet. Controleer toegangssleutel en geheime sleutel (AWS-console → IAM → Gebruikers → je gebruiker → Beveiligingsreferenties).";
    private static final String RIGHTS_HELP = "Deze sleutel mag dit niet. Geef de gebruiker in IAM het beleid AmazonEC2FullAccess (of de kortere lijst uit PROVIDERS.md).";

    /** An error answer of EC2: HTTP status and AWS error code. */
    static final class AwsException extends IOException {
        private static final long serialVersionUID = 1L;
        final int status;
        final String code;

        AwsException(String message, int status, String code) {
            super(message);
            this.status = status;
            this.code = code;
        }
    }

    private final Map<String, Object> cfg;
    private final Map<String, String> groups = new HashMap<>();

    public AwsProvider(Map<String, Object> cfg) { this.cfg = cfg; }

    @Override public String name() { return "aws"; }

    @Override
    public String country(String region) {
        switch (region) {
            case "eu-west-1": return "IE";
            case "eu-west-3": return "FR";
            case "eu-north-1": return "SE";
            default: return "DE";
        }
    }

    // ───────── Signing and XML ─────────

    private static String base(String region) { return Endpoints.AWS.replace("{region}", region); }

    private static String enc(String s) {
        return Bytes.encodeURIComponent(s).replace("!", "%21").replace("'", "%27").replace("(", "%28").replace(")", "%29").replace("*", "%2A");
    }

    /** Parameters as a query or form, sorted by name (awsQuery). */
    static String query(Map<String, String> p) {
        StringBuilder b = new StringBuilder();
        for (Map.Entry<String, String> e : new TreeMap<>(p).entrySet()) b.append(b.length() == 0 ? "" : "&").append(enc(e.getKey())).append('=').append(enc(e.getValue()));
        return b.toString();
    }

    /** Headers with a Signature V4 (awsSign); {@code date} as yyyyMMddTHHmmssZ. "host" is signed but set by the platform. */
    static Map<String, String> sign(String method, String url, String body, String accessKey, String secretKey, String region, String service, String date) {
        URI u = URI.create(url);
        int port = u.getPort();
        String host = u.getHost().toLowerCase(Locale.ROOT) + (port < 0 ? "" : ":" + port);
        String path = u.getRawPath() == null || u.getRawPath().isEmpty() ? "/" : u.getRawPath();
        Map<String, String> signed = new TreeMap<>();
        signed.put("host", host);
        signed.put("x-amz-date", date);
        if (!body.isEmpty()) signed.put("content-type", "application/x-www-form-urlencoded; charset=utf-8");
        StringBuilder lines = new StringBuilder();
        for (Map.Entry<String, String> e : signed.entrySet()) lines.append(e.getKey()).append(':').append(e.getValue()).append('\n');
        String names = String.join(";", signed.keySet());
        String canon = method + "\n" + path + "\n" + (u.getRawQuery() == null ? "" : u.getRawQuery()) + "\n" + lines + "\n" + names + "\n" + Bytes.sha256Hex(Bytes.utf8(body));
        String day = Bytes.head(date, 8), scope = day + "/" + region + "/" + service + "/aws4_request";
        byte[] key = Bytes.hmacSha256(Bytes.hmacSha256(Bytes.hmacSha256(Bytes.hmacSha256(Bytes.utf8("AWS4" + secretKey), day), region), service), "aws4_request");
        String signature = Bytes.hex(Bytes.hmacSha256(key, "AWS4-HMAC-SHA256\n" + date + "\n" + scope + "\n" + Bytes.sha256Hex(Bytes.utf8(canon))));
        signed.remove("host");
        signed.put("authorization", "AWS4-HMAC-SHA256 Credential=" + accessKey + "/" + scope + ", SignedHeaders=" + names + ", Signature=" + signature);
        return signed;
    }

    private static String now() {
        SimpleDateFormat f = new SimpleDateFormat("yyyyMMdd'T'HHmmss'Z'", Locale.ROOT);
        f.setTimeZone(TimeZone.getTimeZone("UTC"));
        return f.format(new Date());
    }

    private static final Pattern ENTITY = Pattern.compile("&(lt|gt|quot|apos|#x?[0-9a-fA-F]+|amp);");

    private static final class Frame {
        final Map<String, Object> obj = Json.obj();
        final List<Object> items = new ArrayList<>();
        final StringBuilder text = new StringBuilder();

        Object value() { return !items.isEmpty() ? items : !obj.isEmpty() ? obj : unescape(text.toString().trim()); }
    }

    private static String unescape(String s) {
        Matcher m = ENTITY.matcher(s);
        StringBuffer b = new StringBuffer();
        while (m.find()) {
            String e = m.group(1), r;
            switch (e) {
                case "lt": r = "<"; break;
                case "gt": r = ">"; break;
                case "quot": r = "\""; break;
                case "apos": r = "'"; break;
                case "amp": r = "&"; break;
                default: r = new String(Character.toChars(e.charAt(1) == 'x' ? Integer.parseInt(e.substring(2), 16) : Integer.parseInt(e.substring(1))));
            }
            m.appendReplacement(b, Matcher.quoteReplacement(r));
        }
        return m.appendTail(b).toString();
    }

    /**
     * EC2's XML to plain data (parseXml): an element with children is a map, a list of &lt;item&gt; a list, the rest text.
     * Returns the content of the outer element (null when this is not complete XML). An empty list is "": use listAt.
     */
    static Object parseXml(String xml) {
        List<Frame> stack = new ArrayList<>();
        stack.add(new Frame());
        Object root = null;
        // No big regex on purpose: this stays fast on a strange answer too.
        for (int i = 0; i < xml.length();) {
            int lt = xml.indexOf('<', i);
            if (lt < 0) break;
            stack.get(stack.size() - 1).text.append(xml, i, lt);
            String stop = xml.startsWith("<?", lt) ? "?>" : xml.startsWith("<!--", lt) ? "-->" : ">";
            int end = xml.indexOf(stop, lt);
            if (end < 0) break;
            i = end + stop.length();
            if (!">".equals(stop)) continue;
            boolean close = xml.startsWith("</", lt);
            String inner = xml.substring(Math.min(end, lt + (close ? 2 : 1)), end), name = inner.split("[\\s/]", 2)[0];
            if (!close) stack.add(new Frame());
            if (close || inner.endsWith("/")) {
                if (stack.size() < 2) break;
                Object v = stack.remove(stack.size() - 1).value();
                Frame up = stack.get(stack.size() - 1);
                if ("item".equals(name)) up.items.add(v); else up.obj.put(name, v);
                if (stack.size() == 1) root = v;
            }
        }
        return root;
    }

    private static Object problem(Object x) {
        Object e = Json.path(x, "Errors", "Error");
        return e != null ? e : Json.path(x, "Error");
    }

    private static String text(Object x, String key) { String s = Json.str(x, key); return s == null ? "" : s; }

    private static boolean wrongKey(int status, String code) {
        return status == 401 || Arrays.asList("AuthFailure", "InvalidClientTokenId", "SignatureDoesNotMatch", "UnrecognizedClientException").contains(code);
    }

    private static AwsException explain(String action, int status, String body) {
        Object e = problem(parseXml(body));
        String code = text(e, "Code"), message = text(e, "Message");
        String why = wrongKey(status, code) ? KEY_HELP
                : "UnauthorizedOperation".equals(code) ? RIGHTS_HELP
                : "RequestExpired".equals(code) ? "De klok van dit apparaat loopt niet gelijk; AWS weigert het verzoek."
                : !message.isEmpty() ? message : "fout " + status;
        return new AwsException("AWS (" + action + "): " + why + (code.isEmpty() ? "" : " [" + code + "]"), status, code);
    }

    private static Map<String, String> sign(Map<String, Object> cfg, String method, String url, String body, String region) {
        return sign(method, url, body, Adapters.fieldJs(cfg, "accessKey"), Adapters.fieldJs(cfg, "secretKey"), region, "ec2", now());
    }

    private static Map<String, String> params(String... kv) {
        Map<String, String> m = new TreeMap<>();
        for (int i = 0; i + 1 < kv.length; i += 2) m.put(kv[i], kv[i + 1]);
        return m;
    }

    private static String fullQuery(String action, Map<String, String> params) {
        Map<String, String> p = new TreeMap<>(params);
        p.put("Action", action);
        p.put("Version", "2016-11-15");
        return query(p);
    }

    /** One EC2 action: Describe… with GET, the rest with POST. */
    private static Object ec2(Map<String, Object> cfg, String region, String action, Map<String, String> params) throws IOException {
        String q = fullQuery(action, params);
        boolean get = action.startsWith("Describe");
        String method = get ? "GET" : "POST", url = base(region) + "/" + (get ? "?" + q : ""), body = get ? "" : q;
        Http.Response r = Http.request(method, url, sign(cfg, method, url, body, region), get ? null : Bytes.utf8(body), ProviderApi.TIMEOUT_MS);
        if (!r.ok()) throw explain(action, r.status, r.text());
        return parseXml(r.text());
    }

    private Object ec2(String region, String action, Map<String, String> params) throws IOException { return ec2(cfg, region, action, params); }

    /** All pages of a list. */
    private static List<Object> all(Map<String, Object> cfg, String region, String action, Map<String, String> params, String list) throws IOException {
        List<Object> out = new ArrayList<>();
        Map<String, String> p = new TreeMap<>(params);
        while (true) {
            Object x = ec2(cfg, region, action, p);
            out.addAll(Json.listAt(x, list));
            String token = text(x, "nextToken");
            if (token.isEmpty()) return out;
            p.put("NextToken", token);
        }
    }

    private static Map<String, String> filter(Map<String, String> p, int n, String name, String... values) {
        p.put("Filter." + n + ".Name", name);
        for (int i = 0; i < values.length; i++) p.put("Filter." + n + ".Value." + (i + 1), values[i]);
        return p;
    }

    /** EC2 takes at most 16 KB (before base64). Larger scripts are gzipped; cloud-init unpacks them itself (awsUserData). */
    static String userData(String script) throws IOException {
        byte[] raw = Bytes.utf8(script);
        if (raw.length > 16_000) {
            ByteArrayOutputStream b = new ByteArrayOutputStream();
            try (GZIPOutputStream z = new GZIPOutputStream(b)) { z.write(raw); }
            raw = b.toByteArray();
        }
        return Bytes.base64(raw);
    }

    // ───────── Servers ─────────

    /** Canonical's newest Ubuntu 24.04 image. */
    private String image(String region) throws IOException {
        Map<String, String> p = filter(filter(params("Owner.1", CANONICAL), 1, "name", IMAGE), 2, "state", "available");
        Object best = null;
        for (Object i : all(cfg, region, "DescribeImages", p, "imagesSet")) {
            if (best == null || text(i, "creationDate").compareTo(text(best, "creationDate")) > 0) best = i;
        }
        if (best == null) throw new IOException("AWS: geen Ubuntu 24.04 gevonden in " + region);
        return text(best, "imageId");
    }

    private String findGroup(String region, String vpc) throws IOException {
        return Json.str(ec2(region, "DescribeSecurityGroups", filter(filter(params(), 1, "group-name", GROUP), 2, "vpc-id", vpc)), "securityGroupInfo", 0, "groupId");
    }

    /** One security group "eigen-cloud" per region, with only the ports of Eigen Cloud. */
    private String group(String region) throws IOException {
        String hit = groups.get(region);
        if (hit != null) return hit;
        String vpc = Json.str(ec2(region, "DescribeVpcs", filter(params(), 1, "is-default", "true")), "vpcSet", 0, "vpcId");
        if (vpc == null) throw new IOException("AWS: er is geen standaardnetwerk in " + region + ". Maak het aan: AWS-console → VPC → Uw VPC's → Acties → Standaard-VPC maken.");
        String id = findGroup(region, vpc);
        if (id == null) {
            try {
                id = Json.str(ec2(region, "CreateSecurityGroup", params("GroupName", GROUP, "GroupDescription", "Eigen Cloud: mail, web en verkeer tussen de servers", "VpcId", vpc)), "groupId");
            } catch (AwsException e) {
                // Another server that started at the same time was just earlier.
                if (!"InvalidGroup.Duplicate".equals(e.code) || (id = findGroup(region, vpc)) == null) throw e;
            }
        }
        if (id == null) throw new IOException("AWS: security group aanmaken mislukt");
        // Always ask: a group whose rules failed earlier is repaired this way.
        Map<String, String> rules = params("GroupId", id);
        int n = 0;
        for (int port : OPEN_PORTS) rule(rules, ++n, "tcp", port);
        rule(rules, ++n, "icmp", -1);
        try {
            ec2(region, "AuthorizeSecurityGroupIngress", rules);
        } catch (AwsException e) {
            if (!"InvalidPermission.Duplicate".equals(e.code)) throw e;
        }
        groups.put(region, id);
        return id;
    }

    private static void rule(Map<String, String> p, int n, String proto, int port) {
        String k = "IpPermissions." + n;
        p.put(k + ".IpProtocol", proto);
        p.put(k + ".FromPort", String.valueOf(port));
        p.put(k + ".ToPort", String.valueOf(port));
        p.put(k + ".IpRanges.1.CidrIp", "0.0.0.0/0");
    }

    /** Disk size from the settings, or the default (cfg.diskGb). */
    static int diskGb(Map<String, Object> cfg, int dflt) {
        try {
            int n = (int) Double.parseDouble(Adapters.field(cfg, "diskGb"));
            return n > 0 ? n : dflt;
        } catch (NumberFormatException e) {
            return dflt;
        }
    }

    @Override
    public ServerInfo create(CreateSpec s) throws IOException {
        String region = s.region, image = image(region), group = group(region);
        Map<String, String> p = params("ImageId", image, "InstanceType", s.size, "MinCount", "1", "MaxCount", "1", "UserData", userData(s.userData),
                "NetworkInterface.1.DeviceIndex", "0", "NetworkInterface.1.AssociatePublicIpAddress", "true", "NetworkInterface.1.DeleteOnTermination", "true", "NetworkInterface.1.SecurityGroupId.1", group,
                "BlockDeviceMapping.1.DeviceName", "/dev/sda1", "BlockDeviceMapping.1.Ebs.VolumeSize", String.valueOf(diskGb(cfg, 25)), "BlockDeviceMapping.1.Ebs.VolumeType", "gp3",
                "BlockDeviceMapping.1.Ebs.Encrypted", "true", "BlockDeviceMapping.1.Ebs.DeleteOnTermination", "true",
                "MetadataOptions.HttpTokens", "required", "MetadataOptions.HttpEndpoint", "enabled");
        // t3 otherwise charges extra processor time by itself when busy ("unlimited").
        if (s.size.matches("t\\d.*")) p.put("CreditSpecification.CpuCredits", "standard");
        String[][] tags = {{"Name", s.cluster + "-" + s.nodeId}, {"cluster", s.cluster}, {"node", s.nodeId}, {"kind", s.kind}};
        String[] types = {"instance", "volume"};
        for (int n = 0; n < types.length; n++) {
            p.put("TagSpecification." + (n + 1) + ".ResourceType", types[n]);
            for (int i = 0; i < tags.length; i++) {
                p.put("TagSpecification." + (n + 1) + ".Tag." + (i + 1) + ".Key", tags[i][0]);
                p.put("TagSpecification." + (n + 1) + ".Tag." + (i + 1) + ".Value", tags[i][1]);
            }
        }
        String id = Json.str(ec2(region, "RunInstances", p), "instancesSet", 0, "instanceId");
        if (id == null) throw new IOException("AWS: geen server-id in het antwoord");
        ServerInfo info = new ServerInfo();
        info.serverId = region + "/" + id;
        try {
            info.ipv4 = address(region, id);
        } catch (IOException e) {
            try { destroy(info.serverId); } catch (IOException e2) { e.addSuppressed(e2); }
            throw e;
        }
        info.country = country(region);
        return info;
    }

    /** The public address comes when the server starts; a server just made can be "unknown" for a moment. */
    private String address(String region, String id) throws IOException {
        for (int i = 0; i < polls; i++) {
            try {
                Object inst = Json.path(ec2(region, "DescribeInstances", params("InstanceId.1", id)), "reservationSet", 0, "instancesSet", 0);
                if (!text(inst, "ipAddress").isEmpty()) return text(inst, "ipAddress");
                String state = Json.str(inst, "instanceState", "name"), why = Json.str(inst, "stateReason", "message");
                if ("terminated".equals(state) || "shutting-down".equals(state)) throw new IOException("AWS stopte de server meteen weer" + (Json.truthy(why) ? ": " + why : ""));
            } catch (AwsException e) {
                if (!"InvalidInstanceID.NotFound".equals(e.code)) throw e;
            }
            ProviderApi.sleep(pollMs);
        }
        throw new IOException("AWS: de server kreeg geen publiek adres");
    }

    @Override
    public void destroy(String serverId) throws IOException {
        String[] p = serverId.split("/", -1);
        try {
            ec2(p[0], "TerminateInstances", params("InstanceId.1", p.length > 1 ? p[1] : "undefined"));
        } catch (AwsException e) {
            if (!"InvalidInstanceID.NotFound".equals(e.code)) throw e;
        }
    }

    @Override
    public List<ServerRef> list(String cluster) throws IOException {
        List<ServerRef> out = new ArrayList<>();
        List<IOException> errors = new ArrayList<>();
        for (String region : REGIONS) {
            try {
                Map<String, String> p = filter(filter(params(), 1, "tag:cluster", cluster), 2, "instance-state-name", "pending", "running", "stopping", "stopped");
                for (Object r : all(cfg, region, "DescribeInstances", p, "reservationSet")) {
                    for (Object i : Json.listAt(r, "instancesSet")) {
                        String node = "";
                        for (Object t : Json.listAt(i, "tagSet")) if ("node".equals(Json.str(t, "key"))) node = text(t, "value");
                        out.add(new ServerRef(region + "/" + text(i, "instanceId"), node));
                    }
                }
            } catch (AwsException e) {
                if (e.status == 401 || e.status == 403) throw e;
                errors.add(e);
            } catch (IOException e) {
                errors.add(e);
            }
        }
        if (errors.size() == REGIONS.size()) throw errors.get(0);
        return out;
    }

    @Override public boolean supportsPtr() { return false; }

    @Override public void setPtr(ServerInfo server, String hostname) { /* only through a request to AWS */ }

    // ───────── Sizes ─────────

    /** By memory, processors and name. */
    static void sortSizes(List<Catalog.SizeOption> l) {
        Collections.sort(l, Comparator.<Catalog.SizeOption>comparingDouble(o -> o.ramGb).thenComparingDouble(o -> o.cpus).thenComparing(o -> o.size));
    }

    static String sizeLabel(double cpus, double ramGb) { return Json.numberToString(cpus) + " vCPU, " + Json.numberToString(ramGb) + " GB"; }

    /** Sizes with at least 1 GB. AWS prices are in dollars and need extra rights: monthly is null. */
    public static List<Catalog.SizeOption> fetchSizes(Map<String, Object> cfg, String region) throws IOException {
        List<Catalog.SizeOption> out = new ArrayList<>();
        Map<String, String> p = filter(filter(params(), 1, "instance-type", TYPES), 2, "processor-info.supported-architecture", "x86_64");
        for (Object t : all(cfg, region, "DescribeInstanceTypes", p, "instanceTypeSet")) {
            double cpus = Catalog.d(Json.path(t, "vCpuInfo", "defaultVCpus")), ram = Catalog.d(Json.path(t, "memoryInfo", "sizeInMiB")) / 1024;
            if (ram >= 1) out.add(new Catalog.SizeOption(text(t, "instanceType"), sizeLabel(cpus, ram), ram, cpus, null));
        }
        if (out.isEmpty()) throw new IOException("AWS geeft hier geen geschikte formaten");
        sortSizes(out);
        return out;
    }

    // ───────── Sleutels controleren (read-only; awsCheck in adapters/aws.ts) ─────────

    public static List<Object> check(Map<String, Object> f) {
        String region = REGIONS.get(0), url = base(region) + "/?" + fullQuery("DescribeInstances", params("MaxResults", "5"));
        KeyCheck.Look s = KeyCheck.look(url, sign(f, "GET", url, "", region));
        Object e = problem(parseXml(s.text));
        String code = text(e, "Code");
        String[] rest = {"servers", KeyCheck.SERVERS, "sizes", KeyCheck.SIZES, "rights", KeyCheck.RIGHTS};
        if (wrongKey(s.status, code)) return KeyCheck.loginFailed(KEY_HELP, rest);
        if (!s.good() && !"UnauthorizedOperation".equals(code)) {
            return KeyCheck.loginFailed(code.isEmpty() ? KeyCheck.failText(s) : "AWS antwoordde met " + code + ": " + text(e, "Message"), rest);
        }
        Map<String, Object> sizes;
        try {
            sizes = KeyCheck.row("sizes", KeyCheck.SIZES, true, fetchSizes(f, region).size() + " formaten; prijzen in euro geeft AWS niet door");
        } catch (IOException x) {
            sizes = KeyCheck.row("sizes", KeyCheck.SIZES, false, x.getMessage());
        }
        return Json.list(KeyCheck.row("login", KeyCheck.LOGIN, true),
                s.good() ? KeyCheck.row("servers", KeyCheck.SERVERS, true) : KeyCheck.row("servers", KeyCheck.SERVERS, false, RIGHTS_HELP),
                sizes, KeyCheck.row("rights", KeyCheck.RIGHTS, null, KeyCheck.RIGHTS_HIDDEN));
    }
}
