/**
 * AWS, Azure en Google Cloud tegen nagebootste API's (nooit tegen echte accounts). De nepservers controleren zelf of het
 * verzoek ondertekend is en of het token klopt. Dezelfde gevallen staan in Java in GroteCloudsTest.
 */
import { test, afterEach } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import zlib from "node:zlib";
import { AwsProvider, aws, awsSign, awsTiming, awsUserData, parseXml } from "../src/cluster/adapters/aws.js";
import { AzureProvider, azure, azureReason, azureTiming, throwawaySshKey } from "../src/cluster/adapters/azure.js";
import { GoogleProvider, google, googleAccount, googleTiming } from "../src/cluster/adapters/google.js";
import { getAdapter } from "../src/cluster/adapters.js";
import { place } from "../src/cluster/places.js";
import { CITIES } from "../web/shared/europe.js";

awsTiming.pollMs = azureTiming.pollMs = googleTiming.pollMs = 0;
const OPEN = ["25", "80", "443", "465", "993", "7946"];
const spec = (region: string, size: string) => ({ cluster: "eigen", nodeId: "n-1", kind: "data" as const, region, size, userData: "#cloud-config\n# hé\n" });

type Call = { method: string; url: URL; headers: Record<string, string>; body: string; json: any };
type Answer = { status?: number; json?: unknown; text?: string };
const realFetch = globalThis.fetch;
let calls: Call[] = [];
function fake(handler: (c: Call) => Answer) {
  calls = [];
  globalThis.fetch = (async (input: string | URL, init: RequestInit = {}) => {
    const body = String(init.body ?? "");
    const c: Call = { method: init.method ?? "GET", url: new URL(String(input)), headers: init.headers as Record<string, string>, body, json: /^[{[]/.test(body) ? JSON.parse(body) : null };
    calls.push(c);
    const a = handler(c);
    return new Response(a.text ?? JSON.stringify(a.json ?? {}), { status: a.status ?? 200 });
  }) as typeof fetch;
}
afterEach(() => { globalThis.fetch = realFetch; });

// ───────── AWS ─────────

const AWS = { accessKey: "AKIAIOSFODNN7EXAMPLE", secretKey: "wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY" };
const xml = (action: string, inner: string) => ({ text: `<?xml version="1.0" encoding="UTF-8"?>\n<${action}Response xmlns="http://ec2.amazonaws.com/doc/2016-11-15/">\n<requestId>r</requestId>${inner}</${action}Response>` });
const awsFail = (status: number, code: string, message = "nee") => ({ status, text: `<?xml version="1.0"?>\n<Response><Errors><Error><Code>${code}</Code><Message>${message}</Message></Error></Errors><RequestID>r</RequestID></Response>` });
/** Parameters van een EC2-verzoek, en of de handtekening bij precies dit verzoek hoort. */
function awsCall(c: Call) {
  const region = /^ec2\.([a-z0-9-]+)\.amazonaws\.com$/.exec(c.url.hostname)![1];
  const { authorization, ...rest } = c.headers;
  assert.equal(authorization, awsSign(c.method, String(c.url), c.body, AWS, region, "ec2", rest["x-amz-date"]).authorization);
  const p = Object.fromEntries(new URLSearchParams(c.method === "GET" ? c.url.search : c.body));
  assert.equal(p.Version, "2016-11-15");
  assert.equal(c.method, p.Action.startsWith("Describe") ? "GET" : "POST", p.Action);
  return { region, p };
}

test("AWS: handtekening gelijk aan die van botocore (de software van AWS zelf)", () => {
  const sig = (m: string, u: string, b: string, r: string) => awsSign(m, u, b, AWS, r, "ec2", "20261223T140506Z").authorization;
  assert.equal(sig("GET", "https://ec2.eu-central-1.amazonaws.com/?Action=DescribeInstances&Filter.1.Name=tag%3Acluster&Filter.1.Value.1=van%20es%2A%27&Version=2016-11-15", "", "eu-central-1"),
    "AWS4-HMAC-SHA256 Credential=AKIAIOSFODNN7EXAMPLE/20261223/eu-central-1/ec2/aws4_request, SignedHeaders=host;x-amz-date, Signature=93f99b5c6ee4b33d6a8d4d25aa873970ff414c3136ff897d60e6842e893b347a");
  assert.equal(sig("POST", "https://ec2.eu-north-1.amazonaws.com/", "Action=TerminateInstances&InstanceId.1=i-0abc&Version=2016-11-15", "eu-north-1"),
    "AWS4-HMAC-SHA256 Credential=AKIAIOSFODNN7EXAMPLE/20261223/eu-north-1/ec2/aws4_request, SignedHeaders=content-type;host;x-amz-date, Signature=a8a0b7dbbd782060d3889a555be9f207e5f5de5b1a2183afcce5274930b8b616");
});

test("AWS: XML lezen en een groot opstartscript inpakken", () => {
  assert.deepEqual(parseXml(`<?xml version="1.0"?><R xmlns="x"><!-- a --><leeg/><set><item><a>1</a><tagSet><item><key>k</key><value>a &amp; b &#x20AC;</value></item></tagSet></item><item><a>2</a></item></set><n> t </n></R>`),
    { leeg: "", set: [{ a: "1", tagSet: [{ key: "k", value: "a & b €" }] }, { a: "2" }], n: "t" });
  for (const kapot of ["", "geen xml", "</a>", "<a><b>"]) assert.equal(parseXml(kapot), null);
  assert.equal(Buffer.from(awsUserData("#cloud-config\n"), "base64").toString(), "#cloud-config\n");
  const big = "#cloud-config\n" + "regel met tekst\n".repeat(2000), packed = Buffer.from(awsUserData(big), "base64");
  assert.ok(packed.length < 16_384);
  assert.equal(zlib.gunzipSync(packed).toString(), big);
});

test("AWS: server maken, terugvinden en weghalen", async () => {
  let group = false, polls = 0;
  fake((c) => {
    const { region, p } = awsCall(c);
    switch (p.Action) {
      case "DescribeImages": return xml(p.Action, `<imagesSet><item><imageId>ami-oud</imageId><creationDate>2026-01-01T00:00:00.000Z</creationDate></item><item><imageId>ami-nieuw</imageId><creationDate>2026-12-01T00:00:00.000Z</creationDate></item></imagesSet>`);
      case "DescribeVpcs": return xml(p.Action, `<vpcSet><item><vpcId>vpc-1</vpcId></item></vpcSet>`);
      case "DescribeSecurityGroups": return xml(p.Action, group ? `<securityGroupInfo><item><groupId>sg-1</groupId></item></securityGroupInfo>` : `<securityGroupInfo/>`);
      case "CreateSecurityGroup": group = true; return xml(p.Action, `<return>true</return><groupId>sg-1</groupId>`);
      case "AuthorizeSecurityGroupIngress": return xml(p.Action, `<return>true</return>`);
      case "RunInstances": return xml(p.Action, `<instancesSet><item><instanceId>i-1</instanceId></item></instancesSet>`);
      case "DescribeInstances":
        if (p["InstanceId.1"]) {
          polls++;
          if (polls === 1) return awsFail(400, "InvalidInstanceID.NotFound");
          return xml(p.Action, `<reservationSet><item><instancesSet><item><instanceId>i-1</instanceId><instanceState><code>0</code><name>pending</name></instanceState>${polls > 2 ? "<ipAddress>192.0.2.7</ipAddress>" : ""}</item></instancesSet></item></reservationSet>`);
        }
        assert.equal(p["Filter.1.Name"], "tag:cluster");
        if (region !== "eu-central-1") return region === "eu-west-1" ? awsFail(500, "InternalError") : xml(p.Action, `<reservationSet/>`);
        return p.NextToken ? xml(p.Action, `<reservationSet><item><instancesSet><item><instanceId>i-2</instanceId><tagSet/></item></instancesSet></item></reservationSet>`)
          : xml(p.Action, `<reservationSet><item><instancesSet><item><instanceId>i-1</instanceId><tagSet><item><key>node</key><value>n-1</value></item></tagSet></item></instancesSet></item></reservationSet><nextToken>t/2=</nextToken>`);
      case "TerminateInstances": return p["InstanceId.1"] === "i-1" ? xml(p.Action, "<instancesSet/>") : awsFail(400, "InvalidInstanceID.NotFound");
    }
    throw new Error(p.Action);
  });
  const p = new AwsProvider(AWS);
  assert.deepEqual(await p.create(spec("eu-central-1", "t3.small")), { serverId: "eu-central-1/i-1", ipv4: "192.0.2.7", country: "DE" });
  const sent = (action: string) => awsCall(calls.find((c) => awsCall(c).p.Action === action)!).p;
  const run = sent("RunInstances");
  assert.equal(run.ImageId, "ami-nieuw");
  assert.equal(run["NetworkInterface.1.SecurityGroupId.1"], "sg-1");
  assert.equal(run["BlockDeviceMapping.1.Ebs.Encrypted"], "true");
  assert.equal(run["MetadataOptions.HttpTokens"], "required");
  assert.equal(run["CreditSpecification.CpuCredits"], "standard", "geen verrassing op de rekening");
  assert.equal(Buffer.from(run.UserData, "base64").toString(), "#cloud-config\n# hé\n");
  assert.deepEqual([1, 2, 3, 4].map((i) => [run[`TagSpecification.1.Tag.${i}.Key`], run[`TagSpecification.1.Tag.${i}.Value`]]), [["Name", "eigen-n-1"], ["cluster", "eigen"], ["node", "n-1"], ["kind", "data"]]);
  const rules = sent("AuthorizeSecurityGroupIngress");
  assert.deepEqual(Object.entries(rules).filter(([k]) => k.endsWith(".FromPort")).map(([, v]) => v).sort(), [...OPEN, "-1"].sort());

  assert.deepEqual(await p.list("eigen"), [{ serverId: "eu-central-1/i-1", nodeId: "n-1" }, { serverId: "eu-central-1/i-2", nodeId: "" }], "alle bladzijden; één regio met storing breekt de lijst niet");
  await p.destroy("eu-central-1/i-1");
  await p.destroy("eu-central-1/i-weg");
});

test("AWS: duidelijke fouten; een mislukte start blijft niet staan", async () => {
  fake(() => awsFail(401, "AuthFailure"));
  await assert.rejects(new AwsProvider(AWS).list("eigen"), /AWS herkent deze sleutel niet/);
  fake((c) => awsCall(c).p.Action === "DescribeImages" ? xml("x", `<imagesSet><item><imageId>a</imageId></item></imagesSet>`) : xml("x", `<vpcSet/>`));
  await assert.rejects(new AwsProvider(AWS).create(spec("eu-west-1", "t3.small")), /geen standaardnetwerk in eu-west-1/);
  fake((c) => {
    const a = awsCall(c).p.Action;
    return a === "DescribeImages" ? xml(a, `<imagesSet><item><imageId>a</imageId></item></imagesSet>`) : a === "DescribeVpcs" ? xml(a, `<vpcSet><item><vpcId>v</vpcId></item></vpcSet>`)
      : a === "DescribeSecurityGroups" ? xml(a, `<securityGroupInfo><item><groupId>sg-1</groupId></item></securityGroupInfo>`) : a === "AuthorizeSecurityGroupIngress" ? awsFail(400, "InvalidPermission.Duplicate")
      : a === "RunInstances" ? xml(a, `<instancesSet><item><instanceId>i-9</instanceId></item></instancesSet>`)
      : a === "DescribeInstances" ? xml(a, `<reservationSet><item><instancesSet><item><instanceState><name>terminated</name></instanceState><stateReason><message>volume limit</message></stateReason></item></instancesSet></item></reservationSet>`) : xml(a, "");
  });
  await assert.rejects(new AwsProvider(AWS).create(spec("eu-west-1", "m7i.large")), /stopte de server meteen weer: volume limit/);
  assert.equal(awsCall(calls.at(-1)!).p.Action, "TerminateInstances");
  assert.ok(!calls.some((c) => awsCall(c).p["CreditSpecification.CpuCredits"]), "alleen voor t-formaten");
});

// ───────── Azure ─────────

const AZ = { tenantId: "t-1", clientId: "c-1", clientSecret: "geheim", subscriptionId: "s-1" };
/** Inloggen beantwoorden; bij de rest controleren dat het token mee is en het pad binnen het abonnement teruggeven. */
function azurePath(c: Call): string | null {
  if (c.url.hostname === "login.microsoftonline.com") {
    const p = new URLSearchParams(c.body);
    assert.equal(c.url.pathname, "/t-1/oauth2/v2.0/token");
    assert.deepEqual([p.get("client_id"), p.get("client_secret"), p.get("grant_type"), p.get("scope")], ["c-1", "geheim", "client_credentials", "https://management.azure.com/.default"]);
    return null;
  }
  assert.equal(c.url.hostname, "management.azure.com");
  assert.equal(c.headers.authorization, "Bearer tok-az");
  assert.ok(c.url.searchParams.get("api-version"));
  return c.url.pathname.replace("/subscriptions/s-1", "");
}
const azToken = { json: { access_token: "tok-az", expires_in: 3599 } };

test("Azure: server maken, terugvinden en weghalen (alles in één resourcegroep)", async () => {
  let polls = 0;
  fake((c) => {
    const path = azurePath(c);
    if (path === null) return azToken;
    if (c.method === "PUT" && path === "/resourcegroups/eigen-cloud-eigen-n-1") return { status: 201, json: {} };
    if (path.endsWith("/deployments/eigen")) return { json: { properties: ++polls < 3 ? { provisioningState: "Running" } : { provisioningState: "Succeeded", outputs: { ipv4: { type: "String", value: "192.0.2.8" } } } } };
    if (c.method === "GET" && path === "/resourcegroups") return { json: c.url.searchParams.get("$skiptoken") ? { value: [{ name: "eigen-cloud-eigen-n-3", tags: { cluster: "eigen", node: "n-3" } }], nextLink: "https://elders.example/subscriptions/s-1/resourcegroups?api-version=1" }
      : { value: [{ name: "eigen-cloud-eigen-n-1", tags: { cluster: "eigen", node: "n-1" } }, { name: "van-iemand-anders", tags: { cluster: "eigen" } }, { name: "eigen-cloud-eigen-n-2", tags: { cluster: "eigen", node: "n-2" }, properties: { provisioningState: "Deleting" } }],
        nextLink: "https://management.azure.com/subscriptions/s-1/resourcegroups?api-version=2021-04-01&$skiptoken=x" } };
    if (c.method === "DELETE") return path.endsWith("n-1") ? { status: 202 } : path.endsWith("n-2") || path.endsWith("n-4") ? { status: 409, json: { error: { code: "ScopeLocked", message: "op slot" } } } : { status: 404, json: { error: { code: "ResourceGroupNotFound", message: "weg" } } };
    if (path.endsWith("n-2")) return { json: { properties: { provisioningState: "Deleting" } } };
    if (path.endsWith("n-4")) return { json: { properties: { provisioningState: "Succeeded" } } };
    throw new Error(`${c.method} ${path}`);
  });
  const p = new AzureProvider(AZ);
  assert.deepEqual(await p.create(spec("westeurope", "Standard_B2als_v2")), { serverId: "eigen-cloud-eigen-n-1", ipv4: "192.0.2.8", country: "NL" });
  const d = calls.find((c) => c.method === "PUT" && c.url.pathname.endsWith("/deployments/eigen"))!.json.properties;
  assert.equal(d.template.parameters.userData.type, "securestring", "het opstartscript staat niet in het logboek van Azure");
  assert.equal(Buffer.from(d.parameters.userData.value, "base64").toString(), "#cloud-config\n# hé\n");
  const res = Object.fromEntries(d.template.resources.map((r: any) => [r.type.split("/")[1], r]));
  assert.deepEqual(res.networkSecurityGroups.properties.securityRules[0].properties.destinationPortRanges, OPEN);
  assert.equal(res.virtualMachines.properties.hardwareProfile.vmSize, "Standard_B2als_v2");
  assert.equal(res.virtualMachines.properties.osProfile.linuxConfiguration.disablePasswordAuthentication, true);
  assert.ok(d.template.resources.every((r: any) => r.location === "westeurope" && r.tags.cluster === "eigen"));

  assert.deepEqual(await p.list("eigen"), [{ serverId: "eigen-cloud-eigen-n-1", nodeId: "n-1" }, { serverId: "eigen-cloud-eigen-n-3", nodeId: "n-3" }], "alleen eigen groepen, en het token gaat nooit naar een ander adres");
  await p.destroy("eigen-cloud-eigen-n-1");
  await p.destroy("eigen-cloud-eigen-n-2");
  await p.destroy("eigen-cloud-eigen-n-5");
  await assert.rejects(p.destroy("eigen-cloud-eigen-n-4"), /niet weghalen: op slot/);
  await assert.rejects(p.destroy("van-iemand-anders"), /geen server van Eigen Cloud/);
  assert.equal(calls.filter((c) => c.url.hostname.startsWith("login")).length, 1, "token wordt hergebruikt");
});

test("Azure: mislukt het maken, dan blijft er niets staan en staat de echte oorzaak erbij", async () => {
  assert.deepEqual(azureReason({ code: "DeploymentFailed", message: "x", details: [{ code: "Conflict", message: "y", details: [{ code: "QuotaExceeded", message: "te weinig" }] }] }), { code: "QuotaExceeded", message: "te weinig" });
  fake((c) => azurePath(c) === null ? azToken : c.url.pathname.endsWith("/deployments/eigen")
    ? { json: { properties: { provisioningState: "Failed", error: { code: "DeploymentFailed", message: "zie details", details: [{ code: "SkuNotAvailable", message: "Formaat niet beschikbaar" }] } } } } : {});
  await assert.rejects(new AzureProvider(AZ).create(spec("westeurope", "x")), /Azure: Formaat niet beschikbaar \[SkuNotAvailable\]/);
  assert.equal(calls.at(-1)!.method, "DELETE");
  fake((c) => azurePath(c) === null ? azToken : { status: 403, json: { error: { code: "AuthorizationFailed", message: "no" } } });
  await assert.rejects(new AzureProvider(AZ).list("eigen"), /rol Inzender/);
});

test("Azure: wegwerpsleutel is een geldige SSH-sleutel", () => {
  const b = Buffer.from(throwawaySshKey().split(" ")[1], "base64");
  const parts: Buffer[] = [];
  for (let i = 0; i < b.length;) { const n = b.readUInt32BE(i); parts.push(b.subarray(i + 4, i + 4 + n)); i += 4 + n; }
  assert.deepEqual([parts[0].toString(), parts[1].toString("hex"), parts[2].length, parts[2][0], parts.length], ["ssh-rsa", "010001", 257, 0, 3]);
});

test("Azure: formaten met prijs in euro (server, schijf en adres samen)", async () => {
  const cap = (cpu: string, gb: string) => [{ name: "vCPUs", value: cpu }, { name: "MemoryGB", value: gb }];
  const price = (armSkuName: string, retailPrice: number, more = {}) => ({ currencyCode: "EUR", armRegionName: "westeurope", type: "Consumption", unitOfMeasure: "1 Hour", skuName: armSkuName, armSkuName, retailPrice, ...more });
  let prices = true;
  fake((c) => {
    if (c.url.hostname === "prices.azure.com") {
      assert.ok(!c.headers.authorization);
      const product = /productName eq '([^']+)'/.exec(c.url.searchParams.get("$filter")!)![1];
      return prices ? { json: { Items: [price("Standard_B2als_v2", 0.0394), price("Standard_B2als_v2", 0.001, { skuName: "B2als v2 Spot" }), price("Standard_B2ats_v2", 0.01, { armRegionName: "eastus" })].map((x) => ({ ...x, productName: product })) } } : { status: 500 };
    }
    if (azurePath(c) === null) return azToken;
    return { json: { value: [
      { resourceType: "virtualMachines", name: "Standard_D2as_v5", capabilities: cap("2", "8") }, { resourceType: "virtualMachines", name: "Standard_B2als_v2", capabilities: cap("2", "4"), restrictions: [{ type: "Zone" }] },
      { resourceType: "virtualMachines", name: "Standard_B2ats_v2", capabilities: cap("2", "1") }, { resourceType: "virtualMachines", name: "Standard_B2as_v2", capabilities: cap("2", "8"), restrictions: [{ type: "Location" }] },
      { resourceType: "virtualMachines", name: "Standard_M416ms_v2", capabilities: cap("416", "11400") }, { resourceType: "disks", name: "Standard_B2as_v2" }] } };
  });
  const sizes = await azure.servers!.fetchSizes(AZ, "westeurope");
  assert.deepEqual(sizes.map((s) => [s.size, s.label, s.monthly]), [["Standard_B2ats_v2", "2 vCPU, 1 GB", null], ["Standard_B2als_v2", "2 vCPU, 4 GB", 34.31], ["Standard_D2as_v5", "2 vCPU, 8 GB", null]]);
  prices = false;
  assert.ok((await azure.servers!.fetchSizes(AZ, "westeurope")).every((s) => s.monthly === null), "zonder prijslijst: prijs onbekend");
});

