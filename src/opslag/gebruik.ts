/**
 * Hoe vaak en wanneer een mens een bestand opent. Daarop kiest cluster/verdelen.ts hoe goedkoop het mag staan. Wat de cloud zelf leest
 * (tekst zoeken, gezichten, back-ups) telt niet: dan leek alles altijd net gebruikt. Het staat in de database en niet alleen op de schijf,
 * zodat het blijft kloppen als een andere server het overneemt.
 */
import { runtime } from "../cluster/runtime.js";
import { KLASSE_MIN, doetMee } from "../cluster/lagen.js";
import { db, getSetting } from "../db.js";
import { FUNCTIE, opties } from "./opties.js";

const DAG = 864e5, wacht = new Map<string, number>(), net = new Map<string, number>();
let klok: NodeJS.Timeout | null = null;
const kan = () => runtime.isLeader() && !runtime.featuresBlocked() && !runtime.featureMissing(FUNCTIE);

/** Iemand opende dit bestand. Hooguit één keer per dag per bestand in de database, en een paar tegelijk. */
export function geopendDoorMens(rel: string, grootte: number, nu = Date.now()) {
  if (grootte < KLASSE_MIN || !doetMee(rel) || nu - (net.get(rel) ?? 0) < DAG / 2) return;
  if (net.size > 20_000) net.clear();
  net.set(rel, nu); wacht.set(rel, nu);
  klok ??= setTimeout(() => { klok = null; bewaarGebruik(); }, 20_000).unref();
}
export function bewaarGebruik() {
  if (!wacht.size) return;
  const lijst = [...wacht]; wacht.clear();
  if (!kan()) return; // een kopie schrijft niet; de schijf van die server weet het dan nog wel
  try { // ook het klaarzetten: de klok kan nog aflopen als de database bij het stoppen net dicht is
    const zet = db.prepare(`INSERT INTO bestand_gebruik (rel, laatst, dagen) VALUES (?, ?, 1)
      ON CONFLICT(rel) DO UPDATE SET dagen = dagen + (excluded.laatst - laatst > ${DAG / 2}), laatst = MAX(laatst, excluded.laatst)`);
    db.transaction(() => { for (const [rel, at] of lijst) zet.run(rel, at); })();
  } catch (e) { console.error("gebruik:", (e as Error).message); }
}
/** Iemand archiveert iets: wat hij hierna weer opent moet meteen tellen, ook als het vandaag al open was. */
export function telOpnieuw() { bewaarGebruik(); net.clear(); }
/** Net op verzoek teruggehaald: telt als geopend. */
export function nuGebruikt(rel: string, nu = Date.now()) {
  db.prepare("INSERT INTO bestand_gebruik (rel, laatst, dagen) VALUES (?, ?, 1) ON CONFLICT(rel) DO UPDATE SET laatst = MAX(laatst, excluded.laatst)").run(rel, nu);
}
/** Waar dezelfde inhoud nog meer kan staan. Elk van deze heeft een index op het pad. */
const ZELFDE = `SELECT (SELECT COUNT(*) FROM files WHERE path = @rel) + (SELECT COUNT(*) FROM photos WHERE path = @rel)
  + (SELECT COUNT(*) FROM messages WHERE raw_path = @rel) + (SELECT COUNT(*) FROM attachments WHERE path = @rel)`;
/**
 * Net binnengehaald van elders, maar al lang niet meer gebruikt: dan hoeft het hier niet eerst maanden snel te staan. Geef als datum die van
 * daar. Kwam dezelfde inhoud eerder binnen als oud en nu weer, dan telt de nieuwste datum: met de datum van nu telt het dus weer als nieuw.
 */
export function alOud(rel: string | null | undefined, sinds: number | undefined, grootte = Infinity, nu = Date.now()) {
  if (!rel || !sinds || sinds <= 0 || grootte < KLASSE_MIN || !doetMee(rel) || !kan()) return;
  if (db.prepare("UPDATE bestand_gebruik SET laatst = MAX(laatst, ?) WHERE rel = ?").run(Math.round(Math.min(sinds, nu)), rel).changes || sinds > nu - DAG || !opties(getSetting).oud) return;
  // Stond dezelfde inhoud hier al, dan weten we het zelf beter.
  if ((db.prepare(ZELFDE).pluck().get({ rel }) as number) > 1) return;
  db.prepare("INSERT OR IGNORE INTO bestand_gebruik (rel, laatst, dagen) VALUES (?, ?, 0)").run(rel, Math.round(sinds));
}
