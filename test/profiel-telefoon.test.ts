/** Je telefoon in plaats van een derde server: wat Profiel dan adviseert, wat het je kost, en wat er gebeurt als de telefoon er niet is. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { PROFIELEN, kenmerk, trede, weeg, type Kandidaat, type Staat, type Voorkeur } from "../src/cluster/afweging.js";
import { gevolgen, inHetKort } from "../src/cluster/gevolgen.js";
import { blijftWerken, gevolgenVan, telefoonPlek, uitval, type Plek } from "../src/zekerheid/plekken.js";

const STEDEN = [["scaleway", "Amsterdam", "NL", 12, 8], ["scaleway", "Parijs", "FR", 12, 8], ["hetzner", "Neurenberg", "DE", 6, 5], ["hetzner", "Helsinki", "FI", 6, 5], ["upcloud", "Frankfurt", "DE", 16, 9]] as const;
const aanbod: Kandidaat[] = STEDEN.flatMap(([provider, stad, country, d, g]) => (["data", "witness"] as const).map((kind) => ({ kind, provider, naam: provider, region: stad.toLowerCase(), stad, country, size: "s", bedrag: kind === "data" ? d : g, oordeel: "europees" })));
const server = (nodeId: string, kind: "data" | "witness", stad: string): Staat => ({ ...aanbod.find((x) => x.stad === stad && x.kind === kind)!, nodeId, vast: false });
const keuze = (w: Partial<Voorkeur> = {}): Voorkeur => ({ profiel: "telefoon", ...PROFIELEN.find((p) => p.id === "telefoon")!.v, max: null, zelf: false, ...w });
const doe = (v: Voorkeur, staat: Staat[], telefoon?: { gekoppeld: boolean; klaar: boolean }) => weeg(v, aanbod, staat, 1, undefined, telefoon)!;
const soorten = (p: { servers: { kind: string }[] }) => p.servers.map((s) => s.kind).sort().join();
const DRIE = [server("n1", "data", "Neurenberg"), server("n2", "data", "Helsinki"), server("n3", "witness", "Amsterdam")], KLAAR = { gekoppeld: true, klaar: true };

test("van één server naar een reserve: twee servers, goedkoper dan met een derde, en je hoort wat je nog moet doen", () => {
  const p = doe(keuze(), [DRIE[0]]), met = doe(keuze({ beslist: 0 }), [DRIE[0]]);
  assert.equal(soorten(p), "data,data"); assert.equal(p.gehaald, true); assert.equal(soorten(met), "data,data,witness"); assert.ok(p.bedrag <= met.bedrag - 5, `${p.bedrag} tegen ${met.bedrag}`);
  assert.match(p.letOp.join(" "), /Koppel daarna je telefoon/);
  assert.equal(kenmerk(doe(keuze(), p.servers.map((s, i) => server(`x${i}`, s.kind, s.stad)))), "", "daarna is er niets meer te doen");
});

test("er staat al een scheidsrechter: die blijft tot de telefoon bewezen heeft dat hij er is, en gaat nooit vanzelf weg", () => {
  for (const [tel, zin] of [[undefined, /Koppel je telefoon bij Meebeslissen/], [{ gekoppeld: true, klaar: false }, /blijft staan tot je telefoon/]] as const) {
    const p = doe(keuze(), DRIE, tel); assert.equal(soorten(p), "data,data,witness"); assert.ok(p.servers.some((s) => s.nodeId === "n3")); assert.match(p.letOp.join(" "), zin);
  }
  const p = doe(keuze({ zelf: true }), DRIE, KLAAR);
  assert.deepEqual(p.weg.map((s) => s.nodeId), ["n3"]); assert.equal(p.erbij.length, 0); assert.match(p.waarom.join(" "), /neemt het over van je scheidsrechter/); assert.match(p.letOp.join(" "), /telefoon uit staat/);
  assert.match(String(p.vanzelf), /niet zonder dat jij het zegt/, "ook met vanzelf aan beslist de eigenaar dit zelf");
});

test("koos je de telefoon niet, dan verandert er niets, ook niet als hij gekoppeld is", () => {
  for (const id of PROFIELEN.map((p) => p.id).filter((x) => x !== "telefoon")) {
    const v = keuze({ profiel: id, ...PROFIELEN.find((p) => p.id === id)!.v }); assert.equal(v.beslist, id === "opslag" ? 2 : 0, id);
    const { nodig: _a, waarom: _b, ...zonder } = doe(v, DRIE), { nodig: _c, waarom: _d, ...met } = doe(v, DRIE, KLAAR); assert.deepEqual(met, zonder, id);
  }
});

test("met drie clouds beslist altijd een server mee", () => {
  const p = doe(keuze({ uitval: 4 }), DRIE, KLAAR); assert.ok(p.servers.some((s) => s.kind === "witness")); assert.match(p.letOp.join(" "), /niet voor nodig/);
  assert.equal(trede([DRIE[0], DRIE[1]], true) >= 1, true); assert.equal(trede([DRIE[0], DRIE[1]]), 0); assert.equal(trede([DRIE[0]], true), 0, "met één server valt er niets te beslissen");
});

test("in gewone taal: hoeveel servers, en dat het van je telefoon afhangt", () => {
  const p = doe(keuze(), [DRIE[0]]); assert.match(inHetKort(p.servers, 2, true).join(", "), /2 servers.*telefoon/); assert.doesNotMatch(inHetKort(p.servers, 2, false).join(", "), /telefoon/);
  const regels = { snapshotEveryHours: 24, drillEveryDays: 7, retentionDays: 30, opslag: 0, kopieen: ["Scaleway"], thuis: false, telefoon: true };
  assert.match(JSON.stringify(gevolgen(keuze(), p.servers, regels as never, { servers: [DRIE[0]], regels: { ...regels, telefoon: false } as never })), /als je telefoon aan staat/);
});

test("waar alles staat: met telefoon neemt de reserve het over, zonder ligt alleen de overname stil", () => {
  const plek = (soort: Plek["soort"], stad: string, land: string): Plek => ({ soort, stad, land, cloud: stad, naam: stad, werkt: true });
  const twee = [plek("hoofd", "Amsterdam", "NL"), plek("reserve", "Neurenberg", "DE")], valt = (stad: string) => (p: Plek) => p.stad === stad;
  assert.equal(uitval([...twee, telefoonPlek(true)], valt("Amsterdam")), "door"); assert.equal(uitval([...twee, telefoonPlek(false)], valt("Amsterdam")), "stil"); assert.equal(uitval(twee, valt("Amsterdam")), "stil");
  assert.equal(uitval([...twee, telefoonPlek(false)], valt("Neurenberg")), "door", "is de telefoon weg, dan beslist de hoofdserver alleen");
  assert.notEqual(blijftWerken(gevolgenVan([...twee, telefoonPlek(true)])), "zwak");
});
