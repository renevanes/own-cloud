/**
 * Wat er op de schijf van deze server staat, per onderdeel. Hier telt wat echt op de schijf staat (blokken), niet wat de database
 * zegt: zo klopt de optelsom met de vrije ruimte, en vallen resten op die nergens meer bij horen.
 */
import fs from "node:fs";
import path from "node:path";
import { config } from "../config.js";
import { db } from "../db.js";
import { removeUnreferencedFiles } from "../users.js";

export const ONDERDELEN = ["mail", "fotos", "videos", "bestanden", "kluis", "database", "app", "assistent", "import", "tijdelijk", "resten", "oud", "systeem"] as const;
export type Onderdeel = (typeof ONDERDELEN)[number];
export interface Schijf { totaal: number; vrij: number; gebruikt: number; delen: { id: Onderdeel; bytes: number; aantal: number }[]; gemeten: number }

const DAG = 864e5, OUD_NA = 30 * DAG;
/** Alleen namen die de cloud zelf aan de inhoud geeft (SHA-256): al het andere laten we met rust. */
const INHOUD = /^(?:mail\/(?:raw|attachments|outbox)|photos\/(?:originals|thumbs)|files)\/(?:.*\/)?[0-9a-f]{64}(?:\.[a-z0-9]{1,5})?$/;

/** Elk bestand onder een map, een paar tegelijk en zonder de cloud op te houden. `slaOver` krijgt elke map te zien. */
export async function loop(dir: string, zie: (file: string, st: fs.Stats) => void, slaOver: (dir: string, st: fs.Stats) => boolean = () => false) {
  const wacht = [dir];
  for (let map = wacht.pop(); map !== undefined; map = wacht.pop()) {
    let namen: fs.Dirent[];
    try { namen = await fs.promises.readdir(map, { withFileTypes: true }); } catch { continue; }
    for (let i = 0; i < namen.length; i += 64) await Promise.all(namen.slice(i, i + 64).map(async (d) => {
      const f = path.join(map!, d.name), st = await fs.promises.lstat(f).catch(() => null); // kan intussen weg zijn
      if (!st) return;
      if (st.isDirectory()) { if (!slaOver(f, st)) wacht.push(f); } else if (st.isFile()) zie(f, st);
    }));
  }
}
const opSchijf = (st: fs.Stats) => (st.blocks ?? 0) * 512;

/** Alles waar de database nog naar verwijst, plus wat nog naar de back-up moet. */
function inGebruik(): Set<string> {
  const uit = new Set<string>();
  const wachtrij = db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='blob_queue'").get() ? " UNION ALL SELECT rel FROM blob_queue" : "";
  for (const p of db.prepare(`SELECT raw_path AS p FROM messages WHERE raw_path IS NOT NULL UNION ALL SELECT path FROM attachments
    UNION ALL SELECT path FROM photos UNION ALL SELECT thumb_path FROM photos WHERE thumb_path IS NOT NULL
    UNION ALL SELECT raw_path FROM mail_outbox UNION ALL SELECT path FROM import_chunks UNION ALL SELECT path FROM kluis_delen
    UNION ALL SELECT path FROM files WHERE path IS NOT NULL${wachtrij}`).pluck().iterate() as Iterable<string>) uit.add(p);
  return uit;
}

interface Rest { rel: string; bytes: number }
async function meetGegevens(now: number) {
  const som = new Map<Onderdeel, { bytes: number; aantal: number }>(), resten: Rest[] = [], gezien = new Set<number>(), los: (Rest & { id: Onderdeel })[] = [];
  const tel = (id: Onderdeel, bytes: number) => { const s = som.get(id) ?? { bytes: 0, aantal: 0 }; s.bytes += bytes; s.aantal++; som.set(id, s); };
  await loop(config.dataDir, (f, st) => {
    // Eén bestand onder twee namen neemt maar één keer ruimte in.
    if (st.nlink > 1) { if (gezien.has(st.ino)) return; gezien.add(st.ino); }
    const rel = path.relative(config.dataDir, f).split(path.sep).join("/"), bytes = opSchijf(st), kop = rel.split("/")[0];
    const id: Onderdeel | null = kop === "mail" ? "mail" : kop === "photos" ? "fotos" : kop === "files" ? "bestanden" : kop === "import" ? "import" : kop === "ai-modellen" ? "assistent"
      : kop.startsWith("eigen-cloud.sqlite") ? "database" : kop === "orphans" ? "oud" : kop === "tmp" || kop === "spool" || kop.startsWith(".smtp-") ? "tijdelijk" : null;
    if (!id) return; // instellingen van de server: een paar kB, telt mee bij het systeem
    // Pas na een dag een rest: een bestand staat altijd even eerder op de schijf dan in de database.
    if (INHOUD.test(rel) && Math.max(st.mtimeMs, st.ctimeMs) < now - DAG) los.push({ rel, bytes, id }); else tel(id, bytes);
  });
  const gebruikt = inGebruik();
  const video = new Set(db.prepare("SELECT path FROM photos WHERE is_video = 1").pluck().all() as string[]), kluis = new Set(db.prepare("SELECT path FROM kluis_delen").pluck().all() as string[]);
  for (const r of los) {
    if (!gebruikt.has(r.rel)) { resten.push(r); tel("resten", r.bytes); }
    else tel(video.has(r.rel) ? "videos" : kluis.has(r.rel) ? "kluis" : r.id, r.bytes);
  }
  return { som, resten };
}

