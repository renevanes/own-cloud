/** Je eigen opslag in plaats van een derde server: welke opslag daar goed voor staat, wat Profiel adviseert, en wat er gebeurt als er iets uitvalt. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { PROFIELEN, weeg, type Kandidaat, type Opslagstand, type Staat, type Voorkeur } from "../src/cluster/afweging.js";
import { gevolgen, inHetKort } from "../src/cluster/gevolgen.js";
import { opslagTrede, valtMetReserve, type Serverplek, type Stemplek } from "../src/cluster/opslagstem/plaats.js";
import { opslagGetuige, uitval, type Plek } from "../src/zekerheid/plekken.js";

const S = (provider: string, stad: string): Serverplek => ({ provider, stad }), O = (provider: string | null, stad: string | null): Stemplek => ({ provider, stad });
const A = S("scaleway", "Amsterdam"), B = S("upcloud", "Frankfurt");

test("opslag bij de reserve doet niet mee: valt die plek uit, dan zou ook een gezonde hoofdserver stilstaan", () => {
  assert.equal(valtMetReserve(O("upcloud", "Frankfurt"), A, B), true); assert.equal(valtMetReserve(O("upcloud", "Helsinki"), A, B), true, "een storing raakt alles bij één aanbieder");
  assert.equal(valtMetReserve(O("scaleway", "Amsterdam"), A, B), false); assert.equal(valtMetReserve(O("ovh", "Gravelines"), A, B), false); assert.equal(valtMetReserve(O("ovh", null), undefined, B), false);
  // Alles bij één aanbieder: bij een storing daar ligt de hoofdserver er zelf ook uit. Dan telt alleen de stad.
  const P = S("scaleway", "Parijs"); assert.equal(valtMetReserve(O("scaleway", "Amsterdam"), A, P), false); assert.equal(valtMetReserve(O("scaleway", "Parijs"), A, P), true); assert.equal(valtMetReserve(O("scaleway", null), A, P), true, "onbekend is niet goed genoeg");
  assert.equal(valtMetReserve(O("scaleway", "Amsterdam"), A, S("scaleway", "Amsterdam")), false, "alles in één stad: daar valt niets extra's te verliezen");
  // Een eigen machine staat waar hij staat.
  const T = S("manual", "Thuis"); assert.equal(valtMetReserve(O(null, "Thuis"), A, T), true); assert.equal(valtMetReserve(O(null, "Kantoor"), A, T), false); assert.equal(valtMetReserve(O("scaleway", "Amsterdam"), T, A), true);
});

test("hoeveel het helpt: alleen op een derde plek werkt je cloud door als een stad of aanbieder uitvalt", () => {
  assert.equal(opslagTrede([A, B], []), 0); assert.equal(opslagTrede([A, B], [O("ovh", "Gravelines")]), 3); assert.equal(opslagTrede([A, B], [O("ovh", "Amsterdam")]), 1, "zelfde stad als een server"); assert.equal(opslagTrede([A, B], [O("ovh", null)]), 1);
  assert.equal(opslagTrede([A, B], [O("scaleway", "Amsterdam")]), 0, "neemt de reserve het over, dan staat deze opslag bij de nieuwe reserve"); assert.equal(opslagTrede([A, B], [O("scaleway", "Amsterdam"), O("upcloud", "Frankfurt")]), 1, "met opslag aan allebei de kanten klopt het altijd");
  assert.equal(opslagTrede([A, B], [O("scaleway", "Parijs"), O("upcloud", "Helsinki")]), 2); assert.equal(opslagTrede([A, S("scaleway", "Parijs")], [O("scaleway", "Warschau")]), 2); assert.equal(opslagTrede([A, A], [O("scaleway", "Amsterdam")]), 1);
  assert.equal(opslagTrede([S("exoscale", "Wenen"), B], [O("ovh", "Wenen 2")]), 1, "twee gebouwen in dezelfde stad");
});

const STEDEN = [["scaleway", "Amsterdam", "NL", 12, 8], ["scaleway", "Parijs", "FR", 12, 8], ["hetzner", "Neurenberg", "DE", 6, 5], ["hetzner", "Helsinki", "FI", 6, 5], ["upcloud", "Frankfurt", "DE", 16, 9]] as const;
const aanbod: Kandidaat[] = STEDEN.flatMap(([provider, stad, country, d, g]) => (["data", "witness"] as const).map((kind) => ({ kind, provider, naam: provider, region: stad.toLowerCase(), stad, country, size: "s", bedrag: kind === "data" ? d : g, oordeel: "europees" })));
const server = (nodeId: string, kind: "data" | "witness", stad: string): Staat => ({ ...aanbod.find((x) => x.stad === stad && x.kind === kind)!, nodeId, vast: false });
const keuze = (w: Partial<Voorkeur> = {}): Voorkeur => ({ profiel: "voordelig", ...PROFIELEN.find((p) => p.id === "voordelig")!.v, beslist: 2, max: null, zelf: false, ...w });
const doe = (v: Voorkeur, staat: Staat[], opslag?: Opslagstand) => weeg(v, aanbod, staat, 1, undefined, undefined, opslag)!;
const soorten = (p: { servers: { kind: string }[] }) => p.servers.map((s) => s.kind).sort().join();
const DRIE = [server("n1", "data", "Neurenberg"), server("n2", "data", "Helsinki"), server("n3", "witness", "Amsterdam")], VER = [O("ovh", "Gravelines")], KLAAR = { aan: true, klaar: true, plekken: VER };

test("van één server naar een reserve met je opslag: twee servers, en je hoort wat je nog moet doen", () => {
  const p = doe(keuze(), [DRIE[0]], { aan: false, klaar: false, plekken: VER }); assert.equal(soorten(p), "data,data"); assert.equal(p.gehaald, true); assert.match(p.letOp.join(" "), /Zet daarna je opslag aan bij Meebeslissen/);
  assert.doesNotMatch(doe(keuze(), [DRIE[0]], KLAAR).letOp.join(" "), /Meebeslissen/);
});

test("een scheidsrechter blijft tot je opslag klaarstaat, en gaat nooit vanzelf weg", () => {
  for (const [stand, zin] of [[{ aan: false, klaar: false, plekken: VER }, /Zet je opslag aan/], [{ aan: true, klaar: false, plekken: VER }, /blijft staan tot je opslag klaarstaat/]] as const) {
    const p = doe(keuze(), DRIE, stand); assert.ok(p.servers.some((s) => s.nodeId === "n3")); assert.match(p.letOp.join(" "), zin);
  }
  const p = doe(keuze({ zelf: true }), DRIE, KLAAR); assert.deepEqual(p.weg.map((s) => s.nodeId), ["n3"]); assert.match(p.waarom.join(" "), /Je opslag neemt het over van je scheidsrechter/); assert.match(String(p.vanzelf), /Je opslag komt in de plaats van een server/);
});

test("geen opslag die het kan, of te dichtbij: dan blijft het een derde server, en nooit minder servers dan je wilde", () => {
  for (const stand of [undefined, { aan: true, klaar: false, plekken: [] }]) for (const staat of [[DRIE[0]], DRIE, DRIE.slice(0, 2)]) {
    const p = doe(keuze(), staat, stand); assert.equal(soorten(p), "data,data,witness"); assert.equal(p.gehaald, true); assert.match(p.letOp.join(" "), /Geen van je opslagplaatsen kan meebeslissen/);
  }
  const p = doe(keuze({ uitval: 3 }), DRIE, { aan: true, klaar: true, plekken: [O("scaleway", "Amsterdam")] }); assert.ok(p.servers.some((s) => s.kind === "witness") || p.niveau >= 3); assert.equal(p.gehaald, true);
  const dicht = doe(keuze(), DRIE, { aan: true, klaar: true, plekken: [O("hetzner", "Neurenberg"), O("hetzner", "Helsinki")] }); assert.equal(soorten(dicht), "data,data"); assert.match(dicht.letOp.join(" "), /bij dezelfde aanbieder als een van je servers/);
  assert.match(doe(keuze({ uitval: 4 }), DRIE, KLAAR).letOp.join(" "), /Daar is je opslag niet voor nodig/);
});

test("in gewone taal, en in de tekening: opslag die het niet doet telt niet mee", () => {
  const p = doe(keuze(), [DRIE[0]], KLAAR); assert.match(inHetKort(p.servers, 2, false, true).join(", "), /2 servers.*opslag beslist mee/);
  const regels = { snapshotEveryHours: 24, proefDagen: 30, retentionDays: 30, opslag: 0, kopieen: ["Scaleway"], thuis: false }, zin = JSON.stringify(gevolgen(keuze(), p.servers, { ...regels, opslagstem: VER }, { servers: [DRIE[0]], regels }));
  assert.match(zin, /en je opslag beslist mee/); assert.doesNotMatch(zin, /telefoon aan staat/);
  const plek = (soort: Plek["soort"], stad: string): Plek => ({ soort, stad, land: "NL", cloud: stad, naam: stad, werkt: true }), kopie = plek("kopie", "Gravelines"), valt = (stad: string) => (x: Plek) => x.stad === stad;
  const twee = [plek("hoofd", "Amsterdam"), plek("reserve", "Neurenberg"), kopie];
  assert.equal(uitval([...twee, opslagGetuige(kopie, true)], valt("Amsterdam")), "door"); assert.equal(uitval([...twee, opslagGetuige(kopie, false)], valt("Amsterdam")), "stil"); assert.equal(uitval([...twee, opslagGetuige(kopie, false)], valt("Neurenberg")), "door"); assert.equal(uitval([...twee, opslagGetuige(kopie, true)], valt("Gravelines")), "door");
});
