/**
 * Een groot bestand schrijven of weghalen zonder dat de rest van je cloud op de schijf moet wachten.
 *
 * Wat een programma schrijft staat eerst in het geheugen; het systeem brengt het later naar de schijf. Na een paar gigabyte is dat zoveel dat
 * iedereen die iets veilig wil opslaan daarop moet wachten, ook voor een paar letters. Op een kleine server stond je cloud zo tellen lang stil.
 * Daarom gaat een groot bestand hier in beurten van 32 MB echt naar de schijf, en wordt het ook in beurten weer weggehaald.
 */
import fs from "node:fs";
import path from "node:path";
import type Database from "better-sqlite3";

const BEURT = 32 * 1024 ** 2;

/**
 * Wat er van dit bestand nog in het geheugen staat, gaat naar de schijf. Nooit voor een database die in gebruik is: sluit een programma een
 * bestand, dan vervallen al zijn sloten erop, ook die van SQLite. Een kopie in de maak gebruikt niemand anders.
 */
export async function naarSchijf(file: string) {
  const f = await fs.promises.open(file, "r+");
  try { await f.datasync(); } finally { await f.close(); }
}

/** Voor in een `pipeline`, vlak vóór `createWriteStream(file)`. `vooraf`: elke beurt eerst dit, zoals kijken of er nog ruimte is. */
export const inBeurten = (file: string, vooraf?: () => void) => async function* (bron: AsyncIterable<Buffer>) {
  let n = 0;
  for await (const c of bron) {
    yield c;
    if ((n += c.length) >= BEURT) { n = 0; vooraf?.(); await naarSchijf(file); }
  }
};

/** Een kopie van een database die gewoon doorloopt. Zolang een beurt onderweg is naar de schijf, gaat het kopiëren langzaam door. */
export async function kopieerDatabase(db: Database.Database, file: string) {
  const blad = db.pragma("page_size", { simple: true }) as number;
  let bezig: Promise<void> | null = null, vorige = 0;
  await db.backup(file, {
    progress: ({ totalPages, remainingPages }) => {
      const klaar = Math.floor(((totalPages - remainingPages) * blad) / BEURT);
      if (klaar > vorige && !bezig) { vorige = klaar; bezig = naarSchijf(file).catch(() => { /* de kopie zelf meldt het */ }).finally(() => { bezig = null; }); }
      return bezig ? 10 : 100;
    },
  });
  await bezig;
}

/** Een bestand of een map weghalen. Grote bestanden worden eerst in beurten korter. */
export async function rustigWeg(pad: string) {
  const st = await fs.promises.stat(pad).catch(() => null);
  if (st?.isDirectory()) for (const n of await fs.promises.readdir(pad)) await rustigWeg(path.join(pad, n));
  else if (st && st.size > 2 * BEURT) {
    const f = await fs.promises.open(pad, "r+").catch(() => null);
    try { for (let n = st.size - BEURT; f && n > 0; n -= BEURT) { await f.truncate(n); await f.datasync(); } } catch { /* dan in één keer */ } finally { await f?.close(); }
  }
  await fs.promises.rm(pad, { recursive: true, force: true });
}
