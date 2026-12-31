/**
 * Prijzen die een aanbieder al aankondigde. Je grens per maand wordt vergeleken met het hoogste van deze en volgende maand: anders koopt je cloud op de
 * 30e iets dat op de 1e te duur blijkt. Dit telt alleen mee als je cloud zelf iets wil kopen; op de schermen staat de prijs van nu.
 *
 * Is de prijslijst van na de verhoging, dan staat de nieuwe prijs er al in en komt er niets meer bij. Een verlaging telt niet: die is er pas als hij er is.
 */
import { gelezenOp } from "./prijzen.js";
import { STANDAARD, besteld } from "./schijfmaat.js";
import { SCALEWAY_ADRES, scalewaySchijf } from "./tarieven.js";
import type { ClusterService } from "./service.js";

const DAG = 864e5, UUR = 36e5; // een uur: de Nederlandse winterklok
interface Aankondiging { vanaf: number; bron: string; /** Hoeveel een server van dit formaat duurder wordt, als deel van zijn prijs. */ server: (size: string) => number; opslag: number; /** Wat in de prijs van een server zit en apart loopt, per maand. */ adres: number; schijf: (nu: number) => number }
/** Een regel kan weg zodra hij een maand voorbij is: ouder is geen prijslijst waar je cloud mee rekent. */
const AANGEKONDIGD: Record<string, Aankondiging> = {
  scaleway: {
    vanaf: Date.UTC(2026, 11, 31, 23), bron: "https://www.scaleway.com/en/blog/navigating-the-hardware-supercycle-and-impact-on-scaleway-pricing/", // gelezen op 31-12-2026
    server: (size) => (/^(DEV1|GP1|STARDUST1|BASIC1)/i.test(size) ? 0.115 : /^(PLAY2|PRO2|POP2|BASIC2|STANDARD2)/i.test(size) ? 0.045 : /^(COMPUTE3|MEMORY3|BASIC3|STANDARD3)/i.test(size) ? 0.07 : 0),
    // Gewone opslag gaat 4,5% omhoog en de goedkope soort 9,1%. Het hoogste telt.
    opslag: 1 / 11, adres: SCALEWAY_ADRES, schijf: scalewaySchijf,
  },
};
/** Geldt dit deze of volgende maand, en nog niet in wat we op `gelezen` lazen? */
function geldt(id: string, gelezen: number, nu: number): Aankondiging | null {
  const a = AANGEKONDIGD[id], d = new Date(nu + UUR);
  return a && gelezen < a.vanaf && a.vanaf + UUR < Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 2, 1) && nu < a.vanaf + 31 * DAG ? a : null;
}

/** Zoveel euro per maand komt er bij deze server bij, zonder btw. */
export function serverStijgt(svc: ClusterService, s: { kind?: string; provider: string; region: string | null; size: string | null; schijf?: number | null; bedrag: number | null; nodeId?: string | null }, nu = Date.now()): number {
  const gelezen = gelezenOp(svc, s.provider, s.region ?? "", "servers"), a = geldt(s.provider, gelezen, nu); if (!a || s.bedrag === null) return 0;
  const gb = s.kind === "witness" || !s.schijf ? STANDAARD : Math.max(STANDAARD, s.nodeId ? besteld(s.schijf) : s.schijf), kaal = Math.max(0, s.bedrag - a.adres - STANDAARD * a.schijf(gelezen) - (gb - STANDAARD) * a.schijf(nu));
  // Na de verhoging rekent je cloud losse schijfruimte al goed; alleen wat in de oude prijslijst zat nog niet.
  return kaal * a.server(s.size ?? "") + (nu < a.vanaf ? gb : STANDAARD) * (a.schijf(a.vanaf) - a.schijf(a.vanaf - 1));
}
/** Zoveel euro per maand komt er bij de opslag bij, zonder btw. Wat er staat wordt hooguit elke zes uur opnieuw uitgerekend. */
export function opslagStijgt(svc: ClusterService, providers: { id: string; storage: number | null }[], nu = Date.now()): number {
  return providers.reduce((som, p) => { const a = p.storage ? geldt(p.id, gelezenOp(svc, p.id, null, "opslag") - DAG / 4, nu) : null; return som + (a ? p.storage! * a.opslag : 0); }, 0);
}
