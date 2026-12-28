/** De regels in de tabel onkosten, en wie waarbij mag. */
import type { FileRow } from "../bestanden/basis.js";
import { getFile } from "../bestanden/basis.js";
import { dagHier } from "../dag.js";
import { db } from "../db.js";
import { plat } from "../plat.js";
import { heeftRecht } from "../rollen/index.js";
import { parseDay } from "../taken/store.js";
import { fout, magBeslissen } from "../team/mensen.js";
import { regels } from "./regels.js";

export type Stand = "concept" | "gevraagd" | "goed" | "nee" | "betaald";
export interface Rij {
  id: string; user_id: number; soort: "bon" | "km" | "zonder"; stand: Stand; file_id: number | null; naam: string; winkel: string; datum: string | null; bedrag: number | null; btw: number | null;
  meters: number | null; tarief: number | null; van: string; naar: string; retour: number; categorie: string; omschrijving: string; project: string; met: "eigen" | "zaak";
  gevraagd: number | null; door: number | null; besluit: number | null; reden: string; bon_id: number | null; inkoop_id: string | null; betaald: string | null; betaald_door: number | null; gemaakt: number; gewijzigd: number;
}
/** Waar onkosten over gaan: een kort deel van de soorten bij facturen (src/inkoop). */
export const SOORTEN = ["reizen", "vervoer", "eten", "kantoor", "software", "telefoon", "opleiding", "inkoop", "reclame", "anders"] as const;

const alle = <T = Rij>(waar: string, ...w: unknown[]) => db.prepare(`SELECT * FROM onkosten WHERE ${waar}`).all(...w) as T[];
/** Wat nog iets van je vraagt staat bovenaan. */
export const vanMij = (ik: number) => alle("user_id = ? ORDER BY (stand IN ('concept','nee')) DESC, COALESCE(datum, date(gemaakt / 1000, 'unixepoch')) DESC, gemaakt DESC", ik);
/** Ritten die iemand eerder maakte, om opnieuw te kiezen. */
export const eerdereRitten = (ik: number) => db.prepare("SELECT van, naar, meters / (retour + 1) AS meters, retour FROM onkosten WHERE user_id = ? AND soort = 'km' AND stand <> 'concept' AND meters > 0 GROUP BY van, naar ORDER BY MAX(gemaakt) DESC LIMIT 4").all(ik) as { van: string; naar: string; meters: number; retour: number }[];
export const rij = (id: string) => db.prepare("SELECT * FROM onkosten WHERE id = ?").get(id) as Rij | undefined;
/** Wat er nog op een besluit van deze persoon wacht, het oudste eerst. */
export const teBeslissen = (ik: number) => alle("stand = 'gevraagd' AND user_id <> ? ORDER BY gevraagd, id", ik).filter((r) => magBeslissen(ik, r.user_id));
export const besloten = (ik: number, aantal: number) => alle("door = ? AND user_id <> ? AND stand IN ('goed','nee','betaald') ORDER BY besluit DESC LIMIT ?", ik, ik, aantal);
/** Goedgekeurd en met eigen geld betaald: dat moet iemand nog overmaken. */
export const TERUG = "stand='goed' AND met='eigen' AND bedrag>0";
export const uitTeBetalen = (wie?: number) => alle(`${TERUG}${wie ? " AND user_id = ?" : ""} ORDER BY datum, gemaakt`, ...(wie ? [wie] : []));

/** Iemand ziet onkosten van zichzelf, van wie hij goedkeurt, en als hij uitbetaalt alles wat is goedgekeurd. Een concept is alleen van jezelf. */
export function magZien(ik: number, r: Rij) {
  if (r.user_id === ik) return true; if (r.stand === "concept") return false;
  return magBeslissen(ik, r.user_id) || ((r.stand === "goed" || r.stand === "betaald") && heeftRecht(ik, "onkosten"));
}
const WEG = "Deze onkosten staan hier niet meer";
export function zie(ik: number, id: string): Rij { const r = rij(id); if (!r || !magZien(ik, r)) throw fout(404, WEG); return r; }
export function eigen(ik: number, id: string): Rij { const r = rij(id); if (!r || r.user_id !== ik) throw fout(404, WEG); return r; }

