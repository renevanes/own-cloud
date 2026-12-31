/** Profielen: de afweging zelf (zuiver), wanneer de cloud iets vanzelf doet, en het echte doorvoeren met lokale servers. */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { PROFIELEN, TREDEN, kenmerk, trede, weeg, type Kandidaat, type Plan, type Staat, type Voorkeur } from "../src/cluster/afweging.js";
import { gevolgen, inHetKort } from "../src/cluster/gevolgen.js";
import { vertaalBericht } from "../src/taal/berichten.js";
import { api, killAll, startFirstNode, waitFor, zetWachtwoord, servers } from "./helpers/cluster.js";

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
  for (const id of ["voordelig", "gewoon", "altijd"]) assert.ok(!doe(id).servers.some((s) => s.provider === "azure"), id);
  assert.equal(doe("voordelig").niveau >= 1, true);
  assert.ok(doe("voordelig").bedrag < doe("gewoon").bedrag);
  assert.ok(doe("veilig").servers.every((s) => s.provider === "scaleway"));
  assert.equal(doe("veilig").niveau, 2);
  const altijd = doe("altijd");
  assert.deepEqual([altijd.niveau, new Set(altijd.servers.map((s) => s.provider)).size, new Set(altijd.servers.map((s) => s.stad)).size], [4, 3, 3]);
});

