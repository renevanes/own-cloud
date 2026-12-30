/**
 * Automatische incasso: een bestand (SEPA pain.008) dat de penningmeester zelf bij zijn bank aanlevert. De cloud heeft geen verbinding met de bank en schrijft nooit zelf iets af.
 *
 * Alleen leden die er een machtiging voor gaven doen mee. Wie zijn geld terug laat boeken (dat mag acht weken lang zonder reden), staat daarna gewoon weer open.
 */
import crypto from "node:crypto";
import { dagHier } from "../dag.js";
import { db } from "../db.js";
import { ibanGoed } from "../facturen/rekenen.js";
import { fout, isDag, noteer, plusDagen, type Vereniging } from "./basis.js";
import { betaal, OPEN, openVan, post, type Post } from "./contributie.js";
import { leesLid, type Lid, type LidRij } from "./leden.js";

export interface IncassoRegel { post: number; kenmerk: string; naam: string; iban: string; mandaat: string; mandaatOp: string; bedrag: number; tekst: string }
export interface Incasso { id: number; groep_id: number; kenmerk: string; dag: string; aantal: number; bedrag: number; regels: IncassoRegel[]; gemaakt: number; gedaan: string | null }
const lees = (r: Omit<Incasso, "regels"> & { regels: string }): Incasso => ({ ...r, regels: JSON.parse(r.regels) as IncassoRegel[] });
export const incasso = (id: number) => { const r = db.prepare("SELECT * FROM vereniging_incassos WHERE id = ?").get(id) as Parameters<typeof lees>[0] | undefined; return r && lees(r); };
export const incassos = (v: number) => (db.prepare("SELECT * FROM vereniging_incassos WHERE groep_id = ? ORDER BY gedaan IS NOT NULL, dag DESC, id DESC LIMIT 60").all(v) as Parameters<typeof lees>[0][]).map(lees);