/** De applicatie verandert niet zolang hij draait: één keer meten is genoeg. */
let app: Promise<number> | null = null;
function meetApp(): Promise<number> {
  return app ??= (async () => {
    let n = 0;
    // In een container is alles buiten de gegevens de applicatie: het programma, en wat het nodig heeft voor video, pdf en tekstherkenning.
    const container = process.env.NODE_ENV === "production" && fs.existsSync("/.dockerenv"), root = container ? "/" : path.resolve(import.meta.dirname, "../.."), dev = fs.statSync(root).dev;
    await loop(root, (_f, st) => { n += opSchijf(st); }, (d, st) => st.dev !== dev || d === config.dataDir || ["/proc", "/sys", "/dev"].includes(d));
    return n;
  })();
}

let laatste: Schijf | null = null, bezig: Promise<Schijf> | null = null;
/** Even bewaard: alles langslopen kost op een volle schijf een paar seconden. */
export async function schijf(vers = false): Promise<Schijf> {
  if (laatste && !vers && Date.now() - laatste.gemeten < 5 * 60_000) return laatste;
  return bezig ??= (async () => {
    const now = Date.now(), [{ som }, appBytes] = await Promise.all([meetGegevens(now), meetApp()]);
    const s = fs.statfsSync(config.dataDir), totaal = s.blocks * s.bsize, vrij = s.bavail * s.bsize, gebruikt = totaal - vrij;
    som.set("app", { bytes: appBytes, aantal: 0 });
    let bekend = 0; for (const x of som.values()) bekend += x.bytes;
    som.set("systeem", { bytes: Math.max(0, gebruikt - bekend), aantal: 0 });
    return (laatste = { totaal, vrij, gebruikt, gemeten: now, delen: ONDERDELEN.flatMap((id) => { const x = som.get(id); return x?.bytes ? [{ id, ...x }] : []; }) });
  })().finally(() => { bezig = null; });
}
export const vergeet = () => { laatste = null; };

// ───────── Opruimen ─────────

/** Bestanden van de schijf die nergens meer bij horen. De database wordt vlak voor het wissen nog eens nagekeken. */
export async function wisResten(now = Date.now()): Promise<number> {
  const { resten } = await meetGegevens(now);
  let n = 0;
  for (let i = 0; i < resten.length; i += 100) {
    const deel = resten.slice(i, i + 100), nodig = inGebruikNu(deel.map((r) => r.rel));
    const weg = deel.filter((r) => !nodig.has(r.rel));
    removeUnreferencedFiles(weg.map((r) => r.rel));
    for (const r of weg) if (!fs.existsSync(path.join(config.dataDir, r.rel))) n += r.bytes;
    await new Promise((r) => setImmediate(r));
  }
  vergeet();
  return n;
}
/** Wat nog naar de back-up moet, blijft staan. */
function inGebruikNu(rels: string[]): Set<string> {
  if (!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='blob_queue'").get()) return new Set();
  const q = db.prepare("SELECT 1 FROM blob_queue WHERE rel = ?");
  return new Set(rels.filter((r) => q.get(r)));
}

/** Databases die bij een overname opzij zijn gezet (main.ts), ouder dan een maand. */
export function oudeDatabases(now = Date.now()): { map: string; bytes: number }[] {
  const base = path.join(config.dataDir, "orphans");
  let namen: string[]; try { namen = fs.readdirSync(base); } catch { return []; }
  return namen.flatMap((n) => {
    const map = path.join(base, n), st = fs.lstatSync(map);
    if (!st.isDirectory() || st.mtimeMs > now - OUD_NA) return [];
    return [{ map, bytes: fs.readdirSync(map).reduce((s, f) => s + opSchijf(fs.lstatSync(path.join(map, f))), 0) }];
  });
}
