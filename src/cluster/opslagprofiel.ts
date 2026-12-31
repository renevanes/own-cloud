/**
 * Het profiel voor de opslag: na hoeveel tijd oude bestanden goedkoper mogen, en of er een kopie naar het archief gaat. Hier alleen lezen, zonder
 * database, want elke server rekent hiermee (verdelen.ts). Kiezen gaat bij Opslag en kosten (opslagkosten.ts) of met de schuif bij Profiel.
 *
 * Instellingen: opslag (in plaats_voorkeur) als er een profiel is, anders opslag_profiel; en opslag_profiel_archief.
 */
import { TEMPO, type Tempo } from "./lagen.js";

type Lees = { getSetting: (key: string) => string | null | undefined };
export const TREDE = "opslag_profiel", ARCHIEF = "opslag_profiel_archief", OPSLAGPROFIEL_FEATURE = "opslagprofiel-v1";
/** Na een jaar kiezen kan pas als elke server die trede bij Opslag en kosten kent. Oudere servers kennen hem al via de schuif bij Profiel. */
export const JAAR_FEATURE = "opslagprofiel-jaar-v1";
export const ZUINIG = 3;
/** De keuzes, met hun trede in TEMPO. Dezelfde namen als de schuif bij Profiel. */
export const OPSLAGPROFIELEN = [{ trede: 0, naam: "Alles bij de hand" }, { trede: 1, naam: "Na een jaar" }, { trede: 2, naam: "Na drie maanden" }, { trede: ZUINIG, naam: "Na een maand" }] as const;

const voorkeur = (svc: Lees) => { try { return JSON.parse(svc.getSetting("plaats_voorkeur") || "null") as { opslag?: number } | null; } catch { return null; } };
/** undefined: niemand koos iets, dan geldt de standaard. */
export function opslagTrede(svc: Lees): number | undefined {
  const v = voorkeur(svc); if (v) return v.opslag ?? 0;
  const n = svc.getSetting(TREDE); return n && TEMPO[Number(n)] !== undefined ? Number(n) : undefined;
}
/** Het archief is een eigen keuze. Wie Na een maand al had toen het er nog bij hoorde, houdt het: dan staat er niets in de instelling. */
export const metArchief = (svc: Lees) => { const a = svc.getSetting(ARCHIEF); return a ? a === "1" : voorkeur(svc)?.opslag === ZUINIG; };
export function tempoVanTrede(trede: number, archief: boolean): Tempo | null {
  const t = TEMPO[trede] ?? null; return t && trede === ZUINIG && archief ? { ...t, backup: "archief" } : t;
}
/** Wie nu voor Na een maand kiest, krijgt het archief er niet ongevraagd bij. Geeft wat er bij `archief` hoort te staan, of null als dat zo blijft. */
export const archiefBijKeuze = (svc: Lees, trede: number) => (trede === ZUINIG && opslagTrede(svc) !== ZUINIG && !svc.getSetting(ARCHIEF) ? "0" : null);
