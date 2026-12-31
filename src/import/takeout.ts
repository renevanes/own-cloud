import fs from "node:fs";
import path from "node:path";
import { binnenIn } from "../omgevingen/binnen.js";
import { pipeline } from "node:stream/promises";
import yauzl from "yauzl";
import { Readable, Transform } from "node:stream";
import { crc32 } from "node:zlib";
import { db } from "../db.js";
import { importIcs } from "../calendar/ics.js";
import { gmailLabelsToOptions, importGmailMbox, plaatsVoorMap } from "./gmail.js";
import { ICloudGegevens } from "./icloud.js";
import { FotoGegevens, inPrullenbak, stoptImport, voegFotoToe } from "./photos.js";
import { isMediaFile } from "../photos/store.js";
import { storeRawMessage } from "../mail/store.js";
import { config } from "../config.js";
import { adem } from "../druk.js";
import { alsTekst, leesLijst, lijstDicht, neemLijstOver } from "../contacten/lijst.js";
import { importVCards } from "../dav.js";
import { importKeep, importTasks, NOTITIE, NOTITIE_BIJLAGE, TAKEN, type Lijstjes } from "./keep.js";
import { BestandenImport, DRIVE_MAP, DriveGegevens, inDrive, isContactfoto, KEEP_MAP, OVERIG_MAP, plekVoor, uitDrivePrullenbak, zetContactfoto, type BestandenStand } from "./bestanden.js";
import { OWNER_ID } from "../users.js";
import { door } from "../stroom.js";

export interface ImportProgress {
  phase: "uitpakken" | "mail" | "agenda" | "contacten" | "notities" | "bestanden" | "foto's" | "klaar";
  file?: string;
  mail: { done: number; added: number; skipped: number; failed: number };
  calendar: { calendars: number; added: number; updated: number };
  contacts?: { added: number; skipped: number; failed: number };
  notes?: Lijstjes;
  tasks?: Lijstjes;
  files?: BestandenStand;
  /** De map in Bestanden waar Drive in komt. Met een tweede Google-account kies je een andere, zodat die niet door elkaar lopen. */
  map?: string;
  /** In welke omgeving alles hoort (src/omgevingen); mail komt altijd in je eigen postvak. */
  omgeving?: number;
  photos: { done: number; added: number; duplicates: number; failed: number };
  /** Gestopt omdat er geen ruimte was: zoveel kon er toen nog bij (`overNu` in krapste.ts). Is er duidelijk meer, dan gaat de import vanzelf verder. */
  vol?: number;
  /** Wat iemand had staan toen dit begon: zo is te zien hoeveel er al binnen is (opslag/onderweg.ts). */
  had?: number;
  log: string[];
  /** Wat niet mee kon, met naam. Ontbreekt bij een import van vóór versie 1.138. */
  mislukt?: string[];
}
/** Een geüpload bestand: op de schijf, of in stukken die we lezen waar we ze nodig hebben. */
export interface Bron { name: string; path?: string; size?: number; lees?: (start: number, end: number) => Readable }

export function newProgress(): ImportProgress {
  return { phase: "uitpakken", mail: { done: 0, added: 0, skipped: 0, failed: 0 }, calendar: { calendars: 0, added: 0, updated: 0 }, photos: { done: 0, added: 0, duplicates: 0, failed: 0 }, log: [], mislukt: [] };
}

export function importCalendarText(name: string, text: string, userId = OWNER_ID, preserveAfter?: number, binnen = binnenIn(userId)) {
  const clean = name.replace(/\.ics$/i, "").replace(/@.*$/, "") || "Geïmporteerd";
  let cal = db.prepare("SELECT id FROM calendars WHERE name = ? AND user_id = ? AND id NOT IN (SELECT calendar_id FROM agenda_volgen)").get(clean, userId) as { id: number } | undefined;
  if (!cal) {
    const colors = ["#3f6f4a", "#2f6f8f", "#8a5a9e", "#c2810c", "#b3392f", "#4f7d7a"];
    const color = colors[(db.prepare("SELECT COUNT(*) AS n FROM calendars WHERE user_id = ?").get(userId) as { n: number }).n % colors.length];
    cal = { id: Number(db.prepare("INSERT INTO calendars (name, color, user_id) VALUES (?, ?, ?)").run(clean, color, userId).lastInsertRowid) }; binnen.zet("agenda", cal.id);
  }
  return { name: clean, ...importIcs(text, cal.id, userId, { preserveAfter }) };
}

