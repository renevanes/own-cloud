/**
 * De tekst in documenten: pdf, Word, Excel, PowerPoint, OpenDocument, rtf en gewone tekst, uit Bestanden en uit mailbijlagen. Zo vinden de
 * zoekbalk en de assistent ook wat er ín een bestand staat. Alles gebeurt op deze server, op de achtergrond, één bestand tegelijk.
 *
 * De tekst van een bestand komt in file_text, net als die van een scan (bestanden/scannen.ts); die van een bijlage in
 * bijlage_tekst. Een foto van papier in een pdf heeft geen tekst: daarvoor is Scannen.
 */
import { execFile } from "node:child_process";
import fs from "node:fs";
import { promisify } from "node:util";
import yauzl from "yauzl";
import { db } from "./db.js";
import { hulp } from "./hulp.js";
import { ensureLocal } from "./blobs.js";
import { runtime } from "./cluster/runtime.js";
import { SCAN_FEATURE } from "./bestanden/scannen.js";
import { boundedWork } from "./work.js";

export const BIJLAGE_FEATURE = "bijlagetekst-v1";
const GEWOON = ["txt", "md", "csv", "tsv", "log", "json", "xml", "yml", "yaml", "ini", "srt"], WEB = ["html", "htm"];
const INGEPAKT: Record<string, RegExp> = {
  docx: /^word\/(document|footnotes|endnotes|header\d*|footer\d*)\.xml$/, xlsx: /^xl\/(sharedStrings\.xml|worksheets\/sheet\d+\.xml)$/, pptx: /^ppt\/(slides|notesSlides)\/\w+\.xml$/,
  odt: /^content\.xml$/, ods: /^content\.xml$/, odp: /^content\.xml$/,
};
/** Leest dezelfde code als het scherm van Bestanden (web/shared/leesdoc.js). */
const OUD = ["doc", "rtf", "xls", "ppt", "eml", "msg"], MAX_OUD = 20 * 1024 ** 2;
const SOORTEN = ["pdf", ...OUD, ...GEWOON, ...WEB, ...Object.keys(INGEPAKT)];
const MAX_BESTAND = 60 * 1024 ** 2, MAX_LEZEN = 8 * 1024 ** 2;
/** Genoeg voor een lang rapport; de tekst telt mee in elke back-up. */
export const MAX_TEKST = 100_000, MAX_BIJLAGE = 40_000;

