import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import zlib from "node:zlib";
import { pipeline } from "node:stream/promises";
import { promisify } from "node:util";
import Database from "better-sqlite3";
import { DecryptStream, EncryptStream, decryptBuffer, encryptBuffer } from "./crypto.js";
import { applyEntries, lastSeqTerm, type Entry } from "./changelog.js";
import { migrateUserSchema } from "../userSchema.js";
import { migrateFeatures } from "../migrations.js";
import { keurDatabase } from "./keuren.js";
import type { ObjectStore } from "./stores.js";
import { SchijfVol, eisRuimte } from "../schijfruimte.js";
import { inBeurten, kopieerDatabase, rustigWeg } from "../schijfbeurten.js";

const gzip = promisify(zlib.gzip);
const gunzip = promisify(zlib.gunzip);
export const pad = (n: number) => String(n).padStart(12, "0");

/**
 * Indeling in de object-opslag (alles versleuteld met sleutels afgeleid van de hoofdsleutel):
 *   db/snapshots/<seq>-<term>-<ts>.snap          volledige database
 *   db/lang, db/los                                 hetzelfde, in een andere soort opslag of tot een eigen datum (bewaarschema.ts, lossebackups.ts)
 *   db/segments/<start>-<end>-<tmin>-<tmax>.seg   wijzigingen (seq start..end)
 *   blobs/<pad>                                    bestanden (mail, bijlagen, foto's)
 *   manifest.enc                                   waar draait wat
 */

export interface SnapshotRef { key: string; seq: number; term: number; ts: number; size: number; /** De soort opslag, zoals de aanbieder hem noemt. */ klasse?: string }
export interface SegmentRef { key: string; start: number; end: number; termMin: number; termMax: number; size: number }

export async function uploadSegment(stores: ObjectStore[], dbKey: Buffer, entries: Entry[]): Promise<Map<string, Error | null>> {
  const start = entries[0].seq, end = entries[entries.length - 1].seq;
  const terms = entries.map((e) => e.term);
  const key = `db/segments/${pad(start)}-${pad(end)}-${Math.min(...terms)}-${Math.max(...terms)}.seg`;
  const body = await encryptBuffer(dbKey, await gzip(Buffer.from(JSON.stringify(entries))));
  const res = new Map<string, Error | null>();
  await Promise.all(stores.map((s) => s.put(key, body).then(() => res.set(s.name, null), (e: Error) => res.set(s.name, e))));
  return res;
}

/**
 * Snapshot via SQLite's online-backup naar een tijdelijk bestand, daarna gestreamd gecomprimeerd en versleuteld.
 * Geheugengebruik blijft klein, ook bij een database van vele gigabytes.
 */
export async function makeSnapshot(db: Database.Database, dbKey: Buffer, tmpDir = os.tmpdir()) {
  const base = path.join(tmpDir, `snap-${crypto.randomBytes(4).toString("hex")}`);
  try { return await snapshotIn(base, db, dbKey); } catch (e) { for (const s of [".sqlite", ".sqlite-journal", ".enc"]) fs.rmSync(base + s, { force: true }); throw e; }
}
async function snapshotIn(base: string, db: Database.Database, dbKey: Buffer) {
  await kopieerDatabase(db, base + ".sqlite");
  const copy = new Database(base + ".sqlite", { readonly: true });
  const { seq, term } = lastSeqTerm(copy);
  copy.close();
  const plainSize = fs.statSync(base + ".sqlite").size;
  await pipeline(fs.createReadStream(base + ".sqlite"), zlib.createGzip({ level: 6 }), new EncryptStream(dbKey), inBeurten(base + ".enc"), fs.createWriteStream(base + ".enc"));
  await rustigWeg(base + ".sqlite");
  const file = base + ".enc";
  return {
    key: `db/snapshots/${pad(seq)}-${term}-${Date.now()}.snap`, file, size: fs.statSync(file).size, seq, term, plainSize,
    open: () => fs.createReadStream(file),
    cleanup: () => rustigWeg(file),
  };
}

/**
 * Tijd voor een volledige back-up? Volgens het beleid, en eerder als er veel veranderde (een import): een server die zijn database
 * terughaalt, moet alles van daarna één voor één ophalen, en is zolang niet te gebruiken.
 */
export const snapshotNodig = (oudMs: number, wijzigingen: number, elkeUren: number) => oudMs > elkeUren * 3600e3 || (wijzigingen > 10_000 && oudMs > 3600e3);

