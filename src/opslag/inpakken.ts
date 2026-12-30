/**
 * Minder ruimte op de schijf van de server, zonder iets te verliezen:
 *
 *   inpakken   mail en tekstachtige bestanden die een week niet open waren (ingepakt.ts). Foto's, video's, pdf's en de kluis worden er
 *              niet kleiner van en blijven zoals ze zijn.
 *   koppelen   staat dezelfde inhoud op twee plekken (een bijlage of een foto die ook in Bestanden staat), dan maar één keer op de schijf.
 *
 * Elke server doet dit voor zijn eigen schijf, elk uur een stukje. Wat nog naar de opslag moet, blijft staan.
 */
import fs from "node:fs";
import path from "node:path";
import { config } from "../config.js";
import { db, getSetting } from "../db.js";
import { adem, zwaarRonde } from "../druk.js";
import { koppel, pakIn, zelfde } from "../ingepakt.js";
import { opties } from "./opties.js";
import { oudeDatabases, vergeet, wisResten } from "./schijf.js";
import { meetRonde } from "./stand.js";

const WEEK = 7 * 864e5, KLEINST = 8 * 1024, GROOTST = 2 * 1024 ** 3;
const TEKST = ["txt", "csv", "tsv", "log", "md", "json", "xml", "html", "htm", "svg", "ics", "vcf", "rtf", "eml", "mbox", "sql", "ps", "eps", "doc", "xls", "ppt", "msg", "bmp", "tif", "tiff", "wav", "psd"];
const EINDEN = TEKST.map((e) => `%.${e}`);
const SHA = /(?:^|\/)([0-9a-f]{64})(?:\.eml)?$/;
/** Hielp niet, of lukte niet: tot de volgende start niet weer proberen. */
const overslaan = new Set<string>();

