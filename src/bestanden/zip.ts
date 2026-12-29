/** Een hele map in één keer downloaden, als zipbestand. Het wordt gemaakt terwijl het verstuurd wordt; er komt niets extra's op de schijf. */
import { ZipArchive } from "archiver";
import type { FastifyReply } from "fastify";
import { blobSlot, ensureLocal } from "../blobs.js";
import { db } from "../db.js";
import { eersteDiep, zipMist } from "../opslag/archief/merk.js";
import { boundedWork } from "../work.js";
import { fail, type FileRow } from "./basis.js";

const MAX_AANTAL = 10_000;
/** `pad` is de plek in het zipbestand; `tekst` in plaats van `path` voor iets wat we zelf schrijven, `maak` voor een bestand dat pas gemaakt wordt als het aan de beurt is. */
export interface Rij { id: number | string; is_folder: number; path: string | null; updated: number; pad: string; tekst?: string; maak?: () => Promise<string | null> }

/** `rij`: bezoekers met een link wachten op elkaar en houden de gebruikers van de cloud zelf niet op. `dicht`: wat er niet in mag, met alles wat erin zit. */
export async function stuurMap(reply: FastifyReply, map: FileRow, rij: "zip" | "ziplink", dicht: ReadonlySet<number> = new Set()) {
  const rijen = db.prepare(`WITH RECURSIVE dicht AS (SELECT value FROM json_each(?)), t(id, pad) AS (SELECT id, name FROM files WHERE parent_id=? AND deleted_at IS NULL AND id NOT IN dicht
    UNION SELECT f.id, t.pad || '/' || f.name FROM files f JOIN t ON f.parent_id=t.id WHERE f.deleted_at IS NULL AND f.id NOT IN dicht)
    SELECT f.id, f.is_folder, f.path, f.updated, t.pad FROM t JOIN files f ON f.id=t.id ORDER BY t.pad LIMIT ?`).all(JSON.stringify([...dicht]), map.id, MAX_AANTAL + 1) as Rij[];
  return stuurZip(reply, map.name, rijen, rij);
}
/** Een zipbestand met wat de aanroeper kiest. */
export async function stuurZip(reply: FastifyReply, naam: string, rijen: Rij[], rij: "zip" | "ziplink") {
  if (!rijen.some((r) => !r.is_folder)) throw fail(404, "Deze map is leeg.");
  if (rijen.length > MAX_AANTAL) throw fail(413, "Deze map is te groot om in één keer te downloaden. Kies een map die erin zit.");
  return boundedWork(rij, 2, async () => {
    if (reply.raw.destroyed) return reply; // weggegaan tijdens het wachten
    // Staat er iets alleen in het diepe archief, dan zeggen we dat liever nu dan halverwege.
    const diep = eersteDiep(rijen); if (diep && !(await ensureLocal(diep))) { const waarom = zipMist(diep); if (waarom) throw fail(409, waarom); }
    // Foto's, video's en pdf's worden toch niet kleiner; zonder inpakken gaat het veel sneller.
    const zip = new ZipArchive({ store: true }), stop = () => { if (!reply.raw.writableFinished) zip.abort(); };
    let weg = false;
    const dicht = new Promise<never>((_ok, mis) => { reply.raw.once("close", () => { weg = true; stop(); mis(new Error("Download afgebroken")); }); zip.once("error", mis); });
    dicht.catch(() => {});
    reply.header("Content-Disposition", `attachment; filename*=UTF-8''${encodeURIComponent(`${naam}.zip`).replace(/['()*]/g, (c) => "%" + c.charCodeAt(0).toString(16).toUpperCase())}`).type("application/zip").send(zip);
    try {
      for (const r of rijen) {
        // Eén voor één: een bestand uit de back-upopslag halen we pas op als het aan de beurt is.
        const klaar = new Promise<void>((ok) => { zip.once("entry", () => ok()); });
        if (r.is_folder) zip.append("", { name: `${r.pad}/`, date: new Date(r.updated) });
        else if (r.tekst !== undefined) zip.append(r.tekst, { name: r.pad, date: new Date(r.updated) });
        else {
          // Een besmet bestand houdt de rest van de map niet tegen: daar komt een briefje voor in de plaats.
          const slot = r.path ? blobSlot.waarom?.(r.path) : null; if (slot) { zip.append(slot, { name: `${r.pad}.op-slot.txt`, date: new Date(r.updated) }); await Promise.race([klaar, dicht]); continue; }
          const lokaal = r.maak ? await r.maak() : r.path ? await ensureLocal(r.path) : null;
          if (!lokaal) throw new Error(`bestand ${r.id} ontbreekt`);
          zip.file(lokaal, { name: r.pad, date: new Date(r.updated) });
        }
        await Promise.race([klaar, dicht]);
      }
      await Promise.race([zip.finalize(), dicht]);
    } catch (e) {
      // Liever een download die zichtbaar mislukt dan een zip waar stilletjes iets in ontbreekt.
      if (!weg) { console.error("map downloaden:", (e as Error).message); zip.abort(); reply.raw.destroy(e as Error); }
    }
    return reply;
  });
}
