/**
 * Je eigen opslag als scheidsrechter (src/cluster/opslagstem): de proef vooraf, de regels van de stem, en echte verkiezingen met opslag die hapert,
 * traag is, wegvalt of het fout doet. Er mag nooit een tweede leider zijn.
 */
import { after, describe, test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { randomBytes } from "node:crypto";
import type { Member } from "../src/cluster/config.js";
import { proef } from "../src/cluster/opslagstem/proef.js";
import { BESTAND, Opslagstem, type Voorwaardelijk } from "../src/cluster/opslagstem/stem.js";
import { S3Store } from "../src/cluster/stores.js";
import { SKIP } from "../src/console/transferCopy.js";
import { TelefoonStem, TIJDEN } from "../src/cluster/telefoon/stem.js";
import { maakOpslag } from "../src/opslag/s3.js";
import { fakeS3 } from "./helpers/fake-s3.js";

const sleutel = Buffer.alloc(32, 5), open: (() => unknown)[] = [];
after(async () => { for (const f of open) await f(); });
const nep = async () => {
  const s3 = fakeS3(), poort = await s3.listening; open.push(() => s3.close());
  const store = new S3Store({ name: "scaleway-nl-ams", type: "s3", purpose: "backup", endpoint: `http://127.0.0.1:${poort}`, region: "nl-ams", bucket: "b", accessKey: "a", secretKey: "s", prefix: "cloud" });
  await store.createBucket(true); await store.putBucketConfig("object-lock", "<Days>30</Days>");
  return { ...s3, store };
};

test("de proef: goed bij een opslag die het kan, met of zonder aanhalingstekens, ook met een slot en een tweede keer", async () => {
  for (const kaal of [false, true]) {
    const { st, store } = await nep(); st.kaal = kaal;
    const u = await proef(store, "stemproef/a.txt", 1000); assert.ok(u.goed); assert.equal(u.kaal, kaal);
    assert.ok((await proef(store, "stemproef/a.txt", 1000)).goed, "het proefbestand van de vorige keer staat er nog");
  }
});

test("de proef: een opslag die de voorwaarde niet kent, twee tegelijk laat lukken of te traag is, doet niet mee", async () => {
  const { st, store } = await nep(), reden = async () => { const u = await proef(store, `stemproef/${randomBytes(3).toString("hex")}.txt`, 200); return u.goed ? "goed" : u.reden; };
  st.voorwaarde = "negeert"; assert.equal(await reden(), "negeert");
  st.voorwaarde = "los"; assert.equal(await reden(), "dubbel");
  st.voorwaarde = "goed"; st.traag = (m) => (m === "PUT" ? new Promise((r) => setTimeout(r, 260)) : null); assert.equal(await reden(), "traag");
  st.traag = () => null; assert.equal(await reden(), "goed");
  st.ingetrokken.add("a"); await assert.rejects(reden(), /403/, "geen toegang is geen uitslag");
});

test("een eigen machine of NAS met een back-up kan het ook", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "opslagstem-")), server = maakOpslag({ dir, bucket: "b", accessKey: "a", secretKey: "s", reserve: 0 });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r)); open.push(() => { server.close(); server.closeAllConnections(); fs.rmSync(dir, { recursive: true, force: true }); });
  const store = new S3Store({ name: "eigen-nas", eigen: "NAS", type: "s3", purpose: "backup", endpoint: `http://127.0.0.1:${(server.address() as { port: number }).port}`, region: "eigen", bucket: "b", accessKey: "a", secretKey: "s" });
  const u = await proef(store, "stemproef/a.txt", 1000); assert.deepEqual(u, { goed: true, kaal: false, ms: (u as { ms: number }).ms });
  await store.put("gewoon", Buffer.from("x")); assert.equal((await store.getBuffer("gewoon"))?.toString(), "x");
  const groot = randomBytes(80 * 1024); await store.put("groot", groot); assert.ok((await store.getBuffer("groot"))?.equals(groot)); await assert.rejects(store.leesMet("groot", 1000), /geen merk/);
});

