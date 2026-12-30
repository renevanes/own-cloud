/**
 * Contributie: wat elk lid moet betalen, en wat er al binnen is. Eén keer innen heet hier een ronde; daarin krijgt elk lid een post, of meer als het in termijnen gaat.
 *
 * Een post onthoudt zelf de naam en het bedrag. Zo klopt een oud jaar nog als een tarief verandert, of als de gegevens van een oud-lid al gewist zijn. Alles in centen.
 * De cloud maakt zelf nooit geld over: betalen doet het lid, en een incasso zet de penningmeester zelf bij de bank klaar (incasso.ts).
 */
import { runtime } from "../cluster/runtime.js";
import { dagHier } from "../dag.js";
import { db } from "../db.js";
import { ernaast } from "../leesdraad.js";
import { plat } from "../plat.js";
import { boekjaar, fout, isDag, naam, noteer, plusDagen, type Vereniging } from "./basis.js";
import { heet, leesLid, soorten, type Lid, type LidRij } from "./leden.js";

export const GELD_FEATURE = "vereniging-geld-v1";
export const geldDicht = () => (runtime.featureMissing(GELD_FEATURE) ? "Je servers worden nog bijgewerkt. Contributie kan zodra alle dataservers de nieuwste versie draaien." : null);

export interface Keuze {
  /** contributie: het bedrag van de soort. bedrag: één bedrag voor iedereen, zoals voor een kamp. */
  soort: "contributie" | "bedrag"; bedrag: number;
  /** Alleen deze soorten of dit team; leeg is iedereen. */
  soorten: number[]; team: string;
  verval: string; termijnen: number;
  /** Wie in de loop van het jaar lid werd, betaalt alleen de maanden die er nog zijn. */
  rato: boolean;
  /** Korting in procenten voor elk volgend lid op hetzelfde adres; het duurste betaalt het gewone bedrag. */
  gezin: number;
}
export interface Ronde { id: number; groep_id: number; naam: string; van: string; tot: string; keuze: Keuze; gemaakt: number }
export interface Post {
  id: number; groep_id: number; ronde_id: number; lid_id: number; kenmerk: string; naam: string; soort: string; termijn: number; termijnen: number; bedrag: number; kwijt: number; betaald: number; reden: string;
  verval: string; wijze: "zelf" | "incasso"; incasso_id: number | null; herinnerd: number; herinnerd_op: string | null; gemaakt: number; gewijzigd: number;
}
export const HOE = ["bank", "contant", "incasso", "storno", "anders"] as const;
export type Hoe = (typeof HOE)[number];
export interface Betaling { id: number; groep_id: number; post_id: number; dag: string; bedrag: number; hoe: Hoe; regel: string | null; door: string; tijd: number }

const leesRonde = (r: Omit<Ronde, "keuze"> & { keuze: string }): Ronde => ({ ...r, keuze: JSON.parse(r.keuze) as Keuze });
export const ronde = (id: number) => { const r = db.prepare("SELECT * FROM vereniging_rondes WHERE id = ?").get(id) as Parameters<typeof leesRonde>[0] | undefined; return r && leesRonde(r); };
export const rondes = (v: number) => (db.prepare("SELECT * FROM vereniging_rondes WHERE groep_id = ? ORDER BY van DESC, id DESC").all(v) as Parameters<typeof leesRonde>[0][]).map(leesRonde);
export const post = (id: number) => db.prepare("SELECT * FROM vereniging_posten WHERE id = ?").get(id) as Post | undefined;
export const betalingen = (postId: number) => db.prepare("SELECT * FROM vereniging_betalingen WHERE post_id = ? ORDER BY dag, id").all(postId) as Betaling[];
/** Wat er nog open staat. Betaalde iemand te veel, dan is dat onder nul. */
export const openVan = (p: Pick<Post, "bedrag" | "kwijt" | "betaald">) => p.bedrag - p.kwijt - p.betaald;

