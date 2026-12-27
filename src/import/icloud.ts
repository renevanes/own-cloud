/**
 * Foto's uit een export van Apple (privacy.apple.com, "iCloud-foto's"): een of meer zips "iCloud Photos Part 1 of 5.zip" met daarin
 *   Photos/IMG_0001.HEIC …          de foto's en films zelf
 *   Photos/Photo Details.csv        per foto: imgName, fileChecksum, favorite, hidden, deleted, originalCreationDate, viewCount, importDate
 *                                   (bij veel foto's ook "Photo Details-1.csv" enzovoort)
 *   Albums/Zomer.csv                de namen van de foto's in dat album
 *   Memories/….csv                  hetzelfde, maar dan de herinneringen die Apple zelf maakte
 *   Shared Albums/Familie/          kleinere kopieën uit gedeelde albums, met AlbumInfo.json
 * Apple beschrijft dit nergens. Het komt uit wat anderen met hun export meemaakten:
 *   https://raw.githubusercontent.com/jaimetur/PhotoMigrator/main/help/05-icloud-takeout.md, https://anguslam.com/photos-migration/ en
 *   https://github.com/simulot/immich-go/issues/1506
 * Daarom kijken we naar de inhoud (de koppen van een lijst) en niet naar de namen van de mappen, die in een andere taal anders kunnen zijn.
 *
 * Wat lastig is: de lijsten noemen een foto alleen bij zijn naam, en een iPhone begint na IMG_9999 opnieuw. Het controlegetal in de lijst is er een
 * van Apple zelf, dat kunnen we niet narekenen. Dezelfde naam zoeken we dus uit met de datum die in de foto of film zelf staat. Lukt dat ook niet,
 * dan staat het in het verslag van de import.
 */
import path from "node:path";
import { leesCsv } from "../csv.js";
import { db } from "../db.js";
import type { Binnen } from "../omgevingen/binnen.js";
import { filmDatum } from "../photos/filmdatum.js";
import { exifDatum, isMediaFile, isVideoFile, type PhotoMeta } from "../photos/store.js";

/** Een regel uit "Photo Details.csv". */
interface Regel { op?: number; favoriet: boolean; verborgen: boolean; weg: boolean }
interface GedeeldAlbum { naam: string; fotos: { naam: string; op?: number }[] }