// ───────── Google Cloud ─────────

const pair = crypto.generateKeyPairSync("rsa", { modulusLength: 2048, publicKeyEncoding: { type: "spki", format: "pem" }, privateKeyEncoding: { type: "pkcs8", format: "pem" } });
const GOOGLE = { serviceAccount: JSON.stringify({ type: "service_account", project_id: "proj-1", private_key: pair.privateKey, client_email: "eigen@proj-1.iam.gserviceaccount.com", token_uri: "https://elders.example/token" }, null, 2) };
/** Inloggen controleren (handtekening onder de JWT) en anders het pad binnen het project teruggeven. */
function googlePath(c: Call): string | null {
  if (c.url.hostname === "oauth2.googleapis.com") {
    const [h, p, s] = new URLSearchParams(c.body).get("assertion")!.split(".");
    assert.ok(crypto.verify("RSA-SHA256", Buffer.from(`${h}.${p}`), pair.publicKey, Buffer.from(s, "base64url")), "handtekening klopt");
    const claims = JSON.parse(Buffer.from(p, "base64url").toString());
    assert.deepEqual([claims.iss, claims.aud, claims.scope, claims.exp - claims.iat], ["eigen@proj-1.iam.gserviceaccount.com", "https://oauth2.googleapis.com/token", "https://www.googleapis.com/auth/compute", 3600]);
    return null;
  }
  assert.equal(c.url.hostname, "compute.googleapis.com", "nooit naar een adres uit het sleutelbestand");
  assert.equal(c.headers.authorization, "Bearer tok-g");
  return c.url.pathname.replace("/compute/v1/projects/proj-1", "");
}
const gToken = { json: { access_token: "tok-g", expires_in: 3599 } };