// ───────── Uitrekenen ─────────
const plusMaanden = (dag: string, n: number) => { const [j, m, d] = dag.split("-").map(Number), laatste = new Date(Date.UTC(j, m - 1 + n + 1, 0, 12)); return `${laatste.toISOString().slice(0, 8)}${String(Math.min(d, laatste.getUTCDate())).padStart(2, "0")}`; };
/** Een bedrag in gelijke delen; wat er niet in past zit in het eerste. */
export const inDelen = (bedrag: number, n: number) => { const deel = Math.floor(bedrag / n); return Array.from({ length: n }, (_, i) => (i ? deel : bedrag - deel * (n - 1))); };
/** De maanden van dit jaar waarin iemand lid is, met de maand waarin hij begon. */
export const maandenOver = (sinds: string, jaar: { van: string; tot: string }) => (sinds <= jaar.van ? 12 : Math.max(0, (Number(jaar.tot.slice(0, 4)) - Number(sinds.slice(0, 4))) * 12 + Number(jaar.tot.slice(5, 7)) - Number(sinds.slice(5, 7)) + 1));
export interface Regel { lid: Lid; soort: string; bedrag: number; waarom: ("rato" | "gezin")[] }
/** Wie wat gaat betalen. `al`: wie al in deze ronde staat, en dus niet nog eens. */
export function bereken(v: Vereniging, k: Keuze, jaar: { van: string; tot: string }, al: ReadonlySet<number> = new Set()) {
  const nu = dagHier(), vanaf = nu > jaar.van && nu <= jaar.tot ? nu : jaar.van, alle = new Map(soorten(v.id, true).map((s) => [s.id, s])), zonder: Lid[] = []; let gratis = 0;
  const leden = (db.prepare("SELECT * FROM vereniging_leden WHERE groep_id = ? AND gewist IS NULL AND sinds <= ? AND (tot IS NULL OR tot >= ?) ORDER BY achter COLLATE NOCASE, voor COLLATE NOCASE, id").all(v.id, jaar.tot, vanaf) as LidRij[]).map(leesLid)
    .filter((l) => (!k.soorten.length || k.soorten.includes(l.soort_id ?? 0)) && (!k.team || l.teams.includes(k.team)));
  const regels: Regel[] = [];
  for (const l of leden) {
    const s = alle.get(l.soort_id ?? 0); if (!s && k.soort === "contributie") { if (!al.has(l.id)) zonder.push(l); continue; }
    const vol = k.soort === "contributie" ? s!.bedrag : k.bedrag, m = k.rato && k.soort === "contributie" ? maandenOver(l.sinds, jaar) : 12, bedrag = m < 12 ? Math.round((vol * m) / 12) : vol;
    if (!bedrag) { if (!al.has(l.id)) gratis++; continue; } regels.push({ lid: l, soort: s?.naam ?? "", bedrag, waarom: m < 12 ? ["rato"] : [] });
  }
  if (k.gezin) {
    const huis = new Map<string, Regel[]>(); for (const r of regels) { const waar = r.lid.straat && r.lid.postcode ? plat(`${r.lid.postcode} ${r.lid.straat}`).replace(/\s+/g, " ") : ""; if (waar) huis.set(waar, [...(huis.get(waar) ?? []), r]); }
    for (const rij of huis.values()) for (const r of [...rij].sort((a, b) => b.bedrag - a.bedrag || a.lid.id - b.lid.id).slice(1)) { r.bedrag = Math.round((r.bedrag * (100 - k.gezin)) / 100); r.waarom.push("gezin"); }
  }
  const nieuw = regels.filter((r) => r.bedrag > 0 && !al.has(r.lid.id)); return { regels: nieuw, zonder, gratis, totaal: nieuw.reduce((n, r) => n + r.bedrag, 0) };
}
export function eisKeuze(k: Keuze) {
  if (!isDag(k.verval)) throw fout(400, "Deze datum klopt niet"); if (12 % k.termijnen) throw fout(400, "Kies 1, 2, 3, 4, 6 of 12 termijnen"); if (k.soort === "bedrag" && k.bedrag < 1) throw fout(400, "Vul het bedrag in");
}
/** Wat we voorstellen: het lopende boekjaar, of in de laatste twee maanden al het volgende. Staat dat er al, dan een ronde voor iets anders. */
export function voorstel(v: Vereniging) {
  const nu = dagHier(), loopt = boekjaar(nu, v.gegevens.boekjaar), straks = boekjaar(plusDagen(nu, 61), v.gegevens.boekjaar), er = new Set(rondes(v.id).filter((r) => r.keuze.soort === "contributie").map((r) => r.van)), jaren = [loopt, boekjaar(plusDagen(loopt.tot, 1), v.gegevens.boekjaar)], jaar = er.has(straks.van) ? jaren.find((j) => !er.has(j.van)) ?? straks : straks;
  return { jaren: jaren.map((j) => ({ ...j, er: er.has(j.van) })), jaar: jaar.van, verval: plusDagen(nu, 30) };
}

