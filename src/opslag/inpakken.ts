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
import { vergeet, wisResten } from "./schijf.js";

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

function inTePakken(): string[] {
  const soort = (kolom: string) => TEKST.map(() => `${kolom} LIKE ?`).join(" OR ");
  // Uit de index: de tabel zelf lezen (met alle teksten) zette een server met veel mail tien minuten na de start drie minuten stil.
  return db.prepare(`SELECT raw_path FROM messages INDEXED BY messages_inpakken WHERE raw_path IS NOT NULL AND size > ${KLEINST}
    UNION SELECT path FROM attachments WHERE size BETWEEN ${KLEINST} AND ${GROOTST} AND (${soort("filename")})
    UNION SELECT path FROM files WHERE path IS NOT NULL AND size BETWEEN ${KLEINST} AND ${GROOTST} AND (${soort("name")})`).pluck().all(...EINDEN, ...EINDEN) as string[];
}
/** Paren met dezelfde inhoud op verschillende plekken: een bijlage of een foto die ook in Bestanden staat. */
function paren(): { sha: string; a: string; b: string }[] {
  return db.prepare(`SELECT DISTINCT f.sha256 AS sha, f.path AS a, p.path AS b FROM files f JOIN attachments p ON p.path = 'mail/attachments/' || substr(f.sha256, 1, 2) || '/' || f.sha256
    WHERE f.path IS NOT NULL AND f.size >= 4096
    UNION SELECT f.sha256, f.path, p.path FROM files f JOIN photos p ON p.sha256 = f.sha256 WHERE f.path IS NOT NULL AND f.size >= 4096`).all() as { sha: string; a: string; b: string }[];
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
    for (const { sha, a, b } of aan.koppelen ? paren() : []) {
      if (op()) break;
      const [x, y] = await Promise.all([a, b].map((r) => fs.promises.stat(pad(r)).catch(() => null)));
      if (!x || !y || x.ino === y.ino || x.size !== y.size || overslaan.has(b) || wacht(a) || wacht(b)) continue;
      try {
        if (!(await zelfde(pad(a), pad(b), sha))) { overslaan.add(b); continue; }
        if (!fs.existsSync(pad(a)) || !fs.existsSync(pad(b))) continue; // intussen gewist
        koppel(pad(a), pad(b)); uit.gekoppeld++; uit.bytes += y.nlink === 1 ? y.blocks * 512 : 0;
      } catch { overslaan.add(b); } // een schijf die dit niet kan
    }
    for (const rel of aan.inpakken ? inTePakken() : []) {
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
export const VEEG = "opslag_veeg";
export async function veegMee(now = Date.now()): Promise<number> {
  const gevraagd = Number(getSetting(VEEG)) || 0, bestand = pad("opslag-veeg");
  let gedaan = 0; try { gedaan = Number(fs.readFileSync(bestand, "utf8")) || 0; } catch { /* nog nooit */ }
  if (gevraagd <= gedaan) return 0;
  const n = await wisResten(now);
  fs.writeFileSync(bestand, String(gevraagd));
  return n;
}

/** Niet wachten op het volgende uur. */
export const snelInpakken = () => zwaarRonde("inpakken", () => inpakRonde());
/** Aanzetten in server.ts. Pas na tien minuten: een nieuwe versie die niet goed start, laat de schijf dan met rust. */
export function startInpakken(): () => void {
  const t: NodeJS.Timeout[] = [], fout = (e: unknown) => console.error("opslag:", (e as Error).message);
  t.push(setInterval(() => void veegMee().catch(fout), 5 * 60_000), setTimeout(() => {
    void zwaarRonde("inpakken", () => inpakRonde()).catch(fout); t.push(setInterval(() => void zwaarRonde("inpakken", () => inpakRonde()).catch(fout), 3600_000)); t.at(-1)!.unref();
  }, 10 * 60_000));
  for (const x of t) x.unref();
  return () => { for (const x of t) clearTimeout(x); };
}
