/**
 * Samen uren schrijven op één project. Wie het project maakte, kiest welke collega's meeschrijven. Zij zien alleen de naam van het project en de
 * klant, niet zijn dossier, tarieven of facturen. Hun uren blijven van henzelf (week, jaardoel); na akkoord komt er een kopie bij de eigenaar van
 * het project, en die gaat gewoon mee op zijn factuur. Zolang er geen akkoord is, kan de schrijver ze nog wijzigen.
 */
import { db } from "../db.js";
import { meld, registreerSoort } from "../meldingen/index.js";
import { vertaalBericht } from "../taal/berichten.js";
import { taalVoor } from "../taal/gebruiker.js";
import { getUser } from "../users.js";
import { registreerVertrek } from "../vertrek/index.js";
import { fail } from "./basis.js";
import { type UrenSoort } from "./uren.js";

export const SAMEN_FEATURE = "uren-samen-v1";
registreerSoort({ id: "werk.samen", onderdeel: "werk", naam: "Samen uren schrijven", uitleg: "Als een collega uren schrijft op jouw project, of je uren op zijn project terugkrijgt.", direct: true });
registreerVertrek({ id: "werk-samen", naam: "Uren op het project van een ander", tabellen: ["uren_samen"] });
registreerVertrek({ id: "werk-team", naam: "Meeschrijven op een project", eigen: true, tabellen: ["project_team"] });

/** Uren die je zelf schreef: dus niet de kopie van een collega. Tel hiermee je eigen week en je jaardoel. */
export const ZELF_UREN = "NOT EXISTS (SELECT 1 FROM uren_samen z WHERE z.kopie_id = uren.id)";

export interface Samen { uren_id: string; user_id: number; project_id: string; stand: "open" | "goed" | "terug"; reden: string; kopie_id: string | null }
interface Gedeeld { id: string; naam: string; klant: string; eigenaar: number }
const PROJECT = "SELECT p.id, p.naam, k.naam AS klant, p.user_id AS eigenaar FROM project_team t JOIN klant_projecten p ON p.id = t.project_id JOIN klanten k ON k.id = p.klant_id WHERE t.user_id = ? AND p.user_id != t.user_id AND p.klaar IS NULL";
/** Op welke projecten van anderen mag je uren schrijven? */
export const gedeeldMet = (me: number) => (db.prepare(`${PROJECT} ORDER BY k.naam COLLATE NOCASE, p.naam COLLATE NOCASE`).all(me) as Gedeeld[]).map((p) => ({ id: p.id, naam: p.naam, klant: p.klant, van: getUser(p.eigenaar)?.name ?? "" }));
export const gedeeldProject = (me: number, id: string) => db.prepare(`${PROJECT} AND p.id = ?`).get(me, id) as Gedeeld | undefined;
export const rijVan = (id: string) => db.prepare("SELECT * FROM uren_samen WHERE uren_id = ?").get(id) as Samen | undefined;
export const kopieVan = (id: string) => db.prepare("SELECT * FROM uren_samen WHERE kopie_id = ?").get(id) as Samen | undefined;

/** Wat er bij een regel uren hoort te staan: van wie het project is, of wie de uren schreef. */
export function samenBij(urenId: string) {
  const s = rijVan(urenId), k = s ? undefined : kopieVan(urenId);
  if (k) return { door: getUser(k.user_id)?.name ?? "" };
  const p = s && (db.prepare("SELECT p.naam, k.naam AS klant, p.user_id AS eigenaar FROM klant_projecten p JOIN klanten k ON k.id = p.klant_id WHERE p.id = ?").get(s.project_id) as Omit<Gedeeld, "id"> | undefined);
  return s && p ? { project: s.project_id, samen: { project: p.naam, klant: p.klant, van: getUser(p.eigenaar)?.name ?? "", stand: s.stand, reden: s.reden } } : {};
}
/** Voor het wijzigen of weghalen: uren met akkoord liggen vast, en de kopie haal je niet zomaar weg. */
export function magNog(urenId: string, weg = false) {
  const s = rijVan(urenId); if (s?.stand === "goed") throw fail(409, "Deze uren zijn goedgekeurd. Vraag om ze terug te geven als er iets niet klopt.");
  if (weg && kopieVan(urenId)) throw fail(409, "Deze uren schreef een collega. Geef ze terug als er iets niet klopt.");
}
/** Zet uren bij het project van een ander (of haalt ze daar weg met null). Wat je wijzigt, moet opnieuw nagekeken worden. */
export function zetSamen(me: number, urenId: string, projectId: string | null) {
  if (!projectId) { db.prepare("DELETE FROM uren_samen WHERE uren_id = ?").run(urenId); return; }
  db.prepare("INSERT INTO uren_samen (uren_id,user_id,project_id,gewijzigd) VALUES (?,?,?,?) ON CONFLICT(uren_id) DO UPDATE SET project_id=excluded.project_id, stand='open', reden='', gewijzigd=excluded.gewijzigd").run(urenId, me, projectId, Date.now());
  const p = gedeeldProject(me, projectId); if (!p) return;
  const zeg = (s: string) => vertaalBericht(taalVoor(p.eigenaar), s, { los: true });
  meld(p.eigenaar, "werk.samen", { titel: p.naam, tekst: zeg(`${getUser(me)?.name ?? "Iemand"} schreef uren. Kijk je ze na?`), vertaald: true, link: "werk", sleutel: `samen:${p.id}:${me}:${new Date().toISOString().slice(0, 10)}` });
}

export interface Wacht { id: string; user_id: number; project_id: string; project: string; klant: string; dag: string; minuten: number; tekst: string; soort: UrenSoort | null }
export const WACHT = `FROM uren_samen s JOIN uren u ON u.id = s.uren_id JOIN klant_projecten p ON p.id = s.project_id JOIN klanten k ON k.id = p.klant_id WHERE p.user_id = ? AND s.user_id != p.user_id AND s.stand = 'open'`;
export const wachtOpAkkoord = (me: number) => db.prepare(`SELECT COUNT(*) AS aantal, COALESCE(SUM(u.minuten),0) AS minuten ${WACHT}`).get(me) as { aantal: number; minuten: number };
/** Uren die je terugkreeg en nog niet aanpaste. */
export const teruggekregen = (me: number) => db.prepare("SELECT COUNT(*) FROM uren_samen WHERE user_id = ? AND stand = 'terug'").pluck().get(me) as number;