const SNAP = /^db\/snapshots\/(\d+)-(\d+)-(\d+)\.snap$/, APART = /^db\/(?:lang|los)\/(\d+)-(\d+)-(\d+)\.snap$/, SEG = /^db\/segments\/(\d+)-(\d+)-(\d+)-(\d+)\.seg$/;
/** De nieuwste eerst. */
function snapshotsIn(lijst: { key: string; size: number; klasse?: string }[], naam = SNAP): SnapshotRef[] {
  return lijst.flatMap((o) => { const m = naam.exec(o.key); return m ? [{ key: o.key, seq: +m[1], term: +m[2], ts: +m[3], size: o.size, ...(o.klasse ? { klasse: o.klasse } : {}) }] : []; }).sort((a, b) => b.seq - a.seq || b.ts - a.ts);
}
/** Alleen de volledige back-ups. Van de losse wijzigingen zijn er in een back-up na een tijd honderdduizenden, en je krijgt er 1000 per vraag. */
export const listSnapshots = async (store: ObjectStore) => snapshotsIn(await store.list("db/snapshots/"));
/** Ook die van langer geleden en de losse, in elke soort opslag. */
export const listAlle = async (store: ObjectStore) => { const l = (await Promise.all(["db/snapshots/", "db/lang/", "db/los/"].map((map) => store.list(map)))).flat(); return [...snapshotsIn(l), ...snapshotsIn(l, APART)]; };

/** `vanaf` (uit `pad`): alleen wat bij die wijziging of later begint. Een back-up van jaren hoeft dan niet helemaal doorzocht te worden. */
export async function listChain(store: ObjectStore, vanaf?: string) {
  const lijst = vanaf === undefined ? await store.list("db/")
    : (await Promise.all(["db/snapshots/", "db/segments/"].map((map) => store.list(map, map + vanaf)))).flat();
  const segments: SegmentRef[] = [];
  for (const o of lijst) {
    const m = SEG.exec(o.key);
    if (m) segments.push({ key: o.key, start: +m[1], end: +m[2], termMin: +m[3], termMax: +m[4], size: o.size });
  }
  segments.sort((a, b) => a.start - b.start);
  return { snapshots: snapshotsIn(lijst), /** Van langer geleden en losse (niet bij `vanaf`). */ apart: snapshotsIn(lijst, APART), segments };
}
export type Keten = Awaited<ReturnType<typeof listChain>>;

/** Hoogste seq die een opslag zeker aaneengesloten heeft, uit een lijst die er al is (`listChain`). */
export function aaneenTot({ snapshots, segments }: Pick<Keten, "snapshots" | "segments">): number {
  for (const snap of snapshots) {
    if (segments.some((s) => s.end <= snap.seq && s.termMax > snap.term)) continue;
    let through = snap.seq;
    for (const s of segments) { if (s.start > through + 1) break; if (s.end > through) through = s.end; }
    return through; // een oudere back-up komt nooit verder: vanaf hier volgt hij dezelfde wijzigingen
  }
  return 0;
}
/** Hetzelfde, en vraagt de lijst zelf op (voor hervatten van uploads door een nieuwe leider). */
export const storedUpTo = async (store: ObjectStore) => aaneenTot(await listChain(store));

/** Nooit `Math.max(...lijst)`: boven ongeveer 125.000 delen past die lijst niet in één aanroep, en dat haalt een back-up. */
const hoogste = (lijst: number[]) => lijst.reduce((a, b) => Math.max(a, b), 0);

export function ketenStand(keten: Pick<Keten, "snapshots" | "segments">) {
  const { snapshots, segments } = keten, recoverable = aaneenTot(keten);
  const advertised = Math.max(hoogste(snapshots.map((s) => s.seq)), hoogste(segments.map((s) => s.end)));
  return { recoverable, advertised, gap: advertised > recoverable, lastSnapshotAt: hoogste(snapshots.map((s) => s.ts)), snapshots: snapshots.length, segments: segments.length };
}
export const chainHealth = async (store: ObjectStore) => ketenStand(await listChain(store));

/**
 * De wijzigingen die na `seq` aansluiten. Na een gat valt er niets meer toe te passen, en in een uitgedunde back-up (uitdunnen.ts) is dat gat maanden groot.
 * `tot`: een volledige back-up van ruim na het gekozen moment. Alles wat daarna kwam is te nieuw, en dat kunnen er honderdduizenden zijn.
 */
