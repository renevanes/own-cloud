/**
 * Wat er aan volledige back-ups en losse wijzigingen in een opslag staat, en tot waar dat aansluit. Alleen lijsten lezen en rekenen, zonder database en zonder
 * bestanden: Beheer op je telefoon gebruikt dit ook (../console/opruimen.ts). Maken en terugzetten staat in backup.ts.
 */
import type { ObjectStore } from "./stores.js";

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
export const hoogste = (lijst: number[]) => lijst.reduce((a, b) => Math.max(a, b), 0);

export function ketenStand(keten: Pick<Keten, "snapshots" | "segments">) {
  const { snapshots, segments } = keten, recoverable = aaneenTot(keten);
  const advertised = Math.max(hoogste(snapshots.map((s) => s.seq)), hoogste(segments.map((s) => s.end)));
  return { recoverable, advertised, gap: advertised > recoverable, lastSnapshotAt: hoogste(snapshots.map((s) => s.ts)), snapshots: snapshots.length, segments: segments.length };
}
export const chainHealth = async (store: ObjectStore) => ketenStand(await listChain(store));
