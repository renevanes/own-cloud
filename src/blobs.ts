import fs from "node:fs";
import path from "node:path";
import { config } from "./config.js";
import { db } from "./db.js";
import { geopend, kijkHier, leesHier, pakUit } from "./ingepakt.js";
import { geopendDoorMens } from "./opslag/gebruik.js";

/**
 * Bestanden (mail, bijlagen, foto's, thumbnails) worden relatief t.o.v. DATA_DIR opgeslagen,
 * zodat dezelfde database op elke server werkt. Oude absolute paden blijven werken.
 */
export function relData(abs: string) {
  return path.relative(config.dataDir, abs).split(path.sep).join("/");
}
export function absData(p: string) {
  return path.isAbsolute(p) ? p : path.join(config.dataDir, p);
}

let queueExists: boolean | undefined;
/** Meldt een nieuw bestand aan voor upload naar de object-opslag (alleen in clustermodus). */
export function blobWritten(rel: string) {
  if (queueExists === undefined)
    queueExists = !!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='blob_queue'").get();
  if (queueExists) db.prepare("INSERT OR IGNORE INTO blob_queue (rel, added) VALUES (?, ?)").run(rel, Date.now());
}

/** Haalt een ontbrekend bestand op (bij een replica of na herstel). Wordt door het cluster ingevuld. `mens`: iemand opent het. */
export const blobFetcher: { fetch?: (rel: string, mens?: boolean) => Promise<boolean> } = {};

/** Onthoudt dat dit bestand is gebruikt: wat lang niet open was, mag van de server af (cluster/verdelen.ts) of wordt ingepakt (opslag/inpakken.ts). Hooguit eens per uur. */
function gebruikt(abs: string, p: string, o?: Lezen) {
  if (o?.stil) return;
  try { const st = fs.statSync(abs), nu = Date.now(); geopendDoorMens(p, st.size, nu); if (nu - st.atimeMs > 3600e3) fs.utimesSync(abs, nu / 1000, st.mtimeMs / 1000); } catch { /* alleen een hulpmiddel */ }
}

/**
 * Staat dit bestand op slot omdat er een virus in zit? Dan de zin waarom. Wordt door de virusscanner ingevuld (src/virus/stand.ts). Geldt voor wat een mens
 * opent, bewaart of doorstuurt; wat de cloud zelf leest (`stil`) gaat door, want een back-up of kopie moet alles hebben.
 */
export const blobSlot: { waarom?: (p: string) => string | null } = {};
const magOpen = (p: string, o?: Lezen) => { const w = o?.stil ? null : blobSlot.waarom?.(p); if (w) throw Object.assign(new Error(w), { statusCode: 423 }); };

/** `stil`: de cloud leest dit zelf (tekst zoeken, gezichten, een kopie), dus het telt niet als gebruik. */
export interface Lezen { stil?: boolean }
const LANG_GELEDEN = new Date(Date.UTC(2001, 0, 1));

export async function ensureLocal(p: string, o?: Lezen): Promise<string | null> {
  magOpen(p, o);
  const abs = absData(p);
  if (await pakUit(abs)) { gebruikt(abs, p, o); geopend(abs); return abs; }
  if (blobFetcher.fetch && !path.isAbsolute(p) && (await blobFetcher.fetch(p, !o?.stil).catch(() => false)) && fs.existsSync(abs)) {
    gebruikt(abs, p, o);
    // Alleen even opgehaald voor de cloud zelf: bij de volgende ronde mag het weer van de schijf.
    if (o?.stil) try { fs.utimesSync(abs, LANG_GELEDEN, LANG_GELEDEN); } catch { /* alleen een hulpmiddel */ }
    return abs;
  }
  return null;
}
/** De hele inhoud in het geheugen, voor wie geen bestand nodig heeft. Ingepakte mail blijft zo ingepakt op de schijf. */
export async function leesLokaal(p: string, o?: Lezen): Promise<Buffer | null> {
  magOpen(p, o);
  const abs = absData(p), hier = kijkHier(abs), inhoud = hier && (await leesHier(abs));
  if (inhoud) { gebruikt(hier.file, p, o); return inhoud; }
  const file = await ensureLocal(p, o);
  return file ? fs.readFileSync(file) : null;
}
