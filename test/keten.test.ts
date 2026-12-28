/**
 * De lijst van een back-up: volledige back-ups en de losse wijzigingen ertussen. In een back-up wordt daar niets van opgeruimd, dus na een jaar
 * zijn het er honderdduizenden. De dagelijkse controle moet dat aankunnen en vraagt de lijst maar één keer op.
 */
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { aaneenTot, chainHealth, listChain, listSnapshots, pad, storedUpTo, type Keten } from "../src/cluster/backup.js";
import { S3Store } from "../src/cluster/stores.js";
import type { ObjectStore } from "../src/cluster/stores.js";
import { fakeS3 } from "./helpers/fake-s3.js";

const segment = (start: number, end: number, term = 1) => ({ key: `db/segments/${pad(start)}-${pad(end)}-${term}-${term}.seg`, size: 1 });
const volledig = (seq: number, term = 1, ts = 1000 + seq) => ({ key: `db/snapshots/${pad(seq)}-${term}-${ts}.snap`, size: 1 });
/** Een opslag die alleen een lijst heeft, en onthoudt wat er gevraagd is. */
function opslag(lijst: { key: string; size: number }[]) {
  const gevraagd: string[] = [];
  return { gevraagd, store: { name: "a", list: async (map: string) => { gevraagd.push(map); return lijst.filter((o) => o.key.startsWith(map)); } } as unknown as ObjectStore };
}

test("een back-up van een jaar: de controle loopt niet vast en vraagt de lijst één keer op", async () => {
  const lijst = [volledig(0)];
  for (let i = 0; i < 200_000; i++) lijst.push(segment(i * 2 + 1, i * 2 + 2));
  for (let i = 1; i <= 365; i++) lijst.push(volledig(i * 1000));
  const { store, gevraagd } = opslag(lijst);
  assert.deepEqual(await chainHealth(store), { recoverable: 400_000, advertised: 400_000, gap: false, lastSnapshotAt: 366_000, snapshots: 366, segments: 200_000 });
  assert.deepEqual(gevraagd, ["db/"]);
});

test("alleen de volledige back-ups opvragen: de nieuwste eerst, zonder de losse wijzigingen", async () => {
  const { store, gevraagd } = opslag([volledig(5), segment(6, 9), volledig(9), volledig(9, 1, 5000), { key: "db/snapshots/anders.txt", size: 1 }]);
  const snapshots = await listSnapshots(store);
  assert.deepEqual(snapshots.map((s) => [s.seq, s.ts]), [[9, 5000], [9, 1009], [5, 1005]]);
  assert.deepEqual(gevraagd, ["db/snapshots/"]);
  assert.deepEqual((await listChain(store)).snapshots, snapshots);
});

/** Zoals het was: elke volledige back-up helemaal narekenen en het verste nemen. Trager, en daardoor makkelijker te vertrouwen. */
function uitgeschreven({ snapshots, segments }: Keten) {
  let best = 0;
  for (const snap of snapshots) {
    if (segments.some((s) => s.end <= snap.seq && s.termMax > snap.term)) continue;
    let through = snap.seq;
    for (const s of segments) if (s.start <= through + 1 && s.end > through) through = s.end;
    best = Math.max(best, through);
  }
  return best;
}
test("tot waar een back-up aaneengesloten is, klopt met elke volledige back-up apart narekenen", async () => {
  let zaad = 7; const kans = (n: number) => { zaad = (zaad * 1103515245 + 12345) % 2147483648; return Math.floor(zaad / 65536) % n; };
  let gaten = 0, afgezet = 0;
  for (let ronde = 0; ronde < 3000; ronde++) {
    const lijst: { key: string; size: number }[] = []; let seq = kans(3), term = 1;
    for (let i = 0; i < 12; i++) {
      const eind = seq + 1 + kans(4), wat = kans(10);
      if (wat === 0) seq += 1 + kans(3); // een stuk dat nooit aankwam
      if (wat === 1) { term++; seq = Math.max(0, seq - kans(4)); } // een nieuwe leider begint iets terug
      if (wat === 2) lijst.push(segment(Math.max(1, seq - 1), eind, term)); // twee stukken over elkaar heen
      if (wat > 2) { lijst.push(segment(seq + 1, Math.max(seq + 1, eind), term)); seq = Math.max(seq + 1, eind); }
      if (kans(3) === 0) lijst.push(volledig(seq, Math.max(1, term - kans(2)), ronde * 100 + i));
    }
    const { store } = opslag(lijst), keten = await listChain(store), goed = uitgeschreven(keten);
    assert.equal(aaneenTot(keten), goed, JSON.stringify(lijst.map((o) => o.key)));
    assert.equal(await storedUpTo(store), goed);
    if (goed && keten.segments.some((s) => s.end > goed)) gaten++;
    if (keten.snapshots.length && keten.segments.some((s) => s.end <= keten.snapshots[0].seq && s.termMax > keten.snapshots[0].term)) afgezet++;
  }
  assert.ok(gaten > 100 && afgezet > 100, `te weinig bijzondere gevallen: ${gaten} met een gat, ${afgezet} met een afgezette leider`);
});

const s3 = fakeS3(), poort = await s3.listening;
after(() => s3.close());
test("een lijst bij een aanbieder geeft precies de namen terug die erin gezet zijn, met en zonder voorvoegsel", async () => {
  s3.buckets.set("emmer", { lock: false, versioning: false, retentionDays: 0, objects: new Map() });
  const namen = ["blobs/a&b.jpg", "blobs/a&lt;b.jpg", "blobs/a<b>.jpg", "blobs/gewoon.jpg"];
  for (const prefix of [undefined, "cloud", "cloud/twee/"]) {
    const store = new S3Store({ name: "a", type: "s3", purpose: "backup", endpoint: `http://127.0.0.1:${poort}`, bucket: "emmer", accessKey: "k", secretKey: "s", prefix });
    for (const naam of namen) await store.put(naam, Buffer.from(naam));
    assert.deepEqual((await store.list("blobs/")).map((o) => o.key).sort(), [...namen].sort());
    assert.deepEqual((await store.list("blobs/", "blobs/a<b>.jpg")).map((o) => o.key), ["blobs/gewoon.jpg"]);
    assert.equal((await store.getBuffer("blobs/a&lt;b.jpg"))?.toString(), "blobs/a&lt;b.jpg");
  }
});
