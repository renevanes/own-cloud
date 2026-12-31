/**
 * Hoeveel er nog bij kan als elke server alles bewaart: de server met de minste ruimte telt. Voor dingen die veel ineens binnenhalen, zoals een import.
 * Gewone mail en losse bestanden kijken hier niet naar, want een volle reserve mag nieuwe post niet tegenhouden. Die gaan via reserveSpace (work.ts).
 */
import { runtime } from "./cluster/runtime.js";
import { SchijfVol, houdVrij } from "./schijfruimte.js";
import { OWNER_ID } from "./users.js";
import { vrijeRuimte } from "./work.js";

export interface Plaats {
  /** Op de server met de minste ruimte, en binnen de ruimte van het account. */
  vrij: number;
  /** De server die `vrij` bepaalt. Weggelaten bij één server, of als de ruimte van het account minder is. */ server?: string;
  /** Servers die niet zeggen hoeveel er vrij is. Dan is nooit zeker of het past. */ onbekend?: string[];
}
/** De namen van servers zijn alleen voor de eigenaar. */
export async function plaats(userId = OWNER_ID): Promise<Plaats> {
  const vrij = vrijeRuimte(userId), servers = (await runtime.ruimtes()) ?? [];
  if (servers.length < 2) return { vrij };
  const onbekend = servers.filter((s) => !s.ruimte).map((s) => s.naam), [krapst] = servers.filter((s) => s.ruimte).sort((a, b) => a.ruimte!.vrij - b.ruimte!.vrij);
  const telt = krapst && krapst.ruimte!.vrij <= vrij, uit = telt ? krapst.ruimte!.vrij : vrij;
  return userId === OWNER_ID ? { vrij: uit, ...(telt ? { server: krapst.naam } : {}), ...(onbekend.length ? { onbekend } : {}) } : { vrij: uit };
}

/** Zo lang geldt een meting. Wat er intussen bij komt gaat ervan af. */
const VERS = 15_000, MINSTENS = 64 * 1024 ** 2;
let gemeten: { at: number; naam: string; over: number } | null = null, bezig: Promise<void> | null = null;
/** Vraagt het de andere servers als de meting oud is, of altijd met `vers`. Wie niet antwoordt houdt niets tegen: hij haalt later op wat hij mist. */
export function meetServers(vers = false): Promise<void> {
  if (!vers && gemeten && Date.now() - gemeten.at < VERS) return Promise.resolve();
  return bezig ??= (async () => {
    const l = ((await runtime.ruimtes()) ?? []).flatMap((s) => (s.hier || !s.ruimte ? [] : [{ naam: s.naam, over: s.ruimte.vrij - Math.max(MINSTENS, houdVrij(s.ruimte.totaal)) }]));
    const [krapst] = l.sort((a, b) => a.over - b.over);
    gemeten = { at: Date.now(), ...(krapst ?? { naam: "", over: Infinity }) };
  })().finally(() => { bezig = null; });
}
/** Een andere server heeft te weinig ruimte. De zin zegt welke, en wat je kunt doen. */
export class ServerVol extends SchijfVol { statusCode = 507; }
/** Voor iets wat vanzelf verdergaat zodra er weer ruimte is, zoals bijhouden wat bij een andere dienst staat. Meet zelf. */
export async function eisServersStraks(userId: number, bytes: number) {
  await meetServers(); if (!gemeten || gemeten.over >= bytes) return;
  throw new ServerVol(userId === OWNER_ID ? `Op ${gemeten.naam} is niet genoeg ruimte vrij. Maak ruimte of neem een grotere server. Daarna gaat het vanzelf verder.` : "Een server van je cloud is bijna vol. Vraag de eigenaar om ruimte te maken. Daarna gaat het vanzelf verder.");
}
/** Past dit nog op de andere servers, volgens de laatste meting? Zo niet, dan een fout met wat je kunt doen. `erbij`: dit komt er ook echt. */
export function eisServers(userId: number, bytes: number, erbij = false) {
  if (!gemeten) return;
  if (gemeten.over < bytes) throw new ServerVol(userId === OWNER_ID ? `Op ${gemeten.naam} is niet genoeg ruimte vrij. Maak ruimte of neem een grotere server, en probeer het daarna opnieuw.` : "Een server van je cloud is bijna vol. Vraag de eigenaar om ruimte te maken, en probeer het daarna opnieuw.");
  if (erbij) gemeten.over -= bytes;
}
