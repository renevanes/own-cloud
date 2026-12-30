/** Oude back-ups opruimen vanuit Beheer (src/console/opruimen.ts), met de echte bundel van de app: eerst zien wat er weg mag en wat er blijft, en pas na een ja gaat dat weg, met de sleutel van de eigenaar. */
import assert from "node:assert/strict";
import { after, test } from "node:test";
import { PROFIELEN } from "../src/cluster/bewaarschema.js";
import { keysFor } from "../src/cluster/config.js";
import { sealJson } from "../src/cluster/crypto.js";
import { pad } from "../src/cluster/keten.js";
import { makeStore } from "../src/cluster/stores.js";
import { LIJSTEN } from "../src/cluster/weggegooid.js";
import { fakeS3 } from "./helpers/fake-s3.js";
import { fakeScaleway, SCW } from "./helpers/fake-scaleway.js";
import { telefoon } from "./helpers/telefoonkern.js";
import { waitFor } from "./helpers/cluster.js";

const DAG = 864e5, NU = Date.now(), DAGEN = 300, s3 = fakeS3(), scw = fakeScaleway(), nep = `http://127.0.0.1:${await s3.listening}`;
const tel = await telefoon({ EIGEN_SCW_API: `http://127.0.0.1:${await scw.listening}`, EIGEN_AANBIEDERS_URL: "http://127.0.0.1:1/", EIGEN_TEST_WACHT: "50" }, { "https://s3.nl-ams.scw.cloud": nep });
after(async () => { tel.stop(); await s3.close(); await scw.close(); });
const doe = async (method: string, waar: string, body?: unknown) => { const r = await tel.doe(method, waar, body); assert.equal(r.status, 200, `${waar}: ${r.text}`); return r.json; };
const mis = async (waar: string, body: unknown = {}) => { const r = await tel.doe("POST", waar, body); assert.equal(r.status, 400, r.text); return r.json.error as string; };
const klaar = () => waitFor("Beheer is klaar", async () => { const s = (await doe("GET", "/api/opruimen")).nu; return ["gekeken", "klaar"].includes(s?.fase) ? s : null; });
const kijk = async () => { await doe("POST", "/api/opruimen/kijk"); return klaar(); };

const snap = (d: number) => `db/snapshots/${pad((d + 1) * 100)}-1-${NU - (DAGEN - 1 - d) * DAG}.snap`, seg = (d: number) => `db/segments/${pad(d * 100 + 1)}-${pad(d * 100 + 100)}-1-1.seg`;
const LOS = "db/los/000000000500-1-1.snap", OUD = "files/aa/aa11", NOG = "files/bb/bb22";
type Winkel = ReturnType<typeof makeStore>;
let winkel: Winkel, slot: Buffer, bucket: string; const obj = () => s3.buckets.get(bucket)!.objects;
const staat = () => [...obj()].filter(([, v]) => v.length).map(([k]) => k).sort();
const zetStand = (o: object) => winkel.put("manifest.enc", sealJson(slot, { cluster: tel.kluis.c!.cluster, state: "asleep", term: 1, lastSeq: DAGEN * 100, updated: Date.now(), leader: "n", nodes: [], topology: [], ...o }, "manifest"));

test("zonder back-up bij een aanbieder waar het nodig is, valt er niets op te ruimen", async () => {
  await doe("POST", "/api/setup/create", { domain: "ruim.test", mailbox: "ik", appPassword: "mijn-cloud-wachtwoord", passphrase: "vier losse woorden hier" });
  assert.deepEqual([(await doe("GET", "/api/opruimen")).namen, await mis("/api/opruimen/kijk")], [[], "Er is geen back-up waar je cloud zelf niets mag weghalen."]);
  await doe("POST", "/api/sterk/opslag", { id: "scaleway", plek: "nl-ams", doel: "backup", velden: SCW, bewaren: false }); await waitFor("de opslag", async () => (await doe("GET", "/api/sterk")).bezig.klaar);
  const c = tel.kluis.c!; bucket = c.stores[0].bucket!; winkel = makeStore({ ...c.stores[0], endpoint: nep }); slot = keysFor(c).manifest!;
  // Driehonderd dagen aan back-ups. Je cloud mag hier niets wissen, de eigenaar wel, en alleen in het project van de back-up.
  for (let d = 0; d < DAGEN; d++) { await winkel.put(seg(d), Buffer.from("w")); await winkel.put(snap(d), Buffer.from("volledig")); }
  await winkel.put(LOS, Buffer.from("los")); await winkel.put(`blobs/${OUD}`, Buffer.alloc(1000)); await winkel.put(`blobs/${NOG}`, Buffer.alloc(1000)); await winkel.put(`${LIJSTEN}2026-01.enc`, sealJson(slot, { at: 1, dagen: 365, weg: [OUD] }, LIJSTEN));
  for (const [k, vs] of obj()) for (const v of vs) { v.lockedUntil = 0; v.at = k.startsWith("blobs/") ? NU - 500 * DAG : NU - 30 * DAG; }
  s3.st.nietWissen.add(bucket); s3.st.eigenaar.add(`${SCW.accessKey}@${scw.st.projecten[0].id}`);
  assert.deepEqual((await doe("GET", "/api/opruimen")).namen, ["scaleway-nl-ams-backup"]);
});

