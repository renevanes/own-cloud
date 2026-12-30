/**
 * Omgevingen: één inlog, met alles van bijvoorbeeld Privé, Bedrijf A en Samenwerking B uit elkaar.
 *
 * Een omgeving is van één persoon; anderen merken er niets van. In `omgeving_plek` staat per ding waar het hoort. Staat iets er
 * niet in, dan hoort het bij de omgeving van zijn groep, en anders bij je vaste omgeving. Zo hoort alles bij precies één
 * omgeving, ook wat er later bij komt, en kan ieder zelf kiezen waar iets gedeelds staat.
 *
 * Een nieuw onderdeel: een regel in DINGEN (dingen.ts) en `inOmgevingSql` in je lijst.
 */
import type { FastifyRequest } from "fastify";
import { runtime } from "../cluster/runtime.js";
import { db, getSetting } from "../db.js";
import { gebruik, onderdeelAan } from "../gebruik/index.js";
import { OWNER_ID } from "../users.js";
import { vertaalBericht } from "../taal/berichten.js";
import { taalVoor } from "../taal/gebruiker.js";
import { registreerVertrek } from "../vertrek/index.js";
import type { ZaakDing } from "./zaken.js";

export const OMGEVINGEN_FEATURE = "omgevingen-v1";
export const SOORTEN = ["prive", "bedrijf", "samenwerking"] as const;
export type Soort = (typeof SOORTEN)[number];
/** "gesprek" = een mailgesprek dat ergens anders hoort dan zijn postvak (gesprek.ts). */
export type DingSoort = "postvak" | "gesprek" | "agenda" | "takenlijst" | "bestand" | "adresboek" | "wiki" | "album" | "foto" | "notitie" | "telefoonmap" | "elders" | "groep";
/** Wanneer meldingen mogen komen. Dagen: 0 = zondag. Gaat de tijd over middernacht, dan hoort de nacht bij de dag waarop hij begint. */
export interface Uren { aan: boolean; van: string; tot: string; dagen: number[] }
export interface Omgeving { id: number; naam: string; soort: Soort; kleur: string; vast: boolean; uren: Uren }

registreerVertrek({ id: "omgevingen", naam: "Omgevingen", eigen: true, tabellen: ["omgevingen", "omgeving_plek", "omgeving_verhuis_stap", "omgeving_verhuis"] });

export const omgevingenBlocked = () => runtime.featuresBlocked()
  ?? (runtime.featureMissing(OMGEVINGEN_FEATURE) ? "Je servers worden nog bijgewerkt. Omgevingen kunnen zodra alle dataservers de nieuwste versie draaien." : null);

const GEWOON: Uren = { aan: false, van: "08:00", tot: "18:00", dagen: [1, 2, 3, 4, 5] };
const lees = <T>(tekst: string | null | undefined, anders: T): T => { try { return JSON.parse(tekst ?? "") as T; } catch { return anders; } };
type Rij = Omit<Omgeving, "vast" | "uren"> & { vast: number; uren: string };
const alsOmgeving = (r: Rij): Omgeving => ({ ...r, vast: !!r.vast, uren: { ...GEWOON, ...lees<Partial<Uren>>(r.uren, {}) } });
const rijen = (me: number) => (db.prepare("SELECT id, naam, soort, kleur, vast, uren FROM omgevingen WHERE user_id = ? ORDER BY vast DESC, id").all(me) as Rij[]).map(alsOmgeving);

export function maakOmgeving(me: number, o: { naam: string; soort: Soort; kleur: string; vast?: boolean; uren?: Partial<Uren> }): number {
  return Number(db.prepare("INSERT INTO omgevingen (user_id, naam, soort, kleur, vast, uren, gemaakt) VALUES (?,?,?,?,?,?,?)")
    .run(me, o.naam, o.soort, o.kleur, o.vast ? 1 : 0, JSON.stringify(o.uren ?? {}), Date.now()).lastInsertRowid);
}
export function zetPlek(me: number, soort: DingSoort | `terug:${DingSoort}` | "zaak" | ZaakDing, ding: number | string, omgeving: number) {
  db.prepare("INSERT INTO omgeving_plek (user_id, soort, ding, omgeving_id) VALUES (?,?,?,?) ON CONFLICT(user_id, soort, ding) DO UPDATE SET omgeving_id = excluded.omgeving_id").run(me, soort, String(ding), omgeving);
}

