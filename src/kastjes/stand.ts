/**
 * Wat een kastje over zichzelf vertelt. Het komt van een apparaat bij iemand thuis, dus alles wordt nagekeken en ingekort voordat het bewaard of getoond wordt.
 * Een kastje met een nieuwere versie kan meer sturen dan we kennen; dat laten we weg.
 */
import { isRol, type KastjeRol } from "./rollen.js";

/** `van`: van wie de kopie is die er al op staat. `zelf`: hier draait het kastje op, dus die is nooit te kiezen. */
export interface Schijf { id: string; naam: string; bytes: number; inhoud: string; van: "deze" | "ander" | null; zelf: boolean; slecht: boolean }
export const FASEN = ["wacht", "schijf", "wissen", "kijken", "halen", "klaar", "vol", "mis"] as const;
/** Waarom het niet verder gaat. De zinnen staan in web/features/kastjes.js en in gezond.ts. */
export const REDENEN = ["schijf-weg", "schijf-anders", "schijf-klein", "schijf-stuk", "schijf-bezig", "wissen", "klok", "verbinding", "opslag", "schrijven"] as const;
export interface Kopie {
  fase: (typeof FASEN)[number]; reden: (typeof REDENEN)[number] | null;
  /** Zo oud is de laatste complete kopie: het tijdstip van de volledige back-up waarvan alles op de schijf staat. */ heel: number | null;
  /** Wanneer het kastje voor het laatst helemaal klaar was met ophalen. */ klaar: number | null;
  bestanden: number; totaal: number; bytes: number; totaalBytes: number; vrij: number | null;
  /** Zoveel past er niet bij. */ tekort: number;
  /** Wat in je cloud al weg of anders is en hier nog staat, en wanneer daarvan het eerste weg mag. */ oud: { bestanden: number; bytes: number; tot: number | null };
  /** Er was ineens veel weg in je cloud. */ veel: boolean;
  /** Wanneer het kastje alles op de schijf nalas, en hoeveel het opnieuw moest ophalen. */ nagelezen: number | null; hersteld: number;
}
export interface Stand {
  versie: string; apparaat: string; processor: string; kernen: number; geheugen: number; /** Welke rollen het aankan. */ kan: KastjeRol[];
  /** Een hele cloud kan er niet op, omdat de processor te oud is. */ oud: boolean; adres: string; aan: number | null; schijven: Schijf[]; kopie: Kopie | null;
  /** Start de computer ook zonder dat hij zelf de stick kiest? */ start: "schijf" | "uefi" | null;
}

const ding = (x: unknown): Record<string, unknown> => (x && typeof x === "object" && !Array.isArray(x) ? x as Record<string, unknown> : {});
const tekst = (x: unknown, max: number) => (typeof x === "string" ? x.replace(/[\p{C}]/gu, " ").replace(/\s+/g, " ").trim().slice(0, max) : "");
const getal = (x: unknown, max = Number.MAX_SAFE_INTEGER) => (typeof x === "number" && Number.isFinite(x) && x >= 0 ? Math.min(Math.round(x), max) : 0);
const toen = (x: unknown, nu: number) => { const n = getal(x); return n > 0 && n <= nu + 864e5 ? n : null; };
const uit = <T extends string>(l: readonly T[], x: unknown): T | null => (l.includes(x as T) ? x as T : null);
export const SCHIJF_ID = /^[A-Za-z0-9._:-]{4,80}$/;

export function leesStand(x: unknown, nu = Date.now()): Stand {
  const s = ding(x), k = s.kopie ? ding(s.kopie) : null, o = ding(k?.oud);
  return {
    versie: tekst(s.versie, 30), apparaat: tekst(s.apparaat, 60), processor: tekst(s.processor, 80), kernen: getal(s.kernen, 1024), geheugen: getal(s.geheugen),
    kan: Array.isArray(s.kan) ? s.kan.slice(0, 20).filter(isRol) : [], oud: s.oud === true, adres: /^\d{1,3}(\.\d{1,3}){3}$/.test(String(s.adres)) ? String(s.adres) : "", aan: toen(s.aan, nu),
    schijven: (Array.isArray(s.schijven) ? s.schijven : []).slice(0, 20).map(ding).filter((d) => typeof d.id === "string" && SCHIJF_ID.test(d.id))
      .map((d) => ({ id: d.id as string, naam: tekst(d.naam, 60) || "Schijf", bytes: getal(d.bytes), inhoud: tekst(d.inhoud, 80), van: uit(["deze", "ander"] as const, d.van), zelf: d.zelf === true, slecht: d.slecht === true })),
    kopie: k && uit(FASEN, k.fase) ? {
      fase: uit(FASEN, k.fase)!, reden: uit(REDENEN, k.reden), heel: toen(k.heel, nu), klaar: toen(k.klaar, nu), bestanden: getal(k.bestanden), totaal: getal(k.totaal), bytes: getal(k.bytes), totaalBytes: getal(k.totaalBytes),
      vrij: k.vrij === null || k.vrij === undefined ? null : getal(k.vrij), tekort: getal(k.tekort), oud: { bestanden: getal(o.bestanden), bytes: getal(o.bytes), tot: getal(o.tot) || null }, veel: k.veel === true, nagelezen: toen(k.nagelezen, nu), hersteld: getal(k.hersteld),
    } : null,
    start: uit(["schijf", "uefi"] as const, s.start),
  };
}

/** Wat er toe doet voor de eigenaar. Verandert dit, dan bewaren we de stand meteen; tellers die steeds oplopen mogen even wachten. */
export const kern = (s: Stand) => JSON.stringify([s.versie, s.kan, s.adres, s.start, s.schijven.map((d) => [d.id, d.van, d.zelf, d.slecht]), s.kopie && [s.kopie.fase, s.kopie.reden, s.kopie.heel, s.kopie.klaar, s.kopie.veel, s.kopie.tekort > 0]]);
