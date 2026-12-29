/**
 * Wat er op een klantpagina kan staan. Elke soort weet zelf wat je kunt kiezen en wat er nu nog van klopt: een offerte die weer een
 * concept is, een bestand in de prullenbak of een afspraak die geweest is, staat vanzelf niet meer op de pagina.
 */
import { getFile, type FileRow } from "../bestanden/basis.js";
import { linksVan } from "../bestanden/linkslot.js";
import { isVertrouwelijk } from "../lekken/label.js";
import { dichtVoor } from "../lekken/labellink.js";
import { expand, type EventRow } from "../calendar/recurrence.js";
import { dagHier } from "../dag.js";
import { db } from "../db.js";
import { calendarAccessSql } from "../delen/toegang.js";
import { betaalAdres } from "../facturen/betaaladres.js";
import { facturenVan } from "../facturen/index.js";
import { geheimVan, mensenVan, type Stuk } from "../tekenen/opslag.js";
import { linkWerkt, type Lijst } from "../vragenlijsten/lijsten.js";
import { BRIEFJE_DAGEN } from "../werk/briefje.js";
import { klantAfspraken, type KlantRij } from "../werk/klanten.js";
import { gekozen, SOORTEN, type Pagina, type Soort } from "./opslag.js";

const DAG = 864e5, VOORUIT = 365 * DAG;
export type Status = "open" | "akkoord" | "nee" | "verlopen" | "betaald" | "vervallen" | "credit" | "dicht" | "klaar";
/** Eén ding, zoals jij en je klant het allebei zien. Bedragen in centen, dagen als 2026-12-31, tijdstippen in milliseconden. */
export interface Ding {
  soort: Soort; id: string; naam: string; status?: Status; dag?: string; tot?: string | null; bedrag?: number; open?: number; minuten?: number;
  begin?: number; heleDag?: boolean; tz?: string; plek?: string; map?: boolean; grootte?: number;
  /** Alleen voor de pagina zelf. */
  adres?: string; pdf?: boolean; bestand?: FileRow; dicht?: boolean; keer?: EventRow;
}
/** Zonder wat alleen de pagina nodig heeft. */
export const kort = ({ adres: _a, pdf: _p, bestand: _b, keer: _k, ...d }: Ding) => d;

const antwoordStatus = (status: string, verlopen: boolean): Status => (status === "open" && verlopen ? "verlopen" : (status as Status));
type Me = [me: number, k: KlantRij];
/** Wat je kunt kiezen, het nieuwste eerst. Een bestand kies je in Bestanden. */
const KAN: Record<Exclude<Soort, "bestand" | "afspraak">, (...a: Me) => Ding[]> = {
  offerte: (me, k) => (db.prepare("SELECT id, nummer, datum, geldig_tot, incl, status FROM offertes WHERE user_id = ? AND klant_id = ? AND status != 'concept' ORDER BY datum DESC, nummer DESC LIMIT 1000").all(me, k.id) as { id: string; nummer: string; datum: string; geldig_tot: string; incl: number; status: string }[])
    .map((o) => ({ soort: "offerte", id: o.id, naam: o.nummer, dag: o.datum, tot: o.geldig_tot, bedrag: o.incl, status: antwoordStatus(o.status, o.geldig_tot < dagHier()) })),
  // Tekent er één ander, dan staat zijn eigen link op de pagina. Zijn het er meer, dan heeft ieder een eigen link en staat hier alleen hoe het ervoor staat.
  tekenen: (me, k) => (db.prepare("SELECT * FROM teken_stukken WHERE user_id = ? AND klant_id = ? AND status IN ('open','maken','klaar','nee') ORDER BY gemaakt DESC LIMIT 1000").all(me, k.id) as Stuk[]).map((s) => {
    const anderen = mensenVan(s.id).filter((m) => !m.ik), m = anderen[0], g = anderen.length === 1 && m.token_hash && m.expires > Date.now() ? geheimVan(m) : null;
    return { soort: "tekenen", id: s.id, naam: s.titel, dag: dagHier(s.klaar_op ?? s.gemaakt), tot: g ? dagHier(m.expires) : null, adres: g ? `/d/tekenen/${g.token}` : undefined, status: s.status === "nee" ? "nee" : s.status !== "open" ? "klaar" : anderen.every((x) => x.status === "getekend") ? "akkoord" : anderen.length === 1 && !g ? "verlopen" : "open" };
  }),
  factuur: (me, k) => facturenVan(me, k.id).map((f) => ({ soort: "factuur", id: f.id, naam: f.nummer, dag: f.datum, tot: f.vervalt, bedrag: f.incl, open: Math.max(0, f.open), pdf: f.pdf, adres: betaalAdres(f.id, f.open), status: f.soort === "credit" ? "credit" : f.open > 0 ? "open" : f.betaald <= 0 && f.gecrediteerd > 0 ? "vervallen" : "betaald" })),
  uren: (me, k) => (db.prepare("SELECT id, van, tot, minuten, status, gemaakt FROM urenbriefjes WHERE user_id = ? AND klant_id = ? ORDER BY gemaakt DESC LIMIT 1000").all(me, k.id) as { id: string; van: string; tot: string; minuten: number; status: string; gemaakt: number }[])
    .map((u) => ({ soort: "uren", id: u.id, naam: "", dag: u.van, tot: u.tot, minuten: u.minuten, status: antwoordStatus(u.status, u.gemaakt < Date.now() - BRIEFJE_DAGEN * DAG) })),
  vragen: (me) => (db.prepare("SELECT * FROM vragenlijsten WHERE user_id = ? AND token IS NOT NULL ORDER BY gewijzigd DESC LIMIT 200").all(me) as Lijst[]).filter((l) => linkWerkt(l))
    .map((l) => ({ soort: "vragen", id: l.id, naam: l.titel, adres: `/d/vragen/${l.token}`, status: l.status === "open" && (l.tot === null || l.tot > Date.now()) ? "open" : "dicht" })),
};
const keerVan = (e: EventRow, begin: number): Ding => ({ soort: "afspraak", id: e.uid, naam: e.title, begin, heleDag: !!e.all_day, tz: e.all_day ? "UTC" : e.tz || "Europe/Amsterdam", plek: e.location ?? "", keer: e });
/** De eerstvolgende keer; een reeks staat er dus één keer. */
function eerste(e: EventRow, nu: number): Ding[] { try { const o = expand(e, nu, nu + VOORUIT)[0]; return o ? [keerVan(e, o.occurrence_start)] : []; } catch { return []; } }

