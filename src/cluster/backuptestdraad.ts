/**
 * Eén opslag testen in een eigen draad. De database terughalen, wijzigingen toepassen en tienduizenden bestanden ontsleutelen kost veel rekentijd.
 * In de hoofddraad stond je cloud daarbij telkens even stil, en bij een grote cloud lang genoeg om de reserve te laten overnemen.
 *
 * De hoofddraad blijft de baas: vóór elk bestand vraagt deze draad of hij door mag. Zo gaan mensen en ander zwaar werk voor (druk.ts).
 */
import { isMainThread, parentPort, Worker, workerData } from "node:worker_threads";
import path from "node:path";
import Database from "better-sqlite3";
import { restoreFromStore } from "./backup.js";
import { verifyRestoredBlobs, type BlobProof } from "./recovery.js";
import { makeStore, type StoreConfig } from "./stores.js";

const MERK = "eigen-backuptest";
export interface Werk { store: StoreConfig; db: Uint8Array; blobs: Uint8Array; map: string; verwacht: number; tegelijk: number }
export interface Gelezen { seq: number; lastTs: number | null; blobs: BlobProof; aantal: { messages: number; events: number; photos: number; files: number } }
type Bericht = { vraag: true } | { klaar: Gelezen } | { fout: string };

/** `ruimte`: vóór elk bestand. Gooit die een fout, dan stopt de draad meteen. */
export function testApart(werk: Werk, ruimte: () => Promise<void>): Promise<Gelezen> {
  return new Promise((goed, mis) => {
    const w = new Worker(new URL(import.meta.url), { workerData: { merk: MERK, werk }, resourceLimits: { maxOldGenerationSizeMb: 512 } });
    let uitslag: (() => void) | null = null;
    w.on("message", (b: Bericht) => {
      if ("vraag" in b) return void ruimte().then(() => w.postMessage("door"), (e: Error) => { uitslag = () => mis(e); void w.terminate(); });
      uitslag = "klaar" in b ? () => goed(b.klaar) : () => mis(new Error(b.fout));
    });
    w.once("error", (e) => { uitslag ??= () => mis(e); });
    // Pas klaar als de draad echt weg is: dan heeft hij ook de bestanden niet meer open.
    w.once("exit", () => (uitslag ?? (() => mis(new Error("de test stopte zonder uitslag"))))());
  });
}

async function lees(w: Werk): Promise<Gelezen> {
  const wachten: (() => void)[] = [], door = () => new Promise<void>((r) => { wachten.push(r); parentPort!.postMessage({ vraag: true } satisfies Bericht); });
  parentPort!.on("message", () => wachten.shift()?.());
  const st = makeStore(w.store), file = path.join(w.map, "drill.sqlite");
  const r = await restoreFromStore(st, Buffer.from(w.db), file);
  if (!r) throw new Error("geen bruikbare snapshot");
  if (r.seq < w.verwacht) throw new Error(`hersteld tot seq ${r.seq}, verwacht minstens ${w.verwacht}`);
  const db = new Database(file, { readonly: true });
  try {
    const tel = (t: string) => db.prepare(`SELECT COUNT(*) FROM ${t}`).pluck().get() as number;
    const aantal = { messages: tel("messages"), events: tel("events"), photos: tel("photos"), files: tel("files") };
    return { seq: r.seq, lastTs: r.lastTs, aantal, blobs: await verifyRestoredBlobs(db, st, Buffer.from(w.blobs), undefined, w.tegelijk, door) };
  } finally { db.close(); }
}

if (!isMainThread && (workerData as { merk?: string } | null)?.merk === MERK) {
  void lees((workerData as { werk: Werk }).werk).then((klaar): Bericht => ({ klaar }), (e): Bericht => ({ fout: (e as Error).message }))
    .then((b) => { parentPort!.postMessage(b); parentPort!.close(); });
}
