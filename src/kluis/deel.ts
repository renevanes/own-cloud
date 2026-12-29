/**
 * Eén versleuteld deel van een bestand, op schijf onder zijn eigen SHA-256, net als Bestanden: zo gaan de back-up en het kopiëren naar andere servers
 * vanzelf goed. Voor de Kluis (routes.ts) en voor een geheim met een link (src/geheimlink). `item` zegt bij welk van de twee het hoort.
 */
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { blobWritten, ensureLocal, relData } from "../blobs.js";
import { config, paths } from "../config.js";
import { db } from "../db.js";
import { getUser, removeUnreferencedFiles } from "../users.js";
import { fsyncFile, reserveSpace } from "../work.js";

/** 2 MB plus het echtheidskenmerk van 16 bytes (DEEL in web/kluis/geheim.js en web/shared/geheimlink.js). */
export const MAX_PART = 2 * 1024 ** 2 + 16, MAX_PARTS = 500;
const fail = (statusCode: number, message: string) => Object.assign(new Error(message), { statusCode });
const sha = (s: Buffer) => crypto.createHash("sha256").update(s).digest("hex");

/** `klaar`: alles is er, dan verandert er niets meer. `bij` hoort bij het wegschrijven, met hoeveel delen er nu zijn. */
export function zetDeel({ item, user, n, delen, klaar }: { item: string; user: number; n: number; delen: number; klaar: boolean }, data: unknown, bij: (aantal: number) => void) {
  if (!Buffer.isBuffer(data) || data.length < 16) throw fail(400, "Dit deel is leeg of beschadigd");
  if (n >= delen) throw fail(400, "Dit deel hoort niet bij het bestand");
  const sha256 = sha(data), there = db.prepare("SELECT sha256, path FROM kluis_delen WHERE item_id = ? AND n = ?").get(item, n) as { sha256: string; path: string } | undefined;
  if (there?.sha256 === sha256) return;
  if (klaar) throw fail(409, "Dit bestand is al klaar");
  const dest = path.join(paths.files, sha256.slice(0, 2), sha256), rel = relData(dest), release = reserveSpace(user, data.length);
  try {
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    // Deze naam wordt na een stroomstoring vanzelf opgeruimd (cleanUploads van Bestanden).
    const tmp = path.join(config.dataDir, "tmp", `bestand-kluis-${crypto.randomBytes(8).toString("hex")}`);
    fs.mkdirSync(path.dirname(tmp), { recursive: true });
    fs.writeFileSync(tmp, data); fs.renameSync(tmp, dest); fsyncFile(dest);
    if (getUser(user)?.status !== "active") throw fail(401, "Dit account is niet meer actief");
    db.transaction(() => {
      blobWritten(rel);
      db.prepare("INSERT INTO kluis_delen (item_id, n, user_id, path, size, sha256) VALUES (?,?,?,?,?,?) ON CONFLICT(item_id, n) DO UPDATE SET path = excluded.path, size = excluded.size, sha256 = excluded.sha256")
        .run(item, n, user, rel, data.length, sha256);
      bij(db.prepare("SELECT COUNT(*) FROM kluis_delen WHERE item_id = ?").pluck().get(item) as number);
    })();
  } finally { release(); }
  if (there) removeUnreferencedFiles([there.path]);
}

/** Waar dit deel op deze server staat, of null als het er nu niet is. */
export async function deelPad(item: string, n: number): Promise<string | null> {
  const part = db.prepare("SELECT path FROM kluis_delen WHERE item_id = ? AND n = ?").get(item, n) as { path: string } | undefined;
  return part ? ensureLocal(part.path) : null;
}

/** Binnen een transactie. Geeft de bestanden terug: haal ze daarna weg met removeUnreferencedFiles. */
export function wisDelen(item: string): string[] {
  const gone: string[] = [];
  for (const p of db.prepare("SELECT n, path FROM kluis_delen WHERE item_id = ?").all(item) as { n: number; path: string }[]) {
    gone.push(p.path); db.prepare("DELETE FROM kluis_delen WHERE item_id = ? AND n = ?").run(item, p.n);
  }
  return gone;
}
