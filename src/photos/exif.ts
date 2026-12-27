/**
 * Wat de camera in een foto bewaarde (exifr). Dat pakket wordt niet meer bijgewerkt en gaat op twee plekken mis vanaf Node 26: het openen lukt
 * niet meer, en het laat bestanden open staan, wat dan een fout is die de hele cloud stopt. Daarom openen en sluiten we ze hier zelf. Lezen
 * gaat nog steeds in stukjes: van een grote foto alleen het begin.
 */
import { AsyncLocalStorage } from "node:async_hooks";
import fs from "node:fs";
import exifr from "exifr";

const geopend = new AsyncLocalStorage<fs.promises.FileHandle[]>();
interface Lezer { input: string; fh?: fs.promises.FileHandle; size: number; open(): Promise<void> }
// Staat wel in het pakket, niet in zijn types.
const { fileReaders } = exifr as unknown as { fileReaders: Map<string, { prototype: Lezer }> };
fileReaders.get("fs")!.prototype.open = async function () {
  if (this.fh) return;
  this.fh = await fs.promises.open(this.input, "r");
  geopend.getStore()?.push(this.fh);
  this.size = (await this.fh.stat()).size;
};

type Keuzes = Parameters<typeof exifr.parse>[1];
/** Alleen wat je noemt. undefined = er staat niets (leesbaars) in. */
export function leesExif(bestand: string, wat: Keuzes): Promise<Record<string, any> | undefined> {
  const open: fs.promises.FileHandle[] = [];
  return geopend.run(open, async () => {
    try { return await exifr.parse(bestand, wat); } catch { return undefined; }
    finally { await Promise.all(open.map((f) => f.close().catch(() => {}))); }
  });
}
