/**
 * Terug naar hoe je opslag op een eerder moment was. Een back-up met versiebeheer houdt ook vast wat er daarna overheen geschreven of gewist is. Zet je je cloud
 * terug naar een moment, dan krijgt elke opslagplaats een `Gat`: wat daar tussen dat moment en de nieuwe start in kwam, telt niet meer mee. Lezen en zoeken geven
 * dan de versie van ervoor. Wat de nieuwe cloud erin zet is van na het gat, en telt gewoon.
 *
 * Alleen de tijd die de opslag er zelf bij zette telt, nooit een tijd uit een naam of uit de inhoud: die kan iedereen schrijven die bij de opslag mag. Het gat
 * hoort bij de instellingen van de opslag (StoreConfig), dus elke server, Beheer en het herstelblad kijken er op dezelfde manier naar.
 */
export interface Gat { /** Vanaf dit moment (ms) telt het niet meer. */ van: number; /** Tot hier; wat er op dit moment of later in kwam telt weer wel. */ tot: number }
type MetTijd = { at?: number; /** Een merkteken dat het bestand gewist is. */ weg?: boolean; /** De versie die nu geldt. */ nu?: boolean };

/** Zegt de opslag niet wanneer iets erin kwam, dan vertrouwen we het niet. */
export const inGat = (gaten: Gat[] | undefined, at: number | undefined) => !!gaten?.some((g) => at === undefined || Number.isNaN(at) || (at >= g.van && at < g.tot));

/**
 * Een mail, foto of ander bestand krijgt een naam die bij zijn inhoud hoort, en wordt bij het terugzetten vergeleken met wat de database ervan weet. Is er geen
 * versie van vóór het gat, dan proberen we daarom die van erna. Van al het andere (database, instellingen) nooit.
 */
export const vergeleken = (key: string) => key.startsWith("blobs/");

/** Van alle versies van één bestand (de nieuwste eerst) degene die geldt, of null als het er toen niet was. */
export function geldig<V extends MetTijd>(versies: V[], gaten: Gat[] | undefined, key: string): V | null {
  let beste: V | null = null;
  for (const v of versies) if (!inGat(gaten, v.at) && (!beste || (v.at ?? 0) > (beste.at ?? 0))) beste = v;
  if (!beste && vergeleken(key)) beste = versies.find((v) => v.nu) ?? null;
  return beste && !beste.weg ? beste : null;
}
