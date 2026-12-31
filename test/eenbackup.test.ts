/** Het goedkoopste profiel: van alles één. Welke back-up blijft (zuiver), en het echte loskoppelen en terugdraaien met een lokale server. */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { PROFIELEN, kenmerk, kiesOpslag, kiesWeer, weeg, type Opslagplek, type Staat, type Voorkeur } from "../src/cluster/afweging.js";
import { inHetKort } from "../src/cluster/gevolgen.js";
import { TEMPO } from "../src/cluster/lagen.js";
import { tempo } from "../src/cluster/verdelen.js";
import { api, killAll, startFirstNode, waitFor, zetWachtwoord } from "./helpers/cluster.js";

const keuze = (id: string, w: Partial<Voorkeur> = {}): Voorkeur => ({ profiel: id, ...PROFIELEN.find((p) => p.id === id)!.v, max: null, zelf: false, ...w });
const plek = (naam: string, provider: string, w: Partial<Opslagplek> = {}): Opslagplek => ({ naam, provider, bedrijf: provider, plek: "", oordeel: "europees", heel: true, bekend: true, werk: false, ...w });
const PRIJS: Record<string, number> = { ams: 1, parijs: 1, kopie: 5 };
const kost = (n: string[]) => n.reduce((a, x) => a + PRIJS[x], 0);
const drie = [plek("ams", "scaleway"), plek("parijs", "scaleway"), plek("kopie", "upcloud", { oordeel: "kanttekening" })];
const los = (v: Voorkeur, alle = drie, bij = ["scaleway"]) => kiesOpslag(v, alle, bij, kost).los.map((s) => s.naam);

test("welke back-up blijft: de goedkoopste, nooit een die niet helemaal te lezen is, en zonder die keuze blijft alles", () => {
  assert.deepEqual(los(keuze("goedkoopst")), ["parijs", "kopie"]);
  assert.deepEqual(los(keuze("zuinig")), ["kopie"]);
  for (const id of ["gewoon", "veilig", "altijd", "snel", "ruim"]) assert.deepEqual(los(keuze(id)), [], id);
  assert.deepEqual(los(keuze("goedkoopst"), [{ ...drie[0], heel: false }, ...drie.slice(1)]), ["ams", "kopie"], "in het archief of onbereikbaar: niet als enige");
  const geen = kiesOpslag(keuze("goedkoopst"), drie.map((s) => ({ ...s, heel: false })), [], kost);
  assert.deepEqual(geen.los, []); assert.match(geen.letOp[0], /nog niet/);
  assert.deepEqual(los(keuze("goedkoopst"), [drie[0]]), [], "er blijft er altijd één");
  assert.match(kiesOpslag(keuze("zuinig"), [drie[0]], [], kost).letOp[0], /Beheer/);
  // Mag een betere plek iets kosten, dan staat de back-up bij een ander bedrijf dan de server.
  assert.deepEqual(los(keuze("goedkoopst", { prijs: 2 })), ["ams", "parijs"]);
});

test("meer back-ups: wat je eerder loskoppelde doet weer mee, de goedkoopste eerst en nooit bij wie niet mag", () => {
  const losse = [{ ...drie[2], kost: 5 }, { ...drie[1], kost: 1 }, { ...plek("amerika", "aws", { oordeel: "niet" }), kost: 0 }], weer = (id: string, alle = [drie[0]]) => kiesWeer(keuze(id), alle, losse).map((s) => s.naam);
  assert.deepEqual(weer("gewoon"), ["parijs", "kopie"]); assert.deepEqual(weer("goedkoopst"), []); assert.deepEqual(weer("voordelig"), ["parijs"]);
  assert.deepEqual(weer("voordelig", drie.slice(0, 2)), [], "er zijn er al genoeg");
  const nu: Staat[] = [{ kind: "data", nodeId: "n1", provider: "scaleway", naam: "Scaleway", region: "a", stad: "Amsterdam", country: "NL", size: "s", bedrag: 10, oordeel: "europees", vast: false }];
  const p = weeg(keuze("goedkoopst"), [], nu, 2, { los: [], weer: [drie[1]], opslagNu: 1 })!;
  assert.deepEqual([p.bedrag, p.nu, kenmerk(p)], [12, 11, "+opslag/parijs"]); assert.match(p.waarom.join(" "), /doet weer mee/); assert.ok(p.vanzelf);
});