// ───────── De regels ─────────

const lid = (id: string, voter = true): Member => ({ id, kind: "data", clusterUrl: "", voter });
const drie = [lid("a"), lid("b"), lid("opslag-x")], tijden = () => ({ lease: 4000, sticky: 6000 });
/** Een opslag in het geheugen, waarbij te kiezen is wat er met het volgende verzoek gebeurt. */
class Geheugen implements Voorwaardelijk {
  staat: { inhoud: Buffer; etag: string } | null = null; nr = 0; schreef = 0; hapert: "gelukt-maar-stil" | "dubbel-verzoek" | null = null;
  async leesMet() { return this.staat && { ...this.staat }; }
  async zetAls(_k: string, inhoud: Buffer, als: { etag: string } | null) {
    const h = this.hapert; this.hapert = null;
    if (als ? this.staat?.etag !== als.etag : this.staat) return null;
    this.staat = { inhoud, etag: `e${++this.nr}` }; this.schreef++;
    if (h === "gelukt-maar-stil") throw new Error("geen antwoord"); if (h === "dubbel-verzoek") return null;
    return this.staat.etag;
  }
}
const twee = () => {
  const g = new Geheugen(), k = { a: 1e6, b: 50 }, maak = (id: "a" | "b", begin = 7, waar = "hier") => new Opslagstem("opslag-x", g, { sleutel, begin: () => begin, waar, tijden, kaal: () => false, klok: () => k[id] });
  const append = (s: Opslagstem, term: number, durableSeq = 10, members = drie) => s.vraag({ type: "append", term, leaderId: "a", durableSeq, members }, 2000), stem = (s: Opslagstem, term: number, o = {}) => s.vraag({ type: "vote", term, candidateId: "b", lastSeq: 10, ...o }, 2000);
  return { g, k, a: maak("a"), b: maak("b"), maak, append, stem };
};

test("de reserve krijgt de stem pas als hij zelf lang genoeg niets zag veranderen, en daarna treedt de oude leider af", async () => {
  const { k, a, b, append, stem } = twee();
  await assert.rejects(append(a, 3), /nog niets/); assert.ok(await a.klaarzetten(3, "a", 2000)); assert.equal((await append(a, 3)).accepted, true);
  assert.equal((await stem(b, 4, { peil: true })).granted, false, "hij kijkt nu pas voor het eerst");
  k.b += 5999; assert.equal((await stem(b, 4)).granted, false); k.b += 1;
  await append(a, 3); assert.equal((await stem(b, 4)).granted, false, "de leider leeft nog: opnieuw wachten"); k.b += 6000;
  assert.equal((await stem(b, 4, { peil: true })).granted, true); assert.equal((await stem(b, 4)).granted, true);
  assert.deepEqual(await append(a, 3), { term: 4, ok: false, accepted: false, lastSeq: 0 });
  k.a += 1e6; assert.equal((await a.vraag({ type: "vote", term: 4, candidateId: "a", lastSeq: 99 }, 2000)).granted, false, "in dezelfde ronde nooit twee stemmen");
});

test("geen stem voor wie achterloopt, wie niet meebeslist, of als de opslag zelf niet meer meetelt", async () => {
  const { k, a, b, append, stem } = twee(); await a.klaarzetten(1, "a", 2000);
  await append(a, 1, 10); await stem(b, 2); k.b += 6000; assert.equal((await stem(b, 2, { lastSeq: 9 })).granted, false); assert.equal((await stem(b, 2)).granted, true);
  for (const leden of [[lid("a"), lid("b", false)], [lid("a"), lid("b")], [lid("a"), lid("b", false), lid("opslag-x")]]) { await append(a, 5, 10, leden); await b.kijk(2000); k.b += 9000; assert.equal((await stem(b, 6)).granted, false); }
});