test("Google: sleutelbestand plakken, ook zonder regeleinden; iets anders geeft uitleg", () => {
  assert.equal(googleAccount({ serviceAccount: GOOGLE.serviceAccount.replace(/\n/g, "") }).project, "proj-1");
  for (const bad of ["", "x", "{}", JSON.stringify({ type: "authorized_user" })]) assert.throws(() => googleAccount({ serviceAccount: bad }), /geen sleutelbestand van Google/);
});

test("Google: server maken, terugvinden en weghalen", async () => {
  let polls = 0;
  fake((c) => {
    const path = googlePath(c);
    if (path === null) return gToken;
    const at = `${c.method} ${path}`;
    if (at === "GET /global/firewalls/eigen-cloud") return { status: 404, json: { error: { message: "not found" } } };
    if (at === "POST /global/firewalls") return { json: { name: "op-f", status: "RUNNING" } };
    if (at === "GET /global/operations/op-f") return { json: { name: "op-f", status: "DONE" } };
    if (at === "POST /zones/europe-west4-a/instances") return { json: { name: "op-1", status: "PENDING" } };
    if (at === "GET /zones/europe-west4-a/operations/op-1") return { json: { name: "op-1", status: ++polls < 2 ? "RUNNING" : "DONE" } };
    if (at === "GET /zones/europe-west4-a/instances/eigen-n-1") return { json: { networkInterfaces: [{ accessConfigs: [{ natIP: "192.0.2.9" }] }] } };
    if (at === "GET /aggregated/instances") {
      assert.equal(c.url.searchParams.get("filter"), "labels.cluster=eigen");
      const inst = (name: string, node: string, status = "RUNNING", tags = ["eigen-cloud"]) => ({ name, status, labels: { cluster: "eigen", node }, tags: { items: tags } });
      return { json: c.url.searchParams.get("pageToken") ? { items: { "zones/europe-west3-a": { instances: [inst("eigen-n-2", "n-2")] } } }
        : { nextPageToken: "p2", items: { "zones/europe-west4-a": { instances: [inst("eigen-n-1", "n-1"), inst("weg", "n-3", "STOPPING"), inst("anders", "n-4", "RUNNING", [])] }, "zones/us-east1-b": { warning: {} } } } };
    }
    if (c.method === "DELETE") return path.endsWith("n-1") ? { json: { status: "PENDING" } } : { status: 404, json: {} };
    throw new Error(at);
  });
  const p = new GoogleProvider(GOOGLE);
  assert.deepEqual(await p.create(spec("europe-west4-a", "e2-small")), { serverId: "europe-west4-a/eigen-n-1", ipv4: "192.0.2.9", country: "NL" });
  const vm = calls.find((c) => c.url.pathname.endsWith("/zones/europe-west4-a/instances") && c.method === "POST")!.json;
  assert.deepEqual(vm.metadata.items[0], { key: "user-data", value: "#cloud-config\n# hé\n" });
  assert.equal(vm.machineType, "zones/europe-west4-a/machineTypes/e2-small");
  assert.ok(!vm.serviceAccounts, "de server krijgt zelf geen rechten in het project");
  const fw = calls.find((c) => c.url.pathname.endsWith("/global/firewalls") && c.method === "POST")!.json;
  assert.deepEqual([fw.allowed[0].ports, fw.targetTags], [OPEN, ["eigen-cloud"]]);
  assert.deepEqual(await p.list("eigen"), [{ serverId: "europe-west4-a/eigen-n-1", nodeId: "n-1" }, { serverId: "europe-west3-a/eigen-n-2", nodeId: "n-2" }]);
  await p.destroy("europe-west4-a/eigen-n-1");
  await p.destroy("europe-west4-a/eigen-n-9");
});

