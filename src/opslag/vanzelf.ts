/**
 * Maakt je cloud uit zichzelf ruimte op je servers? Dat is de standaard: wie niets koos krijgt eerst bericht, en pas na de bedenktijd gaat er iets
 * van een server (vanzelfronde.ts). Het kan ook alleen na een ja (ruimtevraag.ts), of helemaal niet. De automaat schrijft alleen in deze instelling en
 * nooit in een eigen keuze, dus hij kan er geen overschrijven. Zonder de database te laden: ook cluster/verdelen.ts leest dit.
 */
import { runtime } from "../cluster/runtime.js";

export type StandKeuze = "aan" | "vraag" | "uit";
/** `vanaf`: eerder gaat er niets van een server. Leeg = nog niet aangekondigd. */
export interface Vanzelf { stand: StandKeuze; vanaf: number }
export const VANZELF = "opslag_vanzelf", NU = "opslag_nu", VANZELF_FEATURE = "opslag-vanzelf-v1";
/** Eerst vragen, een eenmalige opdracht en een server die niet meedoet: pas te kiezen als elke server dit kent. */
export const ZELF_FEATURE = "opslag-zelf-v1";
export const BEDENKTIJD = 7 * 864e5;

type Lees = { getSetting: (key: string) => string | null | undefined };
type Zet = { setSettingRaw: (key: string, value: string) => void };
const json = <T>(svc: Lees, key: string): T | null => { try { return JSON.parse(svc.getSetting(key) || "null") as T | null; } catch { return null; } };
/** Is de instelling niet te lezen, dan telt dat als nog niets gekozen: er gaat dan niets weg. */
export function leesVanzelf(svc: Lees): Vanzelf | null {
  const v = json<Vanzelf>(svc, VANZELF);
  return v && (v.stand === "uit" || v.stand === "vraag" || (v.stand === "aan" && Number.isFinite(v.vanaf))) ? v : null;
}
/** Huurt iemand zijn cloud bij een aanbieder, dan betaalt die het ophalen. Hij kan dit daarom uit een pakket halen (beleid/dienst.ts); de keuze van de klant blijft bewaard. */
export const RUIMTE_PAKKET = "zelf-ruimte";
export const uitPakket = (svc: Lees) => json<Record<string, boolean>>(svc, "onderdelen_dienst")?.[RUIMTE_PAKKET] === false;
/** Mag de standaard nu werken? Zolang niet elke server hem kent, wacht hij. */
export const vanzelfNu = (svc: Lees, nu = Date.now()) => { const v = leesVanzelf(svc); return v?.stand === "aan" && v.vanaf <= nu && !uitPakket(svc) && !runtime.featureMissing(VANZELF_FEATURE); };

/** Elke server begint meteen, niet alleen deze: de andere zien dit getal veranderen (service/bestanden.ts). */
export function nuOveral(svc: Zet & { verdeelNu: () => void }) { svc.setSettingRaw(NU, String(Date.now())); svc.verdeelNu(); }

// ───────── Een eenmalige opdracht ─────────

/** gewoon: wat er volgens de regels vanaf mag. zoveel: alles wat groter is dan 1 MB en een dag niet open was. */
export const HOEVEEL = ["gewoon", "zoveel"] as const;
export type Hoeveel = (typeof HOEVEEL)[number];
export interface Opdracht { at: number; hoeveel: Hoeveel; /** null: elke server die meedoet. */ server: string | null }
const OPDRACHT = "opslag_opdracht", GELDIG = 3 * 864e5, KLOK = 5 * 60_000;
export const zetOpdracht = (svc: Zet, o: Opdracht | null) => svc.setSettingRaw(OPDRACHT, o ? JSON.stringify(o) : "");
/** De laatste opdracht, als die nog geldt. Een server die langer weg was begint er niet alsnog aan. */
export function leesOpdracht(svc: Lees, nu = Date.now()): Opdracht | null {
  const o = json<Opdracht>(svc, OPDRACHT);
  return o && HOEVEEL.includes(o.hoeveel) && Number.isFinite(o.at) && o.at <= nu + KLOK && nu - o.at < GELDIG ? o : null;
}
/** De opdracht voor deze server. */
export const opdrachtVoor = (svc: Lees, id: string | undefined, nu = Date.now()) => { const o = leesOpdracht(svc, nu); return o && (o.server === null || o.server === id) ? o : null; };

// ───────── Per server ─────────

/** Servers die alles houden, op hun nummer. Staat een server er niet bij, dan doet hij mee. */
const SERVERS = "opslag_servers";
const houden = (svc: Lees) => json<Record<string, "houdt">>(svc, SERVERS) ?? {};
export const doetServerMee = (svc: Lees, id: string | undefined) => !id || houden(svc)[id] !== "houdt";
/** `er`: de servers die er nu zijn. Van een server die weg is hoeft niets bewaard te blijven. */
export function zetServerMee(svc: Lees & Zet, id: string, mee: boolean, er: string[]) {
  const over = Object.fromEntries(Object.entries(houden(svc)).filter(([k]) => k !== id && er.includes(k)));
  svc.setSettingRaw(SERVERS, JSON.stringify(mee ? over : { ...over, [id]: "houdt" }));
}
/** Een server wordt vervangen: wat voor de oude gekozen was, geldt ook voor de nieuwe. Al bij het maken, want hij kiest meteen wat hij ophaalt. */
export function erfServer(svc: Lees & Zet, oud: string, nieuw: string | undefined) {
  if (!nieuw || oud === nieuw) return;
  if (!doetServerMee(svc, oud)) svc.setSettingRaw(SERVERS, JSON.stringify({ ...houden(svc), [nieuw]: "houdt" }));
  const o = leesOpdracht(svc); if (o?.server === oud) zetOpdracht(svc, { ...o, server: nieuw });
}