/** Een datum in de foto zelf kan in een andere tijdzone staan dan die van Apple: tot zover is het dezelfde. */
const BIJNA = 26 * 36e5;
const GOOGLE = /^Takeout\//i, FOTOZIP = /icloud.*(?:ph|f)oto|(?:ph|f)oto.*icloud/i, NIET = /(^|\/)iCloud[ -](?:Drive|Notes|Notities|Mail|Contacts|Contacten|Calendars?)[^/]*\//i;
const GEDEELD = /(?:^|\/)(?:Shared Albums?|Gedeelde albums?)\/([^/]+)\/[^/]+$/i, HERINNERINGEN = /(?:^|\/)(?:Memories|Herinneringen)\/[^/]+$/i, WEGGEGOOID = /(?:^|\/)(?:Recently Deleted|Recent verwijderd|Onlangs verwijderd)\//i;
const klein = (s: string) => s.normalize("NFC").toLowerCase();
const kaal = (name: string) => name.replace(/\.[^.]+$/, "");
/** Zonder "iCloud Photos Part 1 of 5/" ervoor: een album kan over meer zips verdeeld zijn. */
const map = (name: string) => klein(path.posix.dirname(name).replace(/^iCloud[^/]*\//i, ""));

const MAANDEN = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
/** "Wednesday October 19,2022 9:10 PM GMT", altijd in het Engels en in GMT. */
export function appleDatum(heel: string): number | undefined {
  // Een datum is kort. Een heel lang stuk tekst op die plek zou het zoeken hieronder minuten laten duren.
  const tekst = (heel ?? "").slice(0, 100);
  const m = /([a-z]{3})[a-z]*\.?\s+(\d{1,2}),?\s*(\d{4}),?\s+(\d{1,2}):(\d{2})(?::(\d{2}))?\s*([ap]m)?/i.exec(tekst);
  let op: number;
  if (m) {
    const maand = MAANDEN.indexOf(m[1].toLowerCase()), uur = m[7] ? (Number(m[4]) % 12) + (/pm/i.test(m[7]) ? 12 : 0) : Number(m[4]);
    op = maand < 0 ? NaN : Date.UTC(Number(m[3]), maand, Number(m[2]), uur, Number(m[5]), Number(m[6] ?? 0));
  } else op = /^\d{4}-\d\d-\d\d/.test(tekst) ? Date.parse(tekst) : NaN;
  // 1 januari 1904 en 2001 om middernacht zijn het begin van de tel bij Apple: daar stond dan niets.
  return op > Date.UTC(1904, 0, 2) && op < Date.now() + 864e5 && op !== Date.UTC(2001, 0, 1) ? op : undefined;
}

export class ICloudGegevens<Z> {
  private details = new Map<Z, Map<string, Map<string, Regel[]>>>(); private gedeeld = new Map<string, GedeeldAlbum>();
  private albums = new Map<string, Set<string>>(); private zips = new Set<Z>();
  /** Alle foto's die erin gingen, op naam: daarmee vullen we aan het eind de albums. */
  private gezet = new Map<string, Map<number, number>>(); private bijGedeeld = new Map<string, Set<number>>();
  herinneringen = 0; gegokt = 0; verborgen = 0;

  static mogelijk = (name: string) => !GOOGLE.test(name) && !NIET.test(name) && (/\.csv$/i.test(name) || /(^|\/)AlbumInfo\.json$/i.test(name));
  /** Een lijst uit de export; false = dit is iets anders. */
  voeg(zip: Z, name: string, tekst: string): boolean {
    if (/\.json$/i.test(name)) {
      let j: { albumName?: unknown; photos?: { name?: unknown; dateCreated?: unknown }[] }; try { j = JSON.parse(tekst); } catch { return false; }
      if (!j || !Array.isArray(j.photos)) return false;
      const naam = typeof j.albumName === "string" && j.albumName.trim() ? j.albumName.trim() : path.posix.basename(path.posix.dirname(name));
      this.gedeeld.set(map(name), { naam, fotos: j.photos.filter((f) => typeof f?.name === "string").map((f) => ({ naam: klein(f.name as string), op: appleDatum(String(f.dateCreated ?? "")) })) });
      this.zips.add(zip); return true;
    }
    const [kop = [], ...rijen] = leesCsv(tekst, ","), k = kop.map((c) => c.trim().toLowerCase()), waar = (naam: string) => k.indexOf(naam);
    if (waar("imgname") >= 0 && waar("originalcreationdate") >= 0) {
      const dirs = this.details.get(zip) ?? new Map<string, Map<string, Regel[]>>(), per = dirs.get(map(name)) ?? new Map<string, Regel[]>(); this.details.set(zip, dirs); dirs.set(map(name), per);
      const ja = (r: string[], naam: string) => /^(?:yes|true|1|ja)$/i.test((r[waar(naam)] ?? "").trim());
      for (const r of rijen) {
        const naam = klein((r[waar("imgname")] ?? "").trim()); if (!naam) continue;
        const er = per.get(naam) ?? []; per.set(naam, er); er.push({ op: appleDatum(r[waar("originalcreationdate")]), favoriet: ja(r, "favorite"), verborgen: ja(r, "hidden"), weg: ja(r, "deleted") });
      }
      this.zips.add(zip); return true;
    }
    // Een album: één kolom met namen van foto's.
    const namen = rijen.map((r) => klein(r[0].trim())).filter(Boolean);
    if (!(namen.length ? namen.every(isMediaFile) : /^(?:images?|img ?name|image ?name)$/.test(k[0]))) return false;
    this.zips.add(zip);
    if (HERINNERINGEN.test(name)) { this.herinneringen++; return true; }
    const album = kaal(path.posix.basename(name)).normalize("NFC").trim(), er = this.albums.get(album) ?? new Set<string>(); this.albums.set(album, er); for (const n of namen) er.add(n);
    return true;
  }

  /** Kan dit een foto uit een export van Apple zijn? Dat weten we pas zeker als alle zips langs zijn: zie `is`. */
  static misschien = (name: string) => isMediaFile(name) && !GOOGLE.test(name) && !NIET.test(name);
  is(zip: Z, zipnaam: string, name: string) { return ICloudGegevens.misschien(name) && (this.zips.has(zip) || FOTOZIP.test(zipnaam) || FOTOZIP.test(name.split("/")[0])); }

  /** De regels die over deze foto kunnen gaan. `eigen` = uit zijn eigen map en met precies zijn naam, dus zeker over deze. */
  private regels(zip: Z, name: string): { regels: Regel[]; eigen: boolean; nr: number; naam: string } {
    const base = klein(path.posix.basename(name)), ext = path.posix.extname(base), stam = kaal(base), dubbel = /^(.+?)(?:-(\d{1,3})|\((\d{1,3})\)| \((\d{1,3})\))$/.exec(stam), nr = Number(dubbel?.[2] ?? dubbel?.[3] ?? dubbel?.[4] ?? 0);
    const hier = this.details.get(zip)?.get(map(name)), overal = [...this.details.values()].flatMap((d) => [...d.values()]);
    // Van dezelfde naam krijgt de tweede "-1" erachter, maar in de lijst niet. Een film bij een foto (Live Photo) staat er niet apart in.
    const stammen = [stam, ...(dubbel ? [dubbel[1]] : [])];
    for (const per of [hier ? [hier] : [], overal]) {
      const pak = (n: string) => per.flatMap((p) => p.get(n) ?? []);
      for (const [i, s] of stammen.entries()) { const regels = pak(s + ext); if (regels.length) return { regels, eigen: per.length === 1 && per[0] === hier && !i && regels.length === 1, nr: i ? nr : 0, naam: s + ext }; }
      if (isVideoFile(base)) for (const [i, s] of stammen.entries()) for (const e of [".heic", ".jpg", ".jpeg", ".png", ".dng"]) { const regels = pak(s + e); if (regels.length) return { regels: regels.map((r) => ({ ...r, favoriet: false })), eigen: false, nr: i ? nr : 0, naam: base }; }
    }
    return { regels: [], eigen: false, nr: 0, naam: base };
  }
  /** Alles wat zo kan heten had je bij Apple weggegooid: dan hoeven we de foto niet eens uit te pakken. */
  weg(zip: Z, name: string) { const { regels } = this.regels(zip, name); return WEGGEGOOID.test(name) || (!GEDEELD.test(name) && regels.length > 0 && regels.every((r) => r.weg)); }

  /** Wat we van deze foto weten. `bestand` = de uitgepakte foto, `inZip` = de datum die de zip ervoor heeft. null = bij Apple weggegooid. */
  async van(zip: Z, name: string, bestand: string, inZip?: number): Promise<{ meta: PhotoMeta; zeker: boolean; verborgen: boolean; klaar: (id: number, op: number) => void } | null> {
    const base = path.posix.basename(name), zelf = isVideoFile(base) ? await filmDatum(bestand) : await exifDatum(bestand), meta: PhotoMeta = { filename: base };
    const dichtbij = <T extends { op?: number }>(lijst: T[], bij?: number) => (bij === undefined ? undefined : lijst.filter((r) => r.op !== undefined && Math.abs(r.op - bij) <= BIJNA).sort((a, b) => Math.abs(a.op! - bij) - Math.abs(b.op! - bij))[0]);
    // Apple weet het echte moment, maar alleen op de minuut; de seconden staan in de foto.
    const moment = (op: number) => op + (op % 60_000 === 0 && zelf !== undefined && Math.abs(op - zelf) <= BIJNA ? ((zelf % 60_000) + 60_000) % 60_000 : 0);

    const album = this.gedeeld.get(map(name)), los = GEDEELD.exec(name)?.[1];
    if (album || los) {
      // In een gedeeld album is een lange naam afgekapt (29 tekens); in de lijst staat hij helemaal.
      const stam = kaal(klein(base)), ext = path.posix.extname(klein(base)), fotos = album?.fotos ?? [], gelijk = fotos.filter((f) => f.naam === klein(base)), begin = stam.replace(/-\d{1,3}$/, "");
      const mogelijk = gelijk.length ? gelijk : fotos.filter((f) => f.naam.endsWith(ext) && (kaal(f.naam) === begin || (begin.length >= 26 && f.naam.startsWith(begin))));
      const f = dichtbij(mogelijk, zelf) ?? (zelf === undefined && mogelijk.length === 1 ? mogelijk[0] : undefined), op = f?.op ?? zelf; if (op !== undefined) meta.takenAt = moment(op);
      const naam = album?.naam ?? los!.normalize("NFC"), er = this.bijGedeeld.get(naam) ?? new Set<number>(); this.bijGedeeld.set(naam, er);
      return { meta, zeker: !!f, verborgen: false, klaar: (id) => { er.add(id); } };
    }

    const { regels, eigen, nr, naam } = this.regels(zip, name), datums = new Set(regels.map((r) => r.op));
    let regel: Regel | undefined = dichtbij(regels, zelf), zeker = !!regel;
    if (!regel && regels.length && (zelf === undefined || eigen)) {
      if (eigen || (regels.length === 1 && zelf === undefined) || (datums.size === 1 && zelf === undefined)) { regel = regels[0]; zeker = true; }
      else { regel = dichtbij(regels, inZip); zeker = !!regel; if (!regel) { regel = regels[nr] ?? regels[0]; this.gegokt++; } }
    }
    // Spreekt de lijst de foto zelf tegen, dan heeft de camera gelijk: Apple noemt ook de datum van toen de foto binnenkwam.
    const op = regel?.op !== undefined && (zelf === undefined || Math.abs(regel.op - zelf) <= BIJNA) ? moment(regel.op) : zelf;
    if (op !== undefined && !(op === zelf && !isVideoFile(base))) meta.takenAt = op; // de datum in een foto leest addPhotoFromFile zelf
    const alle = (wat: "favoriet" | "verborgen" | "weg") => (zeker ? !!regel?.[wat] : regels.length > 0 && regels.every((r) => r[wat]));
    if (alle("weg")) return null;
    if (alle("favoriet")) meta.favorite = true;
    return { meta, zeker: zeker && regel?.op !== undefined, verborgen: alle("verborgen"), klaar: (id, wanneer) => { for (const n of new Set([naam, klein(base)])) { const er = this.gezet.get(n) ?? new Map<number, number>(); this.gezet.set(n, er.set(id, wanneer)); } } };
  }

  /** Als alle foto's er zijn: de albums. Komt een naam vaker voor, dan hoort de foto erbij die qua datum het dichtst bij de rest van het album ligt. */
  vulAlbums(userId: number, binnen: Binnen): { albums: number; gekozen: number; mist: number } {
    // Een deel van de foto's kan er al staan van een vorige keer.
    const mist = [...new Set([...this.albums.values()].flatMap((a) => [...a]))].filter((n) => !this.gezet.has(n));
    if (mist.length) for (const p of db.prepare("SELECT id, taken_at AS op, lower(filename) AS naam FROM photos WHERE user_id = ? AND deleted_at IS NULL AND lower(filename) IN (SELECT value FROM json_each(?))").all(userId, JSON.stringify(mist)) as { id: number; op: number; naam: string }[])
      this.gezet.set(p.naam, (this.gezet.get(p.naam) ?? new Map<number, number>()).set(p.id, p.op));
    const uit = { albums: 0, gekozen: 0, mist: 0 };
    const zet = (naam: string, ids: Iterable<number>) => db.transaction(() => {
      const nieuw = db.prepare("INSERT OR IGNORE INTO albums (name, user_id) VALUES (?, ?)").run(naam, userId), album = db.prepare("SELECT id FROM albums WHERE name = ? AND user_id = ?").pluck().get(naam, userId) as number;
      if (nieuw.changes) binnen.zet("album", album);
      for (const id of ids) db.prepare("INSERT OR IGNORE INTO album_photos (album_id, photo_id) SELECT ?, id FROM photos WHERE id = ? AND user_id = ? AND deleted_at IS NULL").run(album, id, userId);
      uit.albums++;
    })();
    for (const [naam, namen] of this.albums) {
      const ids = new Set<number>(), zeker: number[] = [], vaker: [number, number][][] = [];
      for (const n of namen) { const er = [...(this.gezet.get(n) ?? [])]; if (!er.length) uit.mist++; else if (er.length === 1) { ids.add(er[0][0]); zeker.push(er[0][1]); } else vaker.push(er); }
      for (const er of vaker) { const ver = (op: number) => zeker.reduce((m, z) => Math.min(m, Math.abs(z - op)), Infinity); ids.add(er.sort((a, b) => ver(a[1]) - ver(b[1]))[0][0]); uit.gekozen++; }
      if (ids.size) zet(naam, ids);
    }
    for (const [naam, ids] of this.bijGedeeld) if (ids.size) zet(naam, ids);
    return uit;
  }
}
