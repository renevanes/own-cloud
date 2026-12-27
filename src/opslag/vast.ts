/**
 * Zelf overrulen: van een map of bestand kiezen of het altijd snel blijft of juist meteen goedkoop mag. Een keuze op een map geldt voor
 * alles erin, tot een map of bestand daaronder een eigen keuze heeft. Kiezen er twee iets anders voor dezelfde inhoud, dan wint snel.
 */
import type Database from "better-sqlite3";

export type Vast = "snel" | "goedkoop";
export function vasteBestanden(db: Database.Database): Map<string, Vast> {
  const uit = new Map<string, Vast>();
  if (!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='opslag_vast'").get() || !db.prepare("SELECT 1 FROM opslag_vast LIMIT 1").get()) return uit;
  const rijen = db.prepare(`WITH RECURSIVE t(id, wijze) AS (
      SELECT f.id, v.wijze FROM opslag_vast v JOIN files f ON f.id = v.file_id
      UNION ALL SELECT f.id, t.wijze FROM files f JOIN t ON f.parent_id = t.id WHERE f.id NOT IN (SELECT file_id FROM opslag_vast))
    SELECT f.path, t.wijze FROM t JOIN files f ON f.id = t.id WHERE f.path IS NOT NULL`).raw().iterate() as Iterable<[string, Vast]>;
  for (const [rel, w] of rijen) if (w === "snel" || !uit.has(rel)) uit.set(rel, w);
  return uit;
}
/** Hetzelfde voor één bestand: de eerste keuze omhoog, bij elke map waar deze inhoud in staat. */
export function vastVan(db: Database.Database, rel: string): Vast | undefined {
  if (!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='opslag_vast'").get() || !db.prepare("SELECT 1 FROM opslag_vast LIMIT 1").get()) return undefined;
  const op = db.prepare("SELECT f.parent_id AS ouder, v.wijze FROM files f LEFT JOIN opslag_vast v ON v.file_id = f.id WHERE f.id = ?");
  let uit: Vast | undefined;
  for (const id of db.prepare("SELECT id FROM files WHERE path = ?").pluck().all(rel) as number[]) {
    let r = op.get(id) as { ouder: number | null; wijze: Vast | null } | undefined;
    for (let i = 0; r && !r.wijze && r.ouder !== null && i < 200; i++) r = op.get(r.ouder) as typeof r;
    if (r?.wijze === "snel") return "snel";
    uit ??= r?.wijze ?? undefined;
  }
  return uit;
}
