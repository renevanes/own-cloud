/**
 * Wat er op de schijf van deze server staat, per onderdeel. Hier telt wat echt op de schijf staat (blokken), niet wat de database
 * zegt: zo klopt de optelsom met de vrije ruimte, en vallen resten op die nergens meer bij horen.
 */
import fs from "node:fs";
import path from "node:path";
import { config } from "../config.js";
import { db } from "../db.js";
import { staatHier } from "../ingepakt.js";
import { ernaast } from "../leesdraad.js";
import { removeUnreferencedFiles } from "../users.js";

export const ONDERDELEN = ["mail", "fotos", "videos", "bestanden", "kluis", "appbackups", "database", "app", "assistent", "import", "tijdelijk", "resten", "oud", "systeem"] as const;
export type Onderdeel = (typeof ONDERDELEN)[number];
export interface Schijf { totaal: number; vrij: number; gebruikt: number; delen: { id: Onderdeel; bytes: number; aantal: number }[]; gemeten: number; /** Zoveel scheelt inpakken, en dubbele inhoud maar één keer bewaren. */ gespaard: number }

const DAG = 864e5, OUD_NA = 30 * DAG;
/** Alleen namen die de cloud zelf aan de inhoud geeft (SHA-256): al het andere laten we met rust. */
const INHOUD = /^(?:mail\/(?:raw|attachments|outbox)|photos\/(?:originals|thumbs)|files)\/(?:.*\/)?[0-9a-f]{64}(?:\.[a-z0-9]{1,5})?$/;
/** Zo'n bestand dat nog niet af was: stopt de server tijdens het ophalen, in- of uitpakken, dan blijft dit liggen en maakt niemand het af. */
const HALF = /^(?:mail\/(?:raw|attachments|outbox)|photos\/(?:originals|thumbs)|files)\/(?:.*\/)?[0-9a-f]{64}(?:\.[a-z0-9]{1,5})?(?:\.gz|\.[0-9a-f]{8}|\.koppel)\.part$/;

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

const PER = 2000, adem = () => new Promise<void>((r) => setImmediate(r));
/**
 * Alles waar de database nog naar verwijst, plus wat nog naar de back-up moet. Met de grootte, voor wat ingepakt kan zijn. Naast de cloud (leesdraad.ts)
 * en in stukjes: in een grote cloud zijn het er honderdduizenden, en als de schijf het druk heeft stond je cloud daar tellen lang van stil.
 */