test("Google: mislukt het maken, dan wordt het opgeruimd; formaten en uitleg", async () => {
  fake((c) => {
    const path = googlePath(c);
    if (path === null) return gToken;
    if (path === "/zones/europe-west3-a/instances") return { json: { name: "op", status: "DONE", error: { errors: [{ code: "ZONE_RESOURCE_POOL_EXHAUSTED", message: "Geen plek" }] } } };
    if (path.endsWith("/machineTypes")) return { json: c.url.searchParams.get("pageToken") ? { items: [{ name: "e2-micro", guestCpus: 2, memoryMb: 1024 }] } : { nextPageToken: "x", items: [{ name: "e2-standard-2", guestCpus: 2, memoryMb: 8192 }, { name: "n2-standard-2", guestCpus: 2, memoryMb: 8192 }] } };
    return {};
  });
  await assert.rejects(new GoogleProvider(GOOGLE).create(spec("europe-west3-a", "e2-small")), /Google: Geen plek \[ZONE_RESOURCE_POOL_EXHAUSTED\]/);
  assert.equal(calls.at(-1)!.method, "DELETE");
  assert.deepEqual((await google.servers!.fetchSizes(GOOGLE, "europe-west4-a")).map((s) => [s.size, s.label, s.monthly]), [["e2-micro", "2 vCPU, 1 GB", null], ["e2-standard-2", "2 vCPU, 8 GB", null]]);
  fake((c) => googlePath(c) === null ? gToken : { status: 403, json: { error: { message: "Compute Engine API has not been used in project 1 before or it is disabled." } } });
  await assert.rejects(new GoogleProvider(GOOGLE).list("eigen"), /Compute Engine API staat nog uit/);
});

// ───────── Samen ─────────

test("AWS, Azure en Google: alleen datacenters in de EU, met plaatsnaam en plek op de kaart", () => {
  const EU = ["AT", "BE", "DE", "DK", "ES", "FI", "FR", "IE", "IT", "NL", "PL", "SE"];
  for (const a of [aws, azure, google]) {
    assert.equal(getAdapter(a.id), a);
    assert.equal(a.home, "US");
    assert.match(a.owner, /Verenigde Staten/);
    for (const r of a.servers!.regions) {
      assert.ok(EU.includes(r.country), `${a.id}/${r.id}`);
      assert.equal(a.servers!.create(Object.fromEntries(a.fields.map((f) => [f.key, "x"]))).country!(r.id), r.country);
      assert.match(place({ provider: a.id, region: r.id }), new RegExp(r.city), `${a.id}/${r.id}`);
      assert.ok((CITIES as Record<string, unknown>)[`${a.id}/${r.id}`], `${a.id}/${r.id} op de kaart`);
    }
    for (const r of a.storage?.regions ?? []) assert.ok(EU.includes(r.country), `${a.id}/${r.id}`);
  }
  assert.ok(!azure.storage, "Azure heeft geen S3-opslag");
});
