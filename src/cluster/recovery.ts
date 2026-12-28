import type Database from "better-sqlite3";
import { haalEnVergelijk, raarPad } from "./bestandproef.js";
import { InArchief, type ObjectStore } from "./stores.js";
import type { Tussenstand } from "./backuptesttussenstand.js";
import { alleVerwijzingen, type Verwijzing } from "./verwijzingen.js";

export interface BlobProof { total: number; checked: number; bytes: number; missing: number; damaged: number; /** Staat in het archief van de aanbieder: het is er, maar nu niet te lezen. */ archief: number; failures: string[] }

/**
 * Verify every reference from the restored database, including staging and queued outgoing mail. `into`: also keep the files there (a real restore).
 * `tegelijk`: hoeveel bestanden tegelijk. `tussendoor`: vóór elk bestand, om ruimte te geven aan ander werk; gooit die een fout, dan stopt het nakijken.
 * `stand`: wat vóór een herstart al goed was; dat telt mee en wordt niet nog eens opgehaald.
 */
export async function verifyRestoredBlobs(db: Database.Database, store: ObjectStore, key: Buffer, into?: string, tegelijk = 1, tussendoor?: () => Promise<void>, stand?: Tussenstand): Promise<BlobProof> {
  const proof: BlobProof = { total: 0, checked: 0, bytes: 0, missing: 0, damaged: 0, archief: 0, failures: [] };
  const seen = new Set<string>();
  const rows = alleVerwijzingen(db);
  const een = async (r: Verwijzing, poging = 1): Promise<void> => {
    if (raarPad(r.p)) { proof.damaged++; if (proof.failures.length < 20) proof.failures.push("Ongeldig bestandspad"); return; }
    try {
      const bytes = await haalEnVergelijk(store, key, r, into);
      if (bytes === null) { proof.missing++; if (proof.failures.length < 20) proof.failures.push(`Ontbreekt: ${r.p}`); return; }
      proof.checked++; proof.bytes += bytes; stand?.goed(r.p, bytes);
    } catch (e) {
      if (e instanceof InArchief) { proof.archief++; return; }
      // Eén haperende verbinding op tienduizenden bestanden is geen kapotte back-up; wat echt beschadigd is, blijft dat.
      if (poging < 3) { await new Promise((k) => setTimeout(k, 500 * poging)); return een(r, poging + 1); }
      proof.damaged++; if (proof.failures.length < 20) proof.failures.push(`Beschadigd: ${r.p}`);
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
  } finally { rows.return?.(); stand?.schrijf(); } // halverwege gestopt: anders is de database niet te sluiten
  return proof;
}