// ───────── Een ronde maken ─────────
function zetPosten(v: Vereniging, r: Ronde, regels: Regel[]) {
  const zet = db.prepare("INSERT INTO vereniging_posten (groep_id, ronde_id, lid_id, kenmerk, naam, soort, termijn, termijnen, bedrag, verval, wijze, gemaakt, gewijzigd) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)"), nu = Date.now(), n = r.keuze.termijnen;
  for (const x of regels) inDelen(x.bedrag, n).forEach((deel, i) => { if (deel > 0) zet.run(v.id, r.id, x.lid.id, `C${r.id}-${x.lid.nummer}-${i + 1}`, heet(x.lid), x.soort, i + 1, n, deel, plusMaanden(r.keuze.verval, (12 / n) * i), x.lid.wijze, nu, nu); });
}
export function maakRonde(ik: number, v: Vereniging, w: { naam: string; van: string; keuze: Keuze }): number {
  eisKeuze(w.keuze); const jaar = boekjaar(w.van, v.gegevens.boekjaar), n = w.naam.trim(); if (!n) throw fout(400, "Geef het een naam, zoals Contributie 2027"); const wat = bereken(v, w.keuze, jaar);
  if (!wat.regels.length) throw fout(409, w.keuze.soort === "contributie" ? "Er is niemand die iets moet betalen. Kijk bij Soorten leden of de bedragen zijn ingevuld." : "Er is niemand die iets moet betalen.");
  return db.transaction(() => {
    const id = Number(db.prepare("INSERT INTO vereniging_rondes (groep_id, naam, van, tot, keuze, gemaakt) VALUES (?,?,?,?,?,?)").run(v.id, n, jaar.van, jaar.tot, JSON.stringify(w.keuze), Date.now()).lastInsertRowid);
    zetPosten(v, ronde(id)!, wat.regels); noteer(v.id, ik, "ronde", { naam: n, aantal: wat.regels.length, bedrag: wat.totaal }); return id;
  })();
}
const alIn = (r: Ronde) => new Set(db.prepare("SELECT DISTINCT lid_id FROM vereniging_posten WHERE ronde_id = ?").pluck().all(r.id) as number[]);
/** Wie er sinds de ronde bij kwam, of eerst nog geen soort had. */
export const nogErbij = (v: Vereniging, r: Ronde) => bereken(v, r.keuze, r, alIn(r));
export function vulAan(ik: number, v: Vereniging, r: Ronde, verval: string): number {
  if (!isDag(verval)) throw fout(400, "Deze datum klopt niet"); const { regels } = nogErbij(v, r); if (!regels.length) throw fout(409, "Iedereen staat er al in");
  db.transaction(() => { zetPosten(v, { ...r, keuze: { ...r.keuze, verval: verval > r.keuze.verval ? verval : r.keuze.verval } }, regels); noteer(v.id, ik, "ronde-erbij", { naam: r.naam, aantal: regels.length }); })(); return regels.length;
}
export function gooiRondeWeg(ik: number, r: Ronde) {
  if (db.prepare("SELECT 1 FROM vereniging_betalingen b JOIN vereniging_posten p ON p.id = b.post_id WHERE p.ronde_id = ? LIMIT 1").get(r.id)) throw fout(409, "Hier is al op betaald. Haal eerst de betalingen weg, of scheld het bedrag kwijt.");
  if (db.prepare("SELECT 1 FROM vereniging_posten WHERE ronde_id = ? AND incasso_id IS NOT NULL LIMIT 1").get(r.id)) throw fout(409, "Hier staat een incasso voor klaar. Haal die eerst weg.");
  db.transaction(() => { db.prepare("DELETE FROM vereniging_posten WHERE ronde_id = ?").run(r.id); db.prepare("DELETE FROM vereniging_rondes WHERE id = ?").run(r.id); noteer(r.groep_id, ik, "ronde-weg", { naam: r.naam }); })();
}

