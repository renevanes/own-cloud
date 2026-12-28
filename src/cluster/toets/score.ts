/**
 * Van feiten naar cijfers: per aanbieder en per criterium een vaste uitkomst (criteria.ts), voor het scherm, het advies en het plaatsen van
 * servers. Alles kan zonder netwerk en zonder wachten, want ook een server die uitvalt wordt hiermee vervangen (jobs.ts).
 *
 * De eigenaar heeft het laatste woord: zijn eigen oordeel over een aanbieder gaat voor (instelling aanbieders_oordeel).
 */
import { isZelf } from "../aanbiedereigen.js";
import { getAdapter } from "../adapters.js";
import { CRITERIA, CRITERIUM, TELT_MEE, cijfer, type Cijfer, type Stand } from "./criteria.js";
import { FEITEN, NAGELOPEN, type Feit } from "./feiten.js";
import { GEZOCHT, OVERZICHT, VOORVALLEN, type Voorval } from "./voorvallen.js";

type Keur = Omit<Feit, "stand"> & { keur: string; stand?: Stand };
type Aanbieder = { naam: string; eigen?: boolean; dns?: boolean; bedrijf: { land: string | null }; keuren: Keur[] };
const { AANBIEDERS, NAGEKEKEN, klasse, zelfOordeel } = (await import(new URL("../../../web/shared/soevereiniteit.js", import.meta.url).href)) as {
  AANBIEDERS: Record<string, Aanbieder>; NAGEKEKEN: string; klasse(a: unknown): string; zelfOordeel(naam: string, land: string): unknown };

type Lezer = { getSetting(k: string): string | null | undefined };
const DAG = 86400_000;
export const leesJson = <T>(svc: Lezer, k: string): T | null => { try { return JSON.parse(svc.getSetting(k) || "null") as T | null; } catch { return null; } };

/** Een feit zoals het scherm het laat zien. `keur`: de tekst staat bij de keurmerken in web/shared, dus die hoeft de server niet mee te sturen. */
export interface Punt extends Partial<Omit<Feit, "stand">> { id: string; stand: Stand | null; keur?: string }

/** Voorvallen die nog meetellen, de nieuwste eerst. */
export function voorvallen(id: string, soort: Voorval["soort"], nu: number): Voorval[] {
  const grens = new Date(nu); grens.setUTCMonth(grens.getUTCMonth() - TELT_MEE[soort]);
  return VOORVALLEN.filter((v) => v.aanbieder === id && v.soort === soort && Date.parse(v.datum) >= grens.getTime()).sort((a, b) => b.datum.localeCompare(a.datum));
}
function voorval(id: string, soort: Voorval["soort"], nu: number): Punt {
  if (!GEZOCHT[id]) return { id: soort, stand: null };
  const ergste = [...voorvallen(id, soort, nu)].sort((a, b) => b.ernst - a.ernst)[0];
  if (!ergste) return { id: soort, stand: "ja", tekst: "Niets gevonden.", datum: GEZOCHT[id], ...OVERZICHT };
  return { id: soort, stand: ergste.ernst === 2 ? "nee" : ergste.ernst ? "deels" : "ja", tekst: ergste.tekst, datum: ergste.datum, bron: ergste.bron, via: ergste.via };
}

const RANG: Record<Stand, number> = { ja: 2, deels: 1, nee: 0 };
function keur(id: string, punt: string, namen: string[]): Punt {
  const beste = (AANBIEDERS[id]?.keuren ?? []).filter((k) => k.stand && namen.includes(k.keur)).sort((a, b) => RANG[b.stand!] - RANG[a.stand!])[0];
  return beste ? { id: punt, stand: beste.stand!, keur: beste.keur } : { id: punt, stand: null };
}

/** Alles wat we van deze aanbieder weten over één criterium. */
export function punten(id: string, criterium: string, nu = Date.now()): Punt[] {
  return CRITERIUM[criterium].punten.map((p) => p.id === "iso" ? keur(id, "iso", ["ISO 27001"]) : p.id === "keuring" ? keur(id, "keuring", ["C5", "SOC 2", "SecNumCloud"])
    : p.id === "lek" || p.id === "storing" ? voorval(id, p.id, nu) : { id: p.id, ...(FEITEN[id]?.[p.id] ?? { stand: null }) });
}

// ───────── Het oordeel ─────────

/** Eén uitkomst. `oud`: te lang geleden nagekeken. `zelf`: dit vindt de eigenaar. */
export interface Uitkomst { cijfer: Cijfer; oud?: boolean; zelf?: boolean }
export type Uitkomsten = Record<string, Uitkomst>;

