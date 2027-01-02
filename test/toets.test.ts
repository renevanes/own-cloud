/** Aanbieders beoordelen op vaste criteria (src/cluster/toets): de feiten, de rekenregel, de eisen per profiel, wat het advies ermee doet, en de routes. */
import { after, test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import Fastify from "fastify";
import { CRITERIA, cijfer } from "../src/cluster/toets/criteria.js";
import { FEITEN, NAGELOPEN } from "../src/cluster/toets/feiten.js";
import { GEZOCHT, VOORVALLEN } from "../src/cluster/toets/voorvallen.js";
import { PROFIELEN, weeg, type Kandidaat, type Staat, type Voorkeur } from "../src/cluster/afweging.js";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "eigen-toets-"));
process.env.DATA_DIR = path.join(tmp, "data");
await import("../src/server.js");
const { db } = await import("../src/db.js");
const { adapters, registerAdapter } = await import("../src/cluster/adapters.js");
const { BEOORDEELD, FEITEN_VAN, OORDEEL_INST, TOETS_INST, klasseVoor, punten, telt, uitkomsten, voorvallen } = await import("../src/cluster/toets/score.js");
const { KIESBAAR, WEGINGEN, achterstand, eisenVan, gemist, magNieuw, schoon, standaardEisen } = await import("../src/cluster/toets/eisen.js");
const { opname, toetsRonde, verschil } = await import("../src/cluster/toets/ronde.js");
const { ooitZwakker, wijzigingen } = await import("../src/cluster/toets/log.js");
const { toetsRoutes } = await import("../src/cluster/toets/routes.js");
const { choosePlacement } = await import("../src/cluster/jobs.js");
after(() => { db.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

const DAG = 864e5, NU = Date.parse("2026-12-28T12:00:00Z");
const met = (inst: Record<string, unknown> = {}) => ({ getSetting: (k: string) => (k in inst ? JSON.stringify(inst[k]) : undefined) });
const keuze = (id: string, w: Partial<Voorkeur> = {}): Voorkeur => ({ profiel: id, ...PROFIELEN.find((p) => p.id === id)!.v, max: null, zelf: false, ...w });

test("elk feit heeft een bron en een datum, en hoort bij een punt dat bestaat", () => {
  const hier = new Set(CRITERIA.flatMap((c) => c.punten.map((p) => p.id))), elders = ["iso", "keuring", "lek", "storing"], vandaag = new Date().toISOString().slice(0, 10);
  assert.equal(new Set(CRITERIA.map((c) => c.id)).size, CRITERIA.length); assert.equal(hier.size, CRITERIA.reduce((a, c) => a + c.punten.length, 0), "een punt hoort bij één criterium");
  const klopt = (wat: string, f: { tekst: string; datum: string; bron: string }) => { assert.match(f.bron, /^https:\/\/\S+$/, wat); assert.match(f.datum, /^20\d\d(-\d\d(-\d\d)?)?$/, wat); assert.ok(f.datum <= vandaag, `${wat}: datum in de toekomst`); assert.match(f.tekst, /[.]$/, wat); };
  for (const [id, f] of Object.entries(FEITEN)) for (const [p, x] of Object.entries(f)) { assert.ok(hier.has(p) && !elders.includes(p), `${id}: ${p} hoort hier niet`); klopt(`${id}/${p}`, x); assert.ok(x.datum <= NAGELOPEN[id], `${id}/${p} is nieuwer dan de laatste ronde`); }
  for (const v of VOORVALLEN) { assert.ok(BEOORDEELD.includes(v.aanbieder), v.aanbieder); klopt(`${v.aanbieder} ${v.datum}`, v); assert.ok(v.datum <= GEZOCHT[v.aanbieder], `${v.aanbieder}: gezocht vóór het voorval`); }
});

test("elke aanbieder waar een server of opslag kan staan is op alle criteria bekeken", () => {
  for (const a of adapters()) if (!a.testOnly && a.id !== "custom" && (a.servers || a.storage)) for (const l of [FEITEN, NAGELOPEN, GEZOCHT]) assert.ok(l[a.id], `${a.id} mist in feiten.ts of voorvallen.ts`);
  assert.deepEqual([...BEOORDEELD].sort(), Object.keys(FEITEN).sort());
});

test("de rekenregel", () => {
  const c = { punten: [{ id: "a", naam: "" }, { id: "b", naam: "" }, { id: "z", naam: "", zwaar: true }] }, reken = (a?: string, b?: string, z?: string) => cijfer(c, { a, b, z } as never);
  assert.deepEqual([reken("ja", "ja", "ja"), reken("ja", "deels", "ja"), reken("deels", "deels", "ja"), reken("nee", "ja", "ja")], ["goed", "goed", "redelijk", "redelijk"]);
  assert.equal(reken("ja", "ja", "nee"), "zwak", "een zwaar punt geeft de doorslag"); assert.equal(reken("nee", "nee", "deels"), "zwak"); assert.equal(reken(undefined, undefined, "nee"), "zwak", "ook als de rest onbekend is");
  assert.equal(reken("ja", "ja"), "redelijk", "niet alles bekend is nooit goed"); assert.equal(reken("ja"), "onbekend"); assert.equal(reken(), "onbekend");
});

test("een voorval telt een tijd mee en verdwijnt dan vanzelf; nooit gezocht is onbekend", () => {
  const lek = (id: string, nu: number) => punten(id, "security", nu).find((p) => p.id === "lek")!;
  assert.equal(lek("ionos", NU).stand, "nee"); assert.equal(uitkomsten(null, "ionos", NU).security.cijfer, "zwak");
  assert.equal(lek("ionos", Date.parse("2028-12-02")).stand, "nee"); assert.equal(lek("ionos", Date.parse("2028-12-04")).stand, "ja"); assert.equal(voorvallen("ionos", "lek", Date.parse("2028-12-04")).length, 0);
  VOORVALLEN.push({ aanbieder: "elastx", soort: "lek", datum: "2026-12-01", ernst: 0, tekst: "Een claim die niet klopt.", bron: "https://voorbeeld.nl" });
  try { assert.equal(lek("elastx", NU).stand, "ja", "een claim die niet klopt telt niet mee"); assert.equal(voorvallen("elastx", "lek", NU).length, 1, "maar staat er wel bij"); } finally { VOORVALLEN.pop(); }
  assert.equal(lek("ovh", NU).stand, "deels", "een klein lek telt half, ook als er een claim naast staat die niet klopt");
  assert.equal(lek("hetzner", NU).tekst, "Niets gevonden."); assert.equal(lek("bestaatniet", NU).stand, null);
});

test("te lang niet nagekeken telt niet als goed, maar sluit niemand uit", () => {
  const vers = uitkomsten(null, "hetzner", NU), later = uitkomsten(null, "hetzner", NU + 101 * DAG);
  assert.deepEqual([vers.security, telt(vers.security)], [{ cijfer: "goed" }, "goed"]); assert.deepEqual([later.security, telt(later.security)], [{ cijfer: "goed", oud: true }, "redelijk"]);
  assert.deepEqual(gemist({ security: 4 }, later), []); assert.ok(achterstand({ security: 1 }, later) > achterstand({ security: 1 }, vers));
  assert.equal(uitkomsten(met({ [TOETS_INST]: { slechter: 1, oud: 200 } }), "hetzner", NU + 101 * DAG).security.oud, undefined, "instelbaar");
});

test("het eigen oordeel van de eigenaar gaat voor, ook over wie er de baas is", () => {
  const svc = met({ [OORDEEL_INST]: { ionos: { security: { cijfer: "goed", sinds: 1 } }, aws: { soevereiniteit: { cijfer: "goed", sinds: 1 } } } });
  assert.deepEqual(uitkomsten(svc, "ionos", NU).security, { cijfer: "goed", zelf: true }); assert.equal(uitkomsten(null, "ionos", NU).security.cijfer, "zwak");
  assert.deepEqual([klasseVoor(svc)("aws"), klasseVoor(null)("aws"), uitkomsten(svc, "aws", NU).soevereiniteit.cijfer], ["europees", "niet", "goed"]);
});

test("eisen: elk profiel vult ze in, alleen wat afwijkt wordt bewaard, en soevereiniteit is dezelfde knop als bij Profiel", () => {
  for (const p of PROFIELEN) { const e = standaardEisen(p.id, p.v.eigendom); assert.deepEqual(Object.keys(e).sort(), [...KIESBAAR].sort()); assert.ok(Object.values(e).every((n) => WEGINGEN[n])); assert.equal(e.soevereiniteit, p.v.eigendom ? p.v.eigendom + 2 : 1); assert.ok(e.security >= 1, `${p.id}: beveiliging telt altijd mee`); }
  const s = schoon({ ...keuze("gewoon"), eisen: { security: 2, privacy: 3, onzin: 2, vertrek: 99 } }); assert.deepEqual(s.eisen, { privacy: 3 }); assert.equal(eisenVan(s).privacy, 3); assert.equal(eisenVan(s).security, 2);
  assert.deepEqual([4, 3, 2, 1, 0].map((n) => { const k = schoon({ profiel: "zuinig", eigendom: 0, eisen: { soevereiniteit: n } }); return [k.eigendom, k.eisen.soevereiniteit, eisenVan(k).soevereiniteit]; }), [[2, undefined, 4], [1, undefined, 3], [0, 2, 2], [0, undefined, 1], [0, 0, 0]]);
  assert.deepEqual(schoon({ profiel: "zuinig", eigendom: 1, eisen: { soevereiniteit: 2 } }).eisen, {}, "de schuif Wie de baas is wint");
});

test("eisen: wie iets mist, en hoeveel het weegt", () => {
  const u = { soevereiniteit: { cijfer: "redelijk" }, security: { cijfer: "onbekend" }, privacy: { cijfer: "goed" } } as const, m = (e: Record<string, number>) => gemist(e, u as never), a = (e: Record<string, number>) => achterstand(e, u as never);
  assert.deepEqual([m({ security: 2 }), m({ security: 3 }), m({ soevereiniteit: 3 }), m({ soevereiniteit: 4 }), m({ privacy: 4 })], [[], ["security"], [], ["soevereiniteit"], []]);
  assert.deepEqual([a({ security: 0 }), a({ security: 1 }), a({ security: 2 }), a({ privacy: 2 })], [0, 1, 3, 0]);
  assert.deepEqual([a({ soevereiniteit: 0 }), a({ soevereiniteit: 1 }), a({ soevereiniteit: 3 }), a({ soevereiniteit: 2 })], [-1, 0, 0, 2], "licht is wat de afweging altijd al deed");
});

test("vanzelf komt er niets nieuws bij wie een harde eis mist; vervangen op dezelfde plek mag als het nergens anders kan", () => {
  const plek = (provider: string) => ({ provider, region: "r", size: "s" }), waar = (inst: object, placement: string[], van?: string) => choosePlacement({ ...met(inst as never), policy: () => ({ placement: placement.map(plek) }), nodes: () => [] } as never, "data", van ? { provider: van, region: "r" } : undefined)?.provider;
  const streng = { plaats_voorkeur: keuze("veilig") };
  assert.deepEqual(gemist(eisenVan(keuze("veilig")), uitkomsten(null, "ionos")).includes("security"), true);
  assert.equal(waar({}, ["ionos", "scaleway"]), "ionos", "zonder profiel zijn er geen eisen"); assert.equal(waar(streng, ["ionos", "scaleway"]), "scaleway"); assert.equal(waar(streng, ["ionos"]), undefined); assert.equal(waar(streng, ["ionos"], "ionos"), "ionos");
  assert.equal(waar({ ...streng, [TOETS_INST]: { slechter: 0, oud: 100 } }, ["ionos", "scaleway"]), "ionos", "alleen advies"); assert.equal(waar({ ...streng, [OORDEEL_INST]: { ionos: { security: { cijfer: "goed", sinds: 1 }, soevereiniteit: { cijfer: "goed", sinds: 1 } } } }, ["ionos"]), "ionos", "eigen oordeel");
  assert.equal(magNieuw(met({ ...streng, plaats_aanbieders: { scaleway: "niet" } })).scaleway, "niet", "de eigen keuze blijft gelden");
});

test("de afweging: een gemiste harde eis valt af, en achterstand kost iets, maar nooit een verhuizing voor een klein verschil", () => {
  const plek = (provider: string, bedrag: number, w: Partial<Kandidaat> = {}): Kandidaat => ({ kind: "data", provider, naam: provider, region: "r", stad: provider, country: "NL", size: "s", bedrag, oordeel: "europees", ...w });
  const v = keuze("zuinig", { prijs: 1, rust: 1 }), waar = (k: Kandidaat[], staat: Staat[] = []) => weeg(v, k, staat, 0)?.servers[0].provider;
  assert.equal(waar([plek("a", 5), plek("b", 6)]), "a"); assert.equal(waar([plek("a", 5, { achter: 2 }), plek("b", 6)]), "b"); assert.equal(waar([plek("a", 5, { mist: true }), plek("b", 60)]), "b"); assert.equal(waar([plek("a", 5, { mist: true })]), undefined);
  const hier = (w: Partial<Staat>): Staat[] => [{ ...plek("a", 5), nodeId: "n1", vast: false, ...w }];
  assert.equal(waar([plek("b", 5)], hier({ achter: 2 })), "a", "wat er staat blijft staan"); assert.equal(waar([plek("b", 5)], hier({ mist: true })), "b");
});

test("de ronde: de eerste keer stil, daarna bewaren wat er veranderde en stil melden wat je gebruikt", () => {
  const inst = new Map<string, string>(), svc = { db, getSetting: (k: string) => inst.get(k), setSettingRaw: (k: string, v: string) => void inst.set(k, v), nodes: () => [{ provider: "scaleway" }], cfg: { stores: [], providers: {} } } as any;
  assert.deepEqual(toetsRonde(svc, NU), []); assert.equal(wijzigingen(svc, 9).length, 0);
  const s = JSON.parse(inst.get("toets_stand")!); s.stand.scaleway.security.c = "zwak"; s.stand.scaleway.security.p.lek = "nee"; s.stand.hetzner.privacy.c = "zwak"; delete s.stand.ovh; inst.set("toets_stand", JSON.stringify(s));
  const w = toetsRonde(svc, NU + 1); assert.deepEqual(w.map((x) => [x.aanbieder, x.criterium, x.oud]).sort(), [["hetzner", "privacy", "zwak"], ["scaleway", "security", "zwak"]], "een nieuwe aanbieder is geen verandering");
  assert.deepEqual(wijzigingen(svc, 9).find((x) => x.aanbieder === "scaleway")!.punten, [{ id: "lek", oud: "nee", nieuw: "ja" }]);
  const b = db.prepare("SELECT titel, tekst, telefoon, computer FROM meldingen WHERE soort = 'cloud.oordeel'").all() as { titel: string; tekst: string; telefoon: number; computer: number }[];
  assert.equal(b.length, 1, "alleen wat je gebruikt"); assert.match(b[0].titel, /^Scaleway /); assert.match(b[0].tekst, /Beveiliging was ‘Zwak’ en is nu ‘Redelijk’\./); assert.deepEqual([b[0].telefoon, b[0].computer], [0, 0]);
  assert.deepEqual(toetsRonde(svc, NU + 2), [], "daarna weer stil");
  assert.equal(ooitZwakker(svc, "scaleway", "security"), false);
  inst.set("toets_stand", JSON.stringify({ van: "2999-01-01", stand: s.stand })); assert.deepEqual(toetsRonde(svc, NU + 3), [], "een server met oudere feiten verandert niets"); assert.match(inst.get("toets_stand")!, /2999/);
  const van = opname(NU), naar = structuredClone(van); naar.scaleway.soevereiniteit.c = "zwak"; db.prepare("INSERT INTO aanbieder_wijzigingen (at, aanbieder, criterium, oud, nieuw) VALUES (?,?,?,?,?)").run(NU, "scaleway", "soevereiniteit", "goed", "zwak");
  assert.equal(verschil(van, naar, NU).length, 1); assert.equal(ooitZwakker(svc, "scaleway", "soevereiniteit"), true);
  toetsRonde({ ...svc, getSetting: () => undefined } as never, NU + 9999 * DAG); assert.equal(wijzigingen(svc, 9).length, 0, "oude wijzigingen gaan weg");
});

test("de routes: alles inzien, eisen bij een beheerde cloud, en een eigen oordeel dat weer weg kan", async (t) => {
  const inst = new Map<string, string>([["plaats_voorkeur", JSON.stringify(keuze("veilig"))]]);
  const svc = { db, raft: { isLeader: () => true }, event() {}, getSetting: (k: string) => inst.get(k), setSettingRaw: (k: string, v: string) => void inst.set(k, v), nodes: () => [{ provider: "ionos" }], cfg: { stores: [], providers: {} as Record<string, object> } };
  let nu: unknown = svc; const app = Fastify(); t.after(() => app.close()); toetsRoutes(app, () => nu as never);
  const doe = async (method: "GET" | "PUT", naar = "", payload?: object) => { const r = await app.inject({ method, url: `/api/cluster/toets${naar}`, ...(payload ? { payload } : {}) }); return { status: r.statusCode, d: r.json() }; };
  const van = (d: any, id: string) => d.aanbieders.find((a: any) => a.id === id);

  const een = (await doe("GET")).d; assert.deepEqual([een.enabled, een.beheerd, een.slechter, een.oud, een.criteria.length], [true, false, 1, 100, CRITERIA.length]); assert.deepEqual([van(een, "ionos").gebruikt, van(een, "ionos").mist.includes("security")], [true, true]);
  assert.ok(!een.aanbieders.some((a: any) => ["custom", "desec", "local"].includes(a.id))); assert.equal(van(een, "storadera").cijfers.prijs.cijfer !== "onbekend", true, "van opslag kennen we de prijs zonder sleutel");
  const ionos = (await doe("GET", "/ionos")).d, sec = ionos.criteria.find((c: any) => c.id === "security"); assert.equal(sec.cijfer, "zwak"); assert.ok(sec.voorvallen[0].bron); assert.equal(sec.punten.find((p: any) => p.id === "keuring").keur, "C5"); assert.equal((await doe("GET", "/bestaatniet")).status, 404);

  assert.equal((await doe("PUT", "/ionos/oordeel", { criterium: "security", cijfer: "goed" })).status, 200); assert.ok(!van((await doe("GET")).d, "ionos").mist.includes("security"));
  assert.equal((await doe("GET", "/ionos")).d.criteria.find((c: any) => c.id === "security").eigen.cijfer, "goed"); assert.equal((await doe("PUT", "/ionos/oordeel", { criterium: "prijs", cijfer: "goed" })).status, 400);
  assert.equal((await doe("PUT", "/ionos/oordeel", { criterium: "security", cijfer: null })).status, 200); assert.equal(inst.get(OORDEEL_INST), "{}");
  assert.equal((await doe("PUT", "", { slechter: 2, oud: 45 })).status, 200); assert.deepEqual([(await doe("GET")).d.slechter, (await doe("GET")).d.oud], [2, 45]); assert.equal((await doe("PUT", "", { slechter: 5, oud: 45 })).status, 400);

  const reken = async (k: object) => { const r = await app.inject({ method: "POST", url: "/api/cluster/toets/voorbeeld", payload: k }); assert.equal(r.statusCode, 200, r.body); return r.json(); };
  const ruim = await reken({ profiel: "gewoon", eigendom: 0, eisen: {} }), streng = await reken({ profiel: "gewoon", eigendom: 0, eisen: { security: 4 } }); assert.deepEqual([ruim.voldoet, ruim.niet, streng.niet], [ruim.totaal, [], ["IONOS Cloud"]]); assert.ok(streng.voldoet > 0 && streng.voldoet < ruim.voldoet);
  assert.equal((await doe("PUT", "/eisen", { profiel: "gewoon", eigendom: 1, eisen: {} })).status, 409, "zelf geregeld: via Profiel");
  svc.cfg.providers = { hetzner: { api: "https://dienst" } }; const beheerd = (await doe("GET")).d; assert.deepEqual([beheerd.beheerd, beheerd.eisen], [true, null]);
  assert.equal((await doe("PUT", "/eisen", { profiel: "gewoon", eigendom: 0, eisen: { soevereiniteit: 4, privacy: 3 } })).status, 200); assert.deepEqual(JSON.parse(inst.get("plaats_eisen")!), { profiel: "gewoon", eigendom: 2, eisen: { privacy: 3 } }); assert.equal((await doe("GET")).d.eisen.privacy, 3);
  nu = null; const los = (await doe("GET")).d; assert.equal(los.enabled, false); assert.ok(los.aanbieders.length >= 33); assert.equal((await doe("PUT", "", { slechter: 1, oud: 100 })).status, 400);
});

test("het advies volgt de beoordeling, maar je cloud voert dat pas zelf uit als de eigenaar dat wil", async (t) => {
  const { profielRoutes } = await import("../src/cluster/profiel.js"), { prijsRonde } = await import("../src/cluster/prijzen.js");
  for (const [id, prijs] of [["aa", 5], ["bb", 9]] as const) t.after(registerAdapter({ id, name: id.toUpperCase(), owner: "", home: "NL", signupUrl: "", keyHelp: "", fields: [], testOnly: true, servers: {
    regions: [{ id: "r", label: "R", city: `Stad ${id}`, country: "NL" }], create: () => { throw new Error("niet echt"); }, fetchSizes: async () => [{ size: "s", label: "", ramGb: 512, cpus: 1, monthly: prijs }] } }));
  const inst = new Map<string, string>([["plaats_voorkeur", JSON.stringify(keuze("goedkoopst", { zelf: true, max: 50 }))], ["cost_budget", "50"], ["cost_grens", JSON.stringify({ bedrag: 50, at: 1 })]]);
  const svc = { db, self: { id: "n1" }, raft: { isLeader: () => true, status: () => ({ leaderId: "n1" }) }, event() {}, elders: { lijst: [] }, kostenStand: async () => ({ servers: [], providers: [{ storage: 0, verkeer: 0 }], total: 5, stores: [] }), getSetting: (k: string) => inst.get(k), setSettingRaw: (k: string, v: string) => void inst.set(k, v), verdeelNu() {},
    nodes: () => [{ id: "n1", kind: "data", provider: "aa", region: "r", size: "s", country: "NL", server_id: "1", status: "ready", monthly_cost: 5 }], policy: () => ({ snapshotEveryHours: 24, drillEveryDays: 7, retentionDays: 30, placement: [] }), cfg: { providers: { aa: {}, bb: {} }, dns: [{ type: "file" }], stores: [] } } as any;
  const app = Fastify(); t.after(() => app.close()); profielRoutes(app, () => svc); await prijsRonde(svc);
  const haal = async () => (await app.inject({ url: "/api/cluster/profiel" })).json(), zet = async (eisen: object) => { const { profiel, ...v } = JSON.parse(inst.get("plaats_voorkeur")!); const r = await app.inject({ method: "PUT", url: "/api/cluster/profiel", payload: { profiel, ...v, eisen } }); assert.equal(r.statusCode, 200, r.body); };
  assert.deepEqual((await haal()).plan.weg, []);
  inst.set(OORDEEL_INST, JSON.stringify({ aa: { security: { cijfer: "zwak", sinds: 1 } } })); assert.deepEqual((await haal()).plan.weg, [], "telt licht mee: geen verhuizing");
  await zet({ security: 3 }); assert.deepEqual(JSON.parse(inst.get("plaats_voorkeur")!).eisen, { security: 3 });
  const d = await haal(); assert.deepEqual([d.plan.erbij[0].provider, d.plan.weg[0].provider, d.eisen.security, d.aanbieders.find((a: any) => a.id === "aa").mist], ["bb", "aa", 3, ["security"]]);
  assert.match(d.plan.vanzelf, /beoordeling van een aanbieder/); assert.match(d.gevolgen.find((g: any) => g.naam === "Harde eisen").waarde, /Beveiliging/);
  inst.set(TOETS_INST, JSON.stringify({ slechter: 2, oud: 100 })); assert.equal((await haal()).plan.vanzelf, null, "de eigenaar koos voor vanzelf verhuizen"); inst.delete(TOETS_INST);
  const zonder = { ...svc, cfg: { ...svc.cfg, providers: { bb: {} } } }; const los = Fastify(); t.after(() => los.close()); profielRoutes(los, () => zonder);
  assert.match((await los.inject({ url: "/api/cluster/profiel" })).json().plan.letOp.join(" "), /AA voldoet niet aan je eis voor: Beveiliging\./, "wat niet weg kan staat er met naam bij");
  await zet({}); assert.deepEqual([JSON.parse(inst.get("plaats_voorkeur")!).eisen, (await haal()).plan.weg], [{}, []], "terug naar het profiel");
});

test("een nieuwe aanbieder zonder feiten, of een die de eigenaar zelf toevoegde, is onbekend en mist dus elke harde eis", (t) => {
  t.after(registerAdapter({ id: "zelf-proef", name: "Proef", owner: "", home: "NL", signupUrl: "", keyHelp: "", fields: [] } as never));
  const u = uitkomsten(null, "zelf-proef", NU); assert.deepEqual([u.soevereiniteit.cijfer, u.security.cijfer, u.privacy.cijfer], ["redelijk", "onbekend", "onbekend"]); assert.ok(gemist(eisenVan(keuze("veilig")), u).includes("security"));
  assert.ok(FEITEN_VAN >= "2026-12-28");
});
