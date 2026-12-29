/**
 * Wat iemand mag, zoals de eigenaar het vastlegde: voor die persoon zelf, met een rol of via een groep. Dit bestand leest en bewaart alleen;
 * het weet niets van inloggen, instellingen of onderdelen, zodat die er allemaal naar kunnen vragen (src/beleid, src/gebruik, src/rollen).
 *
 * Een punt is iets wat mag of niet mag. Er zijn er drie soorten:
 *   app-mail, app-fotos …      een app die elke cloud heeft; deel-chat, deel-werk … een app uit src/gebruik
 *   delen-buiten, koppelen …   iets wat iemand kan doen: een instelling uit src/beleid met `recht: true`
 *   recht-kosten …             meekijken of meebeheren (src/rollen)
 *
 * Bewaard wordt alleen wat afwijkt. Wie zegt er iets over, het meest precieze eerst: de persoon, zijn rol, zijn groepen. Zeggen groepen iets
 * anders, dan wint "mag niet". Zegt niemand iets, dan geldt wat voor iedereen geldt. De eigenaar mag altijd alles.
 */
import { db } from "../db.js";
import { groep, groepenVan } from "../groepen/index.js";
import { eenmaal } from "../momentopname.js";
import { OWNER_ID } from "../users.js";
import { KLAAR, type Keuzes, type Rol } from "./rollen.js";

/** Onder dit nummer staat in `rechten` wat voor iedereen geldt. */
export const IEDEREEN = 0;
/** De apps die niet apart genoemd zijn, ook apps die er later bij komen. */
export const OVERIG = "apps-overig";
export const isApp = (punt: string) => punt === OVERIG || punt.startsWith("app-") || punt.startsWith("deel-");

function lees(json: string | undefined): Keuzes {
  try { return Object.fromEntries(Object.entries(JSON.parse(json || "{}")).filter((r): r is [string, boolean] => typeof r[1] === "boolean")); } catch { return {}; }
}
export const keuzesVan = (id: number): Keuzes => lees(db.prepare("SELECT keuzes FROM rechten WHERE user_id = ?").pluck().get(id) as string | undefined);
/** null = hierover niets meer vastleggen. */
export function zetKeuzes(id: number, wijziging: Record<string, boolean | null>) {
  const nieuw = Object.fromEntries(Object.entries({ ...keuzesVan(id), ...wijziging }).filter(([, v]) => v !== null));
  if (!Object.keys(nieuw).length) db.prepare("DELETE FROM rechten WHERE user_id = ?").run(id);
  else db.prepare("INSERT INTO rechten (user_id, keuzes, gewijzigd) VALUES (?,?,?) ON CONFLICT(user_id) DO UPDATE SET keuzes = excluded.keuzes, gewijzigd = excluded.gewijzigd").run(id, JSON.stringify(nieuw), Date.now());
}

// ───────── Rollen ─────────

interface Rij { id: string; naam: string; uitleg: string; keuzes: string }
const vanRij = (r: Rij): Rol => ({ id: r.id, naam: r.naam, uitleg: r.uitleg, keuzes: lees(r.keuzes), eigen: true });
export const eigenRollen = () => (db.prepare("SELECT * FROM eigen_rollen ORDER BY naam COLLATE NOCASE, id").all() as Rij[]).map(vanRij);
export const alleRollen = (): Rol[] => [...KLAAR, ...eigenRollen()];
export function rolMet(id: string): Rol | undefined {
  const klaar = KLAAR.find((x) => x.id === id); if (klaar) return klaar;
  const r = db.prepare("SELECT * FROM eigen_rollen WHERE id = ?").get(id) as Rij | undefined;
  return r && vanRij(r);
}
/** De rol die nu geldt. Voorbij de einddatum, of een rol uit een nieuwere versie: gewoon lid. */
export function rolVan(userId: number, nu = Date.now()): { rol: string; tot: number | null } {
  const r = db.prepare("SELECT rol, tot FROM rollen WHERE user_id = ?").get(userId) as { rol: string; tot: number | null } | undefined;
  return r && (r.tot === null || r.tot > nu) && rolMet(r.rol) ? r : { rol: "lid", tot: null };
}
/** Een einddatum past alleen bij een rol die iets extra's geeft. Zet een rol iets uit, dan zou iemand na die dag juist meer mogen. */
export const kanTot = (r: Rol) => r.id !== "lid" && Object.values(r.keuzes).every(Boolean);
export const totFout = (r: Rol, tot: number | null) => (tot === null ? null : !kanTot(r) ? "Een einddatum kan alleen bij een rol die iets extra's geeft. Na die dag zou iemand anders juist meer mogen." : tot <= Date.now() ? "Kies een einddatum die nog komt" : null);
export function zetRol(userId: number, rol: string, tot: number | null) {
  if (rol === "lid") db.prepare("DELETE FROM rollen WHERE user_id = ?").run(userId);
  else db.prepare("INSERT INTO rollen (user_id, rol, tot, sinds) VALUES (?,?,?,?) ON CONFLICT(user_id) DO UPDATE SET rol=excluded.rol, tot=excluded.tot, sinds=excluded.sinds").run(userId, rol, tot, Date.now());
}

