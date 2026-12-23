package nl.eigencloud.core;

import java.io.ByteArrayInputStream;
import java.security.KeyPair;
import java.security.KeyPairGenerator;
import java.security.Signature;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Base64;
import java.util.List;
import java.util.Map;
import java.util.TreeMap;
import java.util.zip.GZIPInputStream;

/**
 * AWS, Azure and Google Cloud against fake APIs (port of test/grote-clouds.test.ts; never real accounts). The fakes check
 * that a request is signed and that the token is right.
 */
public class GroteCloudsTest {
    static final Map<String, Object> AWS = Json.obj("accessKey", "AKIAIOSFODNN7EXAMPLE", "secretKey", "wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY");
    static final Map<String, Object> AZURE = Json.obj("tenantId", "t-1", "clientId", "c-1", "clientSecret", "geheim", "subscriptionId", "s-1");
    static final String SCRIPT = "#cloud-config\n# hé\n";

    static Provider.CreateSpec spec(String region, String size) { return new Provider.CreateSpec("eigen", "n-1", "data", region, size, SCRIPT); }

    static FakeApi.Reply json(int status, Object j) { return new FakeApi.Reply(status, Json.stringify(j), "application/json"); }

    static FakeApi.Reply xml(String action, String inner) {
        return new FakeApi.Reply(200, "<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n<" + action + "Response xmlns=\"http://ec2.amazonaws.com/doc/2016-11-15/\"><requestId>r</requestId>" + inner + "</" + action + "Response>", "text/xml");
    }

    static FakeApi.Reply awsFail(int status, String code) {
        return new FakeApi.Reply(status, "<?xml version=\"1.0\"?>\n<Response><Errors><Error><Code>" + code + "</Code><Message>nee</Message></Error></Errors></Response>", "text/xml");
    }

    static Map<String, String> form(String q) {
        Map<String, String> m = new TreeMap<>();
        for (String kv : q.split("&")) { int i = kv.indexOf('='); m.put(Bytes.decodeURIComponent(kv.substring(0, i)), Bytes.decodeURIComponent(kv.substring(i + 1))); }
        return m;
    }

    static List<String> refs(Provider p) throws Exception {
        List<String> l = new ArrayList<>();
        for (Provider.ServerRef r : p.list("eigen")) l.add(r.toString());
        return l;
    }

    public static void main(String[] args) {
        T.main("GroteCloudsTest", () -> {
            AwsProvider.pollMs = AzureProvider.pollMs = GoogleProvider.pollMs = 0;
            try (FakeApi api = new FakeApi()) {
                Endpoints.AWS = api.base() + "/{region}";
                Endpoints.AZURE_LOGIN = api.base() + "/login";
                Endpoints.AZURE = api.base() + "/arm";
                Endpoints.AZURE_PRICES = api.base() + "/prijzen";
                Endpoints.GOOGLE_TOKEN = api.base() + "/token";
                Endpoints.GOOGLE = api.base() + "/gce";
                awsHelpers();
                aws(api);
                azure(api);
                azureSizes(api);
                google(api);
            } finally {
                Endpoints.reset();
            }
        });
    }

    // ───────── AWS ─────────