// ───────── Betalen ─────────
export function betaal(ik: number | null, p: Post, b: { dag: string; bedrag: number; hoe: Hoe; regel?: string }): number {
  if (!isDag(b.dag)) throw fout(400, "Deze datum klopt niet"); if (b.dag > plusDagen(dagHier(), 1)) throw fout(400, "Deze dag moet nog komen"); if (!b.bedrag) throw fout(400, "Vul het bedrag in");
  return db.transaction(() => {
    const id = Number(db.prepare("INSERT INTO vereniging_betalingen (groep_id, post_id, dag, bedrag, hoe, regel, door, tijd) VALUES (?,?,?,?,?,?,?,?)").run(p.groep_id, p.id, b.dag, b.bedrag, b.hoe, b.regel ?? null, ik === null ? "" : naam(ik), Date.now()).lastInsertRowid); telOp(p.id); return id;
  })();
}
export const telOp = (postId: number) => db.prepare("UPDATE vereniging_posten SET betaald = (SELECT COALESCE(SUM(bedrag), 0) FROM vereniging_betalingen WHERE post_id = ?), gewijzigd = ? WHERE id = ?").run(postId, Date.now(), postId);
/** Een betaling die er niet hoort weer weg. Kwam hij van een afschrift, dan staat die regel weer open. */
export function betalingWeg(ik: number, id: number) {
  const b = db.prepare("SELECT * FROM vereniging_betalingen WHERE id = ?").get(id) as Betaling | undefined; if (!b) throw fout(404, "Deze betaling is er niet meer");
  db.transaction(() => {
    const weg = b.regel ? db.prepare("SELECT id, post_id FROM vereniging_betalingen WHERE groep_id = ? AND regel = ?").all(b.groep_id, b.regel) as { id: number; post_id: number }[] : [b];
    for (const w of weg) { db.prepare("DELETE FROM vereniging_betalingen WHERE id = ?").run(w.id); telOp(w.post_id); }
    if (b.regel) db.prepare("UPDATE vereniging_bankregels SET stand = 'open' WHERE groep_id = ? AND id = ?").run(b.groep_id, b.regel); noteer(b.groep_id, ik, "betaling-weg", { bedrag: b.bedrag }, post(b.post_id)?.lid_id ?? null);
  })();
}
export function wijzigPost(ik: number, p: Post, w: { verval?: string; kwijt?: number; reden?: string; wijze?: "zelf" | "incasso" }) {
  if (w.verval !== undefined && !isDag(w.verval)) throw fout(400, "Deze datum klopt niet"); if (w.kwijt !== undefined && w.kwijt > p.bedrag) throw fout(400, "Dat is meer dan het hele bedrag");
  if (p.incasso_id && (w.wijze === "zelf" || (w.kwijt ?? 0) > p.kwijt)) throw fout(409, "Dit staat in een incasso die klaarstaat. Haal die eerst weg.");
  db.prepare("UPDATE vereniging_posten SET verval = ?, kwijt = ?, reden = ?, wijze = ?, gewijzigd = ? WHERE id = ?").run(w.verval ?? p.verval, w.kwijt ?? p.kwijt, (w.reden ?? p.reden).trim(), w.wijze ?? p.wijze, Date.now(), p.id);
  if (w.kwijt !== undefined && w.kwijt !== p.kwijt) noteer(p.groep_id, ik, "kwijt", { bedrag: w.kwijt }, p.lid_id);
}
export const herinnerd = db.transaction((ids: number[]) => { const z = db.prepare("UPDATE vereniging_posten SET herinnerd = herinnerd + 1, herinnerd_op = ?, gewijzigd = ? WHERE id = ?"); for (const id of ids) z.run(dagHier(), Date.now(), id); });
/** Een lid dat weg mag: zijn openstaande posten gaan mee. Is er al betaald, dan hoort het bij de boekhouding. */
export function lidMagWeg(lidId: number) {
  if (db.prepare("SELECT 1 FROM vereniging_posten p WHERE p.lid_id = ? AND (p.betaald <> 0 OR p.incasso_id IS NOT NULL OR EXISTS (SELECT 1 FROM vereniging_betalingen b WHERE b.post_id = p.id)) LIMIT 1").get(lidId)) throw fout(409, "Dit lid heeft al contributie betaald. Kies Opzeggen, dan blijft de boekhouding kloppen.");
  db.prepare("DELETE FROM vereniging_posten WHERE lid_id = ?").run(lidId);
}