/** De map waar een bestand in een zip in staat. */
const ouder = (name: string) => name.split("/").at(-2)?.replace(/\.(mbox|sbd)$/i, "") || undefined;
/** Een los .mbox-bestand heet van alles; alleen een naam die we kennen (Verzonden, Prullenbak) bepaalt de map. */
const bekend = (naam: string) => (plaatsVoorMap(naam).labels ? undefined : naam);
/** Leest het begin om te zien of dit een mbox is; zo ja, dan de hele inhoud (met dat begin) om verder te lezen. */
async function alsMbox(stream: Readable): Promise<AsyncIterable<Buffer> | null> {
  const it = stream[Symbol.asyncIterator]() as AsyncIterator<Buffer>, eerste = await it.next();
  if (eerste.done || eerste.value.subarray(0, 5).toString("latin1") !== "From ") { stream.destroy(); return null; }
  return (async function* () { try { yield eerste.value; for (;;) { const n = await it.next(); if (n.done) return; yield n.value; } } finally { stream.destroy(); } })();
}
const MAX_LIJST = 100 * 1024 ** 2, MAX_VCF = 50 * 1024 ** 2, MAX_ICS = 200 * 1024 ** 2, MAX_JSON = 10 * 1024 ** 2, MAX_MISLUKT = 500;