test("wat goed staat blijft staan, en er wordt niet heen en weer verhuisd", () => {
  const nu = [server("n1", "data", "upcloud", "Amsterdam"), server("n2", "data", "scaleway", "Parijs"), server("n3", "witness", "hetzner", "Neurenberg")];
  const p = weeg(keuze("gewoon", { rust: 2 }), aanbod(alles), nu, 0)!;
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
  assert.equal(alleen.niveau, 2); assert.match(alleen.letOp.join(" "), /Aanbieders/);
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

test("snelheid en ruimte: een te kleine server wordt vervangen, onbekend niet, en daarna is er niets meer te doen", () => {
  const maten = (["scaleway", "hetzner"] as const).flatMap((id) => aanbod([id]).flatMap((k) => (k.kind === "witness" ? [k] : [{ ...k, cpus: 1, ram: 2, schijf: 25 }, { ...k, size: "m", cpus: 4, ram: 8, schijf: 80, bedrag: k.bedrag * 3 }, { ...k, size: "l", cpus: 2, ram: 4, schijf: 160, bedrag: k.bedrag * 2 }])));
  const nu = [server("n1", "data", "scaleway", "Amsterdam", { cpus: 1, ram: 1.9, schijf: 24 })];
  const doe = (id: string, w = {}, s: Staat[] = nu) => weeg(keuze(id, w), maten, s, 0)!, data = (p: Plan) => p.servers.filter((s) => s.kind === "data");
  const snel = doe("gewoon", { kracht: 2 }), ruim = doe("gewoon", { ruimte: 2 });
  assert.ok(data(snel).every((s) => s.cpus === 4 && s.ram === 8)); assert.deepEqual(snel.weg.map((s) => s.nodeId), ["n1"]); assert.equal(snel.nodig, true); assert.match(snel.waarom.join(" "), /grotere server/);
  assert.ok(data(ruim).every((s) => s.schijf === 160)); assert.ok(data(doe("gewoon")).some((s) => s.nodeId === "n1"), "zonder die keuze blijft hij staan");
  assert.ok(doe("gewoon", { kracht: 2 }, [server("n1", "data", "scaleway", "Amsterdam")]).servers.some((s) => s.nodeId === "n1"), "onbekende maat: niet vervangen");
  const vast = doe("gewoon", { kracht: 2 }, [{ ...nu[0], vast: true }]); assert.deepEqual(vast.weg, []); assert.match(vast.letOp.join(" "), /kleiner dan je wilt/);
  for (const p of [snel, ruim]) {
    const daarna = p.servers.map((s, i) => ({ ...s, oordeel: A[s.provider][1], nodeId: s.nodeId ?? `m${i}`, vast: false, ...(s.kind === "data" ? { ram: s.ram! * 0.95, schijf: s.schijf! * 0.95 } : {}) }));
    assert.equal(kenmerk(doe("gewoon", p === snel ? { kracht: 2 } : { ruimte: 2 }, daarna)), "", "een server meet zelf iets minder dan beloofd");
  }
});

test("kleiner: alleen wie dat goed vindt krijgt een kleinere server, en daarna is er niets meer te doen", () => {
  const maten = aanbod(["scaleway"]).flatMap((k): Kandidaat[] => (k.kind === "witness" ? [k] : [{ ...k, size: "l", cpus: 4, ram: 8, schijf: 160, bedrag: 40 }, { ...k, cpus: 1, ram: 2, schijf: 25, minder: true }]));
  const nu = [server("n1", "data", "scaleway", "Amsterdam", { size: "l", cpus: 4, ram: 7.7, schijf: 155, bedrag: 40 })];
  const doe = (id: string, w = {}, s: Staat[] = nu) => weeg(keuze(id, w), maten, s, 0)!;
  assert.equal(kenmerk(doe("zuinig", { kleiner: 0 })), "", "zonder die keuze blijft hij even groot");
  const klein = doe("zuinig");
  assert.deepEqual([klein.erbij.length, klein.weg.length, klein.bedrag, klein.nodig], [1, 1, 12, false]);
  assert.match(klein.waarom.join(" "), /kleinere server.*€ 28,00/); assert.equal(klein.vanzelf, null);
  assert.equal(kenmerk(doe("zuinig", {}, klein.servers.map((s, i) => ({ ...s, nodeId: `x${i}`, vast: false, oordeel: "europees", ram: 1.9 })))), "");
  assert.ok(doe("gewoon", { kracht: 2 }).servers.filter((s) => s.kind === "data").every((s) => s.ram! >= 7), "wie snellere servers kiest krijgt nooit de kleine");
  // Elk profiel is te kiezen vanaf elk ander profiel, en brengt je waar je vanaf het begin ook zou uitkomen.
  for (const { id: van } of PROFIELEN) for (const { id: naar } of PROFIELEN) {
    const daar = doe(van).servers.map((s, i) => ({ ...s, nodeId: s.nodeId ?? `v${i}`, vast: false, oordeel: "europees" }));
    const p = doe(naar, {}, daar); assert.equal(p.gehaald, doe(naar).gehaald, `${van} naar ${naar}`); assert.ok(p.weg.every((s) => daar.some((d) => d.nodeId === s.nodeId)));
  }
});

test("de schijf van een nieuwe server: zelf kiezen met prijs, inbegrepen, of onbekend", async () => {
  process.env.DATA_DIR = path.join(base, "los");
  await import("../src/server.js"); // eerst de server: de onderdelen hebben elkaar over en weer nodig
  const { schijfBij } = await import("../src/cluster/schijfmaat.js");
  const los = { kies: true, prijsGb: 0.1 };
  assert.deepEqual(schijfBij(los, { disk: "25" }, undefined, 0), { gb: 25, extra: 0 });
  assert.deepEqual(schijfBij(los, {}, undefined, 125), { gb: 125, extra: 10 });
  assert.deepEqual(schijfBij({ kies: true, inbegrepen: async () => ({}) }, { disk: "50" }, 160, 80), { gb: 160, extra: 0 }, "zit hij bij de prijs in, dan de hele schijf");
  assert.deepEqual(schijfBij({ kies: true, inbegrepen: async () => ({}) }, { disk: "100" }, 80, 0), { gb: 100, extra: 0 }, "wie zelf een grotere koos houdt die"); assert.deepEqual(schijfBij({ kies: true }, {}, undefined, 0), { gb: 25, extra: 0 });
  assert.equal(schijfBij({ kies: true, inbegrepen: async () => ({}) }, { disk: "50" }, 60, 80), null, "groter dan inbegrepen kost extra; niet aanbieden");
  assert.deepEqual(schijfBij({}, {}, 40, 0), { gb: 40, extra: 0 }); assert.equal(schijfBij({}, {}, 40, 80), null);
  assert.deepEqual(schijfBij(undefined, {}, undefined, 0), { extra: 0 });
});

test("met schijven die per aanbieder in stappen gaan: de goedkoopste die past met drie maanden groei en 20% vrij, en anders staat het erbij", async () => {
  process.env.DATA_DIR = path.join(base, "los");
  await import("../src/server.js");
  const { goedkoopst } = await import("../src/cluster/schijfmaat.js"), { metRuimte } = await import("../src/cluster/schijfnodig.js");
  const maat = (size: string, ramGb: number, monthly: number, w = {}) => ({ size, ramGb, cpus: 2, monthly, ...w }) as never, eis = { ram: 4, cpus: 2 };
  // Bij de een hoort de schijf bij het formaat, bij de ander kies je hem los en betaal je per GB.
  const vast = (gb: number) => goedkoopst<any>([maat("a", 4, 5), maat("b", 8, 9), maat("c", 16, 18), maat("weg", 16, 1, { uit: true }), maat("sloom", 16, 2, { traag: true })], {}, {}, { a: 40, b: 80, c: 160, weg: 160, sloom: 160 }, { ...eis, gb });
  const los = (gb: number) => goedkoopst<any>([maat("p", 4, 8)], { kies: true, prijsGb: 0.1 }, {}, {}, { ...eis, gb });
  assert.deepEqual([0, 40, 41, 81, 161].map((gb) => vast(gb)?.gb), [40, 40, 80, 160, undefined]); assert.deepEqual([vast(41)!.prijs, vast(81)!.prijs, los(90)!.gb, los(90)!.prijs], [9, 18, 90, 14.5]);

  const maten = (gbs: number[]) => gbs.flatMap((gb): Kandidaat[] => [vast(gb), los(gb)].flatMap((s, i) => (s ? [{ ...aanbod([i ? "scaleway" : "hetzner"])[0], size: s.size, schijf: s.gb, bedrag: s.prijs, cpus: 2, ram: s.ramGb }] : [])));
  const doe = (n: { nu: number; straks: number; groei: boolean }, max: number | null = null, lijst = maten([0, n.nu, n.straks])) => metRuimte(lijst, n, (l) => weeg(keuze("zuinig", { max }), l, [], 0))!, data = (p: Plan) => p.servers.filter((s) => s.kind === "data").map((s) => [s.provider, s.schijf]);
  assert.deepEqual(data(doe({ nu: 0, straks: 0, groei: false })), [["hetzner", 40]], "past het in de gewone schijf, dan de goedkoopste");
  const krap = doe({ nu: 38, straks: 45, groei: true }); assert.deepEqual(data(krap), [["hetzner", 80]], "nu past het nog op 40, over drie maanden niet"); assert.match(krap.waarom.join(" "), /45 GB genoeg.*drie maanden/); assert.equal(krap.vanzelf, null);
  assert.deepEqual(data(doe({ nu: 70, straks: 90, groei: true })), [["scaleway", 90]], "de stap naar 160 is duurder dan los erbij kiezen");
  assert.match(doe({ nu: 45, straks: 45, groei: false }).waarom.join(" "), /nog niet bekend/);
  // Past het niet binnen de grens, dan een server waar het nu op past. Dat gaat niet vanzelf.
  const arm = doe({ nu: 38, straks: 45, groei: true }, 6); assert.deepEqual(data(arm), [["hetzner", 40]]); assert.match(arm.letOp.join(" "), /ongeveer 45 GB nodig/); assert.match(arm.vanzelf!, /drie maanden vol/);
  const nergens = metRuimte(maten([0]), { nu: 500, straks: 600, groei: true }, (l) => weeg(keuze("gewoon"), l, [server("n1", "data", "scaleway", "Parijs")], 0))!;
  assert.equal(nergens.gehaald, false); assert.match(nergens.letOp.join(" "), /minstens 500 GB nodig.*Hetzner/); assert.deepEqual(nergens.erbij, []);
});

test("wie het verdwenen profiel Behoudend koos, houdt dezelfde voorkeuren", async () => {
  await import("../src/server.js");
  const { voorkeur } = await import("../src/cluster/profiel.js");
  const oud = { uitval: 2, eigendom: 1, prijs: 1, rust: 2, backup: 1, opslag: 1, max: 30, zelf: true };
  const v = voorkeur({ getSetting: () => JSON.stringify({ profiel: "behoudend", ...oud }) } as never);
  assert.deepEqual(v, { profiel: "gewoon", ...oud, beslist: 0, kopie: 2, kracht: 0, ruimte: 0, kleiner: 0, eisen: {} });
});

test("wie een verdwenen profiel koos, ziet het dichtstbijzijnde en houdt zijn waarden", async () => {
  await import("../src/server.js");
  const { voorkeur } = await import("../src/cluster/profiel.js");
  const { PROFIELEN } = await import("../src/cluster/afweging.js");
  assert.deepEqual(PROFIELEN.map((p) => p.id), ["goedkoopst", "zuinig", "voordelig", "gewoon", "veilig", "altijd"]);
  const oud = {
    telefoon: { uitval: 1, beslist: 1, kopie: 1, eigendom: 1, prijs: 0, rust: 1, backup: 1, opslag: 3, kracht: 0, ruimte: 0, kleiner: 1 },
    opslag: { uitval: 1, beslist: 2, kopie: 1, eigendom: 1, prijs: 0, rust: 1, backup: 1, opslag: 3, kracht: 0, ruimte: 0, kleiner: 1 },
    snel: { uitval: 2, beslist: 0, kopie: 2, eigendom: 1, prijs: 1, rust: 1, backup: 1, opslag: 1, kracht: 2, ruimte: 0, kleiner: 0 },
    ruim: { uitval: 2, beslist: 0, kopie: 2, eigendom: 1, prijs: 1, rust: 1, backup: 1, opslag: 1, kracht: 0, ruimte: 2, kleiner: 0 },
  };
  for (const [was, wordt] of [["telefoon", "voordelig"], ["opslag", "voordelig"], ["snel", "gewoon"], ["ruim", "gewoon"]] as const) {
    const v = voorkeur({ getSetting: () => JSON.stringify({ profiel: was, ...oud[was], max: 30, zelf: false }) } as never)!;
    assert.equal(v.profiel, wordt, was); assert.deepEqual({ uitval: v.uitval, beslist: v.beslist, kopie: v.kopie, eigendom: v.eigendom, prijs: v.prijs, rust: v.rust, backup: v.backup, opslag: v.opslag, kracht: v.kracht, ruimte: v.ruimte, kleiner: v.kleiner }, oud[was], was);
  }
});

test("gevolgen in het Engels, ook de korte", () => {
  assert.equal(vertaalBericht("en", "2 kopieën buiten je servers, bij Scaleway, UpCloud", { los: true }), "2 copies outside your servers, at Scaleway, UpCloud");
  for (const [nl, en] of [["3 clouds", "3 clouds"], ["3 steden: Amsterdam, Parijs, Helsinki", "3 cities: Amsterdam, Paris, Helsinki"], ["Elke week", "Every week"], ["2 processors en 4 GB geheugen", "2 processors and 4 GB of memory"]]) assert.equal(vertaalBericht("en", nl, { los: true }), en);
});

test("gevolgen: aantallen, plekken en regels in woorden, met hoe het nu is", () => {
  const nu = [server("n1", "data", "scaleway", "Amsterdam", { cpus: 1, ram: 2, schijf: 25 })], p = weeg(keuze("altijd"), aanbod(alles), nu, 0)!;
  const r = { snapshotEveryHours: 24, proefDagen: 30, retentionDays: 30, opslag: 0, kopieen: ["Scaleway", "UpCloud"] };
  const g = gevolgen(keuze("altijd"), p.servers, { ...r, snapshotEveryHours: 12, proefDagen: 14 }, { servers: nu, regels: r }), van = (n: string) => g.find((x) => x.naam === n)!;
  assert.deepEqual(van("Servers"), { naam: "Servers", waarde: "2 met al je gegevens, en een scheidsrechter", nu: "1 server" });
  assert.match(van("Plekken").waarde, /^3 steden: /); assert.match(van("Clouds").waarde, /^3: /); assert.match(van("Als er iets uitvalt").waarde, /hele cloud/);
  assert.equal(van("Back-ups").waarde, "2 kopieën buiten je servers, bij Scaleway, UpCloud"); assert.equal(van("Back-ups").nu, undefined);
  assert.deepEqual([van("Back-up getest").waarde, van("Back-up getest").nu, van("Terug in de tijd").waarde], ["Elke dag een deel, en elke twee weken helemaal", "Elke dag een deel, en elke maand helemaal", "Tot 30 dagen"]);
  assert.deepEqual(inHetKort(p.servers), ["3 servers", "3 steden", "3 clouds"]);
});

// ───────── Wanneer vanzelf ─────────

test("vanzelf: eerst aankondigen, een dag wachten, tegenhouden kan, en zonder automatisch adres geen dataserver weg", async (t) => {
  process.env.DATA_DIR = path.join(base, "los");
  await import("../src/server.js");
  const { registerAdapter } = await import("../src/cluster/adapters.js");
  const { default: Database } = await import("better-sqlite3");
  const { db: hoofd } = await import("../src/db.js"), getDb = () => hoofd, { kiesGrens } = await import("../src/kostengrens.js");
  const { profielRonde, opnieuwAfwegen, HAND } = await import("../src/cluster/profiel.js");
  let prijs = 5;
  t.after(registerAdapter({ id: "proef", name: "Proef", owner: "", home: "NL", signupUrl: "", keyHelp: "", fields: [], testOnly: true, servers: {
    regions: [{ id: "a", label: "A", city: "Aa", country: "NL" }, { id: "b", label: "B", city: "Bee", country: "DE" }],
    create: () => { throw new Error("niet echt"); }, fetchSizes: async (_f, r) => [{ size: "s", label: "", ramGb: 512, cpus: 1, monthly: r === "a" ? prijs : 20 }] } }));
  const db = new Database(":memory:"), vergeetPrijzen = () => db.exec("UPDATE prijslijsten SET nagekeken = 1");
  db.exec((await import("../src/migraties/202612271633-prijzen.js")).default.sql);
  db.exec((await import("../src/migraties/202612281314-aanbiederoordeel.js")).default.sql);
  db.exec("CREATE TABLE cluster_jobs (id TEXT, type TEXT, params TEXT, state TEXT, status TEXT, after TEXT, error TEXT, attempts INTEGER DEFAULT 0, created INTEGER, updated INTEGER)");
  const inst = new Map<string, string>(), events: string[] = [];
  const nodes = [{ id: "n1", kind: "data", provider: "proef", region: "b", size: "s", country: "DE", server_id: "1", status: "ready", monthly_cost: 20 }];
  const svc = { db, self: { id: "n1" }, dnsDirty: false, raft: { isLeader: () => true, status: () => ({ leaderId: "n1" }) }, nodes: () => nodes, event: (_k: string, m: string) => events.push(m),
    getSetting: (k: string) => inst.get(k), setSettingRaw: (k: string, v: string) => void inst.set(k, v), kostenStand: async () => stand,
    recoveryInfo: () => ({ stores: [{ lag: 0 }], pendingBlobs: 0 }),
    cfg: { providers: { proef: {} }, dns: [] as unknown[], stores: [] } } as any;
  let stand: any = { servers: [], providers: [{ storage: 0, verkeer: 0 }], total: 20, stores: [] };
  const jobs = () => db.prepare("SELECT type, status FROM cluster_jobs ORDER BY rowid").all() as { type: string; status: string }[];
  const vooraf = () => JSON.parse(inst.get("plaats_vooraf") || "null"), DAG = 864e5;
  let nu = Date.now();
  const ronde = async (dagen = 0) => { nu += dagen * DAG; opnieuwAfwegen(); await profielRonde(svc, nu); };

  await ronde(); assert.equal(inst.size, 0, "zonder profiel gebeurt er niets");
  inst.set("plaats_voorkeur", JSON.stringify(keuze("zuinig", { max: 30 })));
  await ronde(); assert.equal(vooraf(), null, "alleen advies"); assert.ok(inst.get("plaats_gemeld")); assert.equal(inst.get("cost_grens_gevraagd"), undefined, "wie het zelf doet, krijgt geen vraag");
  inst.set("plaats_voorkeur", JSON.stringify(keuze("zuinig", { max: 30, zelf: true })));
  await ronde(); assert.equal(vooraf(), null, "het adres gaat niet vanzelf"); assert.match(HAND, /zelf je DNS/);

  svc.cfg.dns = [{ type: "file" }];
  const vragen = () => (getDb().prepare("SELECT count(*) n FROM meldingen WHERE soort = 'kosten.grens'").get() as { n: number }).n;
  assert.equal(vragen(), 1, "wie het vanzelf liet gaan hoort dat zijn cloud wacht"); await ronde(2); await ronde(2);
  assert.deepEqual([vragen(), vooraf(), jobs()], [1, null, []], "één keer, en tot zijn ja gebeurt er niets"); assert.equal(JSON.parse(inst.get("plaats_voorkeur")!).zelf, true, "zijn schakelaar blijft staan");
  for (const [k, x] of Object.entries(kiesGrens((k) => inst.get(k), 30, true))) inst.set(k, x);
  const heel = stand; stand = null; await ronde(2); await ronde(2); assert.deepEqual([vooraf(), jobs()], [null, []], "zonder prijzen gebeurt er ook niets"); stand = heel;
  await ronde(); assert.ok(vooraf()); assert.deepEqual(jobs(), []);
  await ronde(0.5); assert.deepEqual(jobs(), [], "nog geen dag voorbij");
  prijs = 19.5; vergeetPrijzen(); await ronde(1); assert.deepEqual(jobs(), [], "het voordeel is weg: niets doen"); assert.equal(vooraf(), null);
  prijs = 5; vergeetPrijzen(); await ronde(); const wat = vooraf().wat;
  inst.set("plaats_niet", JSON.stringify({ wat, tot: nu + 99 * DAG })); inst.set("plaats_vooraf", ""); await ronde(2); assert.deepEqual(jobs(), [], "tegengehouden");
  inst.set("plaats_niet", ""); await ronde(); await ronde(1.1);
  assert.deepEqual(jobs(), [{ type: "spawn", status: "pending" }], "alleen iets erbij; de oude staat er nog");
  const beleid = inst.get("cluster_policy");
  inst.set("cost_grens", ""); // een verhuizing die al loopt gaat door, ook als de grens niet meer is bevestigd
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
    await zetWachtwoord(h, PW);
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
  // Boven zijn grens mag het ook, als hij het zelf doet. Zijn grens verandert er niet van, en is daarna ook niet ineens bevestigd.
  const krap = await kies("gewoon", { max: Math.max(1, Math.ceil(met.plan.alles)) }); assert.equal(krap.plan.wat, met.plan.wat); assert.deepEqual([krap.grens.bevestigd, typeof krap.plan.over], [false, "string"], krap.plan.over);
  assert.equal((await vraag("POST", "/doen", { wat: krap.plan.wat, bedrag: krap.plan.bedrag })).status, 200); assert.deepEqual((await lees()).grens, krap.grens);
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
