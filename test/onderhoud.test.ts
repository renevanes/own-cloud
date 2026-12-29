/** Onderhoud: wat vanzelf mag en wat eerst gevraagd wordt, en het tijdelijke pasje van GitHub in plaats van een wachtwoord. */
import { test, after } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "eigen-onderhoud-"));
Object.assign(process.env, { DATA_DIR: tmp, MAIL_DOMAINS: "proef.nl", SMTP_PORT: "0", SESSION_SECRET: "geheim-voor-de-test" });
const paar = crypto.generateKeyPairSync("rsa", { modulusLength: 2048 }), vreemd = crypto.generateKeyPairSync("rsa", { modulusLength: 2048 });
let gevraagd = 0;
const github = http.createServer((_q, s) => { gevraagd++; s.setHeader("content-type", "application/json"); s.end(JSON.stringify({ keys: [{ ...paar.publicKey.export({ format: "jwk" }), kid: "k1", alg: "RS256", use: "sig" }] })); });
await new Promise<void>((r) => github.listen(0, "127.0.0.1", r));
process.env.EIGEN_GITHUB_PAS = `http://127.0.0.1:${(github.address() as AddressInfo).port}`;

const { buildApp } = await import("../src/server.js");
const { db, getSetting, setSetting } = await import("../src/db.js");
const { setClusterService } = await import("../src/cluster/routes.js");
const { keurPasje, vergeetSleutels } = await import("../src/onderhoud/githubpas.js");
const k = await import("../src/onderhoud/keuze.js");
const { meldUitslag, metPasje } = await import("../src/console/metpasje.js");
const app = await buildApp();
(await import("../src/auth.js")).setPassword("wachtwoord-van-de-eigenaar");
after(async () => { await app.close(); github.closeAllConnections(); github.close(); db.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

const REPO = { repo: "iemand/cloud", id: "4242" }, WF = "iemand/cloud/.github/workflows/mijn-cloud.yml@refs/heads/main";
const b64 = (x: unknown) => Buffer.from(JSON.stringify(x)).toString("base64url");
function pas(anders: Record<string, unknown> = {}, o: { kop?: Record<string, unknown>; vals?: boolean } = {}) {
  const t = Math.floor(Date.now() / 1000);
  const data = `${b64({ alg: "RS256", kid: "k1", ...o.kop })}.${b64({ iss: process.env.EIGEN_GITHUB_PAS, aud: "eigen-cloud:proef.nl", iat: t, nbf: t - 5, exp: t + 300, jti: crypto.randomUUID(), repository: REPO.repo, repository_id: REPO.id, ref: "refs/heads/main", workflow_ref: WF, job_workflow_ref: WF, event_name: "workflow_dispatch", ...anders })}`;
  return `${data}.${crypto.sign("sha256", Buffer.from(data), (o.vals ? vreemd : paar).privateKey).toString("base64url")}`;
}
const gebeurd: string[] = [];
const svc: any = { db, self: { id: "a" }, cfg: { domain: "proef.nl", masterKey: "m", providers: {}, dns: [], cluster: "proef", image: {} }, stores: [], raft: { stemtTelefoon: null }, nodes: () => [], policy: () => ({ autoReplaceAfterMin: 1440, ...JSON.parse(getSetting("cluster_policy") || "{}") }), getSetting, setSettingRaw: setSetting, event: (_: string, m: string) => { gebeurd.push(m); } };
const berichten = (soort: string) => (db.prepare("SELECT titel FROM meldingen WHERE soort = ? ORDER BY id").pluck().all(soort) as string[]);

test("de standen: wat vanzelf gaat, wat gevraagd wordt, en per handeling anders", () => {
  assert.equal(k.stand(svc), "regel"); assert.deepEqual(k.keuze(svc, "vervangen"), { wijze: "bericht", na: 0 }); assert.equal(k.keuze(svc, "herstarten").wijze, "stil");
  setSetting("plaats_voorkeur", '{"profiel":"veilig"}'); assert.equal(k.stand(svc), "ingrepen"); assert.deepEqual(k.keuze(svc, "vervangen"), { wijze: "vraag", na: 24 }); setSetting("plaats_voorkeur", "");
  const zet = (w: Parameters<typeof k.nieuweKeuzes>[1]) => k.bewaar(svc, w, k.nieuweKeuzes(svc, w));
  zet({ stand: "alles" }); assert.equal(getSetting("update_mode"), "melden"); assert.deepEqual(k.keuze(svc, "bijwerken"), { wijze: "vraag", na: 0 });
  zet({ actie: "bijwerken", wijze: "bericht" }); assert.equal(getSetting("update_mode"), "auto"); assert.equal(k.keuze(svc, "bijwerken").wijze, "bericht"); assert.equal(k.keuze(svc, "herstarten").wijze, "vraag");
  // Wie bij Software voor alleen melden koos, houdt dat.
  setSetting("update_mode", "melden"); assert.equal(k.keuze(svc, "bijwerken").wijze, "vraag");
  zet({ stand: "regel" }); assert.equal(getSetting("update_mode"), "auto"); assert.equal(k.keuze(svc, "bijwerken").wijze, "stil");
});

test("eerst vragen: één vraag en één bericht, pas na een ja of na de gekozen tijd, en een ja geldt niet voor de volgende keer", () => {
  const nu = Date.now(), v = { sleutel: "s1:1", titel: "Opnieuw starten?", tekst: "Mag het?" };
  assert.ok(k.mag(svc, "herstarten", v, nu)); assert.equal(berichten("cloud.vraag").length, 0);
  k.bewaar(svc, { actie: "herstarten" }, k.nieuweKeuzes(svc, { actie: "herstarten", wijze: "vraag", na: 4 }));
  assert.equal(k.mag(svc, "herstarten", v, nu), false); assert.equal(k.mag(svc, "herstarten", v, nu + 3 * 36e5), false); assert.deepEqual(berichten("cloud.vraag"), ["Opnieuw starten?"]);
  assert.equal(k.mag(svc, "herstarten", v, nu + 4 * 36e5), true);
  k.antwoord(svc, "herstarten:s1:1", false); assert.equal(k.mag(svc, "herstarten", v, nu + 9 * 36e5), false, "nee blijft nee");
  const v2 = { ...v, sleutel: "s1:2" }; assert.equal(k.mag(svc, "herstarten", v2, nu), false);
  k.antwoord(svc, "herstarten:s1:2", true); assert.equal(k.mag(svc, "herstarten", v2, nu), true); assert.equal(k.mag(svc, "herstarten", { ...v, sleutel: "s1:3" }, nu), false);
  k.klaar(svc, "herstarten:s1:"); assert.deepEqual(k.vragen(svc), []);
});

test("het pasje: alleen van GitHub, deze repository, dit bestand op main, deze cloud, en één keer", async () => {
  const keur = (t: unknown) => keurPasje(t, { mag: REPO, domein: "proef.nl" }), s = Date.now() / 1000;
  vergeetSleutels(); gevraagd = 0;
  for (const [waarom, t] of [
    ["geen", undefined], ["geen", "x.y"], ["geen", "a.b.c"], ["ondertekening", pas({}, { kop: { alg: "none" } })], ["ondertekening", pas({}, { kop: { alg: "HS256" } })], ["uitgever", pas({ iss: "https://elders.nl" })],
    ["andere cloud", pas({ aud: "eigen-cloud:ander.nl" })], ["andere cloud", pas({ aud: ["eigen-cloud:proef.nl"] })], ["verlopen", pas({ exp: s - 1 })], ["verlopen", pas({ iat: s - 4000 })], ["verlopen", pas({ exp: undefined })],
    ["repository", pas({ repository: "ander/cloud" })], ["repository", pas({ repository_id: "1" })], ["branch", pas({ ref: "refs/heads/proef" })],
    ["branch", pas({ workflow_ref: WF.replace("mijn-cloud", "ci") })], ["branch", pas({ job_workflow_ref: "ander/x/.github/workflows/mijn-cloud.yml@refs/heads/main" })], ["met de hand", pas({ event_name: "pull_request" })], ["nummer", pas({ jti: "" })],
  ] as [string, unknown][]) assert.match((await keur(t)) ?? "GOED", new RegExp(waarom));
  assert.equal(gevraagd, 0, "voor een bezoeker die maar wat stuurt halen we niets op");
  assert.match((await keur(pas({}, { vals: true })))!, /handtekening/);
  const goed = pas(); assert.equal(await keur(goed), null); assert.match((await keur(goed))!, /al gebruikt/);
  assert.match((await keur(pas({}, { kop: { kid: "k9" } })))!, /handtekening/); assert.equal(gevraagd, 1, "en een onbekende sleutel laat ons niet elke keer opnieuw vragen");
});

test("de routes: losser vraagt het wachtwoord, en het pasje opent niets anders", async () => {
  setClusterService(svc);
  const token = (await app.inject({ method: "POST", url: "/api/login", payload: { password: "wachtwoord-van-de-eigenaar" } })).json().token as string, headers = { authorization: `Bearer ${token}` };
  const zet = (payload: object) => app.inject({ method: "POST", url: "/api/onderhoud", headers, payload });
  assert.equal((await app.inject({ url: "/api/onderhoud" })).statusCode, 401);
  assert.equal((await zet({ stand: "alles" })).statusCode, 200, "strenger mag zonder wachtwoord");
  assert.equal((await zet({ stand: "regel" })).statusCode, 403); assert.equal((await zet({ actie: "vervangen", wijze: "vraag", na: 4 })).statusCode, 403); assert.equal((await zet({ stand: "regel", password: "fout" })).statusCode, 403);
  assert.equal(k.stand(svc), "alles");
  const gh = (actie: string, p?: string) => app.inject({ method: "POST", url: "/api/onderhoud/github", headers: p ? { "x-eigen-pasje": p } : {}, payload: { actie } });
  assert.equal((await gh("status", pas())).statusCode, 403, "staat uit tot de eigenaar het aanzet");
  assert.equal((await zet({ github: REPO })).statusCode, 403);
  const na = await zet({ stand: "regel", github: REPO, password: "wachtwoord-van-de-eigenaar" }); assert.equal(na.statusCode, 200, na.body); assert.equal(na.json().stand, "regel"); assert.equal(na.json().github.repo, REPO.repo);
  assert.equal((await gh("status")).statusCode, 403); assert.equal((await gh("status", token)).statusCode, 403); assert.equal((await gh("herstarten", pas())).statusCode, 400);
  // De nagebootste cloud heeft geen servers; dat kijken lukt is hier genoeg.
  const s = await gh("status", pas()); assert.equal(s.statusCode, 200, s.body); assert.ok(Array.isArray(s.json().gezondheid.checks)); assert.ok("ramp" in s.json().backuptests); assert.ok(!s.body.includes("binnen."));
  for (const url of ["/api/mail-start", "/api/contacts", "/api/bestanden", "/api/onderhoud", "/api/cluster/status", "/api/bewaking"]) for (const h of [{ "x-eigen-pasje": pas() }, { authorization: `Bearer ${pas()}` }]) assert.equal((await app.inject({ url, headers: h as Record<string, string> })).statusCode, 401, url);
  assert.equal((await app.inject({ method: "POST", url: "/api/onderhoud", headers: { "x-eigen-pasje": pas() }, payload: { stand: "alles" } })).statusCode, 401);
  assert.deepEqual(db.prepare("SELECT detail FROM cloud_log WHERE soort = 'onderhoud' ORDER BY at").pluck().all(), ["keuze", "keuze", "github-aan"]);
  // De uitslag van een back-uptest op een tijdelijke server: alleen getallen en vaste woorden, en alleen met het pasje.
  const uit = { run: 42, opslag: "upcloud-kopie", ok: true, stap: "klaar", begin: Date.now() - 9e5, eind: Date.now() - 1e5, totaal: 7, mist: 0, stuk: 0, bytes: 70 };
  const meld = (uitslag: object | undefined, p?: string) => app.inject({ method: "POST", url: "/api/onderhoud/github", headers: p ? { "x-eigen-pasje": p } : {}, payload: { actie: "uitslag", uitslag } });
  assert.equal((await meld(uit)).statusCode, 403); assert.equal((await meld(uit, pas({ repository: "ander/cloud" }))).statusCode, 403);
  for (const fout of [undefined, { ...uit, opslag: "<b>x</b>" }, { ...uit, stap: "anders" }, { ...uit, totaal: -1 }, { ...uit, run: undefined }, { ...uit, eind: 1 }]) assert.equal((await meld(fout, pas())).statusCode, 400, JSON.stringify(fout));
  const buiten = () => db.prepare("SELECT level, data FROM cluster_events WHERE kind = 'drill-buiten'").all() as { level: string; data: string }[]; assert.equal(buiten().length, 0);
  assert.equal((await meld(uit, pas())).statusCode, 200); assert.equal(buiten().length, 1); const [rij] = JSON.parse(buiten()[0].data); assert.deepEqual([rij.store, rij.run, rij.repo, rij.blobs.total], ["upcloud-kopie", 42, REPO.repo, 7]);
  // Wie wat koos, en de wachttijden.
  const h = na.json().herkomst; assert.equal(h.wie["onderhoud.stand"], undefined, "weer de standaard"); assert.deepEqual(h.laatst.map((w: any) => [w.wat, w.was, w.nu, w.door]), [["onderhoud.stand", "alles", "regel", "jij"], ["onderhoud.stand", "regel", "alles", "jij"]]);
  assert.equal((await zet({ grenzen: { herstart: 11 } })).statusCode, 400);
  const g = (await zet({ grenzen: { herstart: 30, vervang: 4320 }, actie: "vervangen", wijze: "vraag", na: 24, reden: "Zo blijft er tijd" })).json(); assert.deepEqual(g.grenzen, { meld: 5, herstart: 30, keren: 3, vervang: 4320 });
  assert.equal(g.herkomst.wie["grens.herstart"].reden, "Zo blijft er tijd"); assert.equal(g.herkomst.wie["onderhoud.vervangen"].door, "jij"); assert.equal(g.herkomst.wie["grens.meld"], undefined);
  db.prepare("UPDATE auth_sessions SET label = 'Mijn cloud (GitHub)'").run(); assert.equal((await zet({ grenzen: { herstart: 60 } })).json().herkomst.wie["grens.herstart"].door, "claude", "onderhoud van buitenaf herkennen we zelf");
  const terug = (await zet({ stand: "alles", grenzen: { meld: 5, herstart: 10, keren: 3, vervang: 1440 } })).json(); assert.deepEqual(Object.keys(terug.herkomst.wie), ["onderhoud.stand"]); assert.equal(terug.acties.find((a: any) => a.id === "vervangen").na, 0);
  assert.equal((await zet({ github: null })).statusCode, 200, "uitzetten mag altijd"); assert.equal((await gh("status", pas())).statusCode, 403);
});

test("Mijn cloud op GitHub: met pasje, langs een oud adres in de DNS, en anders zoals het was", async () => {
  const regels: string[] = [], log = (r: string) => { regels.push(r); };
  const stand = (current: string, x = {}) => ({ cluster: { nodes: [{ id: "a", kind: "data", place: "Amsterdam", status: "ready", isLeader: true }], update: { current, available: "2.0", nodes: { a: { version: current } }, running: null, failed: null, ...x } }, gezondheid: { checks: [] } });
  const cloud = (standen: unknown[], bij: { status: number; json: unknown }) => async (ip: string, host: string, _p: string, body: any, p?: string) => {
    if (ip === "1.1.1.1") throw new Error("certificaat klopt niet"); assert.equal(host, "cloud.proef.nl"); assert.match(p!, /^p\d+$/);
    return body.actie === "bijwerken" ? bij : { status: 200, json: standen.length > 1 ? standen.shift() : standen[0] };
  };
  let n = 0; const met = { domein: "proef.nl", pasje: async (a: string) => { assert.equal(a, "eigen-cloud:proef.nl"); return `p${n++}`; }, log, wachtMs: 1, zoekAdres: async () => ["1.1.1.1", "2.2.2.2"] };
  assert.deepEqual(await metPasje("status", { ...met, vraag: cloud([stand("1.9")], { status: 0, json: null }) }), { draait: true }); assert.ok(regels.some((r) => /Hoofdcloud in Amsterdam: doet mee, versie 1\.9/.test(r)));
  await metPasje("bijwerken", { ...met, vraag: cloud([stand("1.9"), stand("1.9", { running: { id: "x" } }), stand("2.0")], { status: 200, json: { versie: "2.0" } }) }); assert.match(regels.at(-1)!, /nu versie 2\.0/);
  await metPasje("bijwerken", { ...met, vraag: cloud([stand("1.9")], { status: 200, json: { versie: "2.0", vraag: true } }) }); assert.match(regels.at(-1)!, /zeg ja in de app/);
  // De uitslag van een hersteltest. Lukt het niet, dan staat er waarom, en gaat er niets stuk.
  let kreeg: any = null; const uitslag = { run: 1 } as any;
  assert.equal(await meldUitslag({ ...met, vraag: async (ip, _h, _p, body) => { if (ip === "1.1.1.1") throw new Error("weg"); kreeg = body; return { status: 200, json: { ok: true } }; } }, uitslag), true); assert.deepEqual(kreeg, { actie: "uitslag", uitslag }); assert.match(regels.at(-1)!, /staat nu ook in je app/);
  assert.equal(await meldUitslag({ ...met, vraag: async () => ({ status: 400, json: { error: "Deze uitslag kan niet worden bewaard: de tijden kloppen niet" } }) }, uitslag), false); assert.match(regels.at(-1)!, /de tijden kloppen niet/);
  assert.equal(await meldUitslag({ ...met, pasje: async () => null }, uitslag), false); assert.match(regels.at(-1)!, /antwoordt niet, of kent dit nog niet/);
  assert.equal(await metPasje("status", { ...met, vraag: async () => ({ status: 403, json: {} }) }), null); assert.equal(await metPasje("status", { ...met, pasje: async () => null }), null); assert.equal(await metPasje("vernieuwen", met), null);
});
