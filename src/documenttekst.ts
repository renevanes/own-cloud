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
import { db } from "./db.js";
import { adem } from "./druk.js";
import { hulp } from "./hulp.js";
import { ensureLocal } from "./blobs.js";
import { runtime } from "./cluster/runtime.js";
import { SCAN_FEATURE } from "./bestanden/scanfunctie.js";
import { boundedWork } from "./work.js";
import { LEEST, MAX_LEZEN, netjes } from "./documentlezer.js";
import { leesApart } from "./documentdraad.js";

export const BIJLAGE_FEATURE = "bijlagetekst-v1";
const SOORTEN = ["pdf", ...LEEST];
const MAX_BESTAND = 60 * 1024 ** 2;
/** Genoeg voor een lang rapport; de tekst telt mee in elke back-up. */
export const MAX_TEKST = 100_000, MAX_BIJLAGE = 40_000;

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
  return soort === "pdf" ? netjes(await pdf(file), max) : leesApart({ file, naam, soort, max });
}

// ───────── Op de achtergrond ─────────

const EIND = SOORTEN.map(() => "f.name LIKE ?").join(" OR "), EINDEN = SOORTEN.map((s) => `%.${s}`);
let bezig = false, zonderPdf = false;
// Wat al gelezen is, uit een kleine index. In de tabel zelf staan de teksten: die voor elke bijlage nakijken zette een cloud met veel mail na elke
// start negen seconden stil, zodat de reserve het overnam.
// EXCEPT en geen NOT IN: dat laatste zoekt de database toch weer in de tabel op.
const BIJLAGEN = "SELECT id FROM attachments INDEXED BY attachments_message EXCEPT SELECT id FROM bijlage_tekst INDEXED BY bijlage_tekst_user";
const BESTANDEN = `SELECT id FROM files f WHERE f.is_folder = 0 AND f.deleted_at IS NULL AND f.sha256 IS NOT NULL AND (${EIND}) EXCEPT SELECT file_id FROM file_text INDEXED BY file_text_status`;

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
  return (runtime.featureMissing(SCAN_FEATURE) ? 0 : tel(`SELECT COUNT(*) FROM (${BESTANDEN})`, ...EINDEN))
    // Bijlagen in de prullenbak slaat het lezen over. Die trekken we eraf: bij elke bijlage het bericht opzoeken duurt tijdens het overzetten van veel mail bijna een seconde.
    + (runtime.featureMissing(BIJLAGE_FEATURE) ? 0 : tel(`WITH o AS MATERIALIZED (${BIJLAGEN}) SELECT (SELECT COUNT(*) FROM o)
      - (SELECT COUNT(*) FROM messages m JOIN attachments a ON a.message_id = m.id WHERE m.folder IN ('trash','spam') AND a.id IN (SELECT id FROM o))`));
}
const uitgesteld = new Map<string, number>();
/** Geeft hoeveel documenten er nu gelezen zijn. `budget`: daarna mag de rest van de cloud weer. */
export async function drainDocumenten(budget = 3000): Promise<number> {
  if (bezig || !runtime.isLeader() || runtime.featuresBlocked()) return 0;
  bezig = true;
  const eindtijd = Date.now() + budget; let n = 0;
  const wacht = (sleutel: string) => (uitgesteld.get(sleutel) ?? 0) > Date.now();
  const later = (sleutel: string) => { if (uitgesteld.size > 50_000) uitgesteld.clear(); uitgesteld.set(sleutel, Date.now() + 30 * 60_000); };
  try {
    if (!runtime.featureMissing(SCAN_FEATURE)) {
      const rijen = db.prepare(`SELECT f.id, f.user_id, f.name, f.path, f.sha256 FROM files f WHERE f.id IN (${BESTANDEN}) ORDER BY f.id DESC LIMIT 200`).all(...EINDEN) as { id: number; user_id: number; name: string; path: string; sha256: string }[];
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
      // Eerst kijken wat nog niet gelezen is, dan pas één voor één naar het bericht: dat staat verspreid over een grote tabel.
      const open = (db.prepare(BIJLAGEN).pluck().all() as number[]).filter((id) => !wacht(`a${id}`)).sort((a, b) => b - a);
      const zoek = db.prepare("SELECT a.id, a.filename, a.path, m.folder FROM attachments a JOIN messages m ON m.id = a.message_id WHERE a.id = ?");
      for (const [i, id] of open.entries()) {
        if (i % 20 === 19) await adem();
        if (Date.now() > eindtijd) break;
        const a = zoek.get(id) as { id: number; filename: string | null; path: string; folder: string } | undefined, sleutel = `a${id}`;
        if (!a) continue;
        if (a.folder === "trash" || a.folder === "spam") { later(sleutel); continue; }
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
