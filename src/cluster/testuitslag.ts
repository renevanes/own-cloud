/**
 * Wat een back-uptest waard is. Een test die niets terugvond, bewijst niets: die heet "leeg", en telt nergens als gelukt. Alles wat iets met de
 * laatste test doet (het ritme, Gezondheid, het scherm Back-uptests, de console) leest hem hier, zodat overal hetzelfde staat.
 *
 * De eigen tests van je cloud zijn gebeurtenissen van de soort `drill`. Een test die buiten je cloud liep is `drill-buiten` (buitentest.ts).
 */
import type Database from "better-sqlite3";

export type Oordeel = "goed" | "leeg" | "mis";
/** Zo staat het oordeel in de gebeurtenis. */
export const NIVEAU = { goed: "info", leeg: "warn", mis: "error" } as const;

/** Wat er van mensen in een cloud staat. Is dit allemaal leeg, dan valt er niets terug te halen. */
const VAN_MENSEN = ["messages", "events", "photos", "files", "contacts", "tasks", "user_notes", "kluis_items"];
export function heeftInhoud(db: Database.Database): boolean {
  const er = new Set(db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").pluck().all() as string[]); // een oudere back-up kent niet elke tabel
  return VAN_MENSEN.some((t) => er.has(t) && !!db.prepare(`SELECT 1 FROM ${t} LIMIT 1`).get());
}
/** Zoveel is er terug te halen. */
export interface Inhoud { mails: number; afspraken: number; fotos: number; bestanden: number }
export function telInhoud(db: Database.Database): Inhoud {
  const tel = (t: string) => db.prepare(`SELECT COUNT(*) FROM ${t}`).pluck().get() as number;
  return { mails: tel("messages"), afspraken: tel("events"), fotos: tel("photos"), bestanden: tel("files") };
}

/** Kwam er uit deze opslag niets terug? Oudere uitslagen zeggen het alleen in een zin. */
export function plekLeeg(r: { ok?: unknown; leeg?: unknown; detail?: unknown; blobs?: { total?: number } | null }): boolean {
  if (!r.ok) return false;
  if (typeof r.leeg === "boolean") return r.leeg;
  return !r.blobs?.total && /(^|\D)0 mails, 0 afspraken, 0 foto's(?!, [1-9]\d* in Bestanden)/.test(String(r.detail ?? ""));
}
const lijst = (data: string | null): { ok?: unknown }[] => { try { const l = JSON.parse(data ?? "[]"); return Array.isArray(l) ? l : []; } catch { return []; } };
export function oordeel(level: string, data: string | null): Oordeel {
  if (level === "error") return "mis";
  return level === "warn" || lijst(data).some(plekLeeg) ? "leeg" : "goed";
}

export interface Test { id: number; ts: number; level: string; message: string; data: string | null; oordeel: Oordeel }
type Rij = Omit<Test, "oordeel">;
/** De laatste eigen test van je cloud. `level` klopt ook bij een lege test van vóór dit bestand. */
export function laatsteTest(db: Database.Database): Test | null {
  const r = db.prepare("SELECT id, ts, level, message, data FROM cluster_events WHERE kind = 'drill' ORDER BY id DESC LIMIT 1").get() as Rij | undefined;
  if (!r) return null;
  const o = oordeel(r.level, r.data);
  return { ...r, level: NIVEAU[o], oordeel: o };
}
/** Voor de console, zonder alles wat eruit kwam. */
export const laatsteTestKort = (db: Database.Database) => { const t = laatsteTest(db); return t && { ts: t.ts, level: t.level, message: t.message }; };
/** Wanneer er voor het laatst echt iets terugkwam. */
export function laatstGelukt(db: Database.Database): number | null {
  for (const r of db.prepare("SELECT ts, level, data FROM cluster_events WHERE kind = 'drill' AND level = 'info' ORDER BY id DESC").iterate() as IterableIterator<Rij>) if (oordeel(r.level, r.data) === "goed") return r.ts;
  return null;
}