const inWachtrij = () => {
  if (!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='blob_queue'").get()) return () => false;
  const q = db.prepare("SELECT 1 FROM blob_queue WHERE rel = ?"); return (rel: string) => !!q.get(rel);
};
const pad = (rel: string) => path.join(config.dataDir, rel);

/** Een lijst uit een grote tabel, in stukjes met ruimte ertussen: in één keer zette dit een server na de start seconden stil. */
async function langsNummers<T>(tabel: "attachments" | "files", sql: string, extra: unknown[] = [], per = 1000): Promise<T[]> {
  const uit: T[] = [], q = db.prepare(sql), tot = db.prepare(`SELECT COALESCE(MAX(id), 0) FROM ${tabel}`).pluck().get() as number;
  for (let van = 0; van < tot; van += per) { for (const r of q.all(van, van + per, ...extra) as T[]) uit.push(r); await adem(); }
  return uit;
}
async function inTePakken(): Promise<string[]> {
  const soort = (kolom: string) => TEKST.map(() => `${kolom} LIKE ?`).join(" OR "), uit = new Set<string>();
  // Uit de index: de tabel zelf lezen (met alle teksten) zette een server met veel mail tien minuten na de start drie minuten stil.
  const mail = db.prepare(`SELECT size, raw_path FROM messages INDEXED BY messages_inpakken WHERE raw_path IS NOT NULL AND (size, raw_path) > (?, ?) ORDER BY size, raw_path LIMIT 1000`);
  for (let na: [number, string] | null = [KLEINST + 1, ""]; na;) {
    const rijen = mail.all(...na) as { size: number; raw_path: string }[], laatste = rijen.at(-1);
    for (const r of rijen) uit.add(r.raw_path);
    na = laatste && rijen.length === 1000 ? [laatste.size, laatste.raw_path] : null; await adem();
  }
  for (const { path } of await langsNummers<{ path: string }>("attachments", `SELECT path FROM attachments WHERE id > ? AND id <= ? AND size BETWEEN ${KLEINST} AND ${GROOTST} AND (${soort("filename")})`, EINDEN)) uit.add(path);
  for (const { path } of await langsNummers<{ path: string }>("files", `SELECT path FROM files WHERE id > ? AND id <= ? AND path IS NOT NULL AND size BETWEEN ${KLEINST} AND ${GROOTST} AND (${soort("name")})`, EINDEN)) uit.add(path);
  return [...uit];
}
/** Paren met dezelfde inhoud op verschillende plekken: een bijlage of een foto die ook in Bestanden staat. */
function paren() {
  return langsNummers<{ sha: string; a: string; b: string }>("files", `WITH g AS (SELECT sha256, path FROM files WHERE id > ? AND id <= ? AND path IS NOT NULL AND size >= 4096)
    SELECT DISTINCT f.sha256 AS sha, f.path AS a, p.path AS b FROM g f JOIN attachments p ON p.path = 'mail/attachments/' || substr(f.sha256, 1, 2) || '/' || f.sha256
    UNION SELECT f.sha256, f.path, p.path FROM g f JOIN photos p ON p.sha256 = f.sha256`);
}

let bezig = false;
/** Eén stukje, hooguit `budget` ms lang. Geeft hoeveel er is ingepakt en gekoppeld, en hoeveel bytes dat scheelt. */
export async function inpakRonde(budget = 60_000, now = Date.now()) {
  const uit = { ingepakt: 0, gekoppeld: 0, bytes: 0 };
  if (bezig) return uit;
  bezig = true;
  const eind = Date.now() + budget, wacht = inWachtrij(), op = () => Date.now() > eind;
  try {
    const aan = opties(getSetting);
    for (const { sha, a, b } of aan.koppelen ? await paren() : []) {
      if (op()) break;
      const [x, y] = await Promise.all([a, b].map((r) => fs.promises.stat(pad(r)).catch(() => null)));
      if (!x || !y || x.ino === y.ino || x.size !== y.size || overslaan.has(b) || wacht(a) || wacht(b)) continue;
      try {
        if (!(await zelfde(pad(a), pad(b), sha))) { overslaan.add(b); continue; }
        if (!fs.existsSync(pad(a)) || !fs.existsSync(pad(b))) continue; // intussen gewist
        koppel(pad(a), pad(b)); uit.gekoppeld++; uit.bytes += y.nlink === 1 ? y.blocks * 512 : 0;
      } catch { overslaan.add(b); } // een schijf die dit niet kan
    }
    for (const rel of aan.inpakken ? await inTePakken() : []) {
      if (op()) break;
      await adem();
      const sha = SHA.exec(rel)?.[1];
      if (!sha || path.isAbsolute(rel) || overslaan.has(rel)) continue;
      const st = await fs.promises.stat(pad(rel)).catch(() => null);
      // Een gekoppeld bestand los inpakken levert juist een tweede kopie op.
      if (!st || st.nlink > 1 || Math.max(st.atimeMs, st.mtimeMs) > now - WEEK || wacht(rel)) continue;
      const n = await pakIn(pad(rel), sha, () => !wacht(rel)).catch((e) => { console.error("inpakken:", (e as Error).message); return 0; });
      if (n) { uit.ingepakt++; uit.bytes += n; } else overslaan.add(rel);
    }
  } finally { bezig = false; }
  if (uit.bytes) vergeet();
  return uit;
}

/**
 * Drukt de eigenaar op opruimen, dan halen de andere servers hun eigen resten weg. De leider zet het tijdstip in de instellingen
 * (index.ts); elke server onthoudt in een eigen bestand tot waar hij is.
 */
export const VEEG = "opslag_veeg", VEEG_OUD = "opslag_veeg_oud";
async function veeg(sleutel: string, bestand: string, doe: (gevraagd: number) => Promise<number>): Promise<number> {
  const gevraagd = Number(getSetting(sleutel)) || 0;
  let gedaan = 0; try { gedaan = Number(fs.readFileSync(pad(bestand), "utf8")) || 0; } catch { /* nog nooit */ }
  if (gevraagd <= gedaan) return 0;
  const n = await doe(gevraagd);
  fs.writeFileSync(pad(bestand), String(gevraagd));
  return n;
}
/** Alleen wat al oud genoeg was toen de eigenaar erom vroeg. */
export function wisOud(gevraagd: number): number {
  const l = oudeDatabases(gevraagd);
  for (const o of l) fs.rmSync(o.map, { recursive: true, force: true });
  if (l.length) vergeet();
  return l.reduce((n, o) => n + o.bytes, 0);
}
export const veegMee = async (now = Date.now()): Promise<number> => await veeg(VEEG, "opslag-veeg", () => wisResten(now)) + await veeg(VEEG_OUD, "opslag-veeg-oud", async (t) => wisOud(t));

/** Niet wachten op het volgende uur. */
export const snelInpakken = () => zwaarRonde("inpakken", () => inpakRonde());
/** Aanzetten in server.ts. Pas na tien minuten: een nieuwe versie die niet goed start, laat de schijf dan met rust. */
export function startInpakken(): () => void {
  const t: NodeJS.Timeout[] = [], fout = (e: unknown) => console.error("opslag:", (e as Error).message);
  t.push(setInterval(() => void veegMee().catch(fout), 5 * 60_000), setTimeout(() => {
    const ronde = async () => { await zwaarRonde("inpakken", () => inpakRonde()); await meetRonde(); };
    void ronde().catch(fout); t.push(setInterval(() => void ronde().catch(fout), 3600_000)); t.at(-1)!.unref();
  }, 10 * 60_000));
  for (const x of t) x.unref();
  return () => { for (const x of t) clearTimeout(x); };
}
