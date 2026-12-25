import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import type { AddressInfo } from "node:net";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "eigen-uitbreiding-"));
process.env.DATA_DIR = path.join(tmp, "data"); process.env.MAIL_DOMAINS = "uit.test"; process.env.MAIL_FROM = "owner@uit.test";
const { buildApp } = await import("../src/server.js");
const { setPassword, createToken } = await import("../src/auth.js");
const { db } = await import("../src/db.js");
const { deleteUserData } = await import("../src/users.js");
const { lokaalVoorTests } = await import("../src/veiligophalen.js");
const { zetBeleid } = await import("../src/beleid/index.js");
const { leesManifest, waarschuwingen } = await import("../src/uitbreidingen/manifest.js");
const { vulGeheimen, pakket } = await import("../src/uitbreidingen/index.js");
let app: Awaited<ReturnType<typeof buildApp>>, token: string, bram: string, basis = "", buiten = "";
const call = async (method: string, url: string, payload?: unknown, code = 200, t = token, headers: Record<string, string> = {}) => { const r = await app.inject({ method: method as any, url, payload: payload as any, headers: { authorization: `Bearer ${t}`, ...headers } }); assert.equal(r.statusCode, code, `${method} ${url}: ${r.body.slice(0, 300)}`); return r.headers["content-type"]?.toString().includes("json") ? r.json() : r; };
const manifest = (o: object = {}) => ({ id: "nl.test.proef", name: { nl: "Proef", en: "Trial" }, version: "1.0.0", description: "Voor de test", author: "Test", rights: ["tasks:read"], hosts: ["api.test.nl"], secrets: [{ id: "sleutel", name: "Sleutel", host: "api.test.nl" }], ...o });
const html = (o: object = {}, inhoud = "<p>Hallo</p>") => `<!doctype html><script type="application/json" id="eigen-cloud">${JSON.stringify(manifest(o))}</script>${inhoud}`;
const nep = http.createServer((req, res) => { res.setHeader("content-type", "text/html"); res.end(req.url === "/uitbreiding.html" ? buiten : ""); });

