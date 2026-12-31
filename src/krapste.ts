/**
 * Hoeveel er nog bij kan als elke server alles bewaart: de server met de minste ruimte telt. Voor dingen die veel ineens binnenhalen, zoals een import.
 * Gewone mail en losse bestanden kijken hier niet naar, want een volle reserve mag nieuwe post niet tegenhouden. Die gaan via reserveSpace (work.ts).
 */
import { config } from "./config.js";
import { runtime } from "./cluster/runtime.js";
import { ServerVol, ruimteVoor, schijfmeter, wachtZin } from "./schijfruimte.js";
import { OWNER_ID } from "./users.js";
import { vrijeRuimte } from "./work.js";

export { ServerVol };
export interface Plaats {
  /** Op de server met de minste ruimte, en binnen de ruimte van het account. */
  vrij: number;
  /** Zoveel past er nog bij voordat het binnenhalen wacht: er blijft altijd een stuk vrij voor nieuwe mail (schijfruimte.ts). */ erbij: number;
  /** De server die `vrij` bepaalt. Weggelaten bij één server, of als de ruimte van het account minder is. */ server?: string;
  /** Servers die niet zeggen hoeveel er vrij is. Dan is nooit zeker of het past. */ onbekend?: string[];
}
/** De namen van servers zijn alleen voor de eigenaar. */
export async function plaats(userId = OWNER_ID): Promise<Plaats> {
  const vrij = vrijeRuimte(userId), servers = (await runtime.ruimtes()) ?? [];
  const hier = schijfmeter.ruimte(config.dataDir), over = [hier, ...servers.map((s) => (s.hier ? null : s.ruimte))].flatMap((r) => (r ? [ruimteVoor(r, "oud")] : [])), erbij = Math.max(0, Math.min(vrij, ...over));
  if (servers.length < 2) return { vrij, erbij };
  const onbekend = servers.filter((s) => !s.ruimte).map((s) => s.naam), [krapst] = servers.filter((s) => s.ruimte).sort((a, b) => a.ruimte!.vrij - b.ruimte!.vrij);
  const telt = krapst && krapst.ruimte!.vrij <= vrij, uit = telt ? krapst.ruimte!.vrij : vrij;
  return userId === OWNER_ID ? { vrij: uit, erbij, ...(telt ? { server: krapst.naam } : {}), ...(onbekend.length ? { onbekend } : {}) } : { vrij: uit, erbij };
}

/** Zo lang geldt een meting. Wat er intussen bij komt gaat ervan af. */
const VERS = 15_000;
/** `over`: wat er nog bij kan van wat kan wachten. `naam` is leeg bij de enige server. */
interface Krap { naam: string; over: number; totaal: number }
let gemeten: { at: number; hier: string; ander: Krap | null } | null = null, bezig: Promise<void> | null = null;
/** Vraagt het de andere servers als de meting oud is, of altijd met `vers`. Wie niet antwoordt houdt niets tegen: hij haalt later op wat hij mist. */
export function meetServers(vers = false): Promise<void> {
  if (!vers && gemeten && Date.now() - gemeten.at < VERS) return Promise.resolve();
  return bezig ??= (async () => {
    const alle = (await runtime.ruimtes()) ?? [], l = alle.flatMap((s): Krap[] => (s.hier || !s.ruimte ? [] : [{ naam: s.naam, over: ruimteVoor(s.ruimte, "oud"), totaal: s.ruimte.totaal }]));
    gemeten = { at: Date.now(), hier: alle.length > 1 ? alle.find((s) => s.hier)?.naam ?? "" : "", ander: l.sort((a, b) => a.over - b.over)[0] ?? null };
  })().finally(() => { bezig = null; });
}
/** De server waar het minst bij kan. Deze server meet altijd zelf, de andere volgens de laatste meting. */
function krapst(): Krap | null {
  const r = schijfmeter.ruimte(config.dataDir), hier = r && { naam: gemeten?.hier ?? "", over: ruimteVoor(r, "oud"), totaal: r.totaal }, ander = gemeten?.ander ?? null;
  return hier && ander ? (hier.over <= ander.over ? hier : ander) : hier ?? ander;
}
/** Voor iets wat vanzelf verdergaat zodra er weer ruimte is, zoals bijhouden wat bij een andere dienst staat. Meet zelf. */
export async function eisServersStraks(userId: number, bytes: number) { await meetServers(); eisServersNu(userId, bytes); }
/** Hetzelfde, volgens de laatste meting. */
export function eisServersNu(userId: number, bytes: number) {
  const k = krapst(); if (k && k.over < bytes) throw new ServerVol(wachtZin(userId === OWNER_ID, k.naam));
}
/** Past dit nog op elke server, volgens de laatste meting? Zo niet, dan een fout met wat je kunt doen. `erbij`: dit komt er ook echt. */
export function eisServers(userId: number, bytes: number, erbij = false) {
  const k = krapst(); if (!k) return;
  if (k.over < bytes) throw new ServerVol(userId !== OWNER_ID ? "Een server van je cloud is bijna vol. Vraag de eigenaar om ruimte te maken, en probeer het daarna opnieuw."
    : k.naam ? `Op ${k.naam} is niet genoeg ruimte vrij. Maak ruimte of neem een grotere server, en probeer het daarna opnieuw.` : "Op je server is niet genoeg ruimte vrij. Maak ruimte of neem een grotere server, en probeer het daarna opnieuw.");
  if (erbij && gemeten?.ander) gemeten.ander.over -= bytes;
}

/** Hoeveel er nu bij kan van wat kan wachten. Bewaar dit als iets stopt, dan zegt `kanVerder` wanneer het zin heeft om door te gaan. */
export async function overNu(): Promise<number> { await meetServers(true); return krapst()?.over ?? 0; }
/** Kan het verder? Pas als er duidelijk meer ruimte is dan toen het stopte: anders begint een import met één te groot bestand telkens van voren af aan. */
export async function kanVerder(toen: number): Promise<boolean> {
  await meetServers(); const k = krapst(); return !k || k.over >= Math.max(0, toen) + Math.min(1e9, k.totaal * 0.02);
}
