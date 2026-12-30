/** Elke maand een back-up die niemand kan openen (src/cluster/langslot.ts), tegen een nagebootste opslag met een gewoon slot van 30 dagen. */
import { after, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import Database from "better-sqlite3";
import type { StoreConfig } from "../src/cluster/stores.js";
import { fakeS3 } from "./helpers/fake-s3.js";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "langslot-"));
process.env.DATA_DIR = path.join(tmp, "data");
const { db, getSetting, setSetting } = await import("../src/db.js"), { installReplication, setLease, setTerm } = await import("../src/cluster/changelog.js"), { restoreFromStore } = await import("../src/cluster/backup.js");
const { kenmerk, S3Store } = await import("../src/cluster/stores.js"), { encryptBuffer, openJson, sealJson } = await import("../src/cluster/crypto.js"), { verifyRestoredBlobs } = await import("../src/cluster/recovery.js");
const { langslot, langslotRonde, zetLangslot } = await import("../src/cluster/langslot.js"), { losRonde, lijst } = await import("../src/cluster/lossebackups.js"), { totWaar } = await import("../src/cluster/terugkijken.js");

const DAG = 864e5, NU = Date.now(), keys = { db: crypto.randomBytes(32), blobs: crypto.randomBytes(32), manifest: crypto.randomBytes(32) }, s3 = fakeS3(), endpoint = `http://127.0.0.1:${await s3.listening}`;
const winkel = (name: string, extra: Partial<StoreConfig> = {}) => new S3Store({ name, type: "s3", purpose: "backup", endpoint, region: "x", bucket: name, accessKey: "cloud", secretKey: "b", ...extra } as StoreConfig);
const SLOT = winkel("met-slot"), ZONDER = winkel("zonder-slot"), WERK = winkel("werk", { purpose: "replica" }), k = kenmerk(SLOT.config), gezegd: string[] = [];
const svc: any = {
  db, keys, dataDir: path.join(tmp, "server"), stores: [SLOT, ZONDER, WERK], timers: {}, raft: { isLeader: () => true }, storeProgress: new Map(), storeFout: new Map(), metSnapshot: new Set(), kopie: { alles: async () => true }, due: () => true, nodes: () => [], pauseStore: () => {},
  getSetting, setSettingRaw: setSetting, event: (_: string, tekst: string) => gezegd.push(tekst), cfg: { providers: {}, stores: [] },
  standVast: (s: InstanceType<typeof S3Store>, tot: number) => s.put("manifest.enc", sealJson(keys.manifest, { cluster: "proef" }, "manifest"), undefined, undefined, { tot, voorNiemand: true }),
};
installReplication(db); setTerm(db, 1); setLease(db, NU + 600_000);
after(async () => { db.close(); await s3.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

const bucket = (s = SLOT) => s3.buckets.get(s.name)!.objects, laatste = (key: string, s = SLOT) => bucket(s).get(key)?.at(-1);
/** Een bestand dat er zoveel dagen geleden in kwam, met het gewone slot van 30 dagen. */
async function bestand(naam: string, dagen: number) {
  const raw = Buffer.from(`inhoud van ${naam}`), sha = crypto.createHash("sha256").update(raw).digest("hex"), rel = `files/${sha}`;
  for (const s of svc.stores) { await s.put(`blobs/${rel}`, await encryptBuffer(keys.blobs, raw)); const v = laatste(`blobs/${rel}`, s)!; v.at = NU - dagen * DAG; if (v.lockedUntil) v.lockedUntil -= dagen * DAG; }
  db.prepare("INSERT INTO files (user_id, name, path, size, sha256, is_folder, created, updated) VALUES (1, ?, ?, ?, ?, 0, 1, 1)").run(naam, rel, raw.length, sha); return `blobs/${rel}`;
}
/** Zoveel dagen verder voor de nagebootste opslag: de sloten zijn dan korter. */
const verstrijk = (dagen: number) => { for (const vs of bucket().values()) for (const v of vs) v.lockedUntil -= dagen * DAG; };
const ronde = async (nu = NU) => { await langslotRonde(svc, nu); await losRonde(svc, nu); await langslotRonde(svc, nu); }, rij = () => lijst(db).filter((r) => r.voorNiemand), mee = () => rij()[0].plekken[k].mee!;
beforeEach(() => {
  db.exec("DELETE FROM losse_backups; DELETE FROM files; DELETE FROM blob_los"); setSetting("backup_langslot", ""); gezegd.length = 0; Object.assign(s3.st, { geenSlot: new Set(["zonder-slot"]), slotRuil: false, mag: null });
  for (const s of svc.stores) s3.buckets.set(s.name, { lock: s === SLOT, versioning: s !== WERK, retentionDays: s === SLOT ? 30 : 0, objects: new Map() });
});

test("zonder keuze gebeurt er niets; met een keuze staat er elke maand één vast, alleen waar dat kan", async () => {
  const oud = await bestand("oud", 40); await ronde(); assert.deepEqual([langslot(svc), rij().length], [0, 0]);
  zetLangslot(svc, 3); await ronde(); const [r] = rij(), key = `db/los/${r.bestand}.snap`;
  assert.deepEqual(Object.keys(r.plekken), [k], "niet in de opslag zonder slot, en niet in de werkopslag"); assert.deepEqual([r.plekken[k].stand, r.plekken[k].slotTot, r.tot], ["klaar", r.tot, NU + 91 * DAG]);
  for (const x of [key, oud, "manifest.enc"]) assert.deepEqual([laatste(x)!.vast, laatste(x)!.lockedUntil], [true, r.tot], x);
  assert.equal(bucket().get(oud)!.length, 1, "er komt geen kopie van een bestand bij"); assert.deepEqual([mee().klaar, mee().aantal], [true, 1]); assert.deepEqual(gezegd.length, 2);
  await ronde(NU + 29 * DAG); assert.equal(rij().length, 1); verstrijk(31); await ronde(NU + 31 * DAG); assert.equal(rij().length, 2, "de volgende maand een nieuwe");
  assert.equal(laatste(oud)!.lockedUntil, rij()[0].tot, "en het bestand staat langer vast"); assert.ok(rij()[0].tot > r.tot);
  verstrijk(61); await ronde(NU + 92 * DAG); assert.ok(!rij().some((x) => x.id === r.id), "na zijn einddatum gaat hij weg"); assert.equal(laatste(key)?.body ?? null, null);
  assert.ok(laatste(`db/los/${rij().at(-1)!.bestand}.snap`)?.body, "de volgende staat er nog"); assert.ok(laatste(oud)?.body);
});

test("wat er net in kwam heeft nog een ander slot: je cloud komt erop terug, en vraagt niet alles opnieuw", async () => {
  const oud = await bestand("oud", 40), jong = await bestand("jong", 5); for (let i = 0; i < 8; i++) await bestand(`pas ${i}`, 1);
  await bestand("van niemand", 40); db.prepare("DELETE FROM files WHERE name = 'van niemand'").run();
  zetLangslot(svc, 3); await ronde(); assert.deepEqual([mee().klaar, mee().aantal, mee().wacht], [undefined, 1, 9]); assert.deepEqual([laatste(oud)!.vast, laatste(jong)!.vast], [true, false]);
  assert.equal([...bucket()].filter(([x, v]) => x.startsWith("blobs/") && v.at(-1)!.vast).length, 1, "wat nergens bij hoort blijft gewoon te wissen");
  await ronde(NU + DAG); assert.equal(mee().wacht, 9, "niet elke minuut opnieuw"); s3.st.wie.clear();
  verstrijk(28); let vragen = 0; s3.st.traag = (m: string, _b: string, x: string) => { if (m === "PUT" && x === oud) vragen++; return null; };
  await ronde(NU + 28 * DAG); assert.deepEqual([laatste(jong)!.vast, mee().aantal, mee().wacht], [true, 2, 8]);
  verstrijk(7); await langslotRonde({ ...svc, getSetting: () => "" }, NU + 35 * DAG); assert.deepEqual([mee().klaar, mee().aantal, vragen], [true, 10, 0]); s3.st.traag = () => null;
  // Een aanbieder die het wel meteen toestaat.
  s3.st.slotRuil = true; const nieuw = await bestand("nieuw", 0); db.exec("DELETE FROM losse_backups"); await ronde(NU); assert.deepEqual([mee().klaar, laatste(nieuw)!.vast], [true, true]);
});

test("wie met de sterkste sleutel alles wist, houdt genoeg over om je cloud terug te halen", async () => {
  s3.st.slotRuil = true; for (let i = 0; i < 6; i++) await bestand(`foto ${i}`, i * 10);
  // Een gewone back-up erbij, en iets wat na de maandback-up uit de prullenbak ging.
  zetLangslot(svc, 6); await ronde(); const [r] = rij(); await SLOT.put("db/snapshots/1-1-1.snap", Buffer.from("gewoon"));
  for (const [key, vs] of [...bucket()]) for (const v of [...vs]) {
    const u = SLOT.sign("DELETE", key, { versionId: v.id }, { "x-amz-bypass-governance-retention": "true" }); await fetch(u.url, { method: "DELETE", headers: u.headers });
  }
  assert.ok(!bucket().get("db/snapshots/1-1-1.snap")?.length, "een gewoon slot kan de eigenaar openen"); assert.equal(bucket().get(`db/los/${r.bestand}.snap`)!.length, 1);
  assert.equal(openJson<{ cluster: string }>(keys.manifest, (await SLOT.getBuffer("manifest.enc"))!, "manifest").cluster, "proef");
  const naar = path.join(tmp, "terug.sqlite"), t = await restoreFromStore(SLOT, keys.db, naar); assert.equal(t?.seq, Number(r.bestand.split("-")[0]));
  const terug = new Database(naar, { readonly: true }); try { const p = await verifyRestoredBlobs(terug, SLOT, keys.blobs); assert.deepEqual([p.total, p.checked, p.missing, p.damaged], [6, 6, 0, 0]); } finally { terug.close(); }
  const w = await totWaar([SLOT.config]); assert.ok(w.tot && w.tot >= NU - 2000, "ook Beheer ziet dat er een back-up is om mee verder te gaan");
});

test("een klok die voorloopt, een sleutel die het niet mag en uitzetten", async () => {
  const oud = await bestand("oud", 40), klok = SLOT.klok; SLOT.klok = async () => NU - 200 * DAG; zetLangslot(svc, 3); await ronde();
  assert.deepEqual([rij()[0].plekken[k].stand, rij()[0].plekken[k].fout], ["wacht", "stil"]); assert.ok(![...bucket().values()].some((v) => v.at(-1)!.vast), "dan gaat er niets op slot"); SLOT.klok = klok;
  zetLangslot(svc, 0); await ronde(NU + DAG); assert.deepEqual([rij().length, langslot(svc)], [0, 0], "uitgezet voordat er iets stond");
  for (let i = 0; i < 25; i++) await bestand(`meer ${i}`, 50);
  s3.st.mag = (_: string, actie: string) => actie !== "s3:PutObjectRetention"; zetLangslot(svc, 3); await ronde(); assert.deepEqual([rij()[0].plekken[k].stand, mee().mag, mee().klaar], ["klaar", false, undefined]); assert.equal(laatste(oud)!.vast, false);
  s3.st.mag = null; zetLangslot(svc, 0); await ronde(NU + 8 * DAG); assert.equal(rij().length, 1, "wat vaststaat blijft"); assert.equal(mee().klaar, true, "en houdt zijn bestanden"); await ronde(NU + 40 * DAG); assert.equal(rij().length, 1, "maar er komt niets bij");
});
