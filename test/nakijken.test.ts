/** Je back-ups nakijken van buiten je servers (src/console/nakijken.ts): wat iemand met alle sleutels van je cloud aanricht, ziet Beheer, en ook vanaf wanneer. Zonder reden slaat het geen alarm. */
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { after, beforeEach, test } from "node:test";
import { CHUNK, encryptBuffer } from "../src/cluster/crypto.js";
import { pad } from "../src/cluster/keten.js";
import * as nakijken from "../src/console/nakijken.js";
import type { AdminConfig } from "../src/console/vault.js";
import { fakeS3 } from "./helpers/fake-s3.js";
import { waitFor } from "./helpers/cluster.js";
import { telefoon } from "./helpers/telefoonkern.js";
import { DAG, nepBackup, UUR } from "./helpers/nep-backup.js";

const s3 = fakeS3(), NU = Date.now(); await s3.listening;
after(() => s3.close());
beforeEach(() => { s3.st.hangt = false; s3.st.versiesPerBlad = 1000; s3.st.geenVersies.clear(); s3.st.ingetrokken.clear(); });
async function cloud(aantal = 40, o: Parameters<typeof nepBackup>[2] = {}) {
  const w = await nepBackup(s3, aantal, o); return { ...w, kijk: (x: Partial<Parameters<typeof nakijken.kijkBij>[2]> = {}) => nakijken.kijkBij(w.c, w.st, { slaapt: false, nu: NU, ...x }) };
}

test("een gezonde back-up: niets op te merken, en de tijden komen van de aanbieder", async () => {
  const w = await cloud(), p = await w.kijk();
  assert.deepEqual(p.punten, []); assert.equal(p.mis, false); assert.equal(p.kapot, 0); assert.ok(p.geopend >= 6, `${p.geopend} geopend`);
  assert.deepEqual([p.bekeken, p.alles], [40, true]); assert.ok(Math.abs(p.vol! - (NU - DAG)) < 1000 && Math.abs(p.nieuwste! - (NU - UUR)) < 1000);
  // Ook in stukjes: van elke map een deel, en dan zegt hij niet dat hij alles zag.
  const q = await w.kijk({ blad: 5 }); assert.equal(q.alles, false); assert.ok(q.bekeken >= 12 && q.bekeken < 40, `${q.bekeken} bekeken`); assert.deepEqual(q.punten, []);
});

test("bestanden onbruikbaar gemaakt: Beheer ziet het, en vanaf wanneer", async () => {
  const w = await cloud(200), begin = NU - 5 * UUR;
  // Eerst schreef je cloud er zelf een paar opnieuw: dezelfde inhoud, opnieuw op slot. Dat is goed.
  for (const [i, n] of w.namen.slice(0, 60).entries()) await w.zet(n, await encryptBuffer(w.keys.blobs!, Buffer.from(`bestand ${w.st.name} ${i}`)), NU - 3 * DAG + i * 1000);
  assert.deepEqual((await w.kijk()).punten, []);
  for (const [i, n] of w.namen.slice(50, 150).entries()) await w.zet(n, crypto.randomBytes(90), begin + i * 1000);
  const p = await w.kijk(); assert.deepEqual(p.punten, ["kapot"]); assert.ok(p.mis && p.kapot >= 4); assert.equal(p.sinds! - (p.sinds! % 1000), begin - (begin % 1000));
});

test("ook met de goede sleutel: een andere inhoud onder dezelfde naam valt op", async () => {
  const w = await cloud(30), begin = NU - 2 * UUR; for (const [i, n] of w.namen.entries()) await w.zet(n, await encryptBuffer(w.keys.blobs!, Buffer.from("betaal eerst")), begin + i * 1000);
  const p = await w.kijk(); assert.deepEqual(p.punten, ["kapot"]); assert.ok(Math.abs(p.sinds! - begin) < 1000);
});

test("een onbruikbare volledige back-up, ook een grote", async () => {
  const w = await cloud(6); await w.zet(`db/snapshots/${pad(99)}-1-${NU - UUR}.snap`, crypto.randomBytes(2 * CHUNK), NU - UUR);
  const p = await w.kijk(); assert.deepEqual(p.punten, ["kapot"]); assert.ok(Math.abs(p.sinds! - (NU - UUR)) < 1000);
});

test("gewist waar dat niet hoort, tot je zegt dat je het zelf was", async () => {
  const w = await cloud(30), sinds = NU - 3 * UUR; for (const n of w.namen.slice(0, 5)) await w.zet(n, null, sinds);
  const p = await w.kijk(); assert.deepEqual(p.punten, ["gewist"]); assert.equal(p.gewist, 5); assert.ok(p.mis && Math.abs(p.sinds! - sinds) < 1000); assert.equal(p.bekeken, 25);
  assert.deepEqual((await w.kijk({ bekend: NU - UUR })).punten, []);
  // Waar je cloud zelf mag opruimen zegt het niets.
  const x = await cloud(30, { vast: false }); await x.zet(x.namen[0], null, sinds); assert.deepEqual((await x.kijk()).punten, ["los"]); assert.equal((await x.kijk()).mis, false);
});

