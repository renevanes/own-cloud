/**
 * Wat er op de schijf van deze server staat, per onderdeel. Hier telt wat echt op de schijf staat (blokken), niet wat de database
 * zegt: zo klopt de optelsom met de vrije ruimte, en vallen resten op die nergens meer bij horen.
 */
import fs from "node:fs";
import path from "node:path";
import { SERVER_MIN, doetMee } from "../cluster/lagen.js";
import { config } from "../config.js";
import { db } from "../db.js";
import { staatHier } from "../ingepakt.js";
import { ernaast } from "../leesdraad.js";
import { removeUnreferencedFiles } from "../users.js";
import { haaldeBinnen } from "./onderweg.js";
import { laatsteMeting, onthoud, vorigPunt } from "./verloop.js";

export const ONDERDELEN = ["mail", "bijlagen", "fotos", "videos", "bestanden", "versies", "weg", "kluis", "appbackups", "database", "app", "assistent", "virus", "import", "tijdelijk", "resten", "oud", "overig", "systeem"] as const;
export type Onderdeel = (typeof ONDERDELEN)[number];
export interface Schijf { totaal: number; vrij: number; gebruikt: number; delen: { id: Onderdeel; bytes: number; aantal: number }[]; gemeten: number; /** Zoveel scheelt inpakken, en dubbele inhoud maar één keer bewaren. */ gespaard: number;
  /** Grote bestanden die lang niet open waren. Die kunnen ook alleen in de opslag staan (cluster/lagen.ts). */ lang?: { bytes: number; aantal: number };
  /** Lege plek in het bestand van de database. Die wordt opnieuw gebruikt, maar komt niet vrij op de schijf. */ leeg?: number }
/** Hoe hard er gemeten wordt. Een vaste ronde geeft `adem` (druk.ts) mee: dan steeds een klein stukje, met rust ertussen. */
export type Rust = () => Promise<void>;

const DAG = 864e5, OUD_NA = 30 * DAG, LANG_NIET = 90 * DAG;
/** Alleen namen die de cloud zelf aan de inhoud geeft (SHA-256): al het andere laten we met rust. */
const INHOUD = /^(?:mail\/(?:raw|attachments|outbox)|photos\/(?:originals|thumbs)|files)\/(?:.*\/)?[0-9a-f]{64}(?:\.[a-z0-9]{1,5})?$/;
/** Zo'n bestand dat nog niet af was: stopt de server tijdens het ophalen, in- of uitpakken, dan blijft dit liggen en maakt niemand het af. */
const HALF = /^(?:mail\/(?:raw|attachments|outbox)|photos\/(?:originals|thumbs)|files)\/(?:.*\/)?[0-9a-f]{64}(?:\.[a-z0-9]{1,5})?(?:\.gz|\.[0-9a-f]{8}|\.koppel)\.part$/;