before(async () => {
  await new Promise<void>((r) => nep.listen(0, "127.0.0.1", r)); basis = `http://127.0.0.1:${(nep.address() as AddressInfo).port}`; lokaalVoorTests(true);
  app = await buildApp(); setPassword("long-test-password"); token = createToken();
  db.prepare("INSERT INTO users (id,localpart,name,password_hash,status,created,updated) VALUES (2,'bram','Bram','x','active',0,0)").run(); bram = createToken({ id: 2, sessionGen: 0 } as never);
});
after(async () => { lokaalVoorTests(false); await app.close(); nep.close(); db.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

test("een manifest dat niet klopt wordt geweigerd met een reden", () => {
  const fout = (o: object, re: RegExp) => assert.throws(() => leesManifest(html(o)), re);
  assert.equal(leesManifest(html()).stage, "stable");
  fout({ id: "Proef" }, /id must/); fout({ version: "1" }, /version/); fout({ rights: ["admin"] }, /Unknown right/); fout({ rights: ["webhooks:write"] }, /Unknown right/); fout({ extra: 1 }, /Unknown field/); fout({ name: "a\nb" }, /name/);
  for (const h of ["*.test.nl", "https://test.nl", "localhost", "10.0.0.1", "test.nl:8080", "test.nl/pad"]) fout({ hosts: [h], secrets: [] }, /host name/);
  fout({ secrets: [{ id: "x", name: "X", host: "elders.nl" }] }, /also in hosts/); assert.throws(() => leesManifest("<p>niets</p>"), /exactly one/);
  assert.equal(waarschuwingen('<script src="x.js"></script><script>fetch("/x"); localStorage.a</script>').length, 3); assert.deepEqual(waarschuwingen("<script>cloud.fetch('https://x')</script>"), []);
});

test("toevoegen laat zien wat het wil, en daarna kan het alleen wat je toestond", async () => {
  const u = await call("POST", "/api/uitbreidingen/bekijk", { html: html({ rights: ["tasks:read", "notes:read"] }) });
  assert.deepEqual(u.rechten.map((r: any) => r.id), ["tasks:read", "notes:read"]); assert.deepEqual(u.adressen, ["api.test.nl"]); assert.equal((await call("GET", "/api/uitbreidingen")).mijn.length, 0);
  await call("POST", "/api/uitbreidingen", { pakket: u.pakket, rechten: ["tasks:read", "mail:read"] }, 400);
  const { nr } = await call("POST", "/api/uitbreidingen", { pakket: u.pakket, rechten: ["tasks:read"], geheimen: { sleutel: "heel-geheim" } }), als = { "x-uitbreiding": nr };
  for (const t of ["uitbreidingen", "api_operations", "cloud_log"]) assert.ok(!JSON.stringify(db.prepare(`SELECT * FROM ${t}`).all()).includes("heel-geheim"), t);
  assert.ok(!JSON.stringify(await call("GET", "/api/uitbreidingen")).includes("heel-geheim"));
  await call("GET", "/api/v1/tasks", undefined, 200, token, als); await call("POST", "/api/v1/tasks", { title: "x" }, 403, token, als); await call("GET", "/api/v1/notes", undefined, 403, token, als);
  // Hoe het adres ook is geschreven: nooit bij iets anders.
  for (const pad of ["/api/taken", "/api/v1/../taken", "/api/v1/%2e%2e/taken", "/api/sleutels", "/api/me", "/", "/kluis/"]) await call("GET", pad, undefined, 403, token, als);
  await call("GET", "/api/v1/tasks", undefined, 404, bram, als); await call("GET", "/api/v1/tasks", undefined, 401, "x", als);
  assert.equal((await call("GET", "/api/v1/me", undefined, 200, token, als)).key_name, "Proef");

  const v = await call("GET", `/api/uitbreidingen/${nr}/venster`), csp = v.headers["content-security-policy"] as string;
  assert.match(csp, /sandbox allow-scripts allow-forms$/); assert.match(csp, /default-src 'none'/); assert.match(csp, /connect-src 'none'/); assert.ok(!/allow-same-origin|https?:/.test(csp)); assert.equal(v.headers["connection-allowlist"], "()"); assert.ok(v.body.includes("Hallo"));
  await call("GET", `/api/uitbreidingen/${nr}/venster`, undefined, 404, bram);
});

test("naar buiten kan alleen naar de genoemde adressen, en een sleutel gaat nergens anders heen", async () => {
  const { nr } = (await call("GET", "/api/uitbreidingen")).mijn[0], haal = (url: string, code: number) => call("POST", `/api/uitbreidingen/${nr}/haal`, { url }, code);
  assert.match((await haal("https://elders.nl/", 403)).error, /mag deze uitbreiding niets sturen/); await haal("https://api.test.nl.elders.nl/", 403); await haal("https://api.test.nl@elders.nl/", 400); await haal("https://169.254.169.254/", 400); await haal(`${basis}/`, 403);
  const r = db.prepare("SELECT * FROM uitbreidingen WHERE id = ?").get(nr) as any, p = pakket(r.pakket)!;
  assert.equal(vulGeheimen(r, p, "api.test.nl", "Bearer {{secret:sleutel}}"), "Bearer heel-geheim");
  assert.throws(() => vulGeheimen(r, p, "ander.nl", "{{secret:sleutel}}"), /hoort niet bij/); assert.throws(() => vulGeheimen(r, p, "api.test.nl", "{{secret:onbekend}}"), /hoort niet bij/);
});

test("eigen opslag: per uitbreiding, met een grens", async () => {
  const { nr } = (await call("GET", "/api/uitbreidingen")).mijn[0], u = `/api/uitbreidingen/${nr}/opslag`;
  await call("PUT", `${u}/een`, { sleutel: "plek", waarde: { a: [1, "é"] } }); assert.deepEqual((await call("GET", `${u}/een?sleutel=plek`)).waarde, { a: [1, "é"] }); assert.deepEqual((await call("GET", u)).sleutels, ["plek"]);
  assert.equal((await call("GET", `${u}/een?sleutel=niets`)).waarde, null); await call("PUT", `${u}/een`, { sleutel: "groot", waarde: "x".repeat(70_000) }, 413); await call("GET", u, undefined, 404, bram);
  await call("PUT", `${u}/een`, { sleutel: "plek", waarde: null }); assert.deepEqual((await call("GET", u)).sleutels, []);
});

test("een nieuwe versie komt er pas na jouw ja, en een sleutel die ergens anders heen moet vul je opnieuw in", async () => {
  buiten = html({ id: "nl.test.adres" });
  const u = await call("POST", "/api/uitbreidingen/bekijk", { adres: `${basis}/uitbreiding.html` }), { nr } = await call("POST", "/api/uitbreidingen", { pakket: u.pakket, rechten: ["tasks:read"], geheimen: { sleutel: "abc" } }), nieuw = async () => (await call("POST", `/api/uitbreidingen/${nr}/nieuw`)).nieuw;
  assert.equal(await nieuw(), null);
  buiten = html({ id: "nl.test.adres", version: "1.1.0", rights: ["tasks:read", "mail:read"], hosts: ["elders.nl"], secrets: [{ id: "sleutel", name: "Sleutel", host: "elders.nl" }] });
  const n = await nieuw(); assert.equal(n.versie, "1.1.0"); const nu = async () => (await call("GET", "/api/uitbreidingen")).mijn.find((x: any) => x.nr === nr); assert.equal((await nu()).versie, "1.0.0"); assert.deepEqual((await nu()).ingevuld, ["sleutel"]);
  assert.equal((await call("POST", "/api/uitbreidingen", { pakket: n.pakket, rechten: ["tasks:read"] })).nr, nr); const na = await nu(); assert.equal(na.versie, "1.1.0"); assert.deepEqual(na.mag, ["tasks:read"]); assert.deepEqual(na.ingevuld, []);
  const nagemaakt = await call("POST", "/api/uitbreidingen/bekijk", { html: html({ id: "nl.test.adres", version: "9.0.0" }) }); assert.match((await call("POST", "/api/uitbreidingen", { pakket: nagemaakt.pakket, rechten: [] }, 409)).error, /andere plek/);
  await call("POST", "/api/uitbreidingen/bekijk", { html: html({ id: "eu.eigencloud.weer" }) }, 400);
  buiten = html({ id: "nl.test.anders" }); await call("POST", `/api/uitbreidingen/${nr}/nieuw`, undefined, 400);
});

test("anderen kiezen uit de lijst; haalt de eigenaar iets eruit, dan opent het niet meer", async () => {
  const l = await call("GET", "/api/uitbreidingen", undefined, 200, bram); assert.equal(l.beleid, "lijst"); assert.ok(l.lijst.length >= 3 && l.lijst.every((x: any) => x.vast));
  await call("POST", "/api/uitbreidingen/bekijk", { html: html() }, 403, bram);
  const mijn = (await call("GET", "/api/uitbreidingen")).mijn.find((x: any) => x.id === "nl.test.proef"); await call("POST", "/api/uitbreidingen", { pakket: mijn.pakket, rechten: [] }, 403, bram);
  await call("PUT", `/api/uitbreidingen/lijst/${mijn.pakket}`, { aan: true }, 403, bram); await call("PUT", `/api/uitbreidingen/lijst/${mijn.pakket}`, { aan: true });
  const { nr } = await call("POST", "/api/uitbreidingen", { pakket: mijn.pakket, rechten: ["tasks:read"] }, 200, bram); await call("GET", `/api/uitbreidingen/${nr}/venster`, undefined, 200, bram);
  assert.ok((await call("GET", "/api/toegang")).uitbreidingen.some((x: any) => x.van === "Bram" && x.naam === "nl.test.proef"));
  await call("PUT", `/api/uitbreidingen/lijst/${mijn.pakket}`, { aan: false }); await call("GET", `/api/uitbreidingen/${nr}/venster`, undefined, 403, bram); await call("GET", "/api/v1/tasks", undefined, 403, bram, { "x-uitbreiding": nr });
  zetBeleid("cloud", { uitbreidingen: { stand: "verplicht", waarde: "uit" } }); assert.equal((await call("GET", "/api/uitbreidingen", undefined, 200, bram)).lijst.length, 0); assert.equal((await call("GET", "/api/uitbreidingen")).beleid, "alles");
  zetBeleid("dienst", { uitbreidingen: { stand: "verplicht", waarde: "lijst" } }); assert.equal((await call("GET", "/api/uitbreidingen")).beleid, "lijst"); zetBeleid("dienst", { uitbreidingen: null }); zetBeleid("cloud", { uitbreidingen: null });
  deleteUserData(2); assert.equal(db.prepare("SELECT COUNT(*) FROM uitbreidingen WHERE user_id = 2").pluck().get(), 0);
});

test("wat meekomt klopt, en weggooien neemt ook de eigen opslag mee", async () => {
  for (const f of fs.readdirSync("uitbreidingen")) assert.deepEqual(waarschuwingen(fs.readFileSync(`uitbreidingen/${f}`, "utf8")), [], f);
  const w = (await call("GET", "/api/uitbreidingen")).lijst.find((x: any) => x.id === "eu.eigencloud.weer"), { nr } = await call("POST", "/api/uitbreidingen", { pakket: w.pakket, rechten: [] });
  await call("PUT", `/api/uitbreidingen/${nr}/opslag/een`, { sleutel: "plek", waarde: 1 }); await call("DELETE", `/api/uitbreidingen/${nr}`);
  assert.equal(db.prepare("SELECT COUNT(*) FROM uitbreiding_opslag WHERE uitbreiding_id = ?").pluck().get(nr), 0);
});