const LETTER: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };
const teken = (n: number) => (n > 31 && n < 0x110000 && !(n >= 0xd800 && n < 0xe000) ? String.fromCodePoint(n) : " ");
const ontcijfer = (s: string) => s.replace(/&(?:#x([\da-f]{1,6})|#(\d{1,7})|(\w{2,6}));/gi, (h, hex, dec, naam) => (hex ? teken(parseInt(hex, 16)) : dec ? teken(Number(dec)) : LETTER[naam.toLowerCase()] ?? h));
const REGEL = /^(?:\/(?:w:p|a:p|text:p|text:h|si|row|table:table-row|p|div|li|tr|h\d)|w:br|br)$/, SPATIE = /^(?:w:tab|text:tab|text:s|\/(?:td|th|c|v|table:table-cell))$/;
/** Elke alinea, cel en rij op een eigen regel; de rest van de opmaak weg. Leest stuk voor stuk en neemt alleen de tekst over. */
function zonderXml(s: string): string {
  const uit: string[] = []; let dicht = "";
  for (const [heel, tag] of s.matchAll(/<!--[\s\S]*?(?:-->|$)|<(\/?[a-z][\w:.-]*)[^<>]*>|[^<]+|</gi)) {
    const naam = tag?.toLowerCase();
    if (dicht) { if (naam === dicht) dicht = ""; continue; }
    if (!naam) { if (!heel.startsWith("<!--")) uit.push(heel); } else if (naam === "style" || naam === "script") dicht = `/${naam}`;
    // Excel: hier staat alleen een nummer uit de lijst met teksten, en die lijst lezen we al.
    else if (naam === "c" && /\st="s"/.test(heel) && !heel.endsWith("/>")) dicht = "/c";
    else if (REGEL.test(naam)) uit.push("\n"); else if (SPATIE.test(naam)) uit.push(" ");
  }
  return ontcijfer(uit.join(""));
}
const netjes = (s: string, max: number) => s.replace(/[\0\ufeff]/g, "").replace(/[^\S\n]+/g, " ").replace(/ ?\n[\s\n]*/g, "\n").trim().slice(0, max);

/** Leest de gevraagde delen uit een zip, samen hooguit MAX_LEZEN: een zip-bom blijft klein. */
function uitZip(file: string, welke: RegExp): Promise<[string, string][]> {
  return new Promise((klaar, mis) => yauzl.open(file, { lazyEntries: true }, (fout, zip) => {
    if (fout || !zip) return mis(fout);
    const delen: [string, string][] = []; let over = MAX_LEZEN, nr = 0;
    const af = () => { zip.close(); klaar(delen.sort(([a], [b]) => a.localeCompare(b, "en", { numeric: true }))); };
    zip.on("error", mis); zip.on("end", af);
    zip.on("entry", (e: yauzl.Entry) => {
      if (++nr > 5000 || over <= 0) return af();
      if (!welke.test(e.fileName)) return zip.readEntry();
      zip.openReadStream(e, (f, stroom) => {
        if (f || !stroom) return mis(f);
        const stukken: Buffer[] = []; let af2 = false;
        const verder = () => { if (af2) return; af2 = true; delen.push([e.fileName, Buffer.concat(stukken).toString("utf8")]); zip.readEntry(); };
        stroom.on("data", (b: Buffer) => { stukken.push(b.subarray(0, Math.max(0, over))); over -= b.length; if (over <= 0) { verder(); stroom.destroy(); } });
        stroom.on("end", verder); stroom.on("error", (x) => { if (!af2) mis(x); });
      });
    });
    zip.readEntry();
  }));
}

async function pdf(file: string): Promise<string> {
  const bezig = promisify(execFile)(process.env.EIGEN_PDFTOTEXT ?? "pdftotext", ["-q", "-l", "300", "-enc", "UTF-8", file, "-"], { timeout: 60_000, maxBuffer: MAX_LEZEN, encoding: "utf8" });
  hulp(bezig.child, "tekst lezen in een pdf");
  return (await bezig).stdout;
}

const eind = (naam: string) => /\.([a-z0-9]+)$/i.exec(naam)?.[1].toLowerCase() ?? "";
/** De tekst in een document; leeg als er geen in staat of we dit soort bestand niet lezen. */
export async function documentTekst(file: string, naam: string, max = MAX_TEKST): Promise<string> {
  const soort = eind(naam);
  if (!SOORTEN.includes(soort) || fs.statSync(file).size > MAX_BESTAND) return "";
  if (soort === "pdf") return netjes(await pdf(file), max);
  if (INGEPAKT[soort]) return netjes((await uitZip(file, INGEPAKT[soort])).map(([, s]) => zonderXml(s)).join("\n"), max);
  if (OUD.includes(soort)) {
    if (fs.statSync(file).size > MAX_OUD) return "";
    const { leesDocument, platteTekst } = await import(new URL("../web/shared/leesdoc.js", import.meta.url).href);
    return netjes(platteTekst(await leesDocument(fs.readFileSync(file), naam)), max);
  }
  const fd = fs.openSync(file, "r"), b = Buffer.alloc(Math.min(fs.fstatSync(fd).size, max * 4));
  try { fs.readSync(fd, b, 0, b.length, 0); } finally { fs.closeSync(fd); }
  const s = b[0] === 0xff && b[1] === 0xfe ? b.toString("utf16le") : b.toString("utf8"), tekst = s.includes("\ufffd") ? b.toString("latin1") : s;
  return netjes(WEB.includes(soort) ? zonderXml(tekst) : tekst, max);
}

// ───────── Op de achtergrond ─────────

const EIND = SOORTEN.map(() => "f.name LIKE ?").join(" OR "), EINDEN = SOORTEN.map((s) => `%.${s}`);
let bezig = false, zonderPdf = false;

async function lees(pad: string | null, naam: string, max: number): Promise<string | null> {
  if (!SOORTEN.includes(eind(naam))) return "";
  const local = pad ? await ensureLocal(pad, { stil: true }) : null;
  if (!local) return null; // komt nog van een andere server
  try { return await documentTekst(local, naam, max); }
  catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT" && eind(naam) === "pdf") { if (!zonderPdf) console.error("documenten: pdftotext ontbreekt, tekst in pdf's wordt niet gelezen"); zonderPdf = true; return null; }
    return ""; // kapot of met een wachtwoord: dan alleen op naam
  }
}

/** Hoeveel bestanden en bijlagen nog gelezen moeten worden, voor het scherm Op de achtergrond. */
export function documentenTeLezen(): number {
  const tel = (sql: string, ...p: unknown[]) => db.prepare(sql).pluck().get(...p) as number;
  return (runtime.featureMissing(SCAN_FEATURE) ? 0 : tel(`SELECT COUNT(*) FROM files f WHERE f.is_folder = 0 AND f.deleted_at IS NULL AND f.sha256 IS NOT NULL AND NOT EXISTS (SELECT 1 FROM file_text t WHERE t.file_id = f.id) AND (${EIND})`, ...EINDEN))
    // Bijlagen in de prullenbak slaat het lezen over. Die trekken we eraf: bij elke bijlage het bericht opzoeken duurt tijdens het overzetten van veel mail bijna een seconde.
    + (runtime.featureMissing(BIJLAGE_FEATURE) ? 0 : tel("SELECT COUNT(*) FROM attachments a WHERE NOT EXISTS (SELECT 1 FROM bijlage_tekst t WHERE t.id = a.id)")
      - tel("SELECT COUNT(*) FROM messages m JOIN attachments a ON a.message_id = m.id WHERE m.folder IN ('trash','spam') AND NOT EXISTS (SELECT 1 FROM bijlage_tekst t WHERE t.id = a.id)"));
}
const uitgesteld = new Map<string, number>();
/** Geeft hoeveel documenten er nu gelezen zijn. `budget`: daarna mag de rest van de cloud weer. */
export async function drainDocumenten(budget = 3000): Promise<number> {
  if (bezig || !runtime.isLeader() || runtime.featuresBlocked()) return 0;
  bezig = true;
  const eindtijd = Date.now() + budget; let n = 0;
  const wacht = (sleutel: string) => (uitgesteld.get(sleutel) ?? 0) > Date.now();
  const later = (sleutel: string) => { if (uitgesteld.size > 5000) uitgesteld.clear(); uitgesteld.set(sleutel, Date.now() + 30 * 60_000); };
  try {
    if (!runtime.featureMissing(SCAN_FEATURE)) {
      const rijen = db.prepare(`SELECT f.id, f.user_id, f.name, f.path, f.sha256 FROM files f LEFT JOIN file_text t ON t.file_id = f.id WHERE f.is_folder = 0 AND f.deleted_at IS NULL AND f.sha256 IS NOT NULL AND t.file_id IS NULL AND (${EIND}) ORDER BY f.id DESC LIMIT 200`).all(...EINDEN) as { id: number; user_id: number; name: string; path: string; sha256: string }[];
      for (const f of rijen) {
        if (Date.now() > eindtijd) break;
        const sleutel = `f${f.id}:${f.sha256}`; if (wacht(sleutel)) continue;
        const tekst = await boundedWork("documenten", 1, () => lees(f.path, f.name, MAX_TEKST));
        if (tekst === null) { later(sleutel); continue; }
        if (!runtime.isLeader()) return n;
        // Alleen als het bestand intussen niet is vervangen of weg is.
        const nu = Date.now(); n++;
        db.prepare("INSERT OR IGNORE INTO file_text (file_id,user_id,sha256,status,text,created,updated) SELECT id,user_id,sha256,?,?,?,? FROM files WHERE id = ? AND sha256 = ?").run(tekst ? "done" : "leeg", tekst, nu, nu, f.id, f.sha256);
      }
    }
    if (!runtime.featureMissing(BIJLAGE_FEATURE)) {
      // Eerst kijken wat nog niet gelezen is, dan pas naar het bericht: andersom las dit elke tien seconden alle mail met een bijlage.
      const rijen = db.prepare(`SELECT a.id, a.filename, a.path, a.message_id, m.user_id FROM attachments a CROSS JOIN messages m ON m.id = a.message_id
        WHERE NOT EXISTS (SELECT 1 FROM bijlage_tekst t WHERE t.id = a.id) AND m.folder NOT IN ('trash','spam') ORDER BY a.id DESC LIMIT 200`).all() as { id: number; filename: string | null; path: string; message_id: number; user_id: number }[];
      for (const a of rijen) {
        if (Date.now() > eindtijd) break;
        const sleutel = `a${a.id}`; if (wacht(sleutel)) continue;
        const tekst = await boundedWork("documenten", 1, () => lees(a.path, a.filename ?? "", MAX_BIJLAGE));
        if (tekst === null) { later(sleutel); continue; }
        if (!runtime.isLeader()) return n;
        n++;
        db.prepare("INSERT OR IGNORE INTO bijlage_tekst (id,message_id,user_id,naam,text,updated) SELECT a.id,m.id,m.user_id,?,?,? FROM attachments a JOIN messages m ON m.id = a.message_id WHERE a.id = ?").run(a.filename ?? "", tekst, Date.now(), a.id);
      }
    }
  } finally { bezig = false; }
  return n;
}

/** Berichten met een bijlage waar alle woorden in staan; `?` is dezelfde zoekvraag als voor messages_fts. */
export const IN_BIJLAGE = "SELECT message_id FROM bijlage_tekst WHERE id IN (SELECT rowid FROM bijlage_tekst_fts WHERE bijlage_tekst_fts MATCH ?)";
