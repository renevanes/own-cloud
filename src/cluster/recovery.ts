import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { Writable } from "node:stream";
import { pipeline } from "node:stream/promises";
import type Database from "better-sqlite3";
import { DecryptStream } from "./crypto.js";
import { InArchief, type ObjectStore } from "./stores.js";
import type { Tussenstand } from "./backuptesttussenstand.js";

export interface BlobProof { total: number; checked: number; bytes: number; missing: number; damaged: number; /** Staat in het archief van de aanbieder: het is er, maar nu niet te lezen. */ archief: number; failures: string[] }

/** Elk bestand waar de database naar verwijst. */
const BESTANDEN = (db: Database.Database) => {
  const wacht = db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='mail_wacht'").get() ? "UNION ALL SELECT raw_path, size, NULL, 0 FROM mail_wacht" : ""; // staat niet in een oudere back-up
  return `SELECT raw_path AS p, size, NULL AS hash, 0 AS thumbnail FROM messages WHERE raw_path IS NOT NULL
    UNION ALL SELECT path, size, NULL, 0 FROM attachments
    UNION ALL SELECT path, size, sha256, 0 FROM photos
    UNION ALL SELECT thumb_path, NULL, NULL, 1 FROM photos WHERE thumb_path IS NOT NULL
    UNION ALL SELECT raw_path, NULL, NULL, 0 FROM mail_outbox
    ${wacht}
    UNION ALL SELECT path, size, sha256, 0 FROM files WHERE path IS NOT NULL
    UNION ALL SELECT path, size, sha256, 0 FROM kluis_delen
    UNION ALL SELECT path, size, sha256, 0 FROM appbackup_delen
    UNION ALL SELECT path, size, sha256, 0 FROM file_versions
    UNION ALL SELECT path, size, sha256, 0 FROM import_chunks`;
};
/** Zoveel bestanden kijkt `verifyRestoredBlobs` na. */
export const telBestanden = (db: Database.Database) => db.prepare(`SELECT COUNT(DISTINCT p) FROM (${BESTANDEN(db)})`).pluck().get() as number;

/**
 * Verify every reference from the restored database, including staging and queued outgoing mail. `into`: also keep the files there (a real restore).
 * `tegelijk`: hoeveel bestanden tegelijk. `tussendoor`: vóór elk bestand, om ruimte te geven aan ander werk; gooit die een fout, dan stopt het nakijken.
 * `stand`: wat vóór een herstart al goed was; dat telt mee en wordt niet nog eens opgehaald.
 */
export async function verifyRestoredBlobs(db: Database.Database, store: ObjectStore, key: Buffer, into?: string, tegelijk = 1, tussendoor?: () => Promise<void>, stand?: Tussenstand): Promise<BlobProof> {
  const proof: BlobProof = { total: 0, checked: 0, bytes: 0, missing: 0, damaged: 0, archief: 0, failures: [] };
  const seen = new Set<string>();
  const rows = db.prepare(BESTANDEN(db)).iterate() as IterableIterator<{ p: string; size: number | null; hash: string | null; thumbnail: number }>;
  const een = async (r: { p: string; size: number | null; hash: string | null; thumbnail: number }, poging = 1): Promise<void> => {
    if (!r.p || r.p.startsWith("/") || r.p.split(/[\\/]/).includes("..")) {
      proof.damaged++; if (proof.failures.length < 20) proof.failures.push("Ongeldig bestandspad"); return;
    }
    try {
      const stream = await store.get(`blobs/${r.p}`);
      if (!stream) { proof.missing++; if (proof.failures.length < 20) proof.failures.push(`Ontbreekt: ${r.p}`); return; }
      const hash = crypto.createHash("sha256"); let bytes = 0;
      const count = (chunk: Buffer) => { hash.update(chunk); bytes += chunk.length; };
      if (into) {
        const file = path.join(into, r.p);
        fs.mkdirSync(path.dirname(file), { recursive: true });
        await pipeline(stream, new DecryptStream(key), async function* (src) { for await (const c of src) { count(c as Buffer); yield c; } }, fs.createWriteStream(file));
      } else await pipeline(stream, new DecryptStream(key), new Writable({ write(chunk: Buffer, _enc, cb) { count(chunk); cb(); } }));
      const expected = r.hash ?? (!r.thumbnail ? /([0-9a-f]{64})(?:\.[a-z0-9]+)?$/.exec(r.p)?.[1] : null);
      if ((r.size !== null && bytes !== r.size) || (expected && hash.digest("hex") !== expected)) throw new Error("Inhoud of grootte klopt niet");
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
