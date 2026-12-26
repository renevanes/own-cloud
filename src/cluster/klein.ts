/**
 * Inpakken vóór het versleutelen: versleutelde inhoud wordt niet meer kleiner, dus het moet in deze volgorde. Alleen als het echt scheelt
 * (tekst, mail, oude Office-bestanden); foto's, video's en pdf's blijven zoals ze zijn. Hoe groot het in de opslag werd staat in
 * opslag_klein, zodat verdelen.ts blijft controleren of een kopie compleet is.
 */
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { Writable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { promisify } from "node:util";
import zlib from "node:zlib";
import { openStil } from "../ingepakt.js";

const KLEINST = 8 * 1024, GROOTST = 512 * 1024 ** 2, PROEF = 128 * 1024, MINSTENS = 0.1;
const SHA = /(?:^|\/)([0-9a-f]{64})(?:\.[a-z0-9]+)?$/;
const gzip = promisify(zlib.gzip) as (b: Buffer, o: zlib.ZlibOptions) => Promise<Buffer>;

/** Een ingepakte kopie in `map`, of null als het niet genoeg scheelt. De kopie is al teruggelezen en vergeleken. Zelf weggooien. */
export async function ingepakt(abs: string, rel: string, size: number, map: string): Promise<{ file: string; size: number } | null> {
  const sha = SHA.exec(rel)?.[1]; if (!sha || size < KLEINST || size > GROOTST) return null;
  // Eerst een stukje uit het midden: van een foto weten we dan meteen dat het geen zin heeft.
  const b = Buffer.alloc(Math.min(size, PROEF)), fd = openStil(abs);
  try { fs.readSync(fd, b, 0, b.length, Math.floor((size - b.length) / 2)); } finally { fs.closeSync(fd); }
  if ((await gzip(b, { level: 1 })).length > b.length * (1 - MINSTENS)) return null;
  fs.mkdirSync(map, { recursive: true });
  const file = path.join(map, `${sha}.${crypto.randomBytes(4).toString("hex")}.part`);
  try {
    await pipeline(fs.createReadStream(abs), zlib.createGzip({ level: 6 }), fs.createWriteStream(file));
    const klein = fs.statSync(file).size, h = crypto.createHash("sha256");
    if (klein <= size * (1 - MINSTENS)) {
      await pipeline(fs.createReadStream(file), zlib.createGunzip(), new Writable({ write(c: Buffer, _e, cb) { h.update(c); cb(); } }));
      if (h.digest("hex") === sha) return { file, size: klein };
    }
  } catch { /* dan gewoon zoals het is */ }
  fs.rmSync(file, { force: true });
  return null;
}