test("er komt niets meer bij, er is geen back-up, of er komt geen antwoord", async () => {
  const w = await cloud(6); assert.deepEqual((await w.kijk({ nu: NU + 3 * DAG })).punten, ["oud"]); assert.deepEqual((await w.kijk({ nu: NU + 30 * DAG, slaapt: true })).punten, []);
  // Wel losse wijzigingen, maar al dagen geen volledige back-up.
  await w.zet(`db/segments/${pad(96)}-${pad(97)}-1-1.seg`, await encryptBuffer(w.keys.db!, Buffer.from("x")), NU + 6 * DAG); assert.deepEqual((await w.kijk({ nu: NU + 6 * DAG })).punten, ["oud"]);
  for (const k of [...w.b.objects.keys()]) if (k.startsWith("db/")) w.b.objects.delete(k); assert.deepEqual((await w.kijk()).punten, ["leeg"]);
  s3.st.ingetrokken.add("k"); assert.deepEqual((await w.kijk()).punten, ["stil"]);
});

test("laat een opslag geen oude versies zien, dan ziet Beheer het ook", async () => {
  const w = await cloud(60, { versies: false }), begin = NU - 4 * UUR; s3.st.geenVersies.add(w.st.bucket!);
  assert.deepEqual((await w.kijk()).punten, []); assert.deepEqual((await w.kijk({ blad: 5 })).punten, []);
  for (const [i, n] of w.namen.entries()) await w.zet(n, crypto.randomBytes(90), begin + i * 1000);
  const p = await w.kijk(); assert.deepEqual(p.punten, ["kapot"]); assert.ok(Math.abs(p.sinds! - begin) < 1000);
});

test("na teruggaan naar een eerder moment telt wat daarna kwam niet mee", async () => {
  const w = await cloud(30), van = NU - 5 * UUR; for (const n of w.namen) await w.zet(n, crypto.randomBytes(90), van + 1000);
  assert.deepEqual((await w.kijk()).punten, ["kapot"]); w.st.over = [{ van, tot: NU - 2 * UUR }]; const p = await w.kijk(); assert.deepEqual(p.punten, []); assert.ok(p.geopend >= 6);
});

test("het resultaat staat in de kluis, en vanzelf kijken kan na een week weer", async () => {
  const w = await cloud(6), bewaar = (zet: (d: AdminConfig) => void) => zet(w.c); assert.deepEqual(nakijken.kort(w.c), { at: null, mis: false, tijd: true });
  await nakijken.begin(w.c, bewaar); assert.equal(nakijken.stand(), null); const u = w.c.console.nagekeken!; assert.equal(u.mis, false); assert.equal(u.plekken.length, 1); assert.equal(nakijken.kort(w.c)!.tijd, false);
  await w.zet(w.namen[0], null, NU - UUR); await nakijken.begin(w.c, bewaar); assert.equal(nakijken.kort(w.c)!.mis, true); assert.ok(w.c.console.nagekeken!.sinds);
  nakijken.bekend(w.c); assert.equal(nakijken.kort(w.c)!.mis, false); assert.equal(w.c.console.nagekeken!.sinds, null); await nakijken.begin(w.c, bewaar); assert.equal(nakijken.kort(w.c)!.mis, false);
  w.c.console.nagekeken!.at -= 2 * DAG; assert.equal(nakijken.kort(w.c)!.tijd, false); w.c.console.nagekeken!.at -= 6 * DAG; assert.equal(nakijken.kort(w.c)!.tijd, true);
  // Geen verbinding zegt niets over je back-ups: wat er stond blijft staan.
  const was = w.c.console.nagekeken; s3.st.ingetrokken.add("k"); await nakijken.begin(w.c, bewaar); assert.match(nakijken.stand()!.fout!, /Geen enkele opslag/); assert.equal(w.c.console.nagekeken, was);
  assert.equal(nakijken.kort({ ...w.c, console: { ...w.c.console, done: false } }), null);
});

test("in de app werkt het precies zo", async () => {
  const w = await cloud(30), tel = await telefoon({ EIGEN_AANBIEDERS_URL: "http://127.0.0.1:1/" }), kijk = async () => { assert.equal((await tel.doe("POST", "/api/nakijken")).status, 200); return waitFor("nagekeken", async () => { const j = (await tel.doe("GET", "/api/nakijken")).json as any; if (j.bezig?.fout) throw new Error(j.bezig.fout); return j.bezig ? null : j.uitslag; }, 20_000); };
  try {
    tel.kluis.c = w.c; const goed = await kijk(); assert.deepEqual(goed.plekken[0].punten, []); assert.ok(goed.plekken[0].geopend >= 6);
    const begin = NU - 3 * UUR; for (const [i, n] of w.namen.entries()) await w.zet(n, crypto.randomBytes(90), begin + i * 1000);
    const mis = await kijk(); assert.deepEqual(mis.plekken[0].punten, ["kapot"]); assert.ok(Math.abs(mis.sinds - begin) < 1000); assert.equal(tel.kluis.c!.console.nagekeken!.mis, true);
  } finally { tel.stop(); }
});
