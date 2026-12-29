/** De console in de app draait dezelfde code als op de computer (src/console/telefoon.ts). Hier de echte bundel, zonder iets van Node, tegen de gewone code. */
import assert from "node:assert/strict";
import crypto from "node:crypto";
import http from "node:http";
import { after, before, test } from "node:test";
import zlib from "node:zlib";
import { storeOffers } from "../src/console/catalog.js";
import { SMTPServer } from "smtp-server";
import * as overzicht from "../src/console/overzicht.js";
import { fakeUpstream, smtpSink } from "./helpers/broker-fakes.js";
import { fakeS3 } from "./helpers/fake-s3.js";
import { LOGO, nepDienst } from "./helpers/nep-dienst.js";
import { overzichtDecor } from "./helpers/overzicht-decor.js";
import { telefoonkern } from "./helpers/telefoonkern.js";

let decor: Awaited<ReturnType<typeof overzichtDecor>>, kern: Awaited<ReturnType<typeof telefoonkern>>, vraag: (method: string, pad: string, body?: unknown) => Promise<any>;
const kopie = <T>(x: T): T => JSON.parse(JSON.stringify(x)) as T;

before(async () => {
  decor = await overzichtDecor();
  kern = await telefoonkern();
  vraag = (method, pad, body = {}) => kern.vraag({ method, path: pad, body: body as Record<string, unknown>, config: kopie(decor.config) });
});
after(() => decor.close());

const status = async () => kopie(await overzicht.status(kopie(decor.config), null, "https://cloud.proef.test"));

test("cloud aan: de app geeft hetzelfde overzicht als de computer", async () => {
  const app = await vraag("GET", "/api/status");
  assert.equal(app.status, 200, JSON.stringify(app));
  assert.equal(app.body.state, "awake");
  assert.equal(app.body.live.naam, "Café Wolk ☁");
  assert.deepEqual(app.body, await status());
});

test("cloud uit: het overzicht komt uit de opslag", async () => {
  await decor.cloudUit();
  const app = await vraag("GET", "/api/status");
  assert.equal(app.body.state, "unreachable", JSON.stringify(app));
  assert.equal(app.body.manifest.lastSeq, 42);
  assert.deepEqual(app.body, await status());
  decor.manifest("asleep");
  assert.equal((await vraag("GET", "/api/status")).body.state, "asleep");
  decor.manifest("awake");
});

test("kosten en budget zijn gelijk, en alleen een wijziging gaat terug naar de kluis", async () => {
  const app = await vraag("GET", "/api/costs?fresh=1"), hier = kopie(await overzicht.kosten(kopie(decor.config), storeOffers(), true));
  assert.ok(app.body.total > 0, JSON.stringify(app));
  assert.deepEqual({ ...app.body, updatedAt: 0 }, { ...hier, updatedAt: 0 });
  assert.equal(app.config, undefined);
  const b = await vraag("POST", "/api/costs/budget", { budget: "25" });
  assert.deepEqual([b.body, b.config.console.budget], [{ ok: true, budget: 25 }, 25]);
  const fout = await vraag("POST", "/api/costs/budget", { budget: "veel" });
  assert.equal(fout.status, 400);
  assert.equal(fout.config, undefined);
});

test("een onbekende vraag geeft een nette fout", async () => {
  assert.equal((await vraag("GET", "/api/bestaat-niet")).status, 404);
});

test("herstelsleutel en wachtwoorden: de app doet wat de computer doet, zonder geheimen in de lijsten", async () => {
  const sleutel = await vraag("GET", "/api/key");
  const blad = decor.config.console.herstel?.sleutel ?? decor.config.masterKey!;
  assert.deepEqual([sleutel.body.groups.join(""), sleutel.body.check.length], [blad, 6]);
  assert.equal(sleutel.config.console.keyAsk, sleutel.body.ask);
  const conf = await vraag("GET", "/api/config"), tekst = JSON.stringify(conf);
  assert.ok(!tekst.includes("geheim-van-de-proef") && !tekst.includes(decor.config.masterKey!) && !tekst.includes(blad), tekst);
  const w = await vraag("POST", "/api/wachtwoorden", { naam: "UpCloud", gebruiker: "rene", wachtwoord: "Ab3de-fGh4j" });
  assert.deepEqual(w.config.console.wachtwoorden.map((x: any) => [x.id, x.wachtwoord]), [[w.body.id, "Ab3de-fGh4j"]]);
  assert.ok(kern.routes.slot.includes("GET /api/status") && !kern.routes.open.includes("GET /api/status") && kern.routes.open.includes("GET /api/state"), JSON.stringify(kern.routes));
});