function aansluitend(segments: SegmentRef[], seq: number, tot = Infinity) {
  const uit: SegmentRef[] = []; let t = seq;
  for (const s of segments) { if (s.start > t + 1 || s.start > tot) break; if (s.end > seq) { uit.push(s); t = Math.max(t, s.end); } }
  return uit;
}

export async function readSegment(store: ObjectStore, dbKey: Buffer, ref: SegmentRef): Promise<Entry[]> {
  const buf = await store.getBuffer(ref.key);
  if (!buf || buf.length > 64 * 1024 ** 2) throw new Error(`Segment ${ref.key} ontbreekt of is te groot`);
  const entries = JSON.parse((await gunzip(await decryptBuffer(dbKey, buf), { maxOutputLength: 128 * 1024 ** 2 })).toString("utf8")) as Entry[];
  if (!Array.isArray(entries) || !entries.length || entries.some((e, i) => !Number.isSafeInteger(e.seq) || e.seq !== ref.start + i || !Number.isSafeInteger(e.term) || e.term < 0 || !Number.isSafeInteger(e.ts)) || entries.at(-1)!.seq !== ref.end ||
      Math.min(...entries.map((e) => e.term)) !== ref.termMin || Math.max(...entries.map((e) => e.term)) !== ref.termMax) throw new Error(`Ongeldig segment: ${ref.key}`);
  return entries;
}

export interface RestoreResult { seq: number; term: number; snapshot: string; snapshotSeq: number; applied: number; lastTs: number | null; /** Opslag die geen antwoord gaf; die kan nieuwer zijn. */ errors?: string[] }

/**
 * Herstelt de database uit één opslag naar `dest`.
 * Kiest de nieuwste geldige snapshot (≤ until) en past daarna de geldige wijzigingen toe.
 *
 * Geldigheid volgt de Raft-regel: een entry (seq s, term t) is ongeldig als er een entry met een hogere term
 * bestaat op een seq ≤ s. Zo worden niet-gerepliceerde schrijfacties van een afgezette leider genegeerd.
 */
