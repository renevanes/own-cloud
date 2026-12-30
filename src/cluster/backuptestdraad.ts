/**
 * Eén opslag testen in een eigen draad. De database terughalen, wijzigingen toepassen en tienduizenden bestanden ontsleutelen kost veel rekentijd.
 * In de hoofddraad stond je cloud daarbij telkens even stil, en bij een grote cloud lang genoeg om de reserve te laten overnemen.
 *
 * De hoofddraad blijft de baas: vóór elk bestand vraagt deze draad of hij door mag. Zo gaan mensen en ander zwaar werk voor (druk.ts).
 *
 * Bij bijna elk bestand wacht de draad vooral op de opslag. Vandaar `TEGELIJK`: 78.000 mails van 25 ms zijn één voor één ruim een half uur, en
 * met twaalf tegelijk een paar minuten.
 */
import { isMainThread, parentPort, Worker, workerData } from "node:worker_threads";
import os from "node:os";
import path from "node:path";
import Database from "better-sqlite3";
import { restoreFromStore } from "./backup.js";
import { Tussenstand } from "./backuptesttussenstand.js";
import { verifyRestoredBlobs, type BlobProof } from "./recovery.js";
import { makeStore, type StoreConfig } from "./stores.js";
import { heeftInhoud, telInhoud, type Inhoud } from "./testuitslag.js";
import { telBestanden } from "./verwijzingen.js";
import { adresVan, neemTelling, telBij, volg } from "./verkeermeter.js";

const MERK = "eigen-backuptest";
/** Zoveel bestanden tegelijk. Ze gaan in stukjes door het geheugen, dus ook twaalf grote tegelijk passen op een kleine server. */
export const TEGELIJK = 12;
/** Korter wachten op de hoofddraad is gewoon; pas daarboven telt het als wachten op ander werk. */
const WACHT_MS = 250;

/** `tussenstand`: het bestand waarin staat wat al is nagekeken. */
export interface Werk { store: StoreConfig; db: Uint8Array; blobs: Uint8Array; map: string; verwacht: number; tussenstand: string }
/** Waar de tijd in ging zitten, in ms. `gewacht` hoort bij `bestanden`; `eerder` is van vóór een herstart. */
export interface Duur { database: number; bestanden: number; gewacht: number; eerder: number }
export interface Gelezen { duur: Duur; /** Zoveel bestanden waren al vóór een herstart nagekeken. */ eerder: number; seq: number; lastTs: number | null; blobs: BlobProof; inhoud: Inhoud; /** Er kwam niets terug van iemand. */ leeg: boolean }
/** Zoveel bestanden zijn nagekeken, en zoveel zijn het er. `eerder`: hoeveel daarvan al vóór een herstart; pas bekend als hij op gang is. */
export interface Voortgang { gedaan: number; van: number; eerder?: number }
/** `verkeer`: wat deze draad ophaalde sinds het vorige bericht. De hoofddraad telt het bij de rest (verkeermeter.ts). */
type Bericht = { vraag: true } | { voortgang: Voortgang } | { verkeer: ReturnType<typeof neemTelling> } | { klaar: Gelezen } | { fout: string };

/** `ruimte`: vóór elk bestand. Gooit die een fout, dan stopt de draad meteen. `ver`: hoe ver hij is, hooguit eens per seconde. */
export function testApart(werk: Werk, ruimte: () => Promise<void>, ver?: (v: Voortgang) => void): Promise<Gelezen> {
  return new Promise((goed, mis) => {
    const w = new Worker(new URL(import.meta.url), { workerData: { merk: MERK, werk }, resourceLimits: { maxOldGenerationSizeMb: 512 } });
    let uitslag: (() => void) | null = null, gewacht = 0, geteldTot = 0;
    const door = (sinds: number) => {
      const nu = Date.now();
      if (nu - sinds > WACHT_MS) { gewacht += nu - Math.max(sinds, geteldTot); geteldTot = nu; } // twaalf die samen wachten tellen één keer
      w.postMessage("door");
    };
    w.on("message", (b: Bericht) => {
      if ("vraag" in b) { const sinds = Date.now(); return void ruimte().then(() => door(sinds), (e: Error) => { if (!uitslag) void w.terminate(); uitslag ??= () => mis(e); }); }
      if ("voortgang" in b) return ver?.(b.voortgang);
      if ("verkeer" in b) return b.verkeer.forEach((v) => telBij(...v));
      uitslag = "klaar" in b ? () => goed({ ...b.klaar, duur: { ...b.klaar.duur, gewacht } }) : () => mis(new Error(b.fout));
    });
    w.once("error", (e) => { uitslag ??= () => mis(e); });
    // Pas klaar als de draad echt weg is: dan heeft hij ook de bestanden niet meer open.
    w.once("exit", () => (uitslag ?? (() => mis(new Error("de test stopte zonder uitslag"))))());
  });
}

async function lees(w: Werk): Promise<Gelezen> {
  // Op Linux geldt dit alleen voor deze draad: de cloud zelf gaat voor, ook op een server met één kern.
  if (process.platform === "linux") try { os.setPriority(10); } catch { /* mag hier niet: dan op gewone voorrang */ }
  const wachten: (() => void)[] = [], door = () => new Promise<void>((r) => { wachten.push(r); parentPort!.postMessage({ vraag: true } satisfies Bericht); });
  parentPort!.on("message", () => wachten.shift()?.());
  const st = makeStore(w.store), file = path.join(w.map, "drill.sqlite"), begin = Date.now();
  const r = await restoreFromStore(st, Buffer.from(w.db), file);
  if (!r) throw new Error("geen bruikbare snapshot");
  if (r.seq < w.verwacht) throw new Error(`hersteld tot seq ${r.seq}, verwacht minstens ${w.verwacht}`);
  const db = new Database(file, { readonly: true });
  try {
    const stand = new Tussenstand(w.tussenstand), database = Date.now() - begin, van = telBestanden(db);
    let begonnen = 0, gemeld = 0;
    // Er zijn er `TEGELIJK` onderweg; alles daarvoor is klaar.
    const meld = () => { gemeld = Date.now(); parentPort!.postMessage({ verkeer: neemTelling() } satisfies Bericht); parentPort!.postMessage({ voortgang: { gedaan: stand.overgeslagen + Math.max(0, begonnen - TEGELIJK), van, ...(begonnen > TEGELIJK ? { eerder: stand.overgeslagen } : {}) } } satisfies Bericht); };
    const volgende = () => { begonnen++; if (Date.now() - gemeld >= 1000) meld(); return door(); };
    const blobs = await verifyRestoredBlobs(db, st, Buffer.from(w.blobs), undefined, TEGELIJK, volgende, stand);
    return { seq: r.seq, lastTs: r.lastTs, inhoud: telInhoud(db, true), leeg: !blobs.total && !heeftInhoud(db), blobs, eerder: stand.overgeslagen, duur: { database, bestanden: Date.now() - begin - database, gewacht: 0, eerder: stand.eerderMs } };
  } finally { db.close(); }
}

if (!isMainThread && (workerData as { merk?: string } | null)?.merk === MERK) {
  const { werk } = workerData as { werk: Werk };
  volg([adresVan(werk.store)]);
  void lees(werk).then((klaar): Bericht => ({ klaar }), (e): Bericht => ({ fout: (e as Error).message }))
    .then((b) => { parentPort!.postMessage({ verkeer: neemTelling() } satisfies Bericht); parentPort!.postMessage(b); parentPort!.close(); });
}