test("een antwoord dat niet aankomt, of een verzoek dat onderweg herhaald wordt, maakt niets stuk", async () => {
  const { g, k, a, b, append, stem } = twee(); await a.klaarzetten(1, "a", 2000);
  g.hapert = "gelukt-maar-stil"; await assert.rejects(append(a, 1)); assert.equal((await append(a, 1)).accepted, true);
  g.hapert = "dubbel-verzoek"; const n = g.schreef; assert.equal((await append(a, 1)).accepted, true); assert.equal(g.schreef, n + 1, "het was al gelukt");
  await b.kijk(2000); k.b += 6000; g.hapert = "gelukt-maar-stil"; await assert.rejects(stem(b, 2)); assert.equal((await stem(b, 2)).granted, true, "zijn eigen stem telt niet als teken van de leider");
});

test("een ander begin van je cloud: de oude komt er niet meer bij, en het bestand van een ander telt niet", async () => {
  const { g, k, a, b, maak, append, stem } = twee(); await a.klaarzetten(9, "a", 2000); await append(a, 9);
  const nieuw = maak("b", 8); await assert.rejects(append(nieuw, 1), /ander begin/); assert.ok(await nieuw.klaarzetten(1, "b", 2000)); assert.equal((await append(nieuw, 1)).accepted, true);
  await assert.rejects(append(a, 9), /ander begin/); k.b += 9000; await assert.rejects(stem(b, 10), /ander begin/); assert.equal(await a.klaarzetten(9, "a", 2000), false, "de oude zet hem niet terug");
  g.staat = { inhoud: Buffer.from("iets anders"), etag: "vreemd" }; assert.equal((await a.kijk(2000))?.klopt, false); await assert.rejects(append(a, 9)); assert.ok(await a.klaarzetten(9, "a", 2000));
  g.staat = null; await assert.rejects(append(a, 9), /nog niets/, "verdwijnt het terwijl hij meetelt, dan valt hij af en komt het niet vanzelf terug");
  assert.equal(BESTAND, "stem.enc");
});

test("een bestand dat uit een andere opslag is meegekopieerd geeft niemand een stem", async () => {
  const { k, a, maak, append, stem } = twee(); await a.klaarzetten(3, "a", 2000); await append(a, 3); assert.deepEqual(SKIP.filter((x) => x.startsWith("stem")), ["stem.enc", "stemproef/"], "en meekopiëren gebeurt ook niet");
  const b = maak("b", 7, "nieuwe bucket"); await b.kijk(2000); k.b += 9000; await assert.rejects(stem(b, 4)); assert.equal((await b.kijk(2000))?.klopt, false); assert.ok(await b.klaarzetten(3, "a", 2000), "de leider zet hem opnieuw neer");
});

test("opslag gaat voor een telefoon, en neemt het over als hij er lang genoeg is", () => {
  const s = new TelefoonStem(() => ({ heartbeat: 1 })), kies = (nu: number, lijnen: { id: string; sinds: number; rang?: number }[]) => s.kies({ nu, reserve: { gehoord: nu, bij: true }, lijnen });
  const t = { id: "t", sinds: 100 }, ver = { id: "ver", sinds: 1500, rang: 0 }, dicht = { id: "dicht", sinds: 1000, rang: 1 };
  kies(1000, [t]); assert.equal(kies(1060, [t, dicht]), "t", "de opslag is er nog niet lang genoeg");
  const om = 1000 + TIJDEN.beter; assert.equal(kies(om - 1, [t, dicht]), "t"); assert.equal(kies(om, [t, dicht]), null); assert.equal(kies(om + 1, [t, dicht]), "dicht");
  const ver2 = 1500 + TIJDEN.beter; assert.equal(kies(ver2, [t, dicht, ver]), null); assert.equal(kies(ver2 + 1, [t, dicht, ver]), "ver");
  assert.equal(kies(ver2 + 1 + TIJDEN.opslagWeg, [t]), "ver"); assert.equal(kies(ver2 + 2 + TIJDEN.opslagWeg, [t]), null); assert.equal(kies(ver2 + 3 + TIJDEN.opslagWeg, [t]), "t");
});