/** Banken schrijven alleen op werkdagen af. */
export const werkdag = (dag: string): string => { const d = new Date(`${dag}T12:00:00Z`).getUTCDay(); return d === 6 ? plusDagen(dag, 2) : d === 0 ? plusDagen(dag, 1) : dag; };
/** Een machtiging die drie jaar niet is gebruikt, mag niet meer gebruikt worden. */
const verlopen = (l: Lid, dag: string) => (l.mandaat_laatst ?? l.mandaat_op ?? "") < `${Number(dag.slice(0, 4)) - 3}${dag.slice(4)}`;
export const MIS = ["rekening", "machtiging", "verlopen", "weg"] as const;
/** Wie er meegaat als er op deze dag wordt afgeschreven: alles wat dan betaald moet zijn. En wie niet, met de reden. */
export function kandidaten(v: Vereniging, dag: string) {
  const l = db.prepare(`SELECT p.*, l.id AS l_id FROM vereniging_posten p LEFT JOIN vereniging_leden l ON l.id = p.lid_id AND l.gewist IS NULL WHERE p.groep_id = ? AND p.wijze = 'incasso' AND p.incasso_id IS NULL AND p.verval <= ? AND ${OPEN} > 0 ORDER BY p.naam COLLATE NOCASE, p.termijn, p.id`).all(v.id, dag) as (Post & { l_id: number | null })[];
  const van = new Map((l.length ? (db.prepare("SELECT * FROM vereniging_leden WHERE groep_id = ? AND wijze = 'incasso'").all(v.id) as LidRij[]).map(leesLid) : []).map((x) => [x.id, x])), mee: { post: Post; lid: Lid }[] = [], niet: { post: Post; waarom: (typeof MIS)[number] }[] = [];
  for (const { l_id, ...p } of l) { const x = van.get(l_id ?? 0), waarom = !x ? "weg" : !ibanGoed(x.iban) ? "rekening" : !x.mandaat || !x.mandaat_op ? "machtiging" : verlopen(x, dag) ? "verlopen" : null; if (waarom) niet.push({ post: p, waarom }); else mee.push({ post: p, lid: x! }); }
  return { mee, niet, bedrag: mee.reduce((n, x) => n + openVan(x.post), 0) };
}
/** Wat er aan de vereniging zelf nog mist voordat een incasso kan. */
export const mistVoorIncasso = (v: Vereniging) => [!v.gegevens.iban && "iban", !v.gegevens.incassant && "incassant"].filter(Boolean) as string[];
export function maakIncasso(ik: number, v: Vereniging, wens: string, waarvoor: (p: Post) => string): number {
  if (!isDag(wens)) throw fout(400, "Deze datum klopt niet"); const dag = werkdag(wens); if (dag <= dagHier()) throw fout(400, "Kies een dag vanaf morgen. De meeste banken willen het bestand een paar werkdagen eerder hebben.");
  if (mistVoorIncasso(v).length) throw fout(409, "Vul eerst de rekening en het incassant-ID van de vereniging in"); const { mee } = kandidaten(v, dag); if (!mee.length) throw fout(409, "Er is niets om af te schrijven");
  const regels = mee.map(({ post: p, lid: l }): IncassoRegel => ({ post: p.id, kenmerk: p.kenmerk, naam: l.tenaam || p.naam, iban: l.iban, mandaat: l.mandaat, mandaatOp: l.mandaat_op!, bedrag: openVan(p), tekst: `${waarvoor(p)} ${p.kenmerk}` })), som = regels.reduce((n, r) => n + r.bedrag, 0);
  return db.transaction(() => {
    const id = Number(db.prepare("INSERT INTO vereniging_incassos (groep_id, kenmerk, dag, aantal, bedrag, regels, gemaakt) VALUES (?,?,?,?,?,?,?)").run(v.id, ["INC", dag.replaceAll("-", ""), crypto.randomBytes(3).toString("hex").toUpperCase()].join("-"), dag, regels.length, som, JSON.stringify(regels), Date.now()).lastInsertRowid);
    const zet = db.prepare("UPDATE vereniging_posten SET incasso_id = ?, gewijzigd = ? WHERE id = ?"); for (const r of regels) zet.run(id, Date.now(), r.post); noteer(v.id, ik, "incasso", { aantal: regels.length, bedrag: som, dag }); return id;
  })();
}
export function gooiIncassoWeg(ik: number, i: Incasso) {
  if (i.gedaan) throw fout(409, "Deze incasso is al afgeschreven");
  db.transaction(() => { db.prepare("UPDATE vereniging_posten SET incasso_id = NULL, gewijzigd = ? WHERE incasso_id = ?").run(Date.now(), i.id); db.prepare("DELETE FROM vereniging_incassos WHERE id = ?").run(i.id); noteer(i.groep_id, ik, "incasso-weg", { dag: i.dag }); })();
}
/** De bank heeft afgeschreven: iedereen die erin stond heeft betaald. */
export function incassoGedaan(ik: number | null, i: Incasso, dag = i.dag) {
  if (i.gedaan) throw fout(409, "Deze incasso is al afgeschreven"); if (dag > dagHier()) throw fout(409, "Deze incasso moet nog komen");
  db.transaction(() => {
    for (const r of i.regels) { const p = post(r.post); if (!p) continue; betaal(ik, p, { dag, bedrag: r.bedrag, hoe: "incasso" }); db.prepare("UPDATE vereniging_posten SET incasso_id = NULL WHERE id = ?").run(p.id); db.prepare("UPDATE vereniging_leden SET mandaat_laatst = ? WHERE id = ? AND (mandaat_laatst IS NULL OR mandaat_laatst < ?)").run(dag, p.lid_id, dag); }
    db.prepare("UPDATE vereniging_incassos SET gedaan = ? WHERE id = ?").run(dag, i.id); noteer(i.groep_id, ik, "incasso-gedaan", { aantal: i.aantal, bedrag: i.bedrag });
  })();
}
/** Wat er met een incasso betaald is en niet al terug is. */
export const terugTeBoeken = (postId: number) => (db.prepare("SELECT COALESCE(SUM(bedrag), 0) FROM vereniging_betalingen WHERE post_id = ? AND hoe IN ('incasso', 'storno')").pluck().get(postId) as number);
/** Het lid of zijn bank boekte het geld terug. De post staat weer open; het lid betaalt hem dan zelf, tot iemand dat verandert. */
export function storno(ik: number | null, p: Post, dag: string, regel?: string) {
  const bedrag = terugTeBoeken(p.id); if (bedrag <= 0) throw fout(409, "Hier is geen incasso voor afgeschreven");
  db.transaction(() => { betaal(ik, p, { dag, bedrag: -bedrag, hoe: "storno", regel }); db.prepare("UPDATE vereniging_posten SET wijze = 'zelf' WHERE id = ?").run(p.id); noteer(p.groep_id, ik, "storno", { bedrag }, p.lid_id); })();
}