function afspraken(me: number, uids: Set<string>, nu: number): Ding[] {
  const q = db.prepare(`SELECT e.* FROM events e WHERE e.uid = ? AND ${calendarAccessSql("e")}`);
  return [...uids].flatMap((u) => { const e = q.get(u, me, me) as EventRow | undefined; return e ? eerste(e, nu) : []; }).sort((a, b) => a.begin! - b.begin!);
}
/** `dicht`: vertrouwelijk, en de pagina heeft geen wachtwoord. Dan ziet alleen jij nog dat het erop staat. */
function bestanden(me: number, ids: Set<string>, slot: string | null = null): Ding[] {
  const label = dichtVoor({ user_id: me, password_hash: slot }).size > 0;
  return [...ids].flatMap((id): Ding[] => { const f = getFile(Number(id)); return f && !f.deleted_at && f.user_id === me ? [{ soort: "bestand", id, naam: f.name, map: !!f.is_folder, grootte: f.size, bestand: f, ...(label && isVertrouwelijk(f.id) ? { dicht: true } : {}) }] : []; })
    .sort((a, b) => Number(b.map) - Number(a.map) || a.naam.localeCompare(b.naam, "nl", { numeric: true }));
}
/** Wat nu echt op de pagina staat, per soort. `alles`: voor jezelf, ook wat je klant niet ziet omdat het vertrouwelijk is. */
export function opPagina(p: Pagina, k: KlantRij, alleen: readonly Soort[] = SOORTEN, { nu = Date.now(), alles = false } = {}): Record<Soort, Ding[]> {
  const g = gekozen(p), me = p.user_id, uit = Object.fromEntries(SOORTEN.map((s) => [s, []])) as unknown as Record<Soort, Ding[]>;
  for (const s of alleen) if (g[s].size) uit[s] = s === "bestand" ? bestanden(me, g[s], p.password_hash).filter((d) => alles || !d.dicht) : s === "afspraak" ? afspraken(me, g[s], nu) : KAN[s](me, k).filter((d) => g[s].has(d.id));
  return uit;
}
/** Alles van deze klant wat op de pagina kan, met erbij of het er al op staat. */
export function keuze(me: number, k: KlantRij, p: Pagina | undefined, nu = Date.now()): (Ding & { erop: boolean })[] {
  const g = p && gekozen(p), uids = db.prepare("SELECT * FROM events WHERE id = ?"), gezien = new Set<string>();
  const straks = klantAfspraken(me, [k], nu, nu + 180 * DAG).flatMap((a) => { const e = uids.get(a.id) as EventRow; if (gezien.has(e.uid)) return []; gezien.add(e.uid); return [keerVan(e, a.begin)]; });
  return [...KAN.offerte(me, k), ...KAN.tekenen(me, k), ...KAN.factuur(me, k), ...KAN.uren(me, k), ...straks, ...(linksVan(me) ? KAN.vragen(me, k) : [])].map((d) => ({ ...d, erop: !!g?.[d.soort].has(d.id) }));
}
/** Zijn deze dingen allemaal van jou en van deze klant? Zo komt er nooit iets op een pagina wat er niet hoort. */
export function bestaan(me: number, k: KlantRij, soort: Soort, ids: string[]): boolean {
  if (soort === "bestand") return bestanden(me, new Set(ids)).length === new Set(ids).size;
  if (soort === "afspraak") { const q = db.prepare(`SELECT 1 FROM events e WHERE e.uid = ? AND ${calendarAccessSql("e")}`); return ids.every((id) => q.get(id, me, me)); }
  const mijn = new Set(KAN[soort](me, k).map((d) => d.id)); return ids.every((id) => mijn.has(id));
}