export async function restoreFromStore(store: ObjectStore, dbKey: Buffer, dest: string, opts: { until?: number } = {}): Promise<RestoreResult | null> {
  const until = opts.until ?? Infinity;
  const { snapshots, apart, segments } = await listChain(store);
  // Staat dezelfde ook apart, dan eerst die uit de gewone map: die is altijd meteen te lezen.
  const candidates = [...snapshots, ...apart].filter((s) => s.ts <= until).sort((a, b) => b.seq - a.seq || b.ts - a.ts);
  if (!candidates.length) return null;
  // De tijd in de naam is van na het inpakken, vandaar een dag erbij.
  const later = [...snapshots].reverse().find((s) => s.ts > until + 864e5 && !segments.some((x) => x.end <= s.seq && x.termMax > s.term))?.seq;

  // Na een import zijn het honderdduizenden wijzigingen met hele mails erin; samen passen die niet in het geheugen van een kleine
  // server. De inhoud gaat daarom naar de schijf, en in het geheugen blijft per wijziging alleen het volgnummer, de term en de tijd.
  type Kort = Pick<Entry, "seq" | "term" | "ts">;
  fs.mkdirSync(path.dirname(path.resolve(dest)), { recursive: true });
  const map = fs.mkdtempSync(path.join(path.dirname(path.resolve(dest)), "delen-"));
  const loaded = new Map<string, { kort: Kort[]; file: string }>();
  const load = async (seg: SegmentRef) => {
    let l = loaded.get(seg.key);
    if (!l) {
      eisRuimte(map);
      const entries = await readSegment(store, dbKey, seg);
      l = { kort: entries.map(({ seq, term, ts }) => ({ seq, term, ts })), file: path.join(map, `${loaded.size}-${crypto.randomBytes(4).toString("hex")}`) };
      await fs.promises.writeFile(l.file, JSON.stringify(entries));
      loaded.set(seg.key, l);
    }
    return l;
  };

  /** Een paar tegelijk: één voor één duurt dat bij duizenden delen minuten. */
  const loadAll = async (refs: SegmentRef[]) => {
    const rij = refs.filter((r) => !loaded.has(r.key));
    await Promise.all(Array.from({ length: Math.min(6, rij.length) }, async () => { for (let r = rij.shift(); r; r = rij.shift()) await load(r); }));
  };

  try {
  const errors: string[] = [];
  for (const snap of candidates) {
    try {
    // Prefix-maximum van termen tot en met snap.seq
    let baseMax = 0;
    const erna: Kort[] = [], delen = aansluitend(segments, snap.seq, later);
    for (const seg of segments) if (seg.end <= snap.seq) baseMax = Math.max(baseMax, seg.termMax);
    await loadAll(delen);
    for (const seg of delen) for (const e of (await load(seg)).kort) {
      if (e.seq <= snap.seq) baseMax = Math.max(baseMax, e.term);
      else erna.push(e);
    }
    if (baseMax > snap.term) continue; // snapshot bevat staat van een afgezette leider

    // Geldige keten na de snapshot
    erna.sort((a, b) => a.seq - b.seq || b.term - a.term);
    const valid: Kort[] = [];
    let prefixMax = Math.max(baseMax, snap.term);
    // eerst prefix-max per seq bepalen over álle entries (ook ongeldige), dan filteren
    const maxAt = new Map<number, number>();
    for (const e of erna) { prefixMax = Math.max(prefixMax, e.term); maxAt.set(e.seq, prefixMax); }
    let expect = snap.seq + 1;
    for (const e of erna) {
      if (e.seq < expect) continue; // duplicaat (bijv. overlappende segmenten)
      if (e.seq > expect) break; // gat
      if (e.term !== maxAt.get(e.seq)) continue; // verouderde entry; een andere met dezelfde seq volgt mogelijk
      if (e.ts > until) break;
      valid.push(e);
      expect++;
    }

    const snapStream = await store.get(snap.key);
    if (!snapStream) continue;
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    for (const suffix of ["", "-wal", "-shm"]) fs.rmSync(dest + suffix, { force: true });
    // Stopt ruim voordat de schijf echt vol is: anders valt ook om wat er verder op de server draait.
    await pipeline(snapStream, new DecryptStream(dbKey), zlib.createGunzip(), inBeurten(dest, () => eisRuimte(map)), fs.createWriteStream(dest));

    const db = new Database(dest);
    try {
      const actual = lastSeqTerm(db);
      if (actual.seq !== snap.seq || actual.term !== snap.term) throw new Error("Snapshotnaam en inhoud komen niet overeen");
      db.pragma("journal_mode = WAL");
      db.pragma("recursive_triggers = ON");
      // Snapshot van een oudere versie: eerst het schema bijwerken, anders gaan nieuwere wijzigingen
      // (kolom user_id, tabel users) verloren of mislukt het toepassen. Alleen DDL, zie userSchema.ts.
      migrateUserSchema(db);
      migrateFeatures(db);
      let seq = snap.seq;
      if (valid.length) {
        // Deel voor deel van de schijf. Delen kunnen elkaar overlappen: wat nog niet aansluit, wacht even.
        const termVan = new Map(valid.map((e) => [e.seq, e.term])), wacht = new Map<number, Entry>();
        let term = snap.term;
        for (const seg of delen) {
          if (seg.end <= seq || seg.start > valid.at(-1)!.seq) continue;
          for (const e of JSON.parse(await fs.promises.readFile((await load(seg)).file, "utf8")) as Entry[]) if (e.seq > seq && termVan.get(e.seq) === e.term && !wacht.has(e.seq)) wacht.set(e.seq, e);
          const rij: Entry[] = [];
          for (let e = wacht.get(seq + 1); e; e = wacht.get(e.seq + 1)) { rij.push(e); wacht.delete(e.seq); }
          if (!rij.length) continue;
          eisRuimte(map);
          const r = applyEntries(db, seq, term, rij);
          if (r < 0) throw new Error("Herstel: wijzigingen sluiten niet aan op snapshot");
          seq = r; term = rij.at(-1)!.term;
        }
        if (seq !== valid.at(-1)!.seq) throw new Error("Herstel: niet alle wijzigingen zijn toegepast");
      }
      db.prepare("UPDATE _repl_meta SET lease_until = 0, applying = 0 WHERE id = 1").run();
      db.prepare("DELETE FROM blob_queue").run();
      await keurDatabase(dest);
      // Wie dit bestand verplaatst, neemt de -wal niet mee: alles moet in het bestand zelf staan.
      if ((db.pragma("wal_checkpoint(TRUNCATE)") as { busy: number }[])[0].busy) throw new Error("Herstel: niet alle wijzigingen staan in het bestand");
      return { seq, term: lastSeqTerm(db).term, snapshot: snap.key, snapshotSeq: snap.seq, applied: valid.length, lastTs: valid.at(-1)?.ts ?? snap.ts };
    } finally {
      db.close();
    }
    } catch (e) {
      if (isVol(e)) throw e; // een oudere back-up past ook niet
      errors.push(`${snap.key}: ${(e as Error).message}`);
    }
  }
  if (errors.length) throw new Error(errors.slice(0, 3).join("; "));
  return null;
  } finally { fs.rmSync(map, { recursive: true, force: true }); }
}