/** Waar je mee begint, in je eigen taal. */
export const prive = (me: number) => ({ naam: vertaalBericht(taalVoor(me), "Privé"), soort: "prive", kleur: "#3f6f4a" }) as const;
export const werk = (me: number) => ({ naam: vertaalBericht(taalVoor(me), "Werk"), soort: "bedrijf", kleur: "#2f6db3" }) as const;
/**
 * Alle omgevingen van iemand, je vaste eerst. Leeg = nog nooit iets gekozen. Wie zijn cloud voor werk gebruikt, krijgt Privé en
 * Werk vanzelf; wat hij eerder bij Werk en privé koos, gaat mee.
 */
export function omgevingen(me: number): Omgeving[] {
  const er = rijen(me); if (er.length || omgevingenBlocked() || !runtime.isLeader()) return er;
  const oud = lees<number[]>(getSetting(`werk-prive:${me}`), []), tijd = lees<{ postvak?: number | null; uren?: Partial<Uren> } | null>(getSetting(`werktijd:${me}`), null);
  const voorWerk = gebruik() === "zelfstandige" || (gebruik() === "bedrijf" && me === OWNER_ID);
  if (!oud.length && !tijd && !(voorWerk && onderdeelAan("werk", me))) return [];
  db.transaction(() => {
    maakOmgeving(me, { ...prive(me), vast: true }); const bij = maakOmgeving(me, { ...werk(me), uren: tijd?.uren });
    if (oud.length) for (const id of db.prepare("SELECT id FROM calendars WHERE user_id = ?").pluck().all(me) as number[]) if (!oud.includes(id)) zetPlek(me, "agenda", id, bij);
    if (tijd?.postvak) zetPlek(me, "postvak", tijd.postvak, bij);
    db.prepare("DELETE FROM settings WHERE key IN (?, ?)").run(`werk-prive:${me}`, `werktijd:${me}`);
  })();
  return rijen(me);
}
/** Heeft iemand er nog geen, dan komt Privé erbij: daar hoort dan alles bij wat hij al had. */
export function metVaste(me: number): Omgeving {
  const [vast] = omgevingen(me); if (vast) return vast;
  maakOmgeving(me, { ...prive(me), vast: true }); return rijen(me)[0];
}

/** In een SELECT: het nummer van de omgeving waar iets hoort. `id` en `eigenaar` zijn kolommen, nooit invoer. */
const plekSql = (me: number, vast: number, soort: DingSoort, id: string, eigenaar?: string) => {
  const zoek = (s: DingSoort, kolom: string) => `(SELECT omgeving_id FROM omgeving_plek WHERE user_id = ${Number(me)} AND soort = '${s}' AND ding = CAST(${kolom} AS TEXT))`;
  return `COALESCE(${zoek(soort, id)}, ${soort === "gesprek" && eigenaar ? `${zoek("postvak", eigenaar)}, ` : ""}${eigenaar && soort !== "groep" ? `${zoek("groep", eigenaar)}, ` : ""}${Number(vast)})`;
};
/** Voor in een WHERE: alleen wat in deze omgeving hoort. Zonder omgeving, of met een die er niet meer is, alles. */
export function inOmgevingSql(me: number, omgeving: number | undefined, soort: DingSoort, id: string, eigenaar?: string): string {
  const alle = omgeving ? omgevingen(me) : [], hier = alle.find((o) => o.id === omgeving); if (!hier) return "1";
  return `${plekSql(me, alle[0].id, soort, id, eigenaar)} = ${hier.id}`;
}
/** In een SELECT, met een komma ervoor: `omgeving` per rij. Leeg als iemand er geen heeft. */
export function metOmgeving(me: number, soort: DingSoort, id: string, eigenaar?: string): string {
  const [vast] = omgevingen(me); return vast ? `, ${plekSql(me, vast.id, soort, id, eigenaar)} AS omgeving` : "";
}
/** Waar hoort dit ding? */
export function plekVan(me: number, soort: DingSoort, ding: number | string, eigenaar?: number): Omgeving | undefined {
  const alle = omgevingen(me); if (!alle.length) return undefined;
  const zoek = (s: DingSoort, d: number | string) => db.prepare("SELECT omgeving_id FROM omgeving_plek WHERE user_id = ? AND soort = ? AND ding = ?").pluck().get(me, s, String(d)) as number | undefined;
  const id = zoek(soort, ding) ?? (soort === "gesprek" && eigenaar !== undefined ? zoek("postvak", eigenaar) : undefined) ?? (eigenaar !== undefined && soort !== "groep" ? zoek("groep", eigenaar) : undefined);
  return alle.find((o) => o.id === id) ?? alle[0];
}