async function inGebruik() {
  const uit = new Map<string, number>(), video = new Set<string>(), kluis = new Set<string>(), apps = new Set<string>();
  const bij = (p: string | null, n: number | null) => { if (p && (n || !uit.has(p))) uit.set(p, Math.max(uit.get(p) ?? 0, n ?? 0)); };
  // Mail uit de index waar de plek en de grootte in staan: de tabel met berichten zelf lezen (met alle teksten) zou een grote cloud lang stilzetten.
  const mail = (waar: string) => ernaast(`SELECT size, raw_path, id FROM messages INDEXED BY messages_inpakken WHERE raw_path IS NOT NULL AND ${waar} LIMIT ${PER}`).raw<[number | null, string, number]>();
  const zonder = mail("size IS NULL AND (raw_path, id) > (?, ?) ORDER BY raw_path, id"), met = mail("(size, raw_path, id) > (?, ?, ?) ORDER BY size, raw_path, id");
  for (const [q, begin] of [[zonder, ["", 0]], [met, [-1, "", 0]]] as const) for (let na: readonly unknown[] | null = begin; na;) {
    const l: [number | null, string, number][] = await q.all(...na), laatste = l.at(-1);
    for (const [n, p] of l) bij(p, n);
    na = laatste && l.length === PER ? laatste.slice(-begin.length) : null;
  }
  const langs = async (tabel: string, kolommen: string[], zie: (p: string | null, n: number | null) => void) => {
    const q = ernaast(`SELECT rowid, ${kolommen.join(", ")} FROM ${tabel} WHERE rowid > ? ORDER BY rowid LIMIT ${PER}`).raw<[number, string | null, number | null]>();
    for (let na: number | null = 0; na !== null;) {
      const l: [number, string | null, number | null][] = await q.all(na);
      for (const [, p, n] of l) zie(p, n);
      na = l.length === PER ? l.at(-1)![0] : null;
    }
  };
  for (const t of ["attachments", "files", "file_versions"]) await langs(t, ["path", "size"], bij);
  await langs("photos", ["path", "is_video"], (p, film) => { bij(p, 0); if (p && film) video.add(p); });
  await langs("photos", ["thumb_path"], (p) => bij(p, 0));
  await langs("kluis_delen", ["path"], (p) => { bij(p, 0); if (p) kluis.add(p); });
  await langs("appbackup_delen", ["path"], (p) => { bij(p, 0); if (p) apps.add(p); });
  await langs("archief_beeld", ["path"], (p) => bij(p, 0));
  await langs("import_chunks", ["path"], (p) => bij(p, 0));
  for (const t of ["mail_outbox", "mail_wacht"]) await langs(t, ["raw_path"], (p) => bij(p, 0));
  if (db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='blob_queue'").get()) await langs("blob_queue", ["rel"], (p) => bij(p, 0));
  return { gebruikt: uit, video, kluis, apps };
}

interface Rest { rel: string; bytes: number; ingepakt: boolean; jong: boolean }
async function meetGegevens(now: number) {
  const som = new Map<Onderdeel, { bytes: number; aantal: number }>(), resten: Rest[] = [], gezien = new Set<number>(), los: (Rest & { id: Onderdeel })[] = []; let gespaard = 0;
  const tel = (id: Onderdeel, bytes: number) => { const s = som.get(id) ?? { bytes: 0, aantal: 0 }; s.bytes += bytes; s.aantal++; som.set(id, s); };
  await loop(config.dataDir, (f, st) => {
    // Eén bestand onder twee namen neemt maar één keer ruimte in.
    if (st.nlink > 1) { if (gezien.has(st.ino)) { gespaard += opSchijf(st); return; } gezien.add(st.ino); }
    const naam = path.relative(config.dataDir, f).split(path.sep).join("/"), ingepakt = /^(mail|files)\/.*\.gz$/.test(naam), rel = ingepakt ? naam.slice(0, -3) : naam, bytes = opSchijf(st), kop = rel.split("/")[0];
    const id: Onderdeel | null = kop === "mail" ? "mail" : kop === "photos" ? "fotos" : kop === "files" ? "bestanden" : kop === "import" ? "import" : kop === "ai-modellen" || kop === "spraak-model" ? "assistent"
      : kop.startsWith("eigen-cloud.sqlite") ? "database" : kop === "orphans" ? "oud" : kop === "tmp" || kop === "voorbeeld" || kop === "spool" || kop.startsWith(".smtp-") ? "tijdelijk" : null;
    if (!id) return; // instellingen van de server: een paar kB, telt mee bij het systeem
    // Pas na een dag een rest: een bestand staat altijd even eerder op de schijf dan in de database.
    const jong = Math.max(st.mtimeMs, st.ctimeMs) >= now - DAG;
    if (INHOUD.test(rel) ? ingepakt || !jong : !jong && HALF.test(rel)) los.push({ rel, bytes, id, ingepakt, jong }); else tel(id, bytes);
  });
  const { gebruikt, video, kluis, apps } = await inGebruik(); let nr = 0;
  for (const r of los) {
    if (++nr % PER === 0) await adem();
    if (r.ingepakt) gespaard += Math.max(0, Math.ceil((gebruikt.get(r.rel) ?? 0) / 4096) * 4096 - r.bytes);
    if (!gebruikt.has(r.rel) && !r.jong) { resten.push(r); tel("resten", r.bytes); }
    else tel(video.has(r.rel) ? "videos" : kluis.has(r.rel) ? "kluis" : apps.has(r.rel) ? "appbackups" : r.id, r.bytes);
  }
  return { som, resten, gespaard };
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
    const now = Date.now(), [{ som, gespaard }, appBytes] = await Promise.all([meetGegevens(now), meetApp()]);
    const s = fs.statfsSync(config.dataDir), totaal = s.blocks * s.bsize, vrij = s.bavail * s.bsize, gebruikt = totaal - vrij;
    som.set("app", { bytes: appBytes, aantal: 0 });
    let bekend = 0; for (const x of som.values()) bekend += x.bytes;
    som.set("systeem", { bytes: Math.max(0, gebruikt - bekend), aantal: 0 });
    return (laatste = { totaal, vrij, gebruikt, gespaard, gemeten: now, delen: ONDERDELEN.flatMap((id) => { const x = som.get(id); return x?.bytes ? [{ id, ...x }] : []; }) });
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
    for (const r of weg) if (!staatHier(path.join(config.dataDir, r.rel))) n += r.bytes;
    await adem();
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
    if (!st.isDirectory() || st.mtimeMs > now - OUD_NA || !fs.existsSync(path.join(map, "eigen-cloud.sqlite"))) return []; // zonder database staat er alleen nog een klein uittreksel (cluster/oudedatabase.ts)
    return [{ map, bytes: fs.readdirSync(map).reduce((s, f) => s + opSchijf(fs.lstatSync(path.join(map, f))), 0) }];
  });
}