const isVol = (e: unknown) => /^(ENOSPC|SQLITE_FULL)/.test((e as { code?: string }).code ?? "");

/** Probeert opslagplaatsen op volgorde (meest recente eerst) tot herstel lukt. */
export async function restoreFromAny(stores: ObjectStore[], dbKey: Buffer, dest: string, opts: { until?: number } = {}) {
  fs.mkdirSync(path.dirname(path.resolve(dest)), { recursive: true });
  const tmp = fs.mkdtempSync(path.join(path.dirname(path.resolve(dest)), "restore-"));
  let best: (RestoreResult & { store: string; file: string }) | null = null;
  const errors: string[] = [];
  let vol = false;
  try {
    // Eerst alleen de lijsten: de opslag die het verst kan komen gaat voor. Kan een andere niet verder komen dan wat we dan hebben, dan slaan we die over.
    const grens = await Promise.all(stores.map(async (store) => {
      try {
        const { snapshots, segments } = await listChain(store);
        return { store, term: hoogste([...snapshots.map((s) => s.term), ...segments.map((s) => s.termMax)]), seq: hoogste([...snapshots.map((s) => s.seq), ...segments.map((s) => s.end)]) };
      } catch { return { store, term: Infinity, seq: Infinity }; } // hieronder nog eens, en dan telt de fout
    }));
    grens.sort((a, b) => (b.term === a.term ? 0 : b.term - a.term) || (b.seq === a.seq ? 0 : b.seq - a.seq));
    for (const [i, { store, term, seq }] of grens.entries()) {
      if (best && (term < best.term || (term === best.term && seq <= best.seq))) continue;
      const file = path.join(tmp, `${i}.sqlite`);
      try {
        const r = await restoreFromStore(store, dbKey, file, opts);
        if (r && (!best || r.term > best.term || (r.term === best.term && (r.seq > best.seq || (r.seq === best.seq && (r.lastTs ?? 0) > (best.lastTs ?? 0)))))) best = { ...r, store: store.name, file };
      } catch (e) {
        errors.push(`${store.name}: ${(e as Error).message}`);
        vol ||= isVol(e);
        for (const suffix of ["", "-wal", "-shm"]) fs.rmSync(file + suffix, { force: true }); // de volgende heeft de ruimte nodig
      }
    }
    if (errors.length) console.warn("Herstel: " + errors.join("; "));
    // "Er is geen back-up" mag alleen als elke opslag dat zelf zei. Anders begint een nieuwe server leeg terwijl alles er nog staat.
    if (!best && vol) throw new SchijfVol();
    if (!best && errors.length) throw new Error(`Een back-up is nu niet te lezen. ${errors.join("; ")}`);
    if (!best) return null;
    for (const suffix of ["", "-wal", "-shm"]) fs.rmSync(dest + suffix, { force: true });
    fs.renameSync(best.file, dest);
    const { file: _file, ...result } = best;
    return errors.length ? { ...result, errors } : result;
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

/** Opruimen in replica-opslag: oude snapshots en segmenten. Voor een back-up is er uitdunnen.ts, en alleen als de eigenaar dat kiest. */
export async function prune(store: ObjectStore, retentionDays: number) {
  if (store.purpose !== "replica") return { deleted: 0 };
  const { snapshots, segments } = await listChain(store);
  const cutoff = Date.now() - retentionDays * 864e5;
  // Bewaar de nieuwste snapshot altijd, plus alle snapshots binnen de bewaartermijn.
  const keep = snapshots.filter((s, i) => i === 0 || s.ts >= cutoff);
  const drop = snapshots.filter((s) => !keep.includes(s));
  const oldestKept = Math.min(...keep.map((s) => s.seq));
  const dropSeg = segments.filter((s) => s.end <= oldestKept);
  for (const o of [...drop, ...dropSeg]) await store.delete(o.key);
  return { deleted: drop.length + dropSeg.length };
}
