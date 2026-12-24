import fs from "node:fs";
import path from "node:path";
import { pipeline } from "node:stream/promises";
import yauzl from "yauzl";
import { Transform } from "node:stream";
import { db } from "../db.js";
import { importIcs } from "../calendar/ics.js";
import { gmailLabelsToOptions, importGmailMbox, plaatsVoorMap } from "./gmail.js";
import { importTakeoutPhotos } from "./photos.js";
import { isMediaFile } from "../photos/store.js";
import { storeRawMessage } from "../mail/store.js";
import { config } from "../config.js";
import { importVCards } from "../dav.js";
import { importKeep, importTasks, NOTITIE, NOTITIE_BIJLAGE, TAKEN, type Lijstjes } from "./keep.js";

export interface ImportProgress {
  phase: "uitpakken" | "mail" | "agenda" | "contacten" | "notities" | "foto's" | "klaar";
  file?: string;
  mail: { done: number; added: number; skipped: number; failed: number };
  calendar: { calendars: number; added: number; updated: number };
  contacts?: { added: number; skipped: number; failed: number };
  notes?: Lijstjes;
  tasks?: Lijstjes;
  photos: { done: number; added: number; duplicates: number; failed: number };
  log: string[];
}

export function newProgress(): ImportProgress {
  return { phase: "uitpakken", mail: { done: 0, added: 0, skipped: 0, failed: 0 }, calendar: { calendars: 0, added: 0, updated: 0 }, photos: { done: 0, added: 0, duplicates: 0, failed: 0 }, log: [] };
}

export function importCalendarText(name: string, text: string, userId = 1, preserveAfter?: number) {
  const clean = name.replace(/\.ics$/i, "").replace(/@.*$/, "") || "Geïmporteerd";
  let cal = db.prepare("SELECT id FROM calendars WHERE name = ? AND user_id = ? AND id NOT IN (SELECT calendar_id FROM agenda_volgen)").get(clean, userId) as { id: number } | undefined;
  if (!cal) {
    const colors = ["#3f6f4a", "#2f6f8f", "#8a5a9e", "#c2810c", "#b3392f", "#4f7d7a"];
    const color = colors[(db.prepare("SELECT COUNT(*) AS n FROM calendars WHERE user_id = ?").get(userId) as { n: number }).n % colors.length];
    cal = { id: Number(db.prepare("INSERT INTO calendars (name, color, user_id) VALUES (?, ?, ?)").run(clean, color, userId).lastInsertRowid) };
  }
  return { name: clean, ...importIcs(text, cal.id, userId, { preserveAfter }) };
}

/** De map waar een bestand in een zip in staat. */
const ouder = (name: string) => name.split("/").at(-2)?.replace(/\.(mbox|sbd)$/i, "") || undefined;
/** Een los .mbox-bestand heet van alles; alleen een naam die we kennen (Verzonden, Prullenbak) bepaalt de map. */
const bekend = (naam: string) => (plaatsVoorMap(naam).labels ? undefined : naam);
function isMbox(file: string) {
  const fd = fs.openSync(file, "r"), begin = Buffer.alloc(5);
  try { fs.readSync(fd, begin, 0, 5, 0); } finally { fs.closeSync(fd); }
  return begin.toString("latin1") === "From ";
}
const MAX_VCF = 50 * 1024 ** 2;