test("kijken verandert niets, en zonder keuze van de eigenaar gaat er niets weg", async () => {
  await zetStand({}); const vol = staat(), s = await kijk();
  assert.deepEqual([s.fase, s.fout, s.schema, s.dagen, s.plekken[0].stand, s.plekken[0].blijft], ["gekeken", undefined, "uit", 0, "niets", DAGEN + 1]);
  assert.match(await mis("/api/opruimen", { velden: SCW }), /niets om weg te halen/); assert.deepEqual(staat(), vol);
  // Geeft je cloud geen antwoord, dan heb je een oude back-up misschien juist nodig.
  await zetStand({ state: "awake", nodes: [{ id: "n", kind: "data", provider: "upcloud", clusterUrl: "http://127.0.0.1:1", status: "ready" }] });
  assert.match((await kijk()).fout, /geeft nu geen antwoord/); assert.match(await mis("/api/opruimen", { velden: SCW }), /Kijk eerst opnieuw/); assert.deepEqual(staat(), vol);
});

test("eerst zie je wat er weg mag, daarna gaat precies dat weg", async () => {
  const schema = PROFIELEN.find((p) => p.id === "maanden")!.schema, naam = "scaleway-nl-ams-backup";
  await zetStand({ opruimen: { vanaf: NU + DAG, schemas: { [naam]: schema }, los: [] } }); assert.deepEqual([(await kijk()).schema, (await klaar()).plekken[0].stand], ["straks", "niets"]);
  await zetStand({ opruimen: { vanaf: 0, schemas: { [naam]: schema }, los: [LOS, `blobs/${NOG}`] }, weggegooid: { dagen: 365, vanaf: 0 } });
  // Van een oefening bleef iets staan. Een map van vandaag kan nog bezig zijn, en iets anders in die map is niet van een oefening.
  const REST = "oefening/a1b2c3d4/x.enc", BEZIG = "oefening/b1b2c3d4/x.enc", ANDERS = "oefening/lees mij"; for (const k of [REST, BEZIG, ANDERS]) { await winkel.put(k, Buffer.alloc(500)); obj().get(k)![0].lockedUntil = 0; } for (const k of [REST, ANDERS]) obj().get(k)![0].at = NU - 3 * DAG;
  const vol = staat(), s = await kijk(), p = s.plekken[0]; assert.deepEqual(p.resten, { aantal: 1, bytes: 500 }); assert.deepEqual([s.schema, s.dagen, p.stand, p.bestanden], ["aan", 365, "kan", { aantal: 1, bytes: 1000 }]);
  assert.ok(p.back.aantal > 150 && p.blijft > 90 && p.back.aantal + p.blijft === DAGEN + 1, `${p.back.aantal} weg, ${p.blijft} blijven`); assert.ok(p.oudste < NU - 250 * DAG, "van elke maand blijft er een");
  assert.deepEqual(staat(), vol, "kijken verandert niets");

  // Een sleutel die het niet mag, of niet klopt: er staat waarom, zonder de sleutel, en hij komt niet in je kluis.
  assert.match(await mis("/api/opruimen", {}), /Vul nog in/); const fout = SCW.secretKey.replace("1", "2");
  await doe("POST", "/api/opruimen", { velden: { ...SCW, secretKey: fout }, bewaren: true }); let r = await klaar(); assert.match(r.plekken[0].fout, /accepteert deze sleutel niet/); assert.ok(!JSON.stringify(r).includes(fout));
  s3.st.eigenaar.clear(); await kijk(); await doe("POST", "/api/opruimen", { velden: SCW, bewaren: true }); r = await klaar(); assert.match(r.plekken[0].fout, /mag hier niets wissen/); assert.deepEqual([staat(), tel.kluis.c!.console.sterk], [vol, undefined]);

  s3.st.eigenaar.add(`${SCW.accessKey}@${scw.st.projecten[0].id}`); await kijk(); await doe("POST", "/api/opruimen", { velden: SCW, bewaren: true }); assert.equal(tel.stand.bezig, true, "zolang dit loopt gaat de kluis niet op slot");
  assert.match(await mis("/api/opruimen/kijk"), /al bezig/); r = await klaar(); assert.deepEqual([r.fase, r.plekken[0].stand, r.plekken[0].fout, r.plekken[0].back, r.plekken[0].bestanden], ["klaar", "weg", undefined, p.back, p.bestanden]);
  const na = staat(); assert.equal(na.filter((k) => k.startsWith("db/snapshots/")).length, p.blijft); for (const k of [LOS, `blobs/${OUD}`, REST]) assert.ok(!na.includes(k), k);
  assert.ok(na.includes(BEZIG) && na.includes(ANDERS)); assert.ok(na.includes(`blobs/${NOG}`) && na.includes(snap(DAGEN - 1)) && na.includes("manifest.enc")); assert.equal(tel.kluis.c!.console.sterk!.scaleway.velden.secretKey, SCW.secretKey, "deze deed het, dus hij mag in de kluis");
  // Nog eens: niets meer te doen. Daarna hoef je niets in te vullen.
  assert.equal((await kijk()).plekken[0].stand, "niets"); assert.equal((await doe("GET", "/api/opruimen")).aanbieder.bewaard > 0, true);
  for (const w of ["/api/opruimen", "/api/config"]) assert.ok(!JSON.stringify(await doe("GET", w)).includes(SCW.secretKey), w);
  await doe("POST", "/api/opruimen/gezien"); assert.equal((await doe("GET", "/api/opruimen")).nu, null);
});