    static void awsHelpers() throws Exception {
        // The same signatures as botocore (AWS's own software) and the TypeScript test.
        T.eq("AWS4-HMAC-SHA256 Credential=AKIAIOSFODNN7EXAMPLE/20261223/eu-central-1/ec2/aws4_request, SignedHeaders=host;x-amz-date, Signature=93f99b5c6ee4b33d6a8d4d25aa873970ff414c3136ff897d60e6842e893b347a",
                sig("GET", "https://ec2.eu-central-1.amazonaws.com/?Action=DescribeInstances&Filter.1.Name=tag%3Acluster&Filter.1.Value.1=van%20es%2A%27&Version=2016-11-15", "", "eu-central-1"), "signature GET");
        T.eq("AWS4-HMAC-SHA256 Credential=AKIAIOSFODNN7EXAMPLE/20261223/eu-north-1/ec2/aws4_request, SignedHeaders=content-type;host;x-amz-date, Signature=a8a0b7dbbd782060d3889a555be9f207e5f5de5b1a2183afcce5274930b8b616",
                sig("POST", "https://ec2.eu-north-1.amazonaws.com/", "Action=TerminateInstances&InstanceId.1=i-0abc&Version=2016-11-15", "eu-north-1"), "signature POST");
        Map<String, String> q = new TreeMap<>();
        q.put("Version", "2016-11-15"); q.put("Filter.1.Value.1", "van es*'"); q.put("Action", "DescribeInstances"); q.put("Filter.1.Name", "tag:cluster");
        T.eq("Action=DescribeInstances&Filter.1.Name=tag%3Acluster&Filter.1.Value.1=van%20es%2A%27&Version=2016-11-15", AwsProvider.query(q), "query");
        T.eq("{\"leeg\":\"\",\"set\":[{\"a\":\"1\",\"tagSet\":[{\"key\":\"k\",\"value\":\"a & b €\"}]},{\"a\":\"2\"}],\"n\":\"t\"}", Json.stringify(AwsProvider.parseXml(
                "<?xml version=\"1.0\"?><R xmlns=\"x\"><!-- a --><leeg/><set><item><a>1</a><tagSet><item><key>k</key><value>a &amp; b &#x20AC;</value></item></tagSet></item><item><a>2</a></item></set><n> t </n></R>")), "XML");
        for (String bad : new String[] {"", "geen xml", "</a>", "<a><b>"}) T.eq(null, AwsProvider.parseXml(bad), "broken XML: " + bad);
        T.eq("#cloud-config\n", Bytes.utf8(Bytes.fromBase64(AwsProvider.userData("#cloud-config\n"))), "small script as is");
        StringBuilder big = new StringBuilder("#cloud-config\n");
        for (int i = 0; i < 2000; i++) big.append("regel met tekst\n");
        byte[] packed = Bytes.fromBase64(AwsProvider.userData(big.toString()));
        T.check(packed.length < 16_384, "big script fits");
        T.eq(big.toString(), Bytes.utf8(Bytes.readAll(new GZIPInputStream(new ByteArrayInputStream(packed)))), "big script gzipped");
    }

    static String sig(String method, String url, String body, String region) {
        return AwsProvider.sign(method, url, body, (String) AWS.get("accessKey"), (String) AWS.get("secretKey"), region, "ec2", "20261223T140506Z").get("authorization");
    }

    static Map<String, String> awsCall(FakeApi api, FakeApi.Call c) {
        String region = c.path.replace("/", ""), url = api.base() + c.url();
        T.eq(AwsProvider.sign(c.method, url, c.rawBody, (String) AWS.get("accessKey"), (String) AWS.get("secretKey"), region, "ec2", c.headers.get("x-amz-date")).get("authorization"), c.headers.get("authorization"), "signed: " + c);
        Map<String, String> p = form("GET".equals(c.method) ? c.query : c.rawBody);
        T.eq(p.get("Action").startsWith("Describe") ? "GET" : "POST", c.method, p.get("Action"));
        return p;
    }

