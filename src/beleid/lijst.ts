/**
 * Welke instellingen er zijn. Zonder andere bestanden nodig te hebben: elk onderdeel meldt zijn instelling aan terwijl het geladen wordt, en dan
 * kan `index.ts` (die via het inloggen bijna alles nodig heeft) zelf nog niet klaar zijn. Meld daarom hier aan, niet via `index.ts`.
 */
export type Waarde = boolean | number | string;
export interface Instelling {
  id: string; naam: string; uitleg: string; standaard: Waarde;
  soort: "aan" | "getal" | "keuze";
  /** Bij "keuze" en "getal": waaruit je kiest, met hoe het heet. */
  keuzes?: readonly (readonly [Waarde, string])[];
  /** Welke van twee strenger is, voor als groepen iets anders verplichten. */
  strengst?: (a: any, b: any) => Waarde;
  /** Iemand kan dit niet zelf kiezen; alleen de lagen erboven. */
  alleenBeheer?: boolean;
  /** Kiezen gaat op een ander scherm (Meer); dan staat hij niet nog eens in de lijst van iemand zelf. */
  elders?: boolean;
  /** Geldt voor de hele cloud tegelijk: alleen de aanbieder en de eigenaar kiezen, niet per groep of persoon. Vraag hem met `cloudGeldt`. */
  alleenCloud?: boolean;
  /** Iets wat iemand mag of niet mag: staat ook bij Rechten (src/rechten), waar de eigenaar er per persoon, rol of groep van afwijkt. Alleen met `soort: "aan"`. */
  recht?: boolean;
  /** Het onderwerp waar hij bij Regels onder staat. Zonder staat hij los bovenaan; geef een nieuwe er dus een. */
  vak?: "delen" | "mail" | "lekken" | "toegang" | "bewaren" | "server";
  /** Het icoon bij Regels, uit web/shared/iconen.js. */
  icoon?: string;
  /** Bij `elders`: de soort waar hij bij Meer in zit, zoals het daar heet. */
  pakket?: string;
}

export const instellingen = new Map<string, Instelling>();
export function registreerInstelling(i: Instelling) {
  if (!/^[a-z][a-z-]{1,39}$/.test(i.id) || instellingen.has(i.id)) throw new Error(`Instelling ${i.id} kan niet of bestaat al`);
  if (!past(i, i.standaard)) throw new Error(`De standaard van ${i.id} past niet`);
  instellingen.set(i.id, i);
}
export const alleInstellingen = () => [...instellingen.values()];

export function past(i: Instelling, w: unknown): w is Waarde {
  if (i.keuzes) return i.keuzes.some(([k]) => k === w);
  return i.soort === "aan" ? typeof w === "boolean" : typeof w === "number" && Number.isFinite(w);
}
