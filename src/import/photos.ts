import fs from "node:fs";
import path from "node:path";
import { db } from "../db.js";
import { isNotLeader } from "../cluster/fence.js";
import { storageFull } from "../work.js";
import type { Voor } from "../schijfruimte.js";
import { alOud } from "../opslag/gebruik.js";
import { lees } from "../meldingen/instellingen.js";
import { fotoVelden, opnameUit, tijdVan } from "../photos/opnametijd.js";
import { addPhotoFromFile, isMediaFile, isVideoFile, type PhotoMeta } from "../photos/store.js";
import { OWNER_ID } from "../users.js";

interface TakeoutJson {
  title?: string;
  description?: string;
  photoTakenTime?: { timestamp?: string };
  geoData?: { latitude?: number; longitude?: number };
  geoDataExif?: { latitude?: number; longitude?: number };
  favorited?: boolean;
}

/** Mappen die Google zelf aanmaakt per jaar — geen echt album. */
const YEAR_FOLDER = /^(?:photos from|foto['’_]?s (?:van|uit)|photos de|fotos von|fotos aus) (\d{4})$/i;
/** Wat je zelf hebt weggegooid komt niet terug. */
const TRASH_FOLDER = /^(trash|prullenbak|bin|papierkorb|corbeille)$/i;
/** Het archief van Google: gewone foto's die je uit de tijdlijn had gehaald. Ze gaan mee, maar het is geen album. */
const NO_ALBUM = /^(archive|archief|archiv|google (photos|foto['’_]?s)|takeout)$/i;

/** Eén verkeerd bestand hoort de rest niet tegen te houden; dit wel: stoppen en later hier verder. */
export const stoptImport = (e: unknown) => isNotLeader(e) || storageFull(e) || /^IMPORT_/.test((e as Error).message ?? "") || (e as { statusCode?: number }).statusCode === 401;

/**
 * Welk JSON-bestand van Google Takeout hoort bij welke foto? Takeout gebruikt wisselende namen: foto.jpg.json,
 * foto.jpg.supplemental-metadata.json, afgekapte namen (max ~51 tekens), en bij "foto(1).jpg" staat het volgnummer achteraan:
 * foto.jpg(1).json of foto.jpg.supplemental-metadata(1).json. Zelfde regels op de telefoon: TakeoutSidecar.java.
 */
export function sidecarZoeker(jsons: Iterable<string>): (media: string) => string | undefined {
  const stam = new Map<string, string>(), foto = new Map<string, string>(), key = (s: string, n = "") => `${s}\0${n}`;
  for (const j of jsons) {
    const heel = j.replace(/\.json$/i, ""), m = /^(.*)\((\d+)\)$/.exec(heel);
    stam.set(key(heel), j);
    if (m && !stam.has(key(m[1], m[2]))) stam.set(key(m[1], m[2]), j);
    // "IMG_9.HEIC.supplemental-metadata.json" is ook van het filmpje IMG_9.MP4 (bewegende foto).
    const [s, n] = m ? [m[1], m[2]] : [heel, ""], bij = s.replace(/\.s(u(p(p[a-z-]*)?)?)?$/, "");
    if (isMediaFile(bij)) foto.set(key(bij.slice(0, -path.extname(bij).length), n), j);
  }
  return (media) => {
    const name = path.basename(media), kandidaten: [string, string][] = [];
    for (const c of new Set([name, name.replace(/-(edited|bewerkt|bearbeitet|modifié)(?=(\(\d+\))?\.[^.]+$)/i, "")])) {
      kandidaten.push([c, ""]);
      const dup = /^(.*)\((\d+)\)(\.[^.]+)$/.exec(c); if (dup) kandidaten.push([dup[1] + dup[3], dup[2]]);
    }
    for (const [c, n] of kandidaten) {
      const lang = `${c}.supplemental-metadata`, exact = stam.get(key(c, n)); if (exact) return exact;
      // Afgekapt: het begin van "naam.supplemental-metadata"; korter dan de naam zelf alleen als die al lang was.
      for (let l = lang.length; l >= Math.min(30, c.length + 1); l--) { const j = stam.get(key(lang.slice(0, l), n)); if (j) return j; }
      const zonder = stam.get(key(c.replace(/\.[^.]+$/, ""), n)); if (zonder) return zonder;
    }
    if (isVideoFile(name)) for (const [c, n] of kandidaten) { const j = foto.get(key(c.replace(/\.[^.]+$/, ""), n)); if (j) return j; }
    return undefined;
  };
}
export const findSidecar = (media: string, jsonsInDir: string[]) => sidecarZoeker(jsonsInDir)(media);

/** De gegevensbestanden van Google, per map. De foto en zijn gegevens staan soms in verschillende zips. */
export class FotoGegevens {
  private mappen = new Map<string, { jsons: Map<string, PhotoMeta>; album?: string; zoek?: (media: string) => string | undefined }>();
  private map(dir: string) { let m = this.mappen.get(dir); if (!m) this.mappen.set(dir, (m = { jsons: new Map() })); return m; }
  voeg(rel: string, text: string) {
    let j: TakeoutJson; try { j = JSON.parse(text) as TakeoutJson; } catch { return; }
    if (!j || typeof j !== "object") return;
    const m = this.map(path.dirname(rel)), ts = Number(j.photoTakenTime?.timestamp), meta: PhotoMeta = {};
    // De naam van een map is ingekort en zonder leestekens; de echte naam van het album staat in metadata.json.
    if (!j.photoTakenTime) { if (typeof j.title === "string" && j.title.trim() && /^meta/i.test(path.basename(rel))) m.album = j.title.trim(); return; }
    if (ts > 0) { meta.takenAt = ts * 1000; meta.google = true; }
    const geo = j.geoData?.latitude ? j.geoData : j.geoDataExif;
    if (geo?.latitude && geo?.longitude) { meta.lat = geo.latitude; meta.lon = geo.longitude; }
    if (j.description) meta.description = j.description;
    if (j.favorited) meta.favorite = true;
    m.jsons.set(path.basename(rel), meta); m.zoek = undefined;
  }
  /** Alles wat we van deze foto weten; `google` = er hoort een gegevensbestand bij. */
  van(rel: string): { meta: PhotoMeta; google: boolean; jaar?: number } {
    const m = this.map(path.dirname(rel)), dir = path.dirname(rel), folder = dir === "." ? "" : path.basename(dir), jaar = YEAR_FOLDER.exec(folder)?.[1];
    const json = (m.zoek ??= sidecarZoeker(m.jsons.keys()))(rel), meta: PhotoMeta = { ...(json ? m.jsons.get(json) : {}), filename: path.basename(rel) };
    if (folder && !jaar && !NO_ALBUM.test(folder)) meta.albums = [m.album ?? folder];
    return { meta, google: !!json, jaar: jaar ? Number(jaar) : undefined };
  }
}
export const inPrullenbak = (rel: string) => rel.split("/").slice(0, -1).some((d) => TRASH_FOLDER.test(d));

/**
 * De app leest Takeout op de telefoon zelf (TakeoutRun.java) en stuurt wat Google van een foto weet mee in velden vóór het bestand
 * (CloudPhotos.multipartHead). undefined = een gewone foto. Wat niet kan kloppen tellen we niet mee: de foto zelf gaat voor.
 */
export function gegevensUitVelden(veld: (naam: string) => string | undefined, filename: string): ReturnType<FotoGegevens["van"]> | undefined {
  const getal = (naam: string, van: number, tot: number) => { const v = veld(naam)?.trim(), n = Number(v); return v && n >= van && n <= tot ? n : undefined; };
  const meta: PhotoMeta = { filename }, takenAt = getal("takenAt", 1, Date.now() + 864e5), lat = getal("lat", -90, 90), lon = getal("lon", -180, 180), album = veld("album")?.trim();
  if (takenAt) { meta.takenAt = Math.round(takenAt); meta.google = true; }
  if (lat && lon) { meta.lat = lat; meta.lon = lon; }
  if (veld("description")) meta.description = veld("description");
  if (veld("favorite") === "1") meta.favorite = true;
  const google = Object.keys(meta).length > 1;
  if (album) meta.albums = [album];
  return google || album ? { meta, google } : undefined;
}

/** Eén foto of video uit het archief toevoegen. Staat hij er al, dan vullen we aan wat we er nog niet van wisten. */
export async function voegFotoToe(file: string, wat: ReturnType<FotoGegevens["van"]>, userId: number, opts: { move?: boolean; reserved?: boolean; voor?: Voor } = {}): Promise<{ id: number; duplicate: boolean }> {
  const { meta, google, jaar } = wat;
  // Geen gegevens van Google: de datum in de foto zelf telt, en anders die van het bestand. Dat is vaak de dag van de export; dan weten we het jaar beter.
  if (!google && jaar && new Date(fs.statSync(file).mtimeMs).getUTCFullYear() !== jaar) fs.utimesSync(file, new Date(Date.UTC(jaar, 0, 1, 12)), new Date(Date.UTC(jaar, 0, 1, 12)));
  const velden = google && meta.takenAt && !isVideoFile(file) ? await fotoVelden(file) : undefined, zone = lees(userId).tz;
  const r = await addPhotoFromFile(file, meta, { ...opts, userId });
  if (!r.duplicate) { const f = db.prepare("SELECT path, taken_at FROM photos WHERE id = ?").get(r.id) as { path: string; taken_at: number }; alOud(f.path, f.taken_at); }
  if (r.duplicate && google) {
    db.prepare("UPDATE photos SET description=COALESCE(NULLIF(description,''),?), lat=COALESCE(lat,?), lon=COALESCE(lon,?), is_favorite=MAX(is_favorite,?) WHERE id=? AND (description IS NULL OR description='' OR lat IS NULL OR is_favorite=0)")
      .run(meta.description ?? null, meta.lat ?? null, meta.lon ?? null, meta.favorite ? 1 : 0, r.id);
    // Eerder binnengekomen zonder wat Google weet: dan was de datum een gok, of hij kwam van de klok in de foto. Google weet het beter, tenzij iemand hem hier zelf koos.
    const klok = opnameUit(velden, zone)?.moment, beter = tijdVan(velden, zone, meta);
    if (meta.takenAt && beter && (klok === undefined || meta.google)) db.prepare("UPDATE photos SET taken_at=? WHERE id=? AND taken_at<>? AND taken_at=COALESCE(?,taken_at) AND id NOT IN (SELECT photo_id FROM foto_datums)").run(beter, r.id, beter, klok ?? null);
  }
  return r;
}

function* walk(dir: string): Generator<string> {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) yield* walk(p);
    else yield p;
  }
}

type PhotoImportStats = { done: number; added: number; duplicates: number; failed: number; withMetadata: number };

/** Een uitgepakte map van Takeout (npm run import -- fotos). */
export async function importTakeoutPhotos(root: string, onProgress?: (s: PhotoImportStats) => void, userId = OWNER_ID) {
  const stats: PhotoImportStats = { done: 0, added: 0, duplicates: 0, failed: 0, withMetadata: 0 }, gegevens = new FotoGegevens(), media: string[] = [];
  for (const file of walk(root)) {
    const rel = path.relative(root, file).split(path.sep).join("/");
    if (/\.json$/i.test(rel)) gegevens.voeg(rel, fs.readFileSync(file, "utf8"));
    else if (isMediaFile(rel) && !inPrullenbak(rel)) media.push(rel);
  }
  // Eerst de foto's met gegevens van Google: van dezelfde foto in een album zonder zo'n bestand telt dan alleen het album.
  for (const metGegevens of [true, false]) for (const rel of media) {
    const wat = gegevens.van(rel);
    if (wat.google !== metGegevens) continue;
    if (wat.google) stats.withMetadata++;
    try { (await voegFotoToe(path.join(root, rel), wat, userId, { voor: "oud" })).duplicate ? stats.duplicates++ : stats.added++; }
    catch (e) { if (stoptImport(e)) throw e; stats.failed++; console.error(`${rel}: ${(e as Error).message}`); }
    stats.done++;
    if (onProgress && stats.done % 100 === 0) onProgress(stats);
  }
  return stats;
}