    static void aws(FakeApi api) throws Exception {
        boolean[] group = {false};
        int[] polls = {0};
        List<Map<String, String>> sent = new ArrayList<>();
        api.reset();
        api.on(".*", c -> {
            Map<String, String> p = awsCall(api, c);
            sent.add(p);
            String a = p.get("Action");
            switch (a) {
                case "DescribeImages": return xml(a, "<imagesSet><item><imageId>ami-oud</imageId><creationDate>2026-01-01</creationDate></item><item><imageId>ami-nieuw</imageId><creationDate>2026-12-01</creationDate></item></imagesSet>");
                case "DescribeVpcs": return xml(a, "<vpcSet><item><vpcId>vpc-1</vpcId></item></vpcSet>");
                case "DescribeSecurityGroups": return xml(a, group[0] ? "<securityGroupInfo><item><groupId>sg-1</groupId></item></securityGroupInfo>" : "<securityGroupInfo/>");
                case "CreateSecurityGroup": group[0] = true; return awsFail(400, "InvalidGroup.Duplicate"); // another server was just earlier
                case "AuthorizeSecurityGroupIngress": return awsFail(400, "InvalidPermission.Duplicate");
                case "RunInstances": return xml(a, "<instancesSet><item><instanceId>i-1</instanceId></item></instancesSet>");
                case "DescribeInstances":
                    if (p.containsKey("InstanceId.1")) {
                        if (++polls[0] == 1) return awsFail(400, "InvalidInstanceID.NotFound");
                        return xml(a, "<reservationSet><item><instancesSet><item><instanceId>i-1</instanceId>" + (polls[0] > 2 ? "<ipAddress>192.0.2.7</ipAddress>" : "") + "</item></instancesSet></item></reservationSet>");
                    }
                    if (!c.path.contains("eu-central-1")) return c.path.contains("eu-west-1") ? awsFail(500, "InternalError") : xml(a, "<reservationSet/>");
                    return p.containsKey("NextToken") ? xml(a, "<reservationSet><item><instancesSet><item><instanceId>i-2</instanceId><tagSet/></item></instancesSet></item></reservationSet>")
                            : xml(a, "<reservationSet><item><instancesSet><item><instanceId>i-1</instanceId><tagSet><item><key>node</key><value>n-1</value></item></tagSet></item></instancesSet></item></reservationSet><nextToken>t/2=</nextToken>");
                case "TerminateInstances": return "i-1".equals(p.get("InstanceId.1")) ? xml(a, "") : awsFail(400, "InvalidInstanceID.NotFound");
                default: return awsFail(400, "Onbekend");
            }
        });
        Provider p = new AwsProvider(AWS);
        T.eq("{\"serverId\":\"eu-central-1/i-1\",\"ipv4\":\"192.0.2.7\",\"country\":\"DE\"}", p.create(spec("eu-central-1", "t3.small")).toString(), "AWS create");
        Map<String, String> run = null, rules = null;
        for (Map<String, String> x : sent) { if ("RunInstances".equals(x.get("Action"))) run = x; if ("AuthorizeSecurityGroupIngress".equals(x.get("Action"))) rules = x; }
        T.eq("ami-nieuw sg-1 true required standard n-1", String.join(" ", run.get("ImageId"), run.get("NetworkInterface.1.SecurityGroupId.1"), run.get("BlockDeviceMapping.1.Ebs.Encrypted"),
                run.get("MetadataOptions.HttpTokens"), run.get("CreditSpecification.CpuCredits"), run.get("TagSpecification.1.Tag.3.Value")), "AWS: how the server is made");
        T.eq(SCRIPT, Bytes.utf8(Bytes.fromBase64(run.get("UserData"))), "AWS: user data");
        List<String> ports = new ArrayList<>();
        for (int i = 1; rules.containsKey("IpPermissions." + i + ".FromPort"); i++) ports.add(rules.get("IpPermissions." + i + ".FromPort"));
        T.eq("[25, 80, 443, 465, 993, 7946, -1]", ports.toString(), "AWS: only our ports (and ping)");
        T.eq("[eu-central-1/i-1/n-1, eu-central-1/i-2/]", refs(p).toString(), "AWS list: all pages, one region down is fine");
        p.destroy("eu-central-1/i-1");
        p.destroy("eu-central-1/i-weg");

        api.reset();
        api.on(".*", c -> awsFail(401, "AuthFailure"));
        T.throwsWith("AWS herkent deze sleutel niet", () -> p.list("eigen"), "AWS: wrong key");
        T.throwsWith("AWS herkent deze sleutel niet", () -> p.destroy("eu-central-1/i-1"), "AWS: wrong key on POST");
        api.reset();
        api.on("DescribeImages", c -> xml("x", "<imagesSet><item><imageId>a</imageId></item></imagesSet>"));
        api.on(".*", c -> xml("x", "<vpcSet/>"));
        T.throwsWith("geen standaardnetwerk in eu-west-1", () -> new AwsProvider(AWS).create(spec("eu-west-1", "t3.small")), "AWS: no default VPC");
        api.reset();
        api.on(".*", c -> xml("x", "<instanceTypeSet><item><instanceType>t3.small</instanceType><vCpuInfo><defaultVCpus>2</defaultVCpus></vCpuInfo><memoryInfo><sizeInMiB>2048</sizeInMiB></memoryInfo></item>"
                + "<item><instanceType>t3.nano</instanceType><vCpuInfo><defaultVCpus>2</defaultVCpus></vCpuInfo><memoryInfo><sizeInMiB>512</sizeInMiB></memoryInfo></item></instanceTypeSet>"));
        List<Catalog.SizeOption> sizes = AwsProvider.fetchSizes(AWS, "eu-west-1");
        T.eq("{\"size\":\"t3.small\",\"label\":\"2 vCPU, 2 GB\",\"ramGb\":2,\"cpus\":2,\"monthly\":null}", Json.stringify(sizes.get(0).toJson()), "AWS size");
        T.eq(1, sizes.size(), "AWS: too small left out");
    }