/** Van vóór er meer rollen waren. Servers met een oudere versie kennen alleen deze. */
export const EERSTE_ROLLEN = ["lid", "betaler", "controleur", "administratie"];
/** Zo staat een rol in het logboek van de cloud: een nieuwe met zijn naam, want een eigen rol kan later weg zijn. */
export const logRol = (id: string) => (EERSTE_ROLLEN.includes(id) ? id : rolMet(id)?.naam ?? "");

// ───────── Wat er geldt ─────────

export interface Recht { mag: boolean; door: "persoon" | "rol" | "groep"; /** Hoe de rol of de groep heet. */ wie?: string }
const zegt = (k: Keuzes, punt: string): boolean | undefined => k[punt] ?? (isApp(punt) ? k[OVERIG] : undefined);

interface Lagen { eigen: Keuzes; rol: Rol; groepen: { naam: string; eigen: Keuzes; rol: Rol }[] }
const lagen = (id: number) => eenmaal(`rechten:${id}`, (): Lagen => {
  const rol = (wie: number) => rolMet(rolVan(wie).rol)!;
  return { eigen: keuzesVan(id), rol: rol(id), groepen: (groep(id) ? [] : groepenVan(id)).map((g) => ({ naam: g.naam, eigen: keuzesVan(g.id), rol: rol(g.id) })) };
});
/** Wat de eigenaar hierover voor deze persoon (of groep) vastlegde; undefined = niets, dan geldt wat voor iedereen geldt. */
export function rechtVoor(id: number, punt: string): Recht | undefined {
  if (id === OWNER_ID) return undefined;
  const l = lagen(id), eigen = zegt(l.eigen, punt), rol = zegt(l.rol.keuzes, punt);
  if (eigen !== undefined) return { mag: eigen, door: "persoon" };
  if (rol !== undefined) return { mag: rol, door: "rol", wie: l.rol.naam };
  const groepen = l.groepen.flatMap((g) => { const mag = zegt(g.eigen, punt) ?? zegt(g.rol.keuzes, punt); return mag === undefined ? [] : [{ mag, door: "groep" as const, wie: g.naam }]; });
  return groepen.find((g) => !g.mag) ?? groepen[0];
}
/** Mag iemand deze app, die elke cloud heeft, gebruiken ("mail", "fotos")? */
export const magApp = (id: number, app: string) => id === OWNER_ID || (rechtVoor(id, `app-${app}`)?.mag ?? zegt(eenmaal("rechten:iedereen", () => keuzesVan(IEDEREEN)), `app-${app}`) ?? true);
/** Hangen er rechten aan deze groep? Dan bepaalt alleen de eigenaar wie erin zit: anders gaf een beheerder van de groep rechten weg, of nam hij ze af. */
export const groepMetRechten = (id: number) => rolVan(id).rol !== "lid" || Object.keys(keuzesVan(id)).length > 0;