// ───────── Bekijken ─────────
export const POSTEN = ["open", "laat", "betaald", "alle"] as const;
export type PostenToon = (typeof POSTEN)[number];
export const OPEN = "(COALESCE(p.bedrag, 0) - p.kwijt - p.betaald)";
export const ZEEF: Record<PostenToon, string> = { open: `${OPEN} > 0 AND p.id IS NOT NULL`, laat: `${OPEN} > 0 AND p.verval < @nu AND p.id IS NOT NULL`, betaald: `${OPEN} <= 0 AND p.id IS NOT NULL`, alle: "p.id IS NOT NULL" };
export interface ZoekPost { ronde?: number; lid?: number; toon?: PostenToon; q?: string; aantal: number; vanaf: number }
export async function zoekPosten(v: Vereniging, z: ZoekPost): Promise<{ totaal: number; bedrag: number; items: Post[] }> {
  const woorden = (z.q ?? "").split(/\s+/).filter(Boolean).slice(0, 8).map(plat), p = { v: v.id, nu: dagHier(), ronde: z.ronde ?? null, lid: z.lid ?? null, ...Object.fromEntries(woorden.map((w, i) => [`w${i}`, w])) };
  const waar = ["p.groep_id = @v AND (@ronde IS NULL OR p.ronde_id = @ronde) AND (@lid IS NULL OR p.lid_id = @lid)", ZEEF[z.toon ?? "open"], ...woorden.map((_, i) => "instr(plat(concat_ws(' ', p.naam, p.kenmerk, p.soort)), @w".concat(String(i), ")"))].join(" AND ");
  const [[t], items] = await Promise.all([ernaast(`SELECT COUNT(*) AS n, COALESCE(SUM(${OPEN}), 0) AS s FROM vereniging_posten p WHERE ${waar}`).all(p) as unknown as Promise<{ n: number; s: number }[]>, ernaast(`SELECT p.* FROM vereniging_posten p WHERE ${waar} ORDER BY ${z.toon === "laat" || z.toon === undefined || z.toon === "open" ? "p.verval, " : z.lid ? "p.verval DESC, " : ""}p.naam COLLATE NOCASE, p.termijn, p.id LIMIT @aantal OFFSET @vanaf`).all({ ...p, aantal: z.aantal, vanaf: z.vanaf }) as unknown as Promise<Post[]>]);
  return { totaal: t.n, bedrag: t.s, items };
}
export interface Stand { n: number; bedrag: number; betaald: number; kwijt: number; open: number; openN: number; laat: number; laatN: number }
const STAND = `COUNT(*) AS n, COALESCE(SUM(p.bedrag), 0) AS bedrag, COALESCE(SUM(p.betaald), 0) AS betaald, COALESCE(SUM(p.kwijt), 0) AS kwijt, COALESCE(SUM(MAX(0, ${OPEN})), 0) AS open, COALESCE(SUM(${OPEN} > 0), 0) AS openN,
  COALESCE(SUM(CASE WHEN p.verval < @nu THEN MAX(0, ${OPEN}) ELSE 0 END), 0) AS laat, COALESCE(SUM(${OPEN} > 0 AND p.verval < @nu), 0) AS laatN`;
export async function standen(v: Vereniging): Promise<{ alles: Stand; per: Map<number, Stand> }> {
  const p = { v: v.id, nu: dagHier() }, [alles, per] = await Promise.all([ernaast(`SELECT ${STAND} FROM vereniging_posten p WHERE p.groep_id = @v`).all(p) as unknown as Promise<Stand[]>, ernaast(`SELECT p.ronde_id AS id, ${STAND} FROM vereniging_posten p WHERE p.groep_id = @v GROUP BY p.ronde_id`).all(p) as unknown as Promise<(Stand & { id: number })[]>]);
  return { alles: alles[0], per: new Map(per.map(({ id, ...s }) => [id, s])) };
}
