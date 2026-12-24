/** Profielen: de afweging zelf (zuiver), wanneer de cloud iets vanzelf doet, en het echte doorvoeren met lokale servers. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { PROFIELEN, TREDEN, kenmerk, trede, weeg, type Kandidaat, type Staat, type Voorkeur } from "../src/cluster/afweging.js";
import { api, killAll, startFirstNode, waitFor, servers } from "./helpers/cluster.js";

const base = fs.mkdtempSync(path.join(os.tmpdir(), "profiel-"));
const A: Record<string, [naam: string, oordeel: string, plekken: [string, string][]]> = {
  scaleway: ["Scaleway", "europees", [["Amsterdam", "NL"], ["Parijs", "FR"], ["Warschau", "PL"]]],
  hetzner: ["Hetzner", "kanttekening", [["Neurenberg", "DE"], ["Helsinki", "FI"]]],
  upcloud: ["UpCloud", "kanttekening", [["Amsterdam", "NL"], ["Frankfurt", "DE"]]],
  azure: ["Azure", "niet", [["Dublin", "IE"]]],
};
const PRIJS: Record<string, [data: number, getuige: number]> = { scaleway: [12, 8], hetzner: [6, 5], upcloud: [16, 9], azure: [3, 2] };
const aanbod = (ids: string[], prijs = PRIJS): Kandidaat[] => ids.flatMap((id) => A[id][2].flatMap(([stad, country]) => (["data", "witness"] as const)
  .map((kind) => ({ kind, provider: id, naam: A[id][0], region: stad.toLowerCase(), stad, country, size: "s", bedrag: prijs[id][kind === "data" ? 0 : 1], oordeel: A[id][1] }))));
const server = (nodeId: string, kind: "data" | "witness", provider: string, stad: string, extra: Partial<Staat> = {}): Staat => {
  const k = aanbod([provider]).find((x) => x.stad === stad && x.kind === kind)!;
  return { ...k, nodeId, vast: false, ...extra };
};
const keuze = (id: string, w: Partial<Voorkeur> = {}): Voorkeur => ({ profiel: id, ...PROFIELEN.find((p) => p.id === id)!.v, max: null, zelf: false, ...w });
const alles = Object.keys(A);
const kort = (s: { kind: string; naam: string; stad: string }[]) => s.map((x) => `${x.kind} ${x.naam} ${x.stad}`).sort();

test("elk profiel vult elke trede in met iets dat bestaat, en er is één aanrader", () => {
  for (const p of PROFIELEN) for (const t of TREDEN) assert.ok(t.opties[p.v[t.id]], `${p.id} ${t.id}`);
  assert.equal(PROFIELEN.filter((p) => p.aanrader).length, 1);
});

test("elk profiel kiest iets anders", () => {
  const nu = [server("n1", "data", "scaleway", "Amsterdam")], doe = (id: string, w = {}) => weeg(keuze(id, w), aanbod(alles), nu, 1)!;
  assert.deepEqual(kort(doe("zuinig").servers), ["data Azure Dublin"], "zuinig: de goedkoopste, wie het ook is");
  assert.equal(doe("zuinig").bedrag, 4);
  for (const id of ["voordelig", "gewoon", "behoudend", "altijd"]) assert.ok(!doe(id).servers.some((s) => s.provider === "azure"), id);
  assert.equal(doe("voordelig").niveau >= 1, true);
  assert.ok(doe("voordelig").bedrag < doe("gewoon").bedrag);
  assert.ok(doe("veilig").servers.every((s) => s.provider === "scaleway"));
  assert.equal(doe("veilig").niveau, 2);
  const altijd = doe("altijd");
  assert.deepEqual([altijd.niveau, new Set(altijd.servers.map((s) => s.provider)).size, new Set(altijd.servers.map((s) => s.stad)).size], [4, 3, 3]);
});

test("wat goed staat blijft staan, en er wordt niet heen en weer verhuisd", () => {
  const nu = [server("n1", "data", "upcloud", "Amsterdam"), server("n2", "data", "scaleway", "Parijs"), server("n3", "witness", "hetzner", "Neurenberg")];
  const p = weeg(keuze("behoudend"), aanbod(alles), nu, 0)!;
  assert.equal(kenmerk(p), "", "drie euro voordeel is geen verhuizing waard");
  assert.match(p.waarom[0], /beste plek/);
  // Bij elk profiel: voer het advies uit en vraag opnieuw. Dan is er niets meer te doen, ook als de prijs een beetje beweegt.
  for (const { id } of PROFIELEN) {
    const eerste = weeg(keuze(id), aanbod(alles), nu, 0)!;
    const daarna = eerste.servers.map((s, i) => server(s.nodeId ?? `nieuw${i}`, s.kind, s.provider, s.stad));
    assert.equal(kenmerk(weeg(keuze(id), aanbod(alles), daarna, 0)!), "", id);
    const duurder = Object.fromEntries(Object.entries(PRIJS).map(([k, [d, g]]) => [k, [d * 1.03, g * 0.97] as [number, number]]));
    assert.equal(kenmerk(weeg(keuze(id), aanbod(alles, duurder), daarna, 0)!), "", `${id} na een kleine prijswijziging`);
  }
});

test("de grens telt altijd, en wat niet lukt staat erbij", () => {
  const nu = [server("n1", "data", "scaleway", "Amsterdam")];
  for (const max of [8, 15, 20, 25, 40]) for (const { id } of PROFIELEN) { const p = weeg(keuze(id, { max }), aanbod(alles), nu, 2); if (p) assert.ok(p.bedrag <= max, `${id} ${max}`); }
  const krap = weeg(keuze("altijd", { max: 20 }), aanbod(alles), nu, 2)!;
  assert.equal(krap.gehaald, false); assert.match(krap.letOp.join(" "), /meer dan je grens van € 20,00/);
  assert.equal(weeg(keuze("altijd", { max: 2 }), aanbod(alles), nu, 2), null);
  const alleen = weeg(keuze("altijd"), aanbod(["scaleway"]), nu, 0)!;
  assert.equal(alleen.niveau, 2); assert.match(alleen.letOp.join(" "), /Mijn clouds/);
});

test("minder zekerheid dan nu doet de cloud nooit vanzelf, tenzij je daar zelf voor koos", () => {
  const nu = [server("n1", "data", "scaleway", "Amsterdam"), server("n2", "data", "scaleway", "Parijs"), server("n3", "witness", "hetzner", "Neurenberg")];
  const krap = weeg(keuze("gewoon", { max: 13 }), aanbod(alles), nu, 0)!;
  assert.ok(krap.niveau < trede(nu as never)); assert.match(krap.vanzelf!, /minder zekerheid/);
  assert.equal(weeg(keuze("zuinig"), aanbod(alles), nu, 0)!.vanzelf, null);
  assert.match(weeg(keuze("altijd"), aanbod(alles), [{ ...nu[0], bedrag: null }], 0)!.vanzelf!, /prijs/);
});

test("een server zonder sleutel wordt nooit weggehaald, een bedrijf dat niet mag wel", () => {
  const vast = server("n1", "data", "azure", "Dublin", { vast: true });
  const p = weeg(keuze("veilig"), aanbod(alles), [vast], 0)!;
  assert.deepEqual(p.weg, []); assert.ok(p.servers.some((s) => s.nodeId === "n1")); assert.match(p.letOp.join(" "), /geen sleutel/);
  const q = weeg(keuze("veilig"), aanbod(alles), [{ ...vast, vast: false }], 0)!;
  assert.deepEqual(q.weg.map((s) => s.nodeId), ["n1"]); assert.equal(q.nodig, true);
});

// ───────── Wanneer vanzelf ─────────

test("vanzelf: eerst aankondigen, een dag wachten, tegenhouden kan, en zonder automatisch adres geen dataserver weg", async (t) => {
  process.env.DATA_DIR = path.join(base, "los");
  await import("../src/server.js");
  const { registerAdapter } = await import("../src/cluster/adapters.js");
  const { default: Database } = await import("better-sqlite3");
  const { profielRonde, opnieuwAfwegen, vergeetPrijzen, HAND } = await import("../src/cluster/profiel.js");
  let prijs = 5;
  t.after(registerAdapter({ id: "proef", name: "Proef", owner: "", home: "NL", signupUrl: "", keyHelp: "", fields: [], testOnly: true, servers: {
    regions: [{ id: "a", label: "A", city: "Aa", country: "NL" }, { id: "b", label: "B", city: "Bee", country: "DE" }],
    create: () => { throw new Error("niet echt"); }, fetchSizes: async (_f, r) => [{ size: "s", label: "", ramGb: 512, cpus: 1, monthly: r === "a" ? prijs : 20 }] } }));
  const db = new Database(":memory:");
  db.exec("CREATE TABLE cluster_jobs (id TEXT, type TEXT, params TEXT, state TEXT, status TEXT, after TEXT, error TEXT, attempts INTEGER DEFAULT 0, created INTEGER, updated INTEGER)");
  const inst = new Map<string, string>(), events: string[] = [];
  const nodes = [{ id: "n1", kind: "data", provider: "proef", region: "b", size: "s", country: "DE", server_id: "1", status: "ready", monthly_cost: 20 }];
  const svc = { db, self: { id: "n1" }, dnsDirty: false, raft: { isLeader: () => true, status: () => ({ leaderId: "n1" }) }, nodes: () => nodes, event: (_k: string, m: string) => events.push(m),
    getSetting: (k: string) => inst.get(k), setSettingRaw: (k: string, v: string) => void inst.set(k, v), kostenStand: async () => null,
    recoveryInfo: () => ({ stores: [{ lag: 0 }], pendingBlobs: 0 }),
    cfg: { providers: { proef: {} }, dns: [] as unknown[], stores: [] } } as any;
  const jobs = () => db.prepare("SELECT type, status FROM cluster_jobs ORDER BY rowid").all() as { type: string; status: string }[];
  const vooraf = () => JSON.parse(inst.get("plaats_vooraf") || "null"), DAG = 864e5;
  let nu = Date.now();
  const ronde = async (dagen = 0) => { nu += dagen * DAG; opnieuwAfwegen(); await profielRonde(svc, nu); };

  await ronde(); assert.equal(inst.size, 0, "zonder profiel gebeurt er niets");
  inst.set("plaats_voorkeur", JSON.stringify(keuze("zuinig", { max: 30 })));
  await ronde(); assert.equal(vooraf(), null, "alleen advies"); assert.ok(inst.get("plaats_gemeld"));
  inst.set("plaats_voorkeur", JSON.stringify(keuze("zuinig", { max: 30, zelf: true })));
  await ronde(); assert.equal(vooraf(), null, "het adres gaat niet vanzelf"); assert.match(HAND, /niet te vinden/);

  svc.cfg.dns = [{ type: "file" }];
  await ronde(); assert.ok(vooraf()); assert.deepEqual(jobs(), []);
  await ronde(0.5); assert.deepEqual(jobs(), [], "nog geen dag voorbij");
  prijs = 19.5; vergeetPrijzen(); await ronde(1); assert.deepEqual(jobs(), [], "het voordeel is weg: niets doen"); assert.equal(vooraf(), null);
  prijs = 5; vergeetPrijzen(); await ronde(); const wat = vooraf().wat;
  inst.set("plaats_niet", JSON.stringify({ wat, tot: nu + 99 * DAG })); inst.set("plaats_vooraf", ""); await ronde(2); assert.deepEqual(jobs(), [], "tegengehouden");
  inst.set("plaats_niet", ""); await ronde(); await ronde(1.1);
  assert.deepEqual(jobs(), [{ type: "spawn", status: "pending" }], "alleen iets erbij; de oude staat er nog");
  const beleid = inst.get("cluster_policy");
  db.prepare("UPDATE cluster_jobs SET status = 'failed'").run(); await ronde();
  assert.equal(JSON.parse(inst.get("plaats_werk")!).fase, "mislukt"); assert.equal(inst.get("cluster_policy") ?? "{}", beleid ?? "{}", "het beleid is niet veranderd");
  await ronde(2); assert.equal(jobs().length, 1, "niet meteen nog eens");
});

// ───────── Echt ─────────

test("doorvoeren: reserve erbij, weer weg na een geslaagde hersteltest, en terugdraaien", { skip: process.env.SKIP_CLUSTER === "1", timeout: 300_000 }, async (t) => {
  const h = await startFirstNode(path.join(base, "cluster"), { minDataNodes: 1, witnesses: 0, placement: [] });
  t.after(() => killAll(h));
  const url = `http://127.0.0.1:${h.first.http}`, pad = "/api/cluster/profiel";
  const PW = "vier losse woorden achterelkaar";
  await waitFor("gestart", async () => (await api(url, "/api/health").catch(() => null))?.status, 60_000);
  const token: string = await waitFor("inloggen", async () => {
    execFileSync(process.execPath, ["--import", "tsx", "src/setPassword.ts", PW], { env: { ...process.env, DATA_DIR: path.join(h.first.dir, "data") }, stdio: "pipe" });
    return (await api(url, "/api/login", { method: "POST", body: { password: PW } })).json?.token;
  }, 60_000, 1000);
  const vraag = (method: string, p = "", body?: unknown) => api(url, pad + p, { method, body, token, timeout: 60_000 });
  const lees = async () => (await vraag("GET")).json;
  const leeg = await waitFor("profielen", async () => { const j = await lees(); return j?.enabled && j; });
  assert.deepEqual([leeg.voorkeur, leeg.plan, leeg.profielen.length], [null, null, PROFIELEN.length]);
  const kies = async (id: string, w: Partial<Voorkeur> = {}) => { const r = await vraag("PUT", "", keuze(id, w)); assert.equal(r.status, 200, r.text); return lees(); };
  assert.equal((await vraag("PUT", "", keuze("gewoon", { zelf: true }))).status, 400, "vanzelf kan alleen met een grens");
  assert.equal((await vraag("PUT", "", { ...keuze("gewoon"), uitval: 9 })).status, 400);

  const met = await kies("gewoon");
  assert.deepEqual([met.plan.erbij.length, met.plan.weg.length, met.plan.niveau], [2, 0, 3]);
  assert.equal(Object.keys(servers(h.base)).length, 0, "kiezen alleen doet nog niets");
  assert.equal((await vraag("POST", "/doen", { wat: "iets anders", bedrag: 0 })).status, 409);
  assert.equal((await vraag("POST", "/doen", { wat: met.plan.wat, bedrag: met.plan.bedrag })).status, 200);
  assert.equal((await vraag("POST", "/doen", { wat: met.plan.wat, bedrag: met.plan.bedrag })).status, 409, "niet twee keer");
  const klaar = (n: number) => waitFor(`klaar met ${n}`, async () => { const j = await lees(); assert.notEqual(j.werk?.fase, "mislukt", j.werk?.fout); return j.werk?.fase === "klaar" && Object.keys(servers(h.base)).length === n && j; }, 120_000, 1000);
  assert.equal((await klaar(2)).plan.wat, "", "daarna is er niets meer te doen");

  // De reserve wordt de hoofdcloud: dan moet juist de leider weg, en maakt een andere server het werk af.
  const reserve = (await api(url, "/api/cluster/status", { token })).json.nodes.find((n: { kind: string; isLeader: boolean }) => n.kind === "data" && !n.isLeader).id;
  assert.equal((await api(url, "/api/cluster/hoofd", { method: "POST", token, body: { nodeId: reserve } })).status, 200);
  await waitFor("gewisseld", async () => (await api(url, "/api/cluster/status", { token })).json?.leader === reserve, 60_000);
  const zonder = await waitFor("nieuwe keuze", async () => { const r = await vraag("PUT", "", keuze("zuinig")); return r.status === 200 && (await lees()); });
  assert.deepEqual([zonder.plan.erbij.length, zonder.plan.weg.length], [0, 2]);
  assert.equal((await vraag("POST", "/doen", { wat: zonder.plan.wat, bedrag: zonder.plan.bedrag })).status, 200);
  await klaar(0);
  const st = (await api(url, "/api/cluster/status", { token })).json;
  const van = (type: string) => st.jobs.filter((j: { type: string }) => j.type === type) as { status: string; created: number; updated: number }[];
  assert.ok(van("drill").some((d) => d.status === "done" && van("remove").every((r) => r.created >= d.updated)), "eerst getest of herstellen werkt");
  assert.deepEqual([st.policy.minDataNodes, st.policy.witnesses], [1, 0]);

  assert.equal((await vraag("POST", "/terug")).status, 200);
  await klaar(2);
  assert.equal((await lees()).voorkeur.zelf, false);
});