    // ───────── Azure ─────────

    static void azureLogin(FakeApi api) {
        api.on("^POST /login/", c -> {
            T.eq("/login/t-1/oauth2/v2.0/token", c.path, "Azure login path");
            T.eq("{client_id=c-1, client_secret=geheim, grant_type=client_credentials, scope=https://management.azure.com/.default}", form(c.rawBody).toString(), "Azure login");
            return json(200, Json.obj("access_token", "tok-az", "expires_in", 3599L));
        });
    }

    static void azure(FakeApi api) throws Exception {
        // The template must be exactly the one of the console.
        T.eq(Json.stringify(T.golden().get("azureTemplate")), Json.stringify(AzureProvider.template(spec("westeurope", "Standard_B2als_v2"), "ssh-rsa AAAA eigen-cloud", 32)), "Azure template equal to TypeScript");
        byte[] key = Bytes.fromBase64(AzureProvider.throwawaySshKey().split(" ")[1]);
        T.eq("0000000773" + "73682d727361" + "00000003010001" + "0000010100", Bytes.hex(Arrays.copyOf(key, 4 + 7 + 4 + 3 + 4 + 1)), "Azure: throwaway key in SSH format");

        int[] polls = {0};
        String sub = "/arm/subscriptions/s-1/resourcegroups";
        api.reset();
        azureLogin(api);
        api.on("PUT " + sub + "/eigen-cloud-eigen-n-1\\?", c -> json(201, Json.obj()));
        api.on("/deployments/eigen\\?", c -> json(200, Json.obj("properties", ++polls[0] < 3 ? Json.obj("provisioningState", "Running")
                : Json.obj("provisioningState", "Succeeded", "outputs", Json.obj("ipv4", Json.obj("value", "192.0.2.8"))))));
        api.on("GET " + sub + "\\?.*skiptoken", c -> json(200, Json.obj("value", Json.list(Json.obj("name", "eigen-cloud-eigen-n-3", "tags", Json.obj("cluster", "eigen", "node", "n-3"))),
                "nextLink", "https://elders.example/subscriptions/s-1/resourcegroups?api-version=1")));
        api.on("GET " + sub + "\\?", c -> json(200, Json.obj("value", Json.list(
                Json.obj("name", "eigen-cloud-eigen-n-1", "tags", Json.obj("cluster", "eigen", "node", "n-1")), Json.obj("name", "van-iemand-anders", "tags", Json.obj("cluster", "eigen")),
                Json.obj("name", "eigen-cloud-eigen-n-2", "tags", Json.obj("cluster", "eigen", "node", "n-2"), "properties", Json.obj("provisioningState", "Deleting"))),
                "nextLink", api.base() + sub + "?api-version=2021-04-01&$skiptoken=x")));
        api.on("DELETE .*n-1\\?", c -> json(202, Json.obj()));
        api.on("DELETE .*n-[24]\\?", c -> json(409, Json.obj("error", Json.obj("code", "ScopeLocked", "message", "op slot"))));
        api.on("DELETE ", c -> json(404, Json.obj()));
        api.on("GET .*n-2\\?", c -> json(200, Json.obj("properties", Json.obj("provisioningState", "Deleting"))));
        api.on("GET .*n-4\\?", c -> json(200, Json.obj("properties", Json.obj("provisioningState", "Succeeded"))));
        Provider p = new AzureProvider(AZURE);
        T.eq("{\"serverId\":\"eigen-cloud-eigen-n-1\",\"ipv4\":\"192.0.2.8\",\"country\":\"NL\"}", p.create(spec("westeurope", "Standard_B2als_v2")).toString(), "Azure create");
        FakeApi.Call d = api.find("^PUT .*deployments");
        T.eq(SCRIPT, Bytes.utf8(Bytes.fromBase64(Json.str(d.json, "properties", "parameters", "userData", "value"))), "Azure: user data");
        T.eq("Bearer tok-az", d.headers.get("authorization"), "Azure: token");
        T.eq("[eigen-cloud-eigen-n-1/n-1, eigen-cloud-eigen-n-3/n-3]", refs(p).toString(), "Azure list: only our groups, all pages at Azure itself");
        p.destroy("eigen-cloud-eigen-n-1");
        p.destroy("eigen-cloud-eigen-n-2");
        p.destroy("eigen-cloud-eigen-n-5");
        T.throwsWith("niet weghalen: op slot", () -> p.destroy("eigen-cloud-eigen-n-4"), "Azure: locked group");
        T.throwsWith("geen server van Eigen Cloud", () -> p.destroy("van-iemand-anders"), "Azure: never another group");

        api.reset();
        azureLogin(api);
        api.on("/deployments/eigen\\?", c -> json(200, Json.parse("{\"properties\":{\"provisioningState\":\"Failed\",\"error\":{\"code\":\"DeploymentFailed\",\"message\":\"zie details\",\"details\":[{\"code\":\"SkuNotAvailable\",\"message\":\"Formaat niet beschikbaar\"}]}}}")));
        api.on(".*", c -> json(200, Json.obj()));
        T.throwsWith("Azure: Formaat niet beschikbaar [SkuNotAvailable]", () -> p.create(spec("westeurope", "x")), "Azure: the real cause");
        T.eq("DELETE", api.last().method, "Azure: cleaned up after a failure");
    }