test("minder back-ups telt mee in de prijs, staat in het advies en gaat nooit vanzelf", () => {
  const nu: Staat[] = [{ kind: "data", nodeId: "n1", provider: "scaleway", naam: "Scaleway", region: "a", stad: "Amsterdam", country: "NL", size: "s", bedrag: 10, oordeel: "europees", vast: false }];
  const p = weeg(keuze("goedkoopst"), [], nu, 1, { los: drie.slice(1), opslagNu: 7 })!;
  assert.deepEqual([p.bedrag, p.nu, kenmerk(p)], [11, 17, "-opslag/kopie -opslag/parijs"]);
  assert.match(p.vanzelf!, /minder back-ups/); assert.match(p.waarom.join(" "), /Je houdt één back-up.*€ 6,00/);
  assert.deepEqual(inHetKort(p.servers, 1), ["1 server", "1 stad", "1 cloud", "1 back-up"]);
  const van = (v: object) => tempo({ getSetting: (k: string) => (k === "plaats_voorkeur" ? JSON.stringify(v) : undefined) } as never)("files/x");
  assert.equal(van({ kopie: 0, opslag: 3 }), null, "met één back-up blijft alles op de server"); assert.deepEqual(van({ opslag: 3 }), { ...TEMPO[3], backup: "archief" }, "wie Na een maand al had houdt het archief");
});

test("echt: na een geslaagde hersteltest gaat er een back-up los, er wordt niets gewist, en terugdraaien vult hem weer aan", { skip: process.env.SKIP_CLUSTER === "1", timeout: 240_000 }, async (t) => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), "eenbackup-"));
  const h = await startFirstNode(path.join(base, "cluster"), { minDataNodes: 1, witnesses: 0, placement: [] });
  t.after(() => killAll(h));
  const url = `http://127.0.0.1:${h.first.http}`, pad = "/api/cluster/profiel", PW = "vier losse woorden achterelkaar";
  await waitFor("gestart", async () => (await api(url, "/api/health").catch(() => null))?.status, 60_000);
  const token: string = await waitFor("inloggen", async () => { await zetWachtwoord(h, PW); return (await api(url, "/api/login", { method: "POST", body: { password: PW } })).json?.token; }, 60_000, 1000);
  const vraag = (method: string, p = "", body?: unknown) => api(url, pad + p, { method, body, token, timeout: 60_000 });
  const lees = async () => (await vraag("GET")).json, stand = async () => (await api(url, "/api/cluster/status", { token })).json;
  const klaar = () => waitFor("klaar", async () => { const j = await lees(); assert.notEqual(j.werk?.fase, "mislukt", j.werk?.fout); return j.werk?.fase === "klaar" && j; }, 90_000, 500);
  const tel = () => fs.readdirSync(path.join(h.base, "store-backup"), { recursive: true }).length;

  const { kopie: _k, ...oud } = keuze("zuinig");
  assert.equal((await vraag("PUT", "", oud)).status, 200); assert.equal((await lees()).voorkeur.kopie, 2, "een oudere app verandert niets aan de back-ups");
  assert.equal((await vraag("PUT", "", keuze("goedkoopst"))).status, 200);
  const met = await waitFor("advies", async () => { const j = await lees(); return j.plan?.los.length === 1 && j; });
  assert.deepEqual([met.plan.los[0].naam, met.plan.erbij.length, met.plan.weg.length], ["backup-fi", 0, 0]);
  assert.equal((await stand()).stores.length, 2, "kiezen alleen doet nog niets");
  assert.equal((await vraag("POST", "/doen", { wat: met.plan.wat, bedrag: met.plan.bedrag })).status, 200);
  const na = await klaar(), voor = tel();
  assert.deepEqual((await stand()).stores.map((s: { name: string }) => s.name), ["replica-nl"]);
  assert.ok((await stand()).jobs.some((j: { type: string; status: string }) => j.type === "drill" && j.status === "done"), "eerst getest");
  assert.equal(na.plan.wat, ""); assert.equal(na.losgekoppeld.length, 1); assert.ok(!JSON.stringify(na).includes("store-backup"), "geen gegevens van de opslag naar het scherm");
  assert.ok(voor > 0 && tel() >= voor, "er is niets gewist");

  assert.equal((await vraag("POST", "/terug")).status, 200); await klaar();
  await waitFor("weer bij", async () => { const s = await stand(); const b = s.stores.find((x: { name: string }) => x.name === "backup-fi"); return b && b.uploadedSeq === s.stores[0].uploadedSeq; }, 60_000);
  assert.equal((await lees()).losgekoppeld.length, 0);

  // Weer los, en dan een zwaarder profiel: de back-up komt terug zonder iets terug te draaien.
  const doe = async () => { const { plan } = await lees(); assert.equal((await vraag("POST", "/doen", { wat: plan.wat, bedrag: plan.bedrag })).status, 200); await klaar(); };
  const kies = (id: string) => vraag("PUT", "", keuze(id, { uitval: 0 }));
  await waitFor("weer minder", async () => (await kies("goedkoopst")).status === 200 && (await lees()).plan?.los.length === 1); await doe();
  assert.equal((await stand()).stores.length, 1); assert.equal((await kies("gewoon")).status, 200);
  assert.deepEqual((await lees()).plan.weer.map((s: { naam: string }) => s.naam), ["backup-fi"]); await doe();
  assert.equal((await stand()).stores.length, 2); assert.equal((await lees()).losgekoppeld.length, 0); assert.equal((await lees()).plan.wat, "");
});