const VELD = ["soort", "stand", "file_id", "naam", "winkel", "datum", "bedrag", "btw", "meters", "tarief", "van", "naar", "retour", "categorie", "omschrijving", "project", "met", "gevraagd", "door", "besluit", "reden", "bon_id", "inkoop_id", "betaald", "betaald_door"] as const;
export const maak = (r: Rij) => db.prepare(`INSERT INTO onkosten (id, user_id, ${VELD.join(", ")}, gemaakt, gewijzigd) VALUES (?, ?, ${VELD.map(() => "?").join(", ")}, ?, ?)`).run(r.id, r.user_id, ...VELD.map((v) => r[v]), r.gemaakt, r.gewijzigd);
export const opslaan = (r: Rij) => db.prepare(`UPDATE onkosten SET ${VELD.map((v) => `${v} = ?`).join(", ")}, gewijzigd = ? WHERE id = ?`).run(...VELD.map((v) => r[v]), Date.now(), r.id);

/** Het bonnetje zoals het nu is: na goedkeuring dat in de administratie, daarvoor dat van de medewerker zelf. */
export function bonVan(r: Rij): FileRow | undefined {
  for (const id of [r.bon_id, r.file_id]) { const f = id ? getFile(id) : undefined; if (f?.path && !f.is_folder && (id === r.bon_id || (f.user_id === r.user_id && !f.deleted_at))) return f; }
}

export type Invoer = Partial<Pick<Rij, "winkel" | "datum" | "bedrag" | "btw" | "van" | "naar" | "categorie" | "omschrijving" | "project" | "met"> & { /** Enkele reis. */ meters: number | null; retour: boolean }>;
/** De ingevulde velden erbij. Een rit rekent altijd met het bedrag per kilometer van dit moment. */
export function metInvoer(r: Rij, b: Invoer): Rij {
  if (b.datum) parseDay(b.datum);
  const n: Rij = { ...r, ...Object.fromEntries(Object.entries(b).map(([k, v]) => [k, typeof v === "string" ? v.trim() : typeof v === "boolean" ? Number(v) : v])) } as Rij;
  if (r.soort === "km") {
    const enkel = b.meters === undefined ? (r.meters === null ? null : r.meters / (r.retour ? 2 : 1)) : b.meters;
    n.meters = enkel === null ? null : enkel * (n.retour ? 2 : 1); n.tarief = regels().km; n.bedrag = n.meters === null ? null : Math.round((n.meters * n.tarief) / 1000); n.btw = null; n.met = "eigen"; n.winkel = "";
  }
  if (n.btw !== null && n.bedrag !== null && n.btw >= n.bedrag && n.btw > 0) throw fout(400, "De btw is hoger dan het bedrag. Kijk de bedragen nog eens na.");
  return n;
}
/** Is alles ingevuld wat nodig is om het in te dienen? */
export function compleet(r: Rij) {
  if (r.soort === "km") { if (!r.meters) throw fout(400, "Vul in hoeveel kilometer het was"); if (!r.naar) throw fout(400, "Vul in waar je heen ging"); }
  if (!r.bedrag || r.bedrag < 1) throw fout(400, r.soort === "km" ? "Voor kilometers staat geen vergoeding ingesteld. Vraag het de eigenaar van de cloud." : "Vul in hoeveel het was");
  if (!r.datum) throw fout(400, "Vul in op welke dag het was"); if (r.datum > dagHier()) throw fout(400, "Deze dag moet nog komen. Dien het in als je het betaald hebt.");
  if (r.soort === "bon" && !bonVan(r)) throw fout(400, "Het bonnetje is er niet meer. Voeg het opnieuw toe.");
  if (r.soort !== "km" && !r.winkel) throw fout(400, "Vul in waar je het kocht");
  if (r.soort !== "bon" && !r.omschrijving) throw fout(400, "Vul in waar het voor was");
  const grens = regels().bonVanaf; if (r.soort === "zonder" && grens !== null && r.bedrag >= grens) throw fout(400, "Voor dit bedrag is een bon nodig. Voeg hem toe als foto of bestand.");
}
/** Dezelfde dag, hetzelfde bedrag en dezelfde plek staat er al: van jezelf, of van een ander als je mag beslissen. */
export function dubbel(r: Rij, ookAnderen: boolean): Rij | undefined {
  if (!r.datum || !r.bedrag) return;
  const ding = (x: Rij) => (x.soort === "km" ? plat(`km ${x.van} ${x.naar}`) : plat(x.winkel));
  return alle("datum = ? AND bedrag = ? AND id <> ? AND stand NOT IN ('concept','nee') ORDER BY gemaakt LIMIT 50", r.datum, r.bedrag, r.id).find((x) => (ookAnderen || x.user_id === r.user_id) && ding(x) === ding(r));
}
export const rekeningVan = (wie: number) => db.prepare("SELECT iban, naam FROM onkosten_rekening WHERE user_id = ?").get(wie) as { iban: string; naam: string } | undefined;