/** Het eigen oordeel van de eigenaar: per aanbieder en criterium een cijfer. */
export type EigenOordeel = Record<string, Record<string, { cijfer: Cijfer; sinds: number }>>;
export const OORDEEL_INST = "aanbieders_oordeel";
export const eigenOordeel = (svc: Lezer | null): EigenOordeel => (svc && leesJson<EigenOordeel>(svc, OORDEEL_INST)) || {};

/** Wat er gebeurt als een aanbieder slechter wordt, en na hoeveel dagen een feit te oud is. */
export const SLECHTER = ["Alleen advies", "Advies, en geen nieuwe servers", "Ook vanzelf verhuizen"];
export const OUD = [45, 100, 200];
export const TOETS_INST = "plaats_toets";
export function toetsKeuze(svc: Lezer | null): { slechter: number; oud: number } {
  const v = (svc && leesJson<{ slechter?: number; oud?: number }>(svc, TOETS_INST)) || {};
  return { slechter: SLECHTER[v.slechter ?? -1] ? v.slechter! : 1, oud: OUD.includes(v.oud ?? 0) ? v.oud! : 100 };
}

const VAN_KLASSE: Record<string, Cijfer> = { eigen: "goed", europees: "goed", kanttekening: "redelijk", deels: "redelijk", niet: "zwak", onbekend: "onbekend" };
const NAAR_KLASSE: Record<Cijfer, string> = { goed: "europees", redelijk: "kanttekening", zwak: "niet", onbekend: "onbekend" };

/** De klasse uit web/shared/soevereiniteit.js, zonder wat de eigenaar er zelf van vindt. Een testaanbieder telt als Europees. */
function kaal(id: string): string {
  const a = getAdapter(id);
  return a?.testOnly ? "europees" : AANBIEDERS[id] ? klasse(AANBIEDERS[id]) : isZelf(id) && a ? klasse(zelfOordeel(a.name, a.home)) : "onbekend";
}
/** Wie er de baas is over deze aanbieder, met het oordeel van de eigenaar als hij dat gaf. */
export function klasseVoor(svc: Lezer | null) {
  const eigen = eigenOordeel(svc);
  return (id: string) => { const z = eigen[id]?.soevereiniteit; return z ? NAAR_KLASSE[z.cijfer] : kaal(id); };
}

/** Wanneer dit criterium bij deze aanbieder voor het laatst is nagekeken: de oudste van alles wat meetelt. null = nog nooit. */
export function nagekeken(id: string, criterium: string): string | null {
  if (!AANBIEDERS[id] || isZelf(id)) return null;
  const delen = criterium === "soevereiniteit" ? [NAGEKEKEN] : criterium === "security" ? [NAGEKEKEN, GEZOCHT[id]] : criterium === "betrouwbaar" ? [NAGELOPEN[id], GEZOCHT[id]] : [NAGELOPEN[id]];
  return delen.every(Boolean) ? [...delen].sort()[0] : null;
}

/** Alle cijfers van één aanbieder, behalve de prijs (prijs.ts). */
export function uitkomsten(svc: Lezer | null, id: string, nu = Date.now()): Uitkomsten {
  const eigen = eigenOordeel(svc)[id] ?? {}, grens = toetsKeuze(svc).oud * DAG, test = !!getAdapter(id)?.testOnly;
  return Object.fromEntries(CRITERIA.filter((c) => c.id !== "prijs").map((c): [string, Uitkomst] => {
    if (eigen[c.id]) return [c.id, { cijfer: eigen[c.id].cijfer, zelf: true }];
    if (test) return [c.id, { cijfer: "goed" }];
    const uit = c.id === "soevereiniteit" ? VAN_KLASSE[kaal(id)] : cijfer(c, Object.fromEntries(punten(id, c.id, nu).map((p) => [p.id, p.stand ?? undefined]))), op = nagekeken(id, c.id);
    return [c.id, { cijfer: uit, ...(uit !== "onbekend" && op && nu - Date.parse(op) > grens ? { oud: true } : {}) }];
  }));
}
/** Een oud feit telt niet als goed. */
export const telt = (u: Uitkomst): Cijfer => (u.oud && u.cijfer === "goed" ? "redelijk" : u.cijfer);

/** Van wanneer de feiten in deze versie zijn: de nieuwste datum. Een server met oudere feiten verandert niets aan wat een nieuwere al zag (ronde.ts). */
export const FEITEN_VAN = [NAGEKEKEN, ...Object.values(NAGELOPEN), ...Object.values(GEZOCHT)].sort().at(-1)!;
/** Alle aanbieders waar we feiten van bijhouden: waar een server of opslag kan staan. */
export const BEOORDEELD = Object.keys(AANBIEDERS).filter((id) => !AANBIEDERS[id].eigen && !AANBIEDERS[id].dns);
export const naamVan = (id: string) => getAdapter(id)?.name ?? AANBIEDERS[id]?.naam ?? id;