/** Herkent Takeout-paden in alle talen die Google gebruikt voor Foto's. */
const PHOTOS_ROOT = /(^|\/)(Google Photos?|Google Foto(?:['’_]?s)?)\//i;

function openZip(file: string): Promise<yauzl.ZipFile> {
  return new Promise((res, rej) => yauzl.open(file, { lazyEntries: true, autoClose: true }, (e, z) => (e ? rej(e) : res(z!))));
}

function entryStream(zip: yauzl.ZipFile, entry: yauzl.Entry): Promise<NodeJS.ReadableStream> {
  return new Promise((res, rej) => zip.openReadStream(entry, (e, s) => (e ? rej(e) : res(s!))));
}

/**
 * Verwerkt Takeout-zips (en losse .mbox/.eml/.ics/.vcf-bestanden), en zips met mail uit Apple Mail, Thunderbird of Proton.
 * Mail en agenda worden direct geïmporteerd; foto's worden eerst uit álle zips verzameld,
 * omdat Google een foto en zijn metadata soms over verschillende zips verdeelt.
 */
export async function processTakeout(files: { path: string; name: string }[], workDir: string, p: ImportProgress, onUpdate: () => void, userId = 1, opts: { preserveAfter?: number; cancelled?: () => boolean } = {}) {
  const staging = path.join(workDir, `staging-${Date.now()}`);
  const photosDir = path.join(staging, "photos");
  fs.mkdirSync(photosDir, { recursive: true });
  const cancelled = () => !!opts.cancelled?.();
  const disk = fs.statfsSync(workDir);
  const maxExpanded = Math.max(0, Math.min(Number(process.env.EIGEN_MAX_EXPANDED_BYTES ?? 32 * 1024 ** 3), disk.bavail * disk.bsize - 64 * 1024 ** 2));
  let expanded = 0, entries = 0;
  const safeEntry = async (zip: yauzl.ZipFile, entry: yauzl.Entry) => {
    const limit = /\.ics$/i.test(entry.fileName) ? 10 * 1024 ** 2 : /\.vcf$/i.test(entry.fileName) ? MAX_VCF : TAKEN.test(entry.fileName) ? 20 * 1024 ** 2 : /\.json$/i.test(entry.fileName) ? 2 * 1024 ** 2 : maxExpanded;
    let bytes = 0;
    const source = await entryStream(zip, entry);
    const guard = new Transform({ transform(chunk: Buffer, _e, cb) {
      bytes += chunk.length; expanded += chunk.length;
      if (cancelled()) return cb(new Error("IMPORT_CANCELLED"));
      if (bytes > limit || expanded > maxExpanded) return cb(new Error("Uitgepakt bestand is te groot voor de beschikbare ruimte"));
      cb(null, chunk);
    } });
    source.on("error", (e) => guard.destroy(e)); guard.on("close", () => (source as import("node:stream").Readable).destroy());
    return source.pipe(guard);
  };
  const log = (m: string) => { p.log.push(m); if (p.log.length > 200) p.log.shift(); onUpdate(); };

  const importMbox = async (file: string, label: string, mapnaam?: string) => {
    p.phase = "mail"; p.file = label; onUpdate();
    const before = { ...p.mail };
    const s = await importGmailMbox(file, (x) => { Object.assign(p.mail, { done: before.done + x.done, added: before.added + x.added, skipped: before.skipped + x.skipped, failed: before.failed + x.failed }); onUpdate(); }, userId, cancelled, mapnaam);
    Object.assign(p.mail, { done: before.done + s.done, added: before.added + s.added, skipped: before.skipped + s.skipped, failed: before.failed + s.failed });
    log(`Mail uit ${label}: ${s.added} nieuw, ${s.skipped} stonden er al`);
  };
  /** Eén bericht als los bestand; de map in de zip zegt waar het hoort. */
  const importEml = async (raw: Buffer, mapnaam?: string) => {
    p.phase = "mail"; p.mail.done++;
    try { if (await storeRawMessage(raw, { ...gmailLabelsToOptions(raw, mapnaam), userId })) p.mail.added++; else p.mail.skipped++; }
    catch (e) { p.mail.failed++; log(`Een bericht is niet gelukt: ${(e as Error).message.slice(0, 120)}`); }
    if (p.mail.done % 50 === 0) onUpdate();
  };
  const importIcsText = (name: string, text: string) => {
    p.phase = "agenda"; p.file = name;
    if (Buffer.byteLength(text) > 10 * 1024 ** 2) throw new Error("Agendabestand is te groot");
    const r = importCalendarText(path.basename(name), text, userId, opts.preserveAfter);
    p.calendar.calendars++;
    p.calendar.added += r.added;
    p.calendar.updated += r.updated;
    log(`Agenda '${r.name}': ${r.added} nieuw, ${r.updated} bijgewerkt`);
  };

  const importContacts = (name: string, text: string) => {
    p.phase = "contacten"; p.file = name;
    const r = importVCards(text, userId), c = (p.contacts ??= { added: 0, skipped: 0, failed: 0 });
    c.added += r.added; c.skipped += r.skipped; c.failed += r.failed;
    log(`Contacten uit ${name}: ${r.added} nieuw, ${r.skipped} stonden er al${r.failed ? `, ${r.failed} niet leesbaar` : ""}`);
  };

  const leeg = () => ({ added: 0, skipped: 0, failed: 0 });
  let plaatjes = 0;

  try {
    for (const f of files) {
      if (cancelled()) throw new Error("IMPORT_CANCELLED");
      const lower = f.name.toLowerCase();
      if (lower.endsWith(".mbox")) { await importMbox(f.path, f.name, bekend(f.name.slice(0, -5))); continue; }
      if (lower.endsWith(".eml")) {
        if (fs.statSync(f.path).size > config.maxMessageBytes) { p.mail.failed++; log(`${f.name} is te groot`); } else await importEml(fs.readFileSync(f.path));
        continue;
      }
      if (lower.endsWith(".ics")) {
        if (fs.statSync(f.path).size > 10 * 1024 ** 2) throw new Error("Agendabestand is te groot");
        importIcsText(f.name, fs.readFileSync(f.path, "utf8")); continue;
      }
      if (lower.endsWith(".vcf")) {
        if (fs.statSync(f.path).size > MAX_VCF) throw new Error("Contactenbestand is te groot");
        importContacts(f.name, fs.readFileSync(f.path, "utf8")); continue;
      }
      if (!lower.endsWith(".zip")) { log(`${f.name} overgeslagen: geen zip, mbox, eml, ics of vcf`); continue; }

      p.phase = "uitpakken"; p.file = f.name; onUpdate();
      const zip = await openZip(f.path);
      let photoFiles = 0;
      await new Promise<void>((resolve, reject) => {
        zip.on("error", reject);
        zip.on("end", resolve);
        zip.on("entry", async (entry: yauzl.Entry) => {
          try {
            if (cancelled()) throw new Error("IMPORT_CANCELLED");
            if (++entries > 100_000) throw new Error("Te veel bestanden in het archief");
            const name = entry.fileName.replace(/\\/g, "/");
            if (name.endsWith("/") || name.includes("..")) return zip.readEntry();
            const lowerName = name.toLowerCase();
            if (lowerName.endsWith(".mbox")) {
              const tmp = path.join(staging, `mail-${Date.now()}.mbox`);
              await pipeline(await safeEntry(zip, entry), fs.createWriteStream(tmp));
              await importMbox(tmp, path.basename(name), bekend(path.basename(name).slice(0, -5)));
              fs.rmSync(tmp, { force: true });
            } else if (lowerName.endsWith(".eml")) {
              if (entry.uncompressedSize > config.maxMessageBytes) { p.mail.failed++; log(`${path.basename(name)} is te groot`); }
              else {
                const chunks: Buffer[] = [];
                for await (const c of await safeEntry(zip, entry)) chunks.push(c as Buffer);
                await importEml(Buffer.concat(chunks), ouder(name));
              }
            } else if (!path.basename(name).includes(".") && entry.uncompressedSize > 0) {
              // Thunderbird bewaart een map als bestand zonder achtervoegsel; Apple Mail als "Naam.mbox/mbox".
              const tmp = path.join(staging, `mail-${Date.now()}.mbox`);
              await pipeline(await safeEntry(zip, entry), fs.createWriteStream(tmp));
              const naam = path.basename(name);
              if (isMbox(tmp)) await importMbox(tmp, naam === "mbox" ? ouder(name) ?? naam : naam, naam === "mbox" ? ouder(name) : naam);
              fs.rmSync(tmp, { force: true });
            } else if (lowerName.endsWith(".ics")) {
              const chunks: Buffer[] = [];
              for await (const c of await safeEntry(zip, entry)) chunks.push(c as Buffer);
              importIcsText(path.basename(name), Buffer.concat(chunks).toString("utf8"));
            } else if (lowerName.endsWith(".vcf")) {
              const chunks: Buffer[] = [];
              for await (const c of await safeEntry(zip, entry)) chunks.push(c as Buffer);
              importContacts(path.basename(name), Buffer.concat(chunks).toString("utf8"));
            } else if (NOTITIE.test(name) || TAKEN.test(name)) {
              const taken = TAKEN.test(name), telling = taken ? (p.tasks ??= leeg()) : (p.notes ??= leeg());
              if (entry.uncompressedSize > (taken ? 20 : 2) * 1024 ** 2) telling.failed++;
              else {
                p.phase = "notities"; p.file = undefined;
                const chunks: Buffer[] = [];
                for await (const c of await safeEntry(zip, entry)) chunks.push(c as Buffer);
                (taken ? importTasks : importKeep)(Buffer.concat(chunks).toString("utf8"), userId, telling);
                if ((telling.added + telling.skipped) % 50 === 0) onUpdate();
              }
            } else if (NOTITIE_BIJLAGE.test(name)) {
              plaatjes++;
            } else {
              const m = PHOTOS_ROOT.exec(name);
              if (m && (isMediaFile(name) || lowerName.endsWith(".json"))) {
                const rel = name.slice(m.index + m[0].length);
                const dest = path.join(photosDir, rel);
                fs.mkdirSync(path.dirname(dest), { recursive: true });
                await pipeline(await safeEntry(zip, entry), fs.createWriteStream(dest));
                const mt = entry.getLastModDate?.();
                if (mt) fs.utimesSync(dest, mt, mt);
                if (isMediaFile(name)) photoFiles++;
              }
            }
            zip.readEntry();
          } catch (e) {
            zip.close();
            reject(e);
          }
        });
        zip.readEntry();
      });
      if (photoFiles) log(`${photoFiles} foto's/video's uit ${f.name} klaargezet`);
    }

    for (const [wat, t] of [["Notities uit Google Keep", p.notes], ["Taken uit Google Tasks", p.tasks]] as const) {
      if (t) log(`${wat}: ${t.added} nieuw, ${t.skipped} stonden er al${t.failed ? `, ${t.failed} niet gelukt` : ""}`);
    }
    if (plaatjes) log(`Plaatjes en geluid bij notities zijn niet overgenomen: ${plaatjes}. Ze staan nog in je Google-export, in de map Keep.`);

    if (fs.readdirSync(photosDir).length) {
      p.phase = "foto's"; p.file = undefined; onUpdate();
      const s = await importTakeoutPhotos(photosDir, (x) => { Object.assign(p.photos, x); onUpdate(); }, userId, cancelled);
      Object.assign(p.photos, s);
      log(`Foto's: ${s.added} nieuw, ${s.duplicates} stonden er al${s.failed ? `, ${s.failed} mislukt` : ""}`);
    }
    p.phase = "klaar"; p.file = undefined;
    onUpdate();
  } finally {
    fs.rmSync(staging, { recursive: true, force: true });
  }
}
