import type Database from "better-sqlite3";
import fs from "node:fs";
import path from "node:path";
import { GeenAntwoord, haalEnVergelijk, raarPad } from "./bestandproef.js";
import { InArchief, type ObjectStore } from "./stores.js";
import type { Tussenstand } from "./backuptesttussenstand.js";
import { alleVerwijzingen, type Verwijzing } from "./verwijzingen.js";

/** Een bestand dat niet goed terugkwam. `stil`: de opslag gaf er geen antwoord op, dus over het bestand zelf weten we niets. */
export interface Gemist { p: string; uit: "weg" | "stuk" | "stil"; /** De laatste foutmelding, zonder de naam van het bestand. */ fout?: string }
export interface BlobProof { total: number; checked: number; bytes: number; missing: number; damaged: number; /** Zoveel van `damaged` gaven alleen geen antwoord. */ stil?: number; /** Welke, hooguit twintig. */ mis?: Gemist[]; /** Staat in het archief van de aanbieder: het is er, maar nu niet te lezen. */ archief: number; failures: string[] }

/**
 * Eén haperende verbinding op tienduizenden bestanden is geen kapotte back-up. Wat na drie keer niet lukt gaat daarom achteraan, en komt na deze
 * wachttijden (ms) nog eens aan de beurt. Een bestand met verkeerde inhoud krijgt alleen de eerste.
 */
const LATER = process.env.CLUSTER_FAST === "1" ? [50, 200, 500] : [5000, 20_000, 60_000];

/** Doen er zoveel het niet, dan ligt het niet aan een haperende verbinding en heeft nog eens proberen geen zin. */
const VEEL = 500;

/** In gewone taal wat er misging, voor de uitslag. */
export function misZin({ missing, damaged, stil = 0 }: Pick<BlobProof, "missing" | "damaged" | "stil">): string {
  const stuk = damaged - stil;
  return [missing === 1 ? "1 bestand ontbreekt" : missing && `${missing} bestanden ontbreken`, stuk === 1 ? "1 bestand is beschadigd" : stuk && `${stuk} bestanden zijn beschadigd`,
    stil === 1 ? "op 1 bestand gaf de opslag geen antwoord" : stil && `op ${stil} bestanden gaf de opslag geen antwoord`].filter(Boolean).join(", ");
}

/**
 * Verify every reference from the restored database, including staging and queued outgoing mail. `into`: also keep the files there (a real restore).
 * `tegelijk`: hoeveel bestanden tegelijk. `tussendoor`: vóór elk bestand, om ruimte te geven aan ander werk; gooit die een fout, dan stopt het nakijken.
 * `stand`: wat vóór een herstart al goed was; dat telt mee en wordt niet nog eens opgehaald.
 */
export async function verifyRestoredBlobs(db: Database.Database, store: ObjectStore, key: Buffer, into?: string, tegelijk = 1, tussendoor?: () => Promise<void>, stand?: Tussenstand): Promise<BlobProof> {
  const proof: BlobProof = { total: 0, checked: 0, bytes: 0, missing: 0, damaged: 0, archief: 0, failures: [] };
  const seen = new Set<string>();
  const rows = alleVerwijzingen(db);
  let later: Verwijzing[] = [];
  const mis = (p: string, uit: Gemist["uit"], zin: string, e?: Error) => {
    if (uit === "weg") proof.missing++; else proof.damaged++;
    if (uit === "stil") proof.stil = (proof.stil ?? 0) + 1;
    if (proof.failures.length < 20) { proof.failures.push(zin); (proof.mis ??= []).push({ p, uit, ...(e ? { fout: e.message.replaceAll(p, "…").slice(0, 150) } : {}) }); }
    if (into && !raarPad(p)) try { fs.rmSync(path.join(into, p), { force: true }); } catch { /* geen half bestand laten staan */ }
  };
  /** `ronde`: 0 = de eerste keer, daarna de hoeveelste keer achteraan. */
  const een = async (r: Verwijzing, ronde = 0, poging = 1): Promise<void> => {
    if (raarPad(r.p)) return mis(r.p, "stuk", "Ongeldig bestandspad");
    try {
      const bytes = await haalEnVergelijk(store, key, r, into);
      if (bytes === null) return mis(r.p, "weg", `Ontbreekt: ${r.p}`);
      proof.checked++; proof.bytes += bytes; stand?.goed(r.p, bytes);
    } catch (e) {
      if (e instanceof InArchief) { proof.archief++; return; }
      if (poging < 3) { await new Promise((k) => setTimeout(k, 500 * poging)); return een(r, ronde, poging + 1); }
      const stil = e instanceof GeenAntwoord;
      if (ronde < (stil ? LATER.length : 1) && later.length < VEEL) { later.push(r); return; }
      mis(r.p, stil ? "stil" : "stuk", `${stil ? "Geen antwoord" : "Beschadigd"}: ${r.p}`, e as Error);
    }
  };
  try {
    await Promise.all(Array.from({ length: tegelijk }, async () => {
      for (;;) {
        await tussendoor?.();
        let n = rows.next();
        for (; !n.done; n = rows.next()) {
          if (seen.has(n.value.p)) continue;
          const had = stand?.had(n.value.p); if (had === undefined) break;
          seen.add(n.value.p); proof.total++; proof.checked++; proof.bytes += had;
        }
        if (n.done) return;
        seen.add(n.value.p); proof.total++;
        await een(n.value);
      }
    }));
    for (let ronde = 1; later.length; ronde++) {
      const nu = later; later = [];
      await new Promise((k) => setTimeout(k, LATER[ronde - 1]));
      await Promise.all(Array.from({ length: Math.min(tegelijk, nu.length) }, async () => { for (let r; (r = nu.pop());) { await tussendoor?.(); await een(r, ronde); } }));
    }
  } finally { rows.return?.(); stand?.schrijf(); } // halverwege gestopt: anders is de database niet te sluiten
  return proof;
}