/** De omgeving die open staat in de webapp waar dit verzoek vandaan komt (web/features/omgevingen.js); undefined bij Alles en bij programma's. De kop X-Omgeving gaat voor: wat zonder verbinding is gemaakt, komt pas later aan. */
export function openOmgeving(req: FastifyRequest, me: number): number | undefined {
  const id = Number(req.headers["x-omgeving"] ?? req.cookies?.omgeving); return id && omgevingen(me).some((o) => o.id === id) ? id : undefined;
}
/** Iets nieuws hoort in de omgeving die open staat. */
export function plaatsNieuw(req: FastifyRequest, me: number, soort: DingSoort, ding: number | string) {
  const id = openOmgeving(req, me); if (id && !omgevingenBlocked()) zetPlek(me, soort, ding, id);
}

export function ruimtePer(me: number): Record<number, number> {
  const [vast] = omgevingen(me), uit: Record<number, number> = {}; if (!vast) return uit;
  const tel = (sql: string) => { for (const r of db.prepare(sql).all(me) as { plek: number; bytes: number | null }[]) uit[r.plek] = (uit[r.plek] ?? 0) + (r.bytes ?? 0); };
  tel(`WITH RECURSIVE t(id, bytes, plek) AS (SELECT id, size, ${plekSql(me, vast.id, "bestand", "files.id", "files.user_id")} FROM files WHERE user_id = ? AND parent_id IS NULL
    UNION ALL SELECT f.id, f.size, t.plek FROM files f JOIN t ON f.parent_id = t.id) SELECT plek, SUM(bytes) AS bytes FROM t GROUP BY plek`);
  tel(`SELECT ${plekSql(me, vast.id, "foto", "photos.id")} AS plek, SUM(size) AS bytes FROM photos WHERE user_id = ? GROUP BY plek`);
  return uit;
}

/** Agenda's die niets met je werk te maken hebben. Staat er nog geen agenda bij je werk, dan telt elke agenda mee. */
export function priveAgendas(me: number): Set<number> {
  const alle = omgevingen(me), soort = new Map(alle.map((o) => [o.id, o.soort])); if (!alle.some((o) => o.soort !== "prive")) return new Set();
  const agendas = db.prepare(`SELECT c.id, ${plekSql(me, alle[0].id, "agenda", "c.id", "c.user_id")} AS plek FROM calendars c
    WHERE c.user_id = ? OR c.id IN (SELECT resource_id FROM resource_shares WHERE kind = 'calendar' AND member_id = ? AND status = 'accepted')`).all(me, me) as { id: number; plek: number }[];
  const thuis = agendas.filter((a) => soort.get(a.plek) === "prive").map((a) => a.id);
  return new Set(thuis.length < agendas.length ? thuis : []);
}
