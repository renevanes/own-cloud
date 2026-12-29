/**
 * Hoe zwaar een criterium telt. Elk profiel heeft een ingevulde set; de eigenaar kan elke regel aanpassen en weer terugzetten. In de
 * voorkeur (plaats_voorkeur, `eisen`) staat alleen wat anders is dan het profiel, dus een beter ingevuld profiel werkt ook voor wie niets aanpaste.
 *
 * Twee criteria hadden al een knop in Profiel en krijgen er geen tweede:
 *   soevereiniteit  is de trede `eigendom`: harde eis 3 en 4 zijn trede 1 en 2. Alleen zonder harde eis staat hier hoe zwaar het telt.
 *   prijs           is de trede `prijs`. De afweging rekent met de echte prijs, niet met een cijfer.
 */
import { adapters } from "../adapters.js";
import { leesKeuzes, magOpslag, magServers, type Keuzes } from "../aanbiederkeuze.js";
import { CRITERIA, CRITERIUM, type Cijfer } from "./criteria.js";
import { leesJson, telt, toetsKeuze, uitkomsten, type Uitkomsten } from "./score.js";

/** De laatste twee zijn een harde eis: wie die mist valt af. */
export const WEGINGEN = ["Alleen tonen", "Telt licht mee", "Telt zwaar mee", "Minstens redelijk", "Moet goed zijn"];
export type Eisen = Record<string, number>;
/** Waar je per criterium iets over kiest. */
export const KIESBAAR = CRITERIA.filter((c) => c.id !== "prijs").map((c) => c.id);

/** Wat een profiel vindt, behalve van soevereiniteit. Staat een criterium er niet in, dan wordt het alleen getoond. */
const PROFIEL: Record<string, Eisen> = {
  goedkoopst: { security: 1 },
  zuinig: { security: 1, vertrek: 1 },
  telefoon: { security: 1, betrouwbaar: 1, privacy: 1 },
  opslag: { security: 1, betrouwbaar: 1, privacy: 1 },
  voordelig: { security: 1, betrouwbaar: 1, privacy: 1 },
  gewoon: { security: 2, betrouwbaar: 1, privacy: 1, vertrek: 1 },
  veilig: { security: 3, betrouwbaar: 2, privacy: 2, vertrek: 1 },
  altijd: { security: 2, betrouwbaar: 2, privacy: 1, vertrek: 1 },
  snel: { security: 2, betrouwbaar: 1, privacy: 1, vertrek: 1 },
  ruim: { security: 2, betrouwbaar: 1, privacy: 1, vertrek: 1 },
};

export interface Keus { profiel: string; eigendom: number; eisen?: Eisen }
/** Wat het profiel zelf invult, zonder aanpassingen. `eigendom` is dan de trede van het profiel. */
export const standaardEisen = (profiel: string, eigendom: number): Eisen => ({ ...Object.fromEntries(KIESBAAR.map((id) => [id, PROFIEL[profiel]?.[id] ?? 0])), soevereiniteit: eigendom ? eigendom + 2 : 1 });
/** Wat er geldt: het profiel met de aanpassingen eroverheen. */
export function eisenVan(k: Keus): Eisen {
  const eigen = Object.fromEntries(Object.entries(k.eisen ?? {}).filter(([id, n]) => KIESBAAR.includes(id) && WEGINGEN[n] && !(id === "soevereiniteit" && k.eigendom)));
  return { ...standaardEisen(k.profiel, k.eigendom), ...eigen };
}
/** Alleen wat afwijkt bewaren. Een harde eis voor soevereiniteit hoort in `eigendom`, dus die komt daar terecht. */
export function schoon<K extends Keus>(k: K): K & { eisen: Eisen } {
  const s = k.eisen?.soevereiniteit, eigendom = s !== undefined && s >= 3 ? s - 2 : k.eigendom, gewoon = standaardEisen(k.profiel, eigendom);
  return { ...k, eigendom, eisen: Object.fromEntries(Object.entries(k.eisen ?? {}).filter(([id, n]) => KIESBAAR.includes(id) && WEGINGEN[n] && n !== gewoon[id] && !(id === "soevereiniteit" && eigendom))) };
}

/** Welke harde eisen deze aanbieder mist. Een feit dat alleen te oud is, sluit nooit iemand uit; onbekend wel. */
export function gemist(eisen: Eisen, u: Uitkomsten): string[] {
  return Object.keys(eisen).filter((id) => eisen[id] >= 3 && u[id] && !(u[id].cijfer === "goed" || (eisen[id] === 3 && u[id].cijfer === "redelijk")));
}
const TRAP: Record<Cijfer, number> = { goed: 0, redelijk: 1, onbekend: 2, zwak: 3 };
const FACTOR = [0, 0.5, 1.5, 1, 1];
/**
 * Hoeveel trappen deze aanbieder achterloopt, naar hoe zwaar het telt. De afweging rekent dat om in euro's (WAARDE in afweging.ts). Hoe
 * zwaar soevereiniteit zelf telt zit daar al in; hier komt er alleen iets bij of af als de eigenaar dat anders wil.
 */
export function achterstand(eisen: Eisen, u: Uitkomsten): number {
  const rest = Object.keys(eisen).filter((id) => id !== "soevereiniteit" && u[id]).reduce((a, id) => a + FACTOR[eisen[id]] * TRAP[telt(u[id])], 0);
  const s = u.soevereiniteit ? TRAP[u.soevereiniteit.cijfer] : 0;
  return rest + (eisen.soevereiniteit === 0 ? -s : eisen.soevereiniteit === 2 ? 2 * s : 0);
}

/** De keuze van de eigenaar, als hij een profiel koos. */
export const keusVan = (svc: { getSetting(k: string): string | null | undefined }) => leesJson<Keus>(svc, "plaats_voorkeur");

/**
 * Bij wie je cloud uit zichzelf een server mag neerzetten: de aanbieders die de eigenaar toestaat, zonder wie een harde eis mist. Wat er al
 * staat blijft staan. Zonder profiel zijn er geen eisen, en met "Alleen advies" houdt een gemiste eis niets tegen.
 */
export function magNieuw(svc: { getSetting(k: string): string | null | undefined }): Keuzes {
  const k = leesKeuzes(svc), keus = keusVan(svc);
  if (!keus || !toetsKeuze(svc).slechter) return k;
  const eisen = eisenVan(keus), uit = { ...k };
  for (const a of adapters()) if (a.servers && magServers(k, a.id) && gemist(eisen, uitkomsten(svc, a.id)).length) uit[a.id] = magOpslag(k, a.id) ? "opslag" : "niet";
  return uit;
}
/** De namen van criteria, voor in een zin. */
export const namen = (ids: string[]) => ids.map((id) => CRITERIUM[id]?.naam ?? id).join(", ");
