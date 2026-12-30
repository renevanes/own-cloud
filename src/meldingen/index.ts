/**
 * Meldingen: één weg voor alle onderdelen. Een onderdeel roept meld(gebruiker, soort, bericht) aan; hier wordt gekeken wat
 * die gebruiker voor die soort koos (telefoon, computer, lijst, stille uren) en gaat er zo nodig een seintje uit. De tekst
 * zelf gaat nooit met het seintje mee: telefoon en computer halen die daarna op bij je eigen cloud (routes.ts).
 */
import { db } from "../db.js";
import { runtime } from "../cluster/runtime.js";
import { getUser, OWNER_ID } from "../users.js";
import { seintje, type Doel } from "../push.js";
import { keuze, lees, stilOp } from "./instellingen.js";
import { magApp } from "../rechten/stand.js";
import { vrijVanWerk } from "./werktijd.js";
import { soort, techniek, voorWie } from "./soorten.js";
import { vertaalBericht } from "../taal/berichten.js";
import { taalVoor } from "../taal/gebruiker.js";
import { kindStil } from "../gezin/stil.js";
import { isSchaduw } from "../verbonden/schaduw.js";
export { registreerSoort } from "./soorten.js";
export type { Nu, Rij } from "./soorten.js";

export const MELDINGEN_FEATURE = "meldingen-v1";
export const KEEP_MS = 30 * 864e5, MAX_ROWS = 500;
export const blocked = () => runtime.featuresBlocked()
  ?? (runtime.featureMissing(MELDINGEN_FEATURE) ? "Je servers worden nog bijgewerkt. Meldingen instellen kan zodra alle dataservers de nieuwste versie draaien." : null);

export interface Bericht {
  titel: string; tekst?: string;
  /** Scherm in de cloud, zonder #: "taken/12". */
  link?: string;
  /** Dezelfde sleutel geeft bij dezelfde gebruiker nooit een tweede melding. */
  sleutel?: string;
  /** Nummer van een mail: is die gelezen of weg uit de inbox, dan vervalt de melding vanzelf. */
  bericht?: number;
  /** Gaat door stille uren en pauze heen (bijvoorbeeld een belangrijke afzender). */
  altijd?: boolean;
  /** Het postvak waar deze mail binnenkwam (werktijd.ts). */
  postvak?: number;
  /** Ook buiten werktijd, bijvoorbeeld een stopwatch die je vergat. */
  buitenWerktijd?: boolean;
  /** De telefoon heeft hiervoor zelf al een wekker gezet (wekkers.ts) en laat deze dus niet nog eens zien. */
  wekker?: boolean;
  /** Proefmelding: altijd meteen, en niet in de lijst. */
  proef?: boolean;
  /** De tekst is al in de taal van de gebruiker, of komt uit zijn eigen gegevens. */
  vertaald?: boolean;
  /** Er staat niets in van mensen zelf; dan vertalen we ook korte teksten ("Eigen domein"). */
  eigen?: boolean;
  /** Alleen voor de eigenaar, ook al krijgt wie het technisch beheer doet deze soort anders ook. */
  nietDelen?: boolean;
}
/** Nog niet gezien (voor in een WHERE op meldingen m). */
export const OPEN_SQL = "m.gelezen IS NULL AND (m.bericht IS NULL OR EXISTS (SELECT 1 FROM messages b WHERE b.id = m.bericht AND b.is_read = 0 AND b.folder = 'inbox'))";

/** Geeft true als er een melding is gemaakt. Een melding die niet lukt mag het werk zelf nooit tegenhouden. */
export function meld(userId: number, soortId: string, b: Bericht, now = Date.now()): boolean {
  const s = soort(soortId);
  if (!s) throw new Error(`Onbekende soort melding: ${soortId}`);
  // Wat de eigenaar over de techniek hoort, hoort wie het technisch beheer doet ook. Het opent dan zijn eigen scherm.
  if (s.eigenaar && s.techniek && userId === OWNER_ID && !b.nietDelen) for (const id of techniek.wie()) meld(id, soortId, { ...b, link: "instellingen/techniek" }, now);
  try {
    if (!runtime.isLeader() || blocked() || getUser(userId)?.status !== "active" || !voorWie(s, userId) || isSchaduw(userId) || !magApp(userId, s.onderdeel)) return false;
    const taal = b.vertaald ? "nl" : taalVoor(userId), los = { los: !!b.eigen }, titel = vertaalBericht(taal, b.titel, los), tekst = vertaalBericht(taal, b.tekst ?? "", los);
    const i = lees(userId), k = keuze(i, s), aan = i.aan || !!b.proef;
    const telefoon = aan && k.telefoon, computer = aan && k.computer;
    const stil = (telefoon || computer) && !b.proef && !b.altijd && !k.altijd && (stilOp(i, now) || kindStil(userId, now, i.tz) || (!b.buitenWerktijd && vrijVanWerk(userId, s.id, b.postvak, now, i.tz, b.bericht)));
    // Wat in stille uren binnenkomt is altijd terug te vinden in de lijst.
    const lijst = !b.proef && (k.lijst || stil);
    if (!lijst && !telefoon && !computer) return false;
    const r = db.prepare("INSERT OR IGNORE INTO meldingen (user_id,soort,sleutel,titel,tekst,link,bericht,lijst,telefoon,computer,wekker,wacht,gemaakt) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)")
      .run(userId, s.id, b.sleutel ?? null, titel.slice(0, 200), tekst.slice(0, 500), b.link ?? "", b.bericht ?? null, lijst ? 1 : 0,
        telefoon && !stil ? 1 : 0, computer && !stil ? 1 : 0, b.wekker ? 1 : 0, stil ? 1 : 0, now);
    if (!r.changes) return false;
    const type = s.onderdeel === "mail" ? "mail" : s.onderdeel === "taken" ? "taken" : "melding";
    const doelen: Doel[] = stil ? [] : [...(telefoon ? ["telefoon" as const] : []), ...(computer ? ["computer" as const] : [])];
    for (const doel of doelen) seintje(userId, type, doel);
    return true;
  } catch (e) { console.error(`melding ${soortId}:`, (e as Error).message); return false; }
}

/** Het probleem is voorbij: de meldingen van deze soort zijn niet meer nodig (ook niet op de telefoon). */
export function afgehandeld(soortId: string, now = Date.now()) {
  if (!runtime.isLeader() || blocked()) return;
  if (db.prepare("SELECT 1 FROM meldingen WHERE soort = ? AND gelezen IS NULL").get(soortId)) db.prepare("UPDATE meldingen SET gelezen = ? WHERE soort = ? AND gelezen IS NULL").run(now, soortId);
}