    static void azureSizes(FakeApi api) throws Exception {
        api.reset();
        azureLogin(api);
        api.on("^GET /prijzen", c -> {
            T.check(!c.headers.containsKey("authorization"), "prices without a token");
            String f = Bytes.decodeURIComponent(c.query), product = f.replaceAll(".*productName eq '([^']+)'.*", "$1");
            List<Object> l = new ArrayList<>();
            for (Object[] x : new Object[][] {{"B2als v2", 0.0394}, {"B2als v2 Spot", 0.001}}) l.add(Json.obj("currencyCode", "EUR", "armRegionName", "westeurope", "productName", product, "type", "Consumption",
                    "unitOfMeasure", "1 Hour", "skuName", x[0], "armSkuName", "Standard_B2als_v2", "retailPrice", x[1]));
            return json(200, Json.obj("Items", l));
        });
        api.on("/skus\\?", c -> json(200, Json.obj("value", Json.list(sku("Standard_D2as_v5", "2", "8", null), sku("Standard_B2als_v2", "2", "4", "Zone"), sku("Standard_B2as_v2", "2", "8", "Location"), sku("Standard_M416ms_v2", "416", "11400", null)))));
        List<String> got = new ArrayList<>();
        for (Catalog.SizeOption s : AzureProvider.fetchSizes(AZURE, "westeurope")) got.add(s.size + ":" + s.label + ":" + s.monthly);
        T.eq("[Standard_B2als_v2:2 vCPU, 4 GB:34.31, Standard_D2as_v5:2 vCPU, 8 GB:null]", got.toString(), "Azure sizes with price");
    }