/** Een nagebootste aanbieder; `antwoord` krijgt "METHODE pad" en de inhoud. */
async function nep(antwoord: (vraag: string, inhoud: string) => [number, unknown]) {
  const s = http.createServer((req, res) => {
    let t = "";
    req.on("data", (d) => { t += d; }).on("end", () => { const [status, j] = antwoord(`${req.method} ${req.url}`, t); res.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(j)); });
  });
  await new Promise<void>((ok) => s.listen(0, "127.0.0.1", ok));
  return { adres: `http://127.0.0.1:${(s.address() as { port: number }).port}`, sluit: () => { s.closeAllConnections(); s.close(); } };
}

test("Google: de app ondertekent zelf, met het sleutelbestand uit de kluis", async () => {
  const { privateKey, publicKey } = crypto.generateKeyPairSync("rsa", { modulusLength: 2048, publicKeyEncoding: { type: "spki", format: "pem" }, privateKeyEncoding: { type: "pkcs8", format: "pem" } });
  let klopt = false;
  const g = await nep((v, t) => {
    if (v !== "POST /token") return [200, { items: {} }];
    const [kop, lijf, hand] = new URLSearchParams(t).get("assertion")!.split(".");
    klopt = crypto.verify("RSA-SHA256", Buffer.from(`${kop}.${lijf}`), publicKey, Buffer.from(hand, "base64url"));
    return [200, { access_token: "pasje", expires_in: 3600 }];
  });
  try {
    const serviceAccount = JSON.stringify({ type: "service_account", project_id: "proef", client_email: "proef@voorbeeld.test", private_key: privateKey });
    const r = await kern.vraag({ method: "POST", path: "/api/check", body: { kind: "servers", id: "google", fields: { serviceAccount } }, config: kopie(decor.config), omgeving: { EIGEN_GOOGLE_TOKEN: `${g.adres}/token`, EIGEN_GOOGLE_API: g.adres } });
    assert.ok(klopt, JSON.stringify(r));
    assert.deepEqual([r.body.checks[0].id, r.body.checks[0].ok, r.config], ["login", true, undefined]);
  } finally { g.sluit(); }
});

test("mail: de app probeert de mailserver zelf, en bewaart hem alleen als dat lukt", async () => {
  const post: string[] = [], server = new SMTPServer({ authOptional: true, disabledCommands: ["STARTTLS"], onAuth: (a, _s, ok) => (a.password === "goed/é" ? ok(null, { user: a.username }) : ok(new Error("nee"))),
    onData: (stroom, _s, ok) => { let t = ""; stroom.on("data", (d) => { t += d; }).on("end", () => { post.push(t); ok(); }); }, allowInsecureAuth: true });
  await new Promise<void>((ok) => server.listen(0, "127.0.0.1", ok));
  const port = (server.server.address() as { port: number }).port, relay = (password: string) => ({ host: "127.0.0.1", port, user: "ik@proef.test", password, secure: false });
  const c = kopie(decor.config);
  c.console.alertEmail = "ik@elders.test"; c.console.mailRelay = "";
  const mail = (body: Record<string, unknown>) => kern.vraag({ method: "POST", path: "/api/mail", body, config: kopie(c) });
  try {
    const mis = await mail({ relay: relay("fout") });
    assert.deepEqual([mis.status, mis.config], [400, undefined]);
    assert.match(mis.body.error, /^Verbinden met 127\.0\.0\.1 lukt niet: /);
    const goed = await mail({ relay: relay("goed/é"), sendTest: true, spfExtra: " include:x " });
    assert.deepEqual([goed.status, goed.body], [200, { ok: true, tested: true }]);
    assert.deepEqual([goed.config!.console.mailRelay, goed.config!.console.spfExtra], [`smtp://ik%40proef.test:goed%2F%C3%A9@127.0.0.1:${port}`, "include:x"]);
    assert.match(post.join(), /To: ik@elders\.test/);
    // Geen wachtwoord ingevuld: dat van de vorige keer.
    c.console.mailRelay = goed.config!.console.mailRelay;
    assert.equal((await mail({ relay: relay("") })).status, 200);
  } finally { await new Promise<void>((ok) => server.close(() => ok())); }
});

test("opnieuw beginnen: de app krijgt de opdracht de kluis te wissen, maar niet als de cloud al draait", async () => {
  const c = kopie(decor.config);
  c.stores = [];
  const reset = () => kern.vraag({ method: "POST", path: "/api/setup/reset", body: { cleanup: false }, config: kopie(c) });
  c.console.done = true;
  assert.deepEqual([(await reset()).status, (await reset()).wis], [409, undefined]);
  c.console.done = false; delete c.console.firstLaunch;
  assert.deepEqual(await reset(), { status: 200, body: { ok: true, done: [], left: [] }, wis: true });
});