/** Herkent Takeout-paden in alle talen die Google gebruikt voor Foto's. */
const PHOTOS_ROOT = /(^|\/)(Google Photos?|Google Foto(?:['’_]?s)?)\//i;
/** Contacten kun je in Takeout ook als csv kiezen. */
const CONTACTENLIJST = /(^|\/)(Contacten|Contacts)\/.*\.csv$/i;

const BLOK = 256 * 1024;
class StukkenLezer extends yauzl.RandomAccessReader {
  constructor(private lees: (start: number, end: number) => Readable) { super(); }
  /** Yauzl leest per bestand een paar keer een klein stukje. Die komen uit het blok dat er al is: dat scheelt bij een grote export uren. */
  private blokken: { van: number; data: Promise<Buffer> }[] = [];
  private async klein(start: number, lengte: number): Promise<Buffer> {
    const delen: Buffer[] = [];
    for (let van = start - (start % BLOK); van < start + lengte; van += BLOK) {
      let b = this.blokken.find((x) => x.van === van);
      if (!b) {
        const data = (async () => { const c: Buffer[] = []; for await (const d of this.lees(van, van + BLOK)) c.push(d as Buffer); return Buffer.concat(c); })();
        data.catch(() => { this.blokken = this.blokken.filter((x) => x.data !== data); });
        this.blokken.push(b = { van, data }); if (this.blokken.length > 4) this.blokken.shift();
      }
      delen.push((await b.data).subarray(Math.max(0, start - van), Math.max(0, start + lengte - van)));
    }
    return Buffer.concat(delen);
  }
  read(buffer: Buffer, offset: number, length: number, position: number, cb: (e: Error | null) => void) {
    this.klein(position, length).then((d) => { if (d.length < length) throw new Error("te kort bestand"); d.copy(buffer, offset); }).then(() => cb(null), cb);
  }
  _readStreamForRange(start: number, end: number) {
    if (end - start > BLOK) return this.lees(start, end) as never;
    const zelf = this; return Readable.from((async function* () { yield await zelf.klein(start, end - start); })(), { objectMode: false }) as never;
  }
}
function openZip(f: Bron): Promise<yauzl.ZipFile> {
  return new Promise((res, rej) => {
    const cb = (e: Error | null, z?: yauzl.ZipFile) => (e ? rej(e) : res(z!)), o = { lazyEntries: true, autoClose: true };
    if (f.lees) yauzl.fromRandomAccessReader(new StukkenLezer(f.lees), f.size!, o, cb); else yauzl.open(f.path!, o, cb);
  });
}
function entryStream(zip: yauzl.ZipFile, entry: yauzl.Entry): Promise<Readable> {
  return new Promise((res, rej) => zip.openReadStream(entry, (e, s) => (e ? rej(e) : res(s! as Readable))));
}
/** Alles in een zip langs, één voor één. */
async function elk(f: Bron, doe: (entry: yauzl.Entry, zip: yauzl.ZipFile) => Promise<void>) {
  const zip = await openZip(f);
  try {
    await new Promise<void>((resolve, reject) => {
      zip.on("error", reject); zip.on("end", resolve);
      zip.on("entry", (entry: yauzl.Entry) => { doe(entry, zip).then(() => zip.readEntry(), reject); });
      zip.readEntry();
    });
  } finally { zip.close(); }
}

/**
 * Verwerkt Takeout-zips (en losse .mbox/.eml/.ics/.vcf/.csv-bestanden), zips met foto's van Apple (icloud.ts), en zips met mail uit Apple Mail,
 * Thunderbird of Proton.
 *
 * Eerst gaan alle zips langs voor mail, agenda, contacten en de gegevensbestanden van foto's (Google zet een foto en zijn gegevens
 * soms in verschillende zips). Daarna de foto's zelf, één voor één: er staat er nooit meer dan één extra op de schijf.
 * Lukt één bestand niet, dan gaat de rest door en staat het met naam in `mislukt`. Is de schijf vol, dan stopt het hier en gaat
 * het later verder; wat er al staat wordt herkend.
 */
export async function processTakeout(files: Bron[], workDir: string, p: ImportProgress, onUpdate: () => void, userId = OWNER_ID, opts: { preserveAfter?: number; cancelled?: () => boolean } = {}) {
  const staging = path.join(workDir, `staging-${Date.now()}`);
  fs.mkdirSync(staging, { recursive: true });
  const binnen = binnenIn(userId, p.omgeving);
  let gekeken = 0, gestopt = false;
  const cancelled = () => { if (!gestopt && Date.now() - gekeken > 200) { gestopt = !!opts.cancelled?.(); gekeken = Date.now(); } return gestopt; };
  const mis = (p.mislukt ??= []), mislukt = (wat: string) => { if (mis.length < MAX_MISLUKT) mis.push(wat); else if (mis.length === MAX_MISLUKT) mis.push("… en nog meer"); };
  // Een zip kan veel groter uitpakken dan hij is; een gewone export doet dat niet.
  const groot = files.reduce((n, f) => n + (f.size ?? (f.path ? fs.statSync(f.path).size : 0)), 0);
  const maxExpanded = Number(process.env.EIGEN_MAX_EXPANDED_BYTES ?? 0) || Math.max(32 * 1024 ** 3, groot * 20);
  let expanded = 0;
  const safeEntry = async (zip: yauzl.ZipFile, entry: yauzl.Entry, limit = Infinity) => {
    let bytes = 0, som = 0;
    const source = await entryStream(zip, entry);
    const guard = new Transform({ transform(chunk: Buffer, _e, cb) {
      bytes += chunk.length; expanded += chunk.length; som = crc32(chunk, som);
      if (cancelled()) return cb(new Error("IMPORT_CANCELLED"));
      if (bytes > limit) return cb(new Error("te groot"));
      if (expanded > maxExpanded) return cb(new Error("IMPORT_TE_GROOT"));
      cb(null, chunk);
    // De zip onthoudt van elk bestand een controlegetal; yauzl kijkt daar zelf niet naar.
    }, flush(cb) { cb(entry.crc32 && entry.crc32 !== som ? new Error("beschadigd in de zip") : null); } });
    return door(source, guard);
  };
  const lees = async (zip: yauzl.ZipFile, entry: yauzl.Entry, limit: number) => { const chunks: Buffer[] = []; for await (const c of await safeEntry(zip, entry, limit)) chunks.push(c as Buffer); return Buffer.concat(chunks); };
  const log = (m: string) => { p.log.push(m); if (p.log.length > 200) p.log.shift(); onUpdate(); };

  const importMbox = async (inhoud: string | AsyncIterable<Buffer>, label: string, mapnaam?: string) => {
    p.phase = "mail"; p.file = label; onUpdate();
    const before = { ...p.mail };
    const s = await importGmailMbox(inhoud, (x) => { Object.assign(p.mail, { done: before.done + x.done, added: before.added + x.added, skipped: before.skipped + x.skipped, failed: before.failed + x.failed }); onUpdate(); }, userId, cancelled, mapnaam, mislukt);
    Object.assign(p.mail, { done: before.done + s.done, added: before.added + s.added, skipped: before.skipped + s.skipped, failed: before.failed + s.failed });
    log(`Mail uit ${label}: ${s.added} nieuw, ${s.skipped} stonden er al${s.failed ? `, ${s.failed} niet gelukt` : ""}`);
  };
  /** Eén bericht als los bestand; de map in de zip zegt waar het hoort. */
  const importEml = async (raw: Buffer, mapnaam?: string) => {
    p.phase = "mail"; p.mail.done++;
    if (await storeRawMessage(raw, { ...gmailLabelsToOptions(raw, mapnaam), userId, oud: true })) p.mail.added++; else p.mail.skipped++;
    if (p.mail.done % 50 === 0) onUpdate();
  };
  const importIcsText = (name: string, text: string) => {
    p.phase = "agenda"; p.file = name;
    const r = importCalendarText(path.basename(name), text, userId, opts.preserveAfter, binnen);
    p.calendar.calendars++;
    p.calendar.added += r.added;
    p.calendar.updated += r.updated;
    log(`Agenda '${r.name}': ${r.added} nieuw, ${r.updated} bijgewerkt`);
  };

  const importContacts = (name: string, text: string) => {
    p.phase = "contacten"; p.file = name;
    const r = importVCards(text, userId, (id) => binnen.contact(id)), c = (p.contacts ??= { added: 0, skipped: 0, failed: 0 });
    c.added += r.added; c.skipped += r.skipped; c.failed += r.failed;
    log(`Contacten uit ${name}: ${r.added} nieuw, ${r.skipped} stonden er al${r.failed ? `, ${r.failed} niet leesbaar` : ""}`);
  };
  /** Een lijst uit Outlook, Google of Excel. */
  const importContactenLijst = async (name: string, data: Buffer) => {
    p.phase = "contacten"; p.file = name; const why = lijstDicht(); if (why) throw new Error(why);
    const r = await neemLijstOver(userId, leesLijst(alsTekst(data)).mensen, p.omgeving), c = (p.contacts ??= { added: 0, skipped: 0, failed: 0 });
    c.added += r.nieuw; c.skipped += r.bekend; c.failed += r.mislukt;
    log(`Contacten uit ${name}: ${r.nieuw} nieuw, ${r.bekend} stonden er al${r.mislukt ? `, ${r.mislukt} niet leesbaar` : ""}`);
  };
  /** Eén onderdeel; gaat het mis, dan de rest gewoon door. */
  const probeer = async (naam: string, fn: () => Promise<void> | void, telt?: { failed: number }) => {
    try { await fn(); } catch (e) {
      if (stoptImport(e)) throw (e as Error).message === "IMPORT_TE_GROOT" ? new Error("Het archief pakt veel groter uit dan normaal; de import is gestopt") : /^IMPORT_WACHT /.test((e as Error).message) ? new Error((e as Error).message.slice(13)) : e;
      if (telt) telt.failed++;
      mislukt(`${naam}: ${(e as Error).message.slice(0, 160)}`);
    }
  };
  const leesLos = (f: Bron, limit: number) => { if (fs.statSync(f.path!).size > limit) throw new Error("te groot"); return fs.readFileSync(f.path!); };

  const gegevens = new FotoGegevens(), overig = new Map<string, number>(), kapot = new Set<Bron>();
  const map = p.map || DRIVE_MAP;
  const drive = new DriveGegevens(), perMap = new Map<string, number>();
  let media = 0, weggegooid = 0, driveWeg = 0, contactfotos = 0;
  // Of een foto bij een export van Apple hoort, weten we pas als alle zips langs zijn.
  const apple = new ICloudGegevens<Bron>(), appleFotos = new Map<Bron, Set<string>>();
  /** Gaat dit naar Bestanden? Alles uit Drive, ook een mail- of agendabestand dat je daar bewaarde, en wat nergens anders hoort. */
  const eigenPlek = (name: string) => !inDrive(name) && !NOTITIE_BIJLAGE.test(name) && (PHOTOS_ROOT.test(name) || /\.(mbox|eml|ics|vcf)$/i.test(name) || CONTACTENLIJST.test(name) || TAKEN.test(name) || NOTITIE.test(name) || /(^|\/)(Google )?Keep\/[^/]+\.(html|txt)$/i.test(name));
  const naarBestanden = (name: string) => (eigenPlek(name) || drive.is(name) || uitDrivePrullenbak(name) ? null : plekVoor(name, map));
  const nietMee = (name: string) => { const base = path.basename(name), ext = path.extname(base).toLowerCase() || base; overig.set(ext, (overig.get(ext) ?? 0) + 1); };
  const lijstje = (soort: "notes" | "tasks") => { p.phase = "notities"; p.file = undefined; return (p[soort] ??= { added: 0, skipped: 0, failed: 0 }); };
  /** Loopt een zip langs; is de zip zelf niet te lezen, dan wordt dat genoemd en gaan de andere door. */
  const langs = async (f: Bron, doe: Parameters<typeof elk>[1]) => {
    if (kapot.has(f)) return;
    try { await elk(f, async (entry, zip) => { await adem(cancelled); if (cancelled()) throw new Error("IMPORT_CANCELLED"); if (!entry.fileName.endsWith("/")) await doe(entry, zip); }); }
    catch (e) { if (stoptImport(e) || /uploadblok|IMPORT|uitpakt|pakt veel/.test((e as Error).message)) throw e; kapot.add(f); mislukt(`${f.name}: beschadigd of niet compleet. Download dit bestand opnieuw en zet het er nog eens in.`); }
  };

  try {
    for (const f of files) {
      if (cancelled()) throw new Error("IMPORT_CANCELLED");
      const lower = f.name.toLowerCase();
      if (!lower.endsWith(".zip")) {
        // Een los bestand is meestal klein; staat het in stukken, dan even aan elkaar.
        const los: Bron = f.path ? f : { ...f, path: path.join(staging, "los") };
        if (lower.endsWith(".mbox")) { await probeer(f.name, () => importMbox(f.path ?? f.lees!(0, f.size!), f.name, bekend(f.name.slice(0, -5))), p.mail); continue; }
        if (!/\.(eml|ics|vcf|csv)$/.test(lower)) { log(`${f.name} overgeslagen: geen zip, mbox, eml, ics, vcf of csv`); continue; }
        if (!f.path) await pipeline(f.lees!(0, f.size!), fs.createWriteStream(los.path!));
        if (lower.endsWith(".eml")) await probeer(f.name, () => importEml(leesLos(los, config.maxMessageBytes)), p.mail);
        else if (lower.endsWith(".ics")) await probeer(f.name, () => importIcsText(f.name, leesLos(los, MAX_ICS).toString("utf8")));
        else if (lower.endsWith(".csv")) await probeer(f.name, () => importContactenLijst(f.name, leesLos(los, MAX_JSON)));
        else await probeer(f.name, () => importContacts(f.name, leesLos(los, MAX_VCF).toString("utf8")));
        continue;
      }

      p.phase = "uitpakken"; p.file = f.name; onUpdate();
      let photoFiles = 0;
      await langs(f, async (entry, zip) => {
        const name = entry.fileName, base = path.basename(name), lowerName = name.toLowerCase(), foto = inDrive(name) ? null : PHOTOS_ROOT.exec(name), rel = foto && name.slice(foto.index + foto[0].length);
        if (DriveGegevens.mogelijk(name) && entry.uncompressedSize < MAX_JSON) await probeer(name, async () => drive.voeg(name, (await lees(zip, entry, MAX_JSON)).toString("utf8")));
        if (ICloudGegevens.mogelijk(name) && entry.uncompressedSize < MAX_LIJST) { let is = false; await probeer(name, async () => { is = apple.voeg(f, name, alsTekst(await lees(zip, entry, MAX_LIJST))); }); if (is) return; }
        const plek = naarBestanden(name);
        if (uitDrivePrullenbak(name)) driveWeg++;
        else if (drive.is(name)) { /* gegevens van Google over een bestand */ }
        else if (plek) perMap.set(plek.soort, (perMap.get(plek.soort) ?? 0) + 1);
        else if (lowerName.endsWith(".mbox")) await probeer(name, async () => importMbox(await safeEntry(zip, entry), base, bekend(base.slice(0, -5))), p.mail);
        else if (lowerName.endsWith(".eml")) await probeer(name, async () => importEml(await lees(zip, entry, config.maxMessageBytes), ouder(name)), p.mail);
        else if (!base.includes(".") && entry.uncompressedSize > 0) {
          // Thunderbird bewaart een map als bestand zonder achtervoegsel; Apple Mail als "Naam.mbox/mbox".
          await probeer(name, async () => {
            const inhoud = await alsMbox(await safeEntry(zip, entry));
            if (inhoud) await importMbox(inhoud, base === "mbox" ? ouder(name) ?? base : base, base === "mbox" ? ouder(name) : base);
          }, p.mail);
        } else if (lowerName.endsWith(".ics")) await probeer(name, async () => importIcsText(base, (await lees(zip, entry, MAX_ICS)).toString("utf8")));
        else if (lowerName.endsWith(".vcf")) await probeer(name, async () => importContacts(base, (await lees(zip, entry, MAX_VCF)).toString("utf8")));
        else if (!rel && CONTACTENLIJST.test(name)) await probeer(name, async () => importContactenLijst(base, await lees(zip, entry, MAX_JSON)));
        else if (rel && lowerName.endsWith(".json")) await probeer(name, async () => gegevens.voeg(rel, (await lees(zip, entry, MAX_JSON)).toString("utf8")));
        else if (!rel && TAKEN.test(name)) { const t = lijstje("tasks"); await probeer(name, async () => importTasks((await lees(zip, entry, 20 * 1024 ** 2)).toString("utf8"), userId, t, binnen), t); }
        else if (!rel && NOTITIE.test(name)) { const n = lijstje("notes"); await probeer(name, async () => importKeep((await lees(zip, entry, MAX_JSON)).toString("utf8"), userId, n, binnen), n); if ((n.added + n.skipped) % 50 === 0) onUpdate(); }
        else if (rel && isMediaFile(name)) { if (inPrullenbak(rel)) weggegooid++; else photoFiles++; }
        else if (!rel && ICloudGegevens.misschien(name)) { const er = appleFotos.get(f) ?? new Set<string>(); appleFotos.set(f, er.add(name)); }
        else if (!/\.(json|html?|css|js|csv|txt|msf|aae)$/i.test(base)) nietMee(name);
        if (cancelled()) throw new Error("IMPORT_CANCELLED");
      });
      media += photoFiles;
      if (photoFiles) log(`${photoFiles} foto's en video's in ${f.name}`);
    }
    for (const [f, namen] of appleFotos) {
      for (const n of namen) if (!apple.is(f, f.name, n)) { namen.delete(n); nietMee(n); }
      if (namen.size) log(`${namen.size} foto's en video's van Apple in ${f.name}`); else appleFotos.delete(f);
    }

    if (p.notes) log(`Notities uit Google Keep: ${p.notes.added} nieuw, ${p.notes.skipped} stonden er al${p.notes.failed ? `, ${p.notes.failed} niet gelukt` : ""}`);
    if (p.tasks) log(`Taken uit Google Tasks: ${p.tasks.added} nieuw, ${p.tasks.skipped} stonden er al${p.tasks.failed ? `, ${p.tasks.failed} niet gelukt` : ""}`);
    if (perMap.size) {
      p.phase = "bestanden"; p.file = undefined; onUpdate();
      const s = (p.files ??= { added: 0, updated: 0, skipped: 0, failed: 0 }), naar = new BestandenImport(userId, staging, s, binnen);
      for (const f of files) {
        if (!f.name.toLowerCase().endsWith(".zip")) continue;
        await langs(f, async (entry, zip) => {
          const name = entry.fileName, plek = naarBestanden(name);
          if (!plek) return;
          await probeer(name, async () => {
            if (isContactfoto(name) && entry.uncompressedSize < MAX_JSON && await zetContactfoto(name, await lees(zip, entry, MAX_JSON), userId).catch((e) => { if (stoptImport(e)) throw e; return false; })) { contactfotos++; return; }
            p.file = path.basename(name);
            await naar.zet(plek, await safeEntry(zip, entry), drive.datum(name) ?? entry.getLastModDate?.()?.getTime());
          }, s);
          onUpdate();
        });
      }
      log(`Bestanden: ${s.added} nieuw, ${s.updated} bijgewerkt, ${s.skipped} stonden er al${s.failed ? `, ${s.failed} niet gelukt` : ""}`);
      if (perMap.has(DRIVE_MAP)) log(`Je Google Drive staat in Bestanden, in de map ${map}.`);
      if (perMap.has(KEEP_MAP)) log("Plaatjes en geluid bij notities staan in Bestanden, in de map Google Keep.");
      if (perMap.has(OVERIG_MAP) && perMap.get(OVERIG_MAP)! > contactfotos) log("Wat geen eigen plek heeft, staat in Bestanden, in de map Google overig.");
      if (contactfotos) log(`Foto's bij contacten: ${contactfotos}`);
      if (naar.behouden) log(`${naar.behouden} bestanden heb je hier zelf veranderd. Die zijn niet overschreven.`);
    }
    if (driveWeg) log(`${driveWeg} bestanden uit de prullenbak van Google Drive zijn niet meegenomen`);

    if (media) {
      p.phase = "foto's"; p.file = undefined; onUpdate();
      const s = p.photos, zonder = { n: 0 };
      // Eerst de foto's met gegevens van Google: van dezelfde foto in een album zonder zo'n bestand telt dan alleen het album.
      for (const metGegevens of [true, false]) for (const f of files) {
        if (!f.name.toLowerCase().endsWith(".zip")) continue;
        await langs(f, async (entry, zip) => {
          const name = entry.fileName, m = inDrive(name) ? null : PHOTOS_ROOT.exec(name), rel = m && name.slice(m.index + m[0].length);
          if (!rel || !isMediaFile(name) || inPrullenbak(rel)) return;
          const wat = gegevens.van(rel);
          if (wat.google !== metGegevens) return;
          await probeer(name, async () => {
            const tmp = path.join(staging, `foto${path.extname(name).toLowerCase()}`);
            try {
              await pipeline(await safeEntry(zip, entry), fs.createWriteStream(tmp));
              const mt = entry.getLastModDate?.(); if (mt) fs.utimesSync(tmp, mt, mt);
              const r = await voegFotoToe(tmp, wat, userId, { move: true, voor: "oud" });
              if (r.duplicate) s.duplicates++; else { s.added++; binnen.zet("foto", r.id); if (!wat.google) zonder.n++; }
            } finally { fs.rmSync(tmp, { force: true }); }
          }, s);
          s.done++; onUpdate();
        });
      }
      log(`Foto's: ${s.added} nieuw, ${s.duplicates} stonden er al${s.failed ? `, ${s.failed} niet gelukt` : ""}`);
      if (zonder.n) log(`Bij ${zonder.n} foto's ontbrak het gegevensbestand van Google. Heb je nog niet alle delen van je export erin gezet? Doe dat dan alsnog, samen met deze: dan kloppen de datums.`);
    }
    if (weggegooid) log(`${weggegooid} foto's uit de prullenbak van Google zijn niet meegenomen`);

    if (appleFotos.size) {
      p.phase = "foto's"; p.file = undefined; onUpdate();
      const s = p.photos, was = { ...s }; let weg = 0;
      for (const [f, namen] of appleFotos) await langs(f, async (entry, zip) => {
        const name = entry.fileName; if (!namen.has(name)) return;
        if (apple.weg(f, name)) { weg++; return; }
        await probeer(name, async () => {
          const tmp = path.join(staging, `foto${path.extname(name).toLowerCase()}`), mt = entry.getLastModDate?.();
          try {
            await pipeline(await safeEntry(zip, entry), fs.createWriteStream(tmp));
            if (mt) fs.utimesSync(tmp, mt, mt);
            const wat = await apple.van(f, name, tmp, mt?.getTime()); if (!wat) { weg++; return; }
            const r = await voegFotoToe(tmp, { meta: wat.meta, google: wat.zeker }, userId, { move: true, voor: "oud" });
            if (r.duplicate) s.duplicates++; else {
              s.added++; binnen.zet("foto", r.id);
              if (wat.verborgen) { apple.verborgen++; db.prepare("INSERT OR IGNORE INTO photo_tags (photo_id, tag) VALUES (?, 'verborgen')").run(r.id); }
            }
            wat.klaar(r.id, db.prepare("SELECT taken_at FROM photos WHERE id = ?").pluck().get(r.id) as number);
          } finally { fs.rmSync(tmp, { force: true }); }
        }, s);
        s.done++; onUpdate();
      });
      const fout = s.failed - was.failed, a = apple.vulAlbums(userId, binnen);
      log(`Foto's van Apple: ${s.added - was.added} nieuw, ${s.duplicates - was.duplicates} stonden er al${fout ? `, ${fout} niet gelukt` : ""}`);
      if (a.albums) log(`Albums van Apple: ${a.albums}`);
      if (a.gekozen) log(`Bij ${a.gekozen} foto's in albums kwam de naam vaker voor. Daar kozen we de foto die qua datum het best bij het album past.`);
      if (a.mist) log(`${a.mist} foto's uit je albums zaten niet in deze bestanden. Heb je nog niet alle delen van je export erin gezet? Doe dat dan alsnog, samen met deze.`);
      if (apple.gegokt) log(`Bij ${apple.gegokt} foto's was niet zeker welke datum erbij hoort, omdat meer foto's dezelfde naam hebben. Klopt er een niet, dan wijzig je de datum bij Foto's.`);
      if (apple.verborgen) log(`${apple.verborgen} foto's had je bij Apple verborgen. Ze staan gewoon bij je foto's, met de tag verborgen.`);
      if (apple.herinneringen) log("De herinneringen van Apple zijn niet overgenomen. Je cloud maakt ze zelf.");
      if (weg) log(`${weg} foto's die je bij Apple had weggegooid zijn niet meegenomen`);
    }
    if (overig.size) log(`Niet meegenomen, want geen mail, agenda, contact of foto: ${[...overig].sort((a, b) => b[1] - a[1]).slice(0, 8).map(([ext, n]) => `${n} × ${ext}`).join(", ")}`);
    p.phase = "klaar"; p.file = undefined;
    onUpdate();
  } finally {
    fs.rmSync(staging, { recursive: true, force: true });
  }
}
