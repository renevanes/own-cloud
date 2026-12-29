/**
 * Zelf overrulen: van een map of bestand kiezen of het altijd snel blijft, juist meteen goedkoop mag, of naar het archief gaat. Een keuze op
 * een map geldt voor alles erin, tot een map of bestand daaronder een eigen keuze heeft.
 *
 *   snel      altijd op de server
 *   gewoon    niet mee met de map waar het in staat: hier gelden de gewone regels
 *   goedkoop  zo snel mogelijk naar goedkope opslag
 *   archief   uit de weg, maar opent nog gewoon (src/opslag/archief)
 *   diep      het diepe archief: terughalen kan uren duren
 *
 * Kiezen er twee iets anders voor dezelfde inhoud, dan wint de snelste. Diep kan alleen als iedereen met deze inhoud dat koos: anders moet iemand
 * uren wachten op een bestand dat een ander archiveerde.
 */
import type Database from "better-sqlite3";

export const VAST = ["snel", "gewoon", "goedkoop", "archief", "diep"] as const;
export type Vast = (typeof VAST)[number];
/** `sinds`: wanneer iemand het archiveerde. */
export interface Gekozen { wijze: Vast; sinds?: number }

const tabel = (db: Database.Database, naam: string) => !!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(naam);
const leeg = (db: Database.Database) => !tabel(db, "opslag_vast") || !db.prepare("SELECT 1 FROM opslag_vast LIMIT 1").get();
/** Een nieuwere versie kan iets kennen wat wij niet kennen: dat is dan goedkoop. */
const ken = (w: string): Vast => ((VAST as readonly string[]).includes(w) ? (w as Vast) : "goedkoop");
const samen = (a: Gekozen | undefined, b: Gekozen): Gekozen => {
  if (!a) return b;
  const wijze = VAST[Math.min(VAST.indexOf(a.wijze), VAST.indexOf(b.wijze))], sinds = Math.max(a.sinds ?? 0, b.sinds ?? 0);
  return sinds && gearchiveerd(wijze) ? { wijze, sinds } : { wijze };
};
export const gearchiveerd = (w: string | null | undefined) => w === "archief" || w === "diep";

/** Alle bestanden waar een keuze voor geldt, met die keuze. */
export function gekozen(db: Database.Database): Map<string, Gekozen> {
  const uit = new Map<string, Gekozen>(), diep = new Map<string, number>();
  if (leeg(db)) return uit;
  // Een oudere databank heeft de tabel met sinds wanneer nog niet.
  const sinds = tabel(db, "opslag_archief") ? "(SELECT a.sinds FROM opslag_archief a WHERE a.file_id = v.file_id)" : "NULL";
  const rijen = db.prepare(`WITH RECURSIVE t(id, wijze, sinds) AS (
      SELECT f.id, v.wijze, ${sinds} FROM opslag_vast v JOIN files f ON f.id = v.file_id
      UNION ALL SELECT f.id, t.wijze, t.sinds FROM files f JOIN t ON f.parent_id = t.id WHERE f.id NOT IN (SELECT file_id FROM opslag_vast))
    SELECT f.path, t.wijze, t.sinds FROM t JOIN files f ON f.id = t.id WHERE f.path IS NOT NULL`).raw().iterate() as Iterable<[string, string, number | null]>;
  for (const [rel, w, op] of rijen) {
    const wijze = ken(w); if (wijze === "diep") diep.set(rel, (diep.get(rel) ?? 0) + 1);
    uit.set(rel, samen(uit.get(rel), gearchiveerd(wijze) ? { wijze, sinds: op ?? 0 } : { wijze }));
  }
  if (diep.size) for (const [rel, n] of db.prepare("SELECT path, COUNT(*) FROM files WHERE path IN (SELECT value FROM json_each(?)) GROUP BY path").raw().iterate(JSON.stringify([...diep.keys()])) as Iterable<[string, number]>)
    if (n > diep.get(rel)! && uit.get(rel)!.wijze === "diep") uit.set(rel, { ...uit.get(rel)!, wijze: "archief" });
  // Een foto gaat pas diep als zijn kleine voorbeeld bewaard is: dat moet altijd te zien blijven (archief/beeld.ts).
  if (diep.size && tabel(db, "archief_beeld")) for (const rel of zonderBeeld(db, [...diep.keys()])) if (uit.get(rel)!.wijze === "diep") uit.set(rel, { ...uit.get(rel)!, wijze: "archief" });
  return uit;
}
const PLAATJE = JSON.stringify(["jpg", "jpeg", "png", "webp", "avif", "bmp", "gif", "tif", "tiff", "heic", "heif"]);
/** Welke van deze bestanden een plaatje zijn waarvan het voorbeeld nog bewaard moet worden. */
export const zonderBeeld = (db: Database.Database, rels: string[], max = -1) => db.prepare(`SELECT DISTINCT f.path FROM json_each(?) j JOIN files f ON f.path = j.value
  WHERE f.size <= 25e6 AND EXISTS (SELECT 1 FROM json_each('${PLAATJE}') e WHERE f.name LIKE '%.' || e.value) AND NOT EXISTS (SELECT 1 FROM archief_beeld b WHERE b.sha256 = f.sha256) LIMIT ?`).pluck().all(JSON.stringify(rels), max) as string[];
export const vasteBestanden = (db: Database.Database) => new Map([...gekozen(db)].map(([rel, k]) => [rel, k.wijze]));

/** Hetzelfde voor één bestand: de eerste keuze omhoog, bij elke map waar deze inhoud in staat. */
export function gekozenVoor(db: Database.Database, rel: string): Gekozen | undefined {
  if (leeg(db)) return undefined;
  const van = keuzeVoor(db), keuzes = (db.prepare("SELECT id FROM files WHERE path = ?").pluck().all(rel) as number[]).map((id) => van(id));
  const uit = keuzes.reduce<Gekozen | undefined>((a, k) => (k ? samen(a, k) : a), undefined);
  return uit?.wijze === "diep" && keuzes.some((k) => !k) ? { ...uit, wijze: "archief" } : uit;
}
export const vastVan = (db: Database.Database, rel: string) => gekozenVoor(db, rel)?.wijze;

export interface Keus extends Gekozen { /** De map (of het bestand zelf) waar de keuze op staat. */ van: number }
/** Welke keuze voor een map of bestand geldt. Maak hem één keer voor een hele lijst: zonder keuzes in deze cloud vraagt hij dan niets meer. */
export function keuzeVoor(db: Database.Database): (id: number | null) => Keus | undefined {
  if (leeg(db)) return () => undefined;
  const op = db.prepare("SELECT f.parent_id AS ouder, v.wijze FROM files f LEFT JOIN opslag_vast v ON v.file_id = f.id WHERE f.id = ?");
  const sinds = tabel(db, "opslag_archief") ? db.prepare("SELECT sinds FROM opslag_archief WHERE file_id = ?").pluck() : null;
  return (id) => {
    for (let at = id, i = 0; at !== null && i < 200; i++) {
      const r = op.get(at) as { ouder: number | null; wijze: string | null } | undefined; if (!r) return undefined;
      if (r.wijze) { const wijze = ken(r.wijze); return gearchiveerd(wijze) ? { wijze, van: at, sinds: (sinds?.get(at) as number | undefined) ?? 0 } : { wijze, van: at }; }
      at = r.ouder;
    }
    return undefined;
  };
}