test("aanbieder: kiezen met huisstijl, inloggen in de taal van de telefoon en je hulpvragen zien", async () => {
  const d = await nepDienst();
  let config = kopie(decor.config);
  const doe = async (method: string, path: string, body: Record<string, unknown> = {}) => {
    const r = await kern.vraag({ method, path, body, config: kopie(config), taal: "en" });
    if (r.config) config = r.config as typeof config;
    return r;
  };
  try {
    const gekozen = await doe("POST", "/api/dienst/select", { url: d.url });
    assert.deepEqual([gekozen.status, gekozen.body.name, gekozen.body.logo], [200, "Proefaanbieder", `data:image/png;base64,${LOGO.toString("base64")}`]);
    assert.equal((await doe("POST", "/api/dienst/login", { email: "ik@elders.test" })).status, 200);
    const mis = await doe("POST", "/api/dienst/verify", { code: "000000" });
    assert.deepEqual([mis.status, mis.body.error, mis.config], [400, "Deze code klopt niet", undefined]);
    assert.equal((await doe("POST", "/api/dienst/verify", { code: "123 456" })).status, 200);
    assert.equal(config.console.dienst?.token, "proefsleutel");
    assert.match(JSON.stringify((await doe("GET", "/api/dienst/tickets")).body), /Hoe werkt dit\?/);
    assert.equal(d.gevraagd.find((x) => x.pad === "POST /v1/auth/start")?.taal, "en");
  } finally { await d.close(); }
});

test("zelf aanbieder worden: van bedrijf tot server, en elke stap staat meteen in de kluis", async () => {
  const s3 = fakeS3(), up = fakeUpstream(), smtp = await smtpSink(), u = `http://127.0.0.1:${await up.listening}`, sleutel = "12345678-aaaa-bbbb-cccc-1234567890ab";
  up.st.scw.keys.add(sleutel);
  const omgeving = { EIGEN_TEST_S3: `http://127.0.0.1:${await s3.listening}`, EIGEN_SCW_API: `${u}/scw`, EIGEN_MOLLIE_URL: `${u}/mollie`, EIGEN_DESEC_URL: `${u}/desec`, EIGEN_OPENPROVIDER_URL: `${u}/op` };
  let config = { ...kopie(decor.config), image: {} } as typeof decor.config, stappen = 0;
  const doe = async (method: string, path: string, body: Record<string, unknown> = {}) => {
    const r = await kern.vraag({ method, path, body, config: kopie(config), omgeving });
    if (r.config) config = r.config;
    stappen = r.bewaard?.length ?? 0;
    assert.equal(r.status, 200, JSON.stringify(r.body));
    return r.body;
  };
  try {
    await doe("POST", "/api/aanbieder/bedrijf", { name: "ESAPE", address: "Coolsingel 1\n3011 AD Rotterdam", kvk: "12345678", email: "support@esape.nl" });
    const acc = await doe("POST", "/api/aanbieder/accounts", { scalewaySecretKey: sleutel, scalewayOrgId: "87654321-dddd-eeee-ffff-ba0987654321", mollieKey: "test_mollie", desecToken: "desec-dienst", smtpUrl: `smtp://127.0.0.1:${smtp.port}` });
    assert.equal(acc.ok, true, JSON.stringify(acc.checks));
    await doe("POST", "/api/aanbieder/adres", { url: "dienst.esape.nl" });
    await doe("POST", "/api/aanbieder/server", { provider: "scaleway", region: "nl-ams-1" });
    await doe("POST", "/api/aanbieder/backup", { provider: "scaleway", region: "fr-par" });
    const op = await doe("POST", "/api/aanbieder/opzetten");
    assert.ok(op.server.ipv4);
    // Valt de telefoon halverwege uit, dan weet de kluis nog van de bucket en de server die er al zijn.
    assert.ok(stappen >= 3, `maar ${stappen} keer bewaard`);
    assert.match(up.st.scw.userData.get(up.st.scw.servers[0].id)!, /BROKER_COMPANY_NAME=ESAPE/);
    // Een back-up zoals de Dienst hem maakt.
    const { backupKey } = await import("../src/broker/backup.js"), { encryptBuffer } = await import("../src/cluster/crypto.js"), a = config.console.aanbieder!;
    const pak = zlib.gzipSync(JSON.stringify({ v: 1, at: 1_760_000_000_000, files: { "dienst.sqlite": Buffer.from("SQLite format 3\0rest").toString("base64") } }));
    s3.buckets.get(a.backup!.bucket!)!.objects.set("dienst/20261011T120000Z-ab12.enc", [{ id: "null", body: await encryptBuffer(backupKey(Buffer.from(a.secret!, "hex")), pak), lockedUntil: 0 }]);
    const test = await doe("POST", "/api/aanbieder/hersteltest");
    assert.deepEqual([test.ok, test.detail], [true, "Terug te zetten: dienst.sqlite (database 1 KB)"]);
  } finally { await Promise.all([s3.close(), up.close(), smtp.close()]); }
});
