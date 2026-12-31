/**
 * Sommige goedkope klassen rekenen een bedrag om iets te lezen, boven op het verkeer (OVHcloud: € 0,004 per GB, www.ovhcloud.com/en-ie/public-cloud/prices/,
 * 31-12-2026). De noodregel leest daar niets: zo'n kopie telt alleen mee als hij al is nagekeken. Een klasse die we niet kennen telt ook als betaald.
 */
import { klasse, laagVan, type Lijsten, type Plek } from "./lagen.js";

export const leesKost = (s: Plek, naam: string | undefined) => laagVan(naam) === "zuinig" && !klasse(s, "zuinig")?.vrij;
/** Dezelfde lijsten, zonder de kopieën waar lezen geld kost. */
export const zonderBetaald = (l: Lijsten, configs: Map<string, Plek>): Lijsten =>
  new Map([...l].map(([naam, x]) => { const c = configs.get(naam); return [naam, c ? new Map([...x].filter(([, o]) => !leesKost(c, o.klasse))) : x]; }));
/**
 * Vóór het terughalen (noodherstel.ts). DE plek voor later: heeft de eigenaar een grens per maand bevestigd, dan mag dit binnen die grens ook kopieën
 * doorlaten waar lezen geld kost (keuze van 31-12-2026). Tot die grens er is, geeft je cloud nooit extra geld uit. Terwijl de cloud draait mag het nooit.
 */
export const leesbaarVoorHerstel = zonderBetaald;