/** Elk bestand onder een map, een paar tegelijk en zonder de cloud op te houden. `slaOver` krijgt elke map te zien. */
export async function loop(dir: string, zie: (file: string, st: fs.Stats) => void, slaOver: (dir: string, st: fs.Stats) => boolean = () => false, rust?: Rust) {
  const wacht = [dir], per = rust ? 8 : 64;
  for (let map = wacht.pop(); map !== undefined; map = wacht.pop()) {
    let namen: fs.Dirent[];
    try { namen = await fs.promises.readdir(map, { withFileTypes: true }); } catch { continue; }
    for (let i = 0; i < namen.length; i += per) {
      const van = performance.now();
      await Promise.all(namen.slice(i, i + per).map(async (d) => {
        const f = path.join(map!, d.name), st = await fs.promises.lstat(f).catch(() => null); // kan intussen weg zijn
        if (!st) return;
        if (st.isDirectory()) { if (!slaOver(f, st)) wacht.push(f); } else if (st.isFile()) zie(f, st);
      }));
      // Drie keer zo lang rusten als kijken: ook een trage schijf blijft dan voor de mensen.
      if (rust) { await new Promise((k) => setTimeout(k, Math.min(1000, 3 * (performance.now() - van)))); await rust(); }
    }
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
  const langsMail = async (zie: (p: string, n: number | null, id: number) => void) => {
    for (const [q, begin] of [[zonder, ["", 0]], [met, [-1, "", 0]]] as const) for (let na: readonly unknown[] | null = begin; na;) {
      const l: [number | null, string, number][] = await q.all(...na), laatste = l.at(-1);
      for (const [n, p, id] of l) zie(p, n, id);
      na = laatste && l.length === PER ? laatste.slice(-begin.length) : null;
    }
  };
  type Rij = [number, string | null, number | null, number | null];
  const langs = async (tabel: string, kolommen: string[], zie: (p: string | null, n: number | null, extra: number | null) => void, waar = "1") => {
    const q = ernaast(`SELECT rowid, ${kolommen.join(", ")} FROM ${tabel} WHERE rowid > ? AND ${waar} ORDER BY rowid LIMIT ${PER}`).raw<Rij>();
    for (let na: number | null = 0; na !== null;) {
      const l: Rij[] = await q.all(na);
      for (const [, p, n, extra] of l) zie(p, n, extra);
      na = l.length === PER ? l.at(-1)![0] : null;
    }
  };
  // Eerst wat alleen nog bij een oude versie of iets uit een prullenbak hoort. Daarna valt af wat iets anders ook gebruikt: opruimen levert daar niets op.
  const alleen = new Map<string, "versies" | "weg">(), weg = new Set<number>(), inPrullenbak = ernaast("SELECT id FROM messages INDEXED BY messages_folder_date WHERE folder = ?").pluck<number>();
  const gooide = (p: string | null) => { if (p) alleen.set(p, "weg"); }, leeft = (p: string | null, n: number | null = 0) => { bij(p, n); if (p) alleen.delete(p); };
  await langs("file_versions", ["path", "size"], (p, n) => { bij(p, n); if (p) alleen.set(p, "versies"); });
  for (const map of ["trash", "spam"]) for (const id of await inPrullenbak.all(map)) weg.add(id);
  if (weg.size) { await langsMail((p, _n, id) => { if (weg.has(id)) gooide(p); }); await langs("attachments", ["path", "size", "message_id"], (p, _n, id) => { if (weg.has(id!)) gooide(p); }); }
  for (const [t, kolom] of [["files", "path"], ["photos", "path"], ["photos", "thumb_path"]]) await langs(t, [kolom], gooide, "deleted_at IS NOT NULL");
  await langsMail((p, n, id) => (weg.has(id) ? bij : leeft)(p, n));
  await langs("attachments", ["path", "size", "message_id"], (p, n, id) => (weg.has(id!) ? bij : leeft)(p, n));
  await langs("files", ["path", "size", "deleted_at"], (p, n, op) => (op ? bij : leeft)(p, n));
  await langs("photos", ["path", "is_video", "deleted_at"], (p, film, op) => { (op ? bij : leeft)(p, 0); if (p && film) video.add(p); });
  await langs("photos", ["thumb_path", "deleted_at"], (p, op) => (op ? bij : leeft)(p, 0));
  await langs("kluis_delen", ["path"], (p) => { leeft(p); if (p) kluis.add(p); });
  await langs("appbackup_delen", ["path"], (p) => { leeft(p); if (p) apps.add(p); });
  for (const t of ["archief_beeld", "import_chunks"]) await langs(t, ["path"], (p) => leeft(p));
  for (const t of ["mail_outbox", "mail_wacht"]) await langs(t, ["raw_path"], (p) => leeft(p));
  if (db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='blob_queue'").get()) await langs("blob_queue", ["rel"], (p) => bij(p, 0));
  return { gebruikt: uit, video, kluis, apps, alleen };
}

interface Rest { rel: string; bytes: number; ingepakt: boolean; jong: boolean }
async function meetGegevens(now: number, rust?: Rust) {
  const som = new Map<Onderdeel, { bytes: number; aantal: number }>(), resten: Rest[] = [], gezien = new Set<number>(), los: (Rest & { id: Onderdeel; stil: boolean })[] = [], lang = { bytes: 0, aantal: 0 }; let gespaard = 0;
  const tel = (id: Onderdeel, bytes: number) => { const s = som.get(id) ?? { bytes: 0, aantal: 0 }; s.bytes += bytes; s.aantal++; som.set(id, s); };
  await loop(config.dataDir, (f, st) => {
    // Eén bestand onder twee namen neemt maar één keer ruimte in.
    if (st.nlink > 1) { if (gezien.has(st.ino)) { gespaard += opSchijf(st); return; } gezien.add(st.ino); }
    const naam = path.relative(config.dataDir, f).split(path.sep).join("/"), ingepakt = /^(mail|files)\/.*\.gz$/.test(naam), rel = ingepakt ? naam.slice(0, -3) : naam, bytes = opSchijf(st), kop = rel.split("/")[0];
    const id: Onderdeel | null = rel.startsWith("mail/attachments/") ? "bijlagen" : kop === "mail" ? "mail" : kop === "photos" ? "fotos" : kop === "files" ? "bestanden" : kop === "import" ? "import" : kop === "ai-modellen" || kop === "spraak-model" ? "assistent" : kop === "virus" ? "virus"
      : kop.startsWith("eigen-cloud.sqlite") ? "database" : kop === "orphans" ? "oud" : kop === "tmp" || kop === "voorbeeld" || kop === "spool" || kop.startsWith(".smtp-") ? "tijdelijk" : "overig";
    // Pas na een dag een rest: een bestand staat altijd even eerder op de schijf dan in de database.
    const jong = Math.max(st.mtimeMs, st.ctimeMs) >= now - DAG;
    if (INHOUD.test(rel) || (!jong && HALF.test(rel))) los.push({ rel, bytes, id, ingepakt, jong, stil: st.size >= SERVER_MIN && Math.max(st.atimeMs, st.mtimeMs) < now - LANG_NIET && doetMee(rel) }); else tel(id, bytes);
  }, undefined, rust);
  const { gebruikt, video, kluis, apps, alleen } = await inGebruik(); let nr = 0;
  for (const r of los) {
    if (++nr % PER === 0) await adem();
    if (r.ingepakt) gespaard += Math.max(0, Math.ceil((gebruikt.get(r.rel) ?? 0) / 4096) * 4096 - r.bytes);
    if (!gebruikt.has(r.rel) && !r.jong) { resten.push(r); tel("resten", r.bytes); }
    else if (alleen.has(r.rel)) tel(alleen.get(r.rel)!, r.bytes);
    else { if (r.stil) { lang.bytes += r.bytes; lang.aantal++; } tel(video.has(r.rel) ? "videos" : kluis.has(r.rel) ? "kluis" : apps.has(r.rel) ? "appbackups" : r.id, r.bytes); }
  }
  return { som, resten, gespaard, lang };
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

let laatste: Schijf | null = laatsteMeting(), snel: Promise<Schijf> | null = null, rustig: Promise<Schijf> | null = null;
const VERS_MS = 5 * 60_000;
/** Lege plek in de database: na het wissen van mail wordt dat bestand niet kleiner. */
const leegInDatabase = () => (db.pragma("freelist_count", { simple: true }) as number) * (db.pragma("page_size", { simple: true }) as number);
async function meet(rust?: Rust): Promise<Schijf> {
  const now = Date.now(), [{ som, gespaard, lang }, appBytes] = await Promise.all([meetGegevens(now, rust), meetApp()]);
  const s = fs.statfsSync(config.dataDir), totaal = s.blocks * s.bsize, vrij = s.bavail * s.bsize, gebruikt = totaal - vrij;
  som.set("app", { bytes: appBytes, aantal: 0 });
  let bekend = 0; for (const x of som.values()) bekend += x.bytes;
  som.set("systeem", { bytes: Math.max(0, gebruikt - bekend), aantal: 0 });
  laatste = { totaal, vrij, gebruikt, gespaard, gemeten: now, lang, leeg: leegInDatabase(), delen: ONDERDELEN.flatMap((id) => { const x = som.get(id); return x?.bytes ? [{ id, ...x }] : []; }) };
  onthoud(laatste, haaldeBinnen(vorigPunt(now) ?? now, now));
  return laatste;
}
/** Even bewaard: alles langslopen kost op een volle schijf een paar seconden. */
export async function schijf(vers = false): Promise<Schijf> {
  if (laatste && !vers && Date.now() - laatste.gemeten < VERS_MS) return laatste;
  return snel ??= meet().finally(() => { snel = null; });
}
/** Hetzelfde op de achtergrond: duurt langer, maar de cloud merkt er niets van. */
export const meetRustig = (rust: Rust): Promise<Schijf> => rustig ??= meet(rust).finally(() => { rustig = null; });
/** De laatste meting, ook als die al ouder is. null: nog nooit, of er is net iets opgeruimd. */
export const gemeten = () => laatste;
export const metenBezig = () => !!(snel ?? rustig);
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
