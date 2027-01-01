/** Aanbieders kiezen of uitsluiten: wat het advies ermee doet, waar je cloud zelf een server maakt, en de routes. */
import { after, test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import Database from "better-sqlite3";
import Fastify from "fastify";
import { leesKeuzes, magOpslag, magServers, toegestaan, UITGESLOTEN } from "../src/cluster/aanbiederkeuze.js";
import { kiesOpslag, PROFIELEN, weeg, type Kandidaat, type Opslagplek, type Staat, type Voorkeur } from "../src/cluster/afweging.js";

const base = fs.mkdtempSync(path.join(os.tmpdir(), "aanbieders-"));
process.env.DATA_DIR = base;
after(() => fs.rmSync(base, { recursive: true, force: true }));
const keuze = (id: string, w: Partial<Voorkeur> = {}): Voorkeur => ({ profiel: id, ...PROFIELEN.find((p) => p.id === id)!.v, max: null, zelf: false, ...w });

test("de keuze lezen: onzin telt niet, en per soort gebruik", () => {
  const lees = (s: string | null) => leesKeuzes({ getSetting: () => s });
  for (const s of [null, "", "{", "3", "null"]) assert.deepEqual(lees(s), {}, String(s));
  const k = lees('{"a":"niet","b":"servers","c":"opslag","d":"alles","e":"weg"}');
  assert.deepEqual(k, { a: "niet", b: "servers", c: "opslag" });
  assert.deepEqual(["a", "b", "c", "x"].map((id) => [magServers(k, id), magOpslag(k, id)]), [[false, false], [true, false], [false, true], [true, true]]);
});

test("een nieuwe server komt nooit bij een uitgesloten aanbieder, behalve om een uitgevallen server daar te vervangen als het nergens anders kan", async () => {
  const { choosePlacement } = await import("../src/cluster/jobs.js"), plek = (provider: string) => ({ provider, region: "r", size: "s" });
  const svc = (k: object, ...p: string[]) => ({ getSetting: () => JSON.stringify(k), policy: () => ({ placement: p.map(plek) }), nodes: () => [] }) as any, waar = (s: any, van?: string) => choosePlacement(s, "data", van ? { provider: van, region: "r" } : undefined)?.provider;
  assert.equal(waar(svc({ a: "niet" }, "a", "b")), "b"); assert.equal(waar(svc({ a: "opslag" }, "a", "b"), "a"), "b"); assert.equal(waar(svc({ a: "servers" }, "a")), "a");
  assert.equal(waar(svc({ a: "niet" }, "a")), undefined); assert.equal(waar(svc({ a: "niet" }, "a"), "a"), "a"); assert.equal(waar(svc({ a: "niet" }, "a"), "b"), undefined);
  assert.deepEqual(toegestaan({}, [plek("a")]), [plek("a")]);
});

test("het advies: weg bij een uitgesloten aanbieder, maar nooit vanzelf", () => {
  const plek = (provider: string, stad: string, bedrag: number, oordeel = "europees"): Kandidaat[] => (["data", "witness"] as const).map((kind) => ({ kind, provider, naam: provider, region: stad, stad, country: "NL", size: "s", bedrag, oordeel }));
  const staat = (oordeel: string): Staat[] => [{ ...plek("duur", "A", 9)[0], nodeId: "n1", vast: false }, { ...plek("goed", "B", 5, oordeel)[0], nodeId: "n2", vast: false }, { ...plek("duur", "C", 9)[1], nodeId: "n3", vast: false }];
  const aanbod = (o: string) => [...["A", "B", "C"].flatMap((s) => plek("duur", s, 9)), ...["A", "B", "C"].flatMap((s) => plek("goed", s, 5, o))], v = keuze("gewoon", { zelf: true, max: 99 });
  assert.deepEqual(weeg(v, aanbod("europees"), staat("europees"), 0)!.weg, []);
  const p = weeg(v, aanbod(UITGESLOTEN), staat(UITGESLOTEN), 0)!;
  assert.ok(p.servers.every((s) => s.provider === "duur")); assert.deepEqual(p.weg.map((s) => s.nodeId), ["n2"]); assert.equal(p.niveau, 2); assert.match(p.vanzelf!, /die jij uitsloot/); assert.match(p.waarom.join(" "), /niet bij je keuze past/);
  assert.equal(weeg(v, plek("goed", "A", 5, UITGESLOTEN), [], 0), null, "alles uitgesloten: er past niets");
});

test("een server met een langzamere schijf kiest je cloud nooit vanzelf, ook niet bij Zuinig, ook als hij veel goedkoper is", () => {
  const k = (size: string, bedrag: number, traag = false): Kandidaat => ({ kind: "data", provider: "a", naam: "A", region: "r", stad: "S", country: "NL", size, bedrag, oordeel: "europees", ...(traag ? { traag } : {}) }), l = [k("traag", 3, true), k("gewoon", 9)];
  for (const { id } of PROFIELEN.filter((p) => p.v.uitval === 0)) {
    const p = weeg(keuze(id), l, [], 0)!; assert.deepEqual(p.servers.map((s) => s.size), ["gewoon"], id);
    assert.equal(p.waarom.some((t) => /langzamere schijf/.test(t)), false, id);
  }
  assert.equal(weeg(keuze("goedkoopst"), [l[0]], [], 0), null, "liever geen voorstel dan een langzamere");
  assert.equal(weeg(keuze("zuinig"), [l[0]], [], 0), null, "ook bij Zuinig liever geen voorstel dan een langzamere");
});

test("back-ups bij een uitgesloten aanbieder: los als er twee andere zijn, anders blijven ze met uitleg", () => {
  const b = (naam: string, oordeel = "europees", heel = true): Opslagplek => ({ naam, provider: naam, bedrijf: naam.toUpperCase(), plek: "", oordeel, heel, bekend: true, werk: false }), kost = (n: string[]) => n.length;
  const kies = (kopie: number, ...l: Opslagplek[]) => { const r = kiesOpslag({ ...keuze("gewoon"), kopie }, l, ["a"], kost); return [r.los.map((x) => x.naam).join(), r.letOp.some((t) => /Bij X staat nog een back-up/.test(t))]; };
  const x = b("x", UITGESLOTEN);
  assert.deepEqual(kies(2, b("a"), b("b"), x), ["x", false]); assert.deepEqual(kies(2, b("a"), x), ["", true]); assert.deepEqual(kies(2, b("a", "europees", false), b("b", "europees", false), x), ["", true], "niets meteen te lezen");
  assert.deepEqual(kies(1, b("a"), b("b"), x), ["x", false]); assert.deepEqual(kies(1, b("a"), x), ["", true]); assert.deepEqual(kies(0, b("a"), x), ["x", false]); assert.deepEqual(kies(0, x), ["", true]);
  assert.deepEqual(kies(2, b("a"), b("b")), ["", false]);
  const plan = weeg(keuze("zuinig", { kopie: 2 }), [{ kind: "data", provider: "a", naam: "A", region: "r", stad: "S", country: "NL", size: "s", bedrag: 5, oordeel: "europees" }], [], 2, { los: [x], opslagNu: 3 })!;
  assert.match(plan.waarom.join(" "), /geen back-up meer bij X\./); assert.match(plan.vanzelf!, /minder back-ups/);
});

test("de routes: voorbeeld bewaart niets, bewaren verandert geen server, en onbekend wordt geweigerd", async (t) => {
  await import("../src/server.js");
  const { registerAdapter } = await import("../src/cluster/adapters.js"), { profielRoutes } = await import("../src/cluster/profiel.js");
  for (const [id, prijs] of [["aa", 5], ["bb", 9]] as const) t.after(registerAdapter({ id, name: id.toUpperCase(), owner: "", home: "NL", signupUrl: "", keyHelp: "", fields: [], testOnly: true, servers: {
    regions: [{ id: "r", label: "R", city: `Stad ${id}`, country: "NL" }], create: () => { throw new Error("niet echt"); }, fetchSizes: async () => [{ size: "s", label: "", ramGb: 512, cpus: 1, monthly: prijs }] } }));
  const db = new Database(":memory:"); t.after(() => db.close());
  db.exec((await import("../src/migraties/202612271633-prijzen.js")).default.sql);
  db.exec((await import("../src/migraties/202612281314-aanbiederoordeel.js")).default.sql);
  db.exec("CREATE TABLE cluster_jobs (id TEXT, type TEXT, params TEXT, state TEXT, status TEXT, after TEXT, error TEXT, attempts INTEGER DEFAULT 0, created INTEGER, updated INTEGER)");
  const inst = new Map([["plaats_voorkeur", JSON.stringify(keuze("goedkoopst"))], ["plaats_aanbieders", '{"later":"niet"}'], ["plaats_vooraf", '{"wat":"x","op":1}']]);
  const svc = { db, self: { id: "n1" }, raft: { isLeader: () => true, status: () => ({ leaderId: "n1" }) }, event() {}, elders: { lijst: [] }, kostenStand: async () => null, getSetting: (k: string) => inst.get(k), setSettingRaw: (k: string, v: string) => void inst.set(k, v),
    nodes: () => [{ id: "n1", kind: "data", provider: "aa", region: "r", size: "s", country: "NL", server_id: "1", status: "ready", monthly_cost: 5 }], policy: () => ({ snapshotEveryHours: 24, drillEveryDays: 7, retentionDays: 30, placement: [] }), cfg: { providers: { aa: {}, bb: {} }, dns: [{ type: "file" }], stores: [] } } as any;
  const app = Fastify(); t.after(() => app.close()); profielRoutes(app, () => svc);
  const doe = async (method: "GET" | "PUT" | "POST", naar = "", payload?: object) => { const r = await app.inject({ method, url: `/api/cluster/profiel${naar}`, ...(payload ? { payload } : {}) }); return { status: r.statusCode, d: r.json() }; };
  const zet = (aanbieders: object) => doe("PUT", "/aanbieders", { aanbieders });

  const een = (await doe("GET")).d; assert.deepEqual(een.aanbieders.slice(0, 2).map((a: any) => [a.id, a.keuze, a.kanServers, a.kanOpslag, a.sleutel, a.servers]), [["aa", "alles", true, false, true, 1], ["bb", "alles", true, false, true, 0]]);
  assert.ok(een.aanbieders.some((a: any) => a.id === "scaleway" && !a.sleutel)); assert.ok(!een.aanbieders.some((a: any) => ["desec", "custom", "local"].includes(a.id))); assert.deepEqual(een.plan.weg, []);
  const voor = await doe("POST", "/voorbeeld", { ...keuze("goedkoopst"), aanbieders: { aa: "niet" } }); assert.equal(voor.status, 200, JSON.stringify(voor.d)); assert.deepEqual([voor.d.plan.erbij[0].provider, voor.d.plan.weg[0].provider], ["bb", "aa"]);
  assert.equal(inst.get("plaats_aanbieders"), '{"later":"niet"}', "een voorbeeld bewaart niets");
  assert.equal((await zet({ aa: "niet" })).status, 200); assert.deepEqual(JSON.parse(inst.get("plaats_aanbieders")!), { later: "niet", aa: "niet" }); assert.equal(inst.get("plaats_vooraf"), "", "wat aangekondigd was geldt niet meer");
  const twee = (await doe("GET")).d; assert.equal(twee.plan.erbij[0].provider, "bb"); assert.match(twee.plan.vanzelf, /uitsloot/); assert.equal(db.prepare("SELECT COUNT(*) FROM cluster_jobs").pluck().get(), 0, "er verhuist niets");
  for (const fout of [{ onbekend: "niet" }, { aa: "opslag" }, { aa: "misschien" }]) assert.equal((await zet(fout)).status, 400, JSON.stringify(fout));
  assert.equal((await zet({ aa: "alles" })).status, 200); assert.deepEqual(JSON.parse(inst.get("plaats_aanbieders")!), { later: "niet" });
});
