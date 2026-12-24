/**
 * Bestanden die ingepakt (gzip) op de schijf staan, als `<naam>.gz` naast waar ze anders stonden. De rest van de cloud kent alleen de
 * gewone naam: in de database, tussen de servers en in de opslag verandert er niets. Wie een bestand nodig heeft, krijgt het uitgepakt.
 * Alleen paden, geen database: ook het cluster gebruikt dit. Wat er wordt ingepakt en wanneer staat in opslag/inpakken.ts.
 */
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { Writable, type Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { promisify } from "node:util";
import zlib from "node:zlib";

const GZ = ".gz";
/** Lezen zonder dat het bestand als "net gebruikt" telt. Mag dat niet op deze schijf, dan gewoon. */
export function openStil(file: string): number {
  try { return fs.openSync(file, fs.constants.O_RDONLY | (fs.constants.O_NOATIME ?? 0)); } catch (e) { if ((e as NodeJS.ErrnoException).code !== "EPERM") throw e; return fs.openSync(file, "r"); }
}
export function opSchijfZetten(file: string) { const fd = fs.openSync(file, "r"); try { fs.fsyncSync(fd); } finally { fs.closeSync(fd); } }

/** Staat dit bestand hier, gewoon of ingepakt? */
export const staatHier = (abs: string) => fs.existsSync(abs) || fs.existsSync(abs + GZ);
/** Wat er op de schijf staat: het echte bestand, en hoe groot de inhoud uitgepakt is. */
export function kijkHier(abs: string): { file: string; st: fs.Stats; size: number } | null {
  const st = fs.statSync(abs, { throwIfNoEntry: false });
  if (st) return { file: abs, st, size: st.size };
  const gz = fs.statSync(abs + GZ, { throwIfNoEntry: false });
  if (!gz || gz.size < 18) return null;
  // De laatste vier bytes van gzip zijn de oorspronkelijke grootte.
  const fd = openStil(abs + GZ), b = Buffer.alloc(4);
  try { fs.readSync(fd, b, 0, 4, gz.size - 4); } finally { fs.closeSync(fd); }
  return { file: abs + GZ, st: gz, size: b.readUInt32LE(0) };
}
export function wisHier(abs: string) { fs.rmSync(abs, { force: true }); fs.rmSync(abs + GZ, { force: true }); }

/** Wat er nu wordt ingepakt. Opent iemand juist dat bestand, dan blijft het gewoon staan. */
let bezigMet: { abs: string; geopend: boolean } | null = null;
export function geopend(abs: string) { if (bezigMet?.abs === abs) bezigMet.geopend = true; }

const uitpakkend = new Map<string, Promise<boolean>>();
/** Zorgt dat het gewone bestand er staat. False: het is er niet, of het is beschadigd. */
export async function pakUit(abs: string): Promise<boolean> {
  geopend(abs);
  if (fs.existsSync(abs)) return true;
  const loopt = uitpakkend.get(abs); if (loopt) return loopt;
  if (!fs.existsSync(abs + GZ)) return false;
  const p = (async () => {
    const tmp = `${abs}.${crypto.randomBytes(4).toString("hex")}.part`;
    try {
      const st = fs.statSync(abs + GZ);
      await pipeline(fs.createReadStream(abs + GZ), zlib.createGunzip(), fs.createWriteStream(tmp));
      fs.utimesSync(tmp, Date.now() / 1000, st.mtimeMs / 1000); opSchijfZetten(tmp);
      fs.renameSync(tmp, abs); opSchijfZetten(path.dirname(abs));
      fs.rmSync(abs + GZ, { force: true });
      return true;
    } catch (e) {
      fs.rmSync(tmp, { force: true });
      if (fs.existsSync(abs)) return true;
      console.error("uitpakken:", (e as Error).message);
      return false;
    }
  })().finally(() => uitpakkend.delete(abs));
  uitpakkend.set(abs, p);
  return p;
}

const gunzip = promisify(zlib.gunzip) as (b: Buffer) => Promise<Buffer>;
/** De inhoud, zonder hem op de schijf uit te pakken. Null: staat hier niet, of is beschadigd. */
export async function leesHier(abs: string): Promise<Buffer | null> {
  try { return fs.readFileSync(abs); } catch { /* ingepakt, of er niet */ }
  try { return await gunzip(await fs.promises.readFile(abs + GZ)); } catch { return null; }
}

const hash = async (bron: Readable, ...door: NodeJS.ReadWriteStream[]) => {
  const h = crypto.createHash("sha256"); let n = 0;
  await pipeline([bron, ...door, new Writable({ write(c: Buffer, _e, cb) { h.update(c); n += c.length; cb(); } })]);
  return { sha: h.digest("hex"), n };
};
const stil = (file: string) => fs.createReadStream(file, { fd: openStil(file) });
/** Zoveel moet het minstens schelen; anders is uitpakken bij het openen de moeite niet waard. */
const MINSTENS = 0.1;

/**
 * Pakt één bestand in. Het origineel gaat pas weg als het ingepakte bestand op de schijf staat, weer is uitgepakt en precies de inhoud
 * geeft die bij de naam hoort (`sha`). `mag` wordt vlak ervoor nog eens gevraagd. Geeft hoeveel bytes het scheelt; 0: niet ingepakt.
 */
export async function pakIn(abs: string, sha: string, mag: () => boolean): Promise<number> {
  const deze = (bezigMet = { abs, geopend: false }), tmp = `${abs}${GZ}.part`;
  try {
    const st = fs.statSync(abs);
    await pipeline(stil(abs), zlib.createGzip({ level: 6 }), fs.createWriteStream(tmp));
    const klein = fs.statSync(tmp), scheelt = (st.blocks - klein.blocks) * 512;
    if (scheelt <= 0 || klein.size > st.size * (1 - MINSTENS)) return 0;
    const terug = await hash(fs.createReadStream(tmp), zlib.createGunzip());
    if (terug.sha !== sha || terug.n !== st.size) return 0;
    fs.utimesSync(tmp, st.atimeMs / 1000, st.mtimeMs / 1000); opSchijfZetten(tmp);
    // Vanaf hier zonder pauze: niemand kan er nog tussen komen.
    if (deze.geopend || !mag() || !fs.existsSync(abs)) return 0;
    fs.renameSync(tmp, abs + GZ); opSchijfZetten(path.dirname(abs));
    fs.rmSync(abs);
    return scheelt;
  } finally { fs.rmSync(tmp, { force: true }); bezigMet = null; }
}

/** Zijn twee gewone bestanden precies gelijk, en is de inhoud wat de naam zegt? */
export async function zelfde(a: string, b: string, sha: string): Promise<boolean> {
  if ((await hash(stil(a))).sha !== sha) return false;
  return (await hash(stil(b))).sha === sha;
}
/** Laat `b` naar dezelfde plek op de schijf wijzen als `a`. Er is op elk moment een `b`. */
export function koppel(a: string, b: string) {
  const tmp = `${b}.koppel.part`, x = fs.statSync(a), y = fs.statSync(b);
  fs.rmSync(tmp, { force: true }); fs.linkSync(a, tmp);
  fs.utimesSync(a, Math.max(x.atimeMs, y.atimeMs) / 1000, Math.max(x.mtimeMs, y.mtimeMs) / 1000);
  fs.renameSync(tmp, b);
}
