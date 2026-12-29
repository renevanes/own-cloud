/**
 * Waar de database naar bestanden verwijst: tabel, kolom, en wat we van het bestand weten. Eén lijst voor het nakijken van de opslag, voor het
 * brengen en ophalen (service/bestanden.ts) en voor de back-uptests (recovery.ts, backupcontrole.ts, backupheel.ts).
 */
import path from "node:path";
import type Database from "better-sqlite3";

/**
 * `klein`: een kleine foto. De naam is die van het origineel, dus zegt niets over de inhoud. `lang`: in de rij staat de hele mail vóór de grootte,
 * dus die opvragen leest alle mail van de schijf. Alleen paden komen uit de index.
 */
interface Plek { tabel: string; kolom: string; maat?: true; hash?: true; klein?: true; lang?: true }
const PLEKKEN: Plek[] = [
  { tabel: "messages", kolom: "raw_path", maat: true, lang: true }, { tabel: "attachments", kolom: "path", maat: true },
  { tabel: "photos", kolom: "path", maat: true, hash: true }, { tabel: "photos", kolom: "thumb_path", klein: true },
  { tabel: "mail_outbox", kolom: "raw_path" }, { tabel: "mail_wacht", kolom: "raw_path", maat: true },
  { tabel: "import_chunks", kolom: "path", maat: true, hash: true }, { tabel: "kluis_delen", kolom: "path", maat: true, hash: true },
  { tabel: "appbackup_delen", kolom: "path", maat: true, hash: true }, { tabel: "file_versions", kolom: "path", maat: true, hash: true },
  { tabel: "files", kolom: "path", maat: true, hash: true }, { tabel: "archief_beeld", kolom: "path", klein: true },
];
/** Tabellen die er later bij kwamen: een oudere leider of back-up kent ze nog niet. */
const LATER = ["mail_wacht", "archief_beeld"];

export interface Verwijzing { p: string; size: number | null; hash: string | null; thumbnail: number }

/** De lijst voor deze database. */
export const plekkenIn = (db: Database.Database) => PLEKKEN.filter((p) => !LATER.includes(p.tabel) || db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(p.tabel));
const kolommen = ({ kolom, maat, hash, klein }: Plek, snel = false) => `${kolom} AS p, ${maat && !snel ? "size" : "NULL"} AS size, ${hash ? "sha256" : "NULL"} AS hash, ${klein ? 1 : 0} AS thumbnail`;

const alles = (db: Database.Database) => `SELECT ${plekkenIn(db).map((p) => `${kolommen(p)} FROM ${p.tabel} WHERE ${p.kolom} IS NOT NULL`).join(" UNION ALL SELECT ")}`;
/** Alles achter elkaar, ook dubbele. Voor een database die van niemand anders is: een vraag blijft er zolang open. */
export const alleVerwijzingen = (db: Database.Database) => db.prepare(alles(db)).iterate() as IterableIterator<Verwijzing>;
/** Zoveel verschillende bestanden zijn het. */
export const telBestanden = (db: Database.Database) => db.prepare(`SELECT COUNT(DISTINCT p) FROM (${alles(db)})`).pluck().get() as number;

/**
 * Hetzelfde voor de database waar je cloud op draait: elk bestand één keer, en in stukken, want alles in één vraag zet een grote cloud seconden stil.
 * Van een mail komt de grootte niet mee; de hash in zijn naam zegt genoeg.
 */
export async function verwijzingen(db: Database.Database, tussendoor?: () => Promise<void>): Promise<Map<string, Verwijzing>> {
  const uit = new Map<string, Verwijzing>(), STUK = 5000;
  for (const plek of plekkenIn(db)) {
    let vanaf = "";
    const q = db.prepare(`SELECT ${kolommen(plek, plek.lang)} FROM ${plek.tabel} WHERE ${plek.kolom} > ? ORDER BY ${plek.kolom} LIMIT ${STUK}`);
    for (;;) {
      await new Promise((r) => setImmediate(r)); await tussendoor?.();
      if (!db.open) throw new Error("de database is dicht"); // nooit een halve lijst: wat ontbreekt lijkt dan ongebruikt
      const l = q.all(vanaf) as Verwijzing[];
      for (const r of l) if (!path.isAbsolute(r.p) && (!uit.has(r.p) || uit.get(r.p)!.size === null)) uit.set(r.p, r);
      if (l.length < STUK) break;
      vanaf = l.at(-1)!.p;
    }
  }
  return uit;
}

/** Wat de database van dit ene bestand weet; null = er verwijst niets meer naar. */
export function verwijzing(db: Database.Database, p: string): Verwijzing | null {
  for (const plek of plekkenIn(db)) { const r = db.prepare(`SELECT ${kolommen(plek)} FROM ${plek.tabel} WHERE ${plek.kolom} = ? LIMIT 1`).get(p) as Verwijzing | undefined; if (r) return r; }
  return null;
}

/** De hash die de inhoud moet hebben, als we hem kennen. */
export const verwachteHash = (r: Verwijzing) => r.hash ?? (r.thumbnail ? null : /([0-9a-f]{64})(?:\.[a-z0-9]+)?$/.exec(r.p)?.[1] ?? null);