    static Object sku(String name, String cpus, String gb, String restriction) {
        return Json.obj("resourceType", "virtualMachines", "name", name, "capabilities", Json.list(Json.obj("name", "vCPUs", "value", cpus), Json.obj("name", "MemoryGB", "value", gb)),
                "restrictions", restriction == null ? Json.list() : Json.list(Json.obj("type", restriction)));
    }

    // ───────── Google Cloud ─────────

    static KeyPair rsa() throws Exception {
        KeyPairGenerator g = KeyPairGenerator.getInstance("RSA");
        g.initialize(2048);
        return g.generateKeyPair();
    }

    static String pem(KeyPair k) { return "-----BEGIN PRIVATE KEY-----\n" + Base64.getMimeEncoder(64, new byte[] {'\n'}).encodeToString(k.getPrivate().getEncoded()) + "\n-----END PRIVATE KEY-----\n"; }

    static void google(FakeApi api) throws Exception {
        KeyPair k = rsa();
        String file = Json.stringify(Json.obj("type", "service_account", "project_id", "proj-1", "private_key", pem(k), "client_email", "eigen@proj-1.iam.gserviceaccount.com", "token_uri", "https://elders.example/token"), 2);
        Map<String, Object> cfg = Json.obj("serviceAccount", file.replace("\n", ""));
        for (String bad : new String[] {"", "x", "{}"}) T.throwsWith("geen sleutelbestand van Google", () -> new GoogleProvider(Json.obj("serviceAccount", bad)).list("eigen"), "Google: not a key file");

        int[] polls = {0};
        String at = "/gce/projects/proj-1";
        FakeApi.Handler login = c -> {
            try {
                String[] j = form(c.rawBody).get("assertion").split("\\.");
                Signature s = Signature.getInstance("SHA256withRSA");
                s.initVerify(k.getPublic());
                s.update(Bytes.utf8(j[0] + "." + j[1]));
                T.check(s.verify(Base64.getUrlDecoder().decode(j[2])), "Google: JWT signature");
                Object claims = Json.parse(Bytes.utf8(Base64.getUrlDecoder().decode(j[1])));
                T.eq("https://oauth2.googleapis.com/token", Json.str(claims, "aud"), "Google: aud");
                T.eq("https://www.googleapis.com/auth/compute", Json.str(claims, "scope"), "Google: scope");
            } catch (Exception e) { T.check(false, "Google login: " + e); }
            return json(200, Json.obj("access_token", "tok-g", "expires_in", 3599L));
        };
        api.reset();
        api.on("^POST /token", login);
        api.on("GET " + at + "/global/firewalls/eigen-cloud", c -> json(404, Json.obj()));
        api.on("POST " + at + "/global/firewalls", c -> json(200, Json.obj("name", "op-f", "status", "RUNNING")));
        api.on("GET " + at + "/global/operations/op-f", c -> json(200, Json.obj("name", "op-f", "status", "DONE")));
        api.on("POST " + at + "/zones/europe-west4-a/instances", c -> json(200, Json.obj("name", "op-1", "status", "PENDING")));
        api.on("/operations/op-1", c -> json(200, Json.obj("name", "op-1", "status", ++polls[0] < 2 ? "RUNNING" : "DONE")));
        api.on("GET .*/instances/eigen-n-1", c -> json(200, Json.parse("{\"networkInterfaces\":[{\"accessConfigs\":[{\"natIP\":\"192.0.2.9\"}]}]}")));
        api.on("/aggregated/instances\\?filter=labels.cluster%3Deigen&pageToken=p2", c -> json(200, Json.obj("items", Json.obj("zones/europe-west3-a", Json.obj("instances", Json.list(vm("eigen-n-2", "n-2", "RUNNING", "eigen-cloud")))))));
        api.on("/aggregated/instances\\?filter=labels.cluster%3Deigen$", c -> json(200, Json.obj("nextPageToken", "p2", "items", Json.obj("zones/europe-west4-a", Json.obj("instances", Json.list(
                vm("eigen-n-1", "n-1", "RUNNING", "eigen-cloud"), vm("weg", "n-3", "STOPPING", "eigen-cloud"), vm("anders", "n-4", "RUNNING", "iets"))), "zones/us-east1-b", Json.obj("warning", Json.obj())))));
        api.on("DELETE .*n-1$", c -> json(200, Json.obj("status", "PENDING")));
        api.on("DELETE ", c -> json(404, Json.obj()));
        Provider p = new GoogleProvider(cfg);
        T.eq("{\"serverId\":\"europe-west4-a/eigen-n-1\",\"ipv4\":\"192.0.2.9\",\"country\":\"NL\"}", p.create(spec("europe-west4-a", "e2-small")).toString(), "Google create");
        Object made = api.find("^POST .*/instances").json, fw = api.find("^POST .*/firewalls").json;
        T.eq(SCRIPT, Json.str(made, "metadata", "items", 0, "value"), "Google: user data");
        T.eq(null, Json.path(made, "serviceAccounts"), "Google: the server gets no rights itself");
        T.eq("[\"25\",\"80\",\"443\",\"465\",\"993\",\"7946\"]", Json.stringify(Json.path(fw, "allowed", 0, "ports")), "Google: only our ports");
        T.eq("Bearer tok-g", api.last().headers.get("authorization"), "Google: token");
        T.eq("[europe-west4-a/eigen-n-1/n-1, europe-west3-a/eigen-n-2/n-2]", refs(p).toString(), "Google list");
        p.destroy("europe-west4-a/eigen-n-1");
        p.destroy("europe-west4-a/eigen-n-9");

        api.reset();
        api.on("GET .*/firewalls/", c -> json(200, Json.obj()));
        api.on("POST .*/instances", c -> json(200, Json.parse("{\"name\":\"op\",\"status\":\"DONE\",\"error\":{\"errors\":[{\"code\":\"QUOTA\",\"message\":\"Geen plek\"}]}}")));
        api.on("/machineTypes\\?", c -> json(200, Json.obj("items", Json.list(Json.obj("name", "e2-small", "guestCpus", 2L, "memoryMb", 2048L), Json.obj("name", "n2-standard-2", "guestCpus", 2L, "memoryMb", 8192L)))));
        api.on("DELETE ", c -> json(200, Json.obj()));
        api.on(".*", c -> json(403, Json.obj("error", Json.obj("message", "Compute Engine API has not been used in project 1 before or it is disabled."))));
        T.throwsWith("Google: Geen plek [QUOTA]", () -> new GoogleProvider(cfg).create(spec("europe-west3-a", "e2-small")), "Google: creating fails");
        T.eq("DELETE", api.last().method, "Google: cleaned up after a failure");
        List<Catalog.SizeOption> sizes = GoogleProvider.fetchSizes(cfg, "europe-west4-a");
        T.eq("1 e2-small 2 vCPU, 2 GB null", sizes.size() + " " + sizes.get(0).size + " " + sizes.get(0).label + " " + sizes.get(0).monthly, "Google sizes");
        T.throwsWith("Compute Engine API staat nog uit", () -> new GoogleProvider(cfg).list("eigen"), "Google: API off");
    }

    static Object vm(String name, String node, String status, String tag) {
        return Json.obj("name", name, "status", status, "labels", Json.obj("cluster", "eigen", "node", node), "tags", Json.obj("items", Json.list(tag)));
    }
}
