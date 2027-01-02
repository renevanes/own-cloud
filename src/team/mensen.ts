/**
 * Wie er in het team zitten en wie waarover beslist. Verlof van iemand keurt de beheerder van een groep waar diegene in zit goed;
 * zit hij in geen groep met een beheerder, dan de eigenaar. De eigenaar mag het altijd. Niemand beslist over zichzelf, behalve de eigenaar.
 * Een groep die een lid zelf maakte telt pas mee als de eigenaar dat aanzet (groepBeslist).
 */
import { runtime } from "../cluster/runtime.js";
import { db } from "../db.js";
import { onderdeelAan } from "../gebruik/index.js";
import { groepBeslist, groepenVan, isGroepslid, ledenVan } from "../groepen/index.js";
import { getUser, listUsers, OWNER_ID } from "../users.js";

export const DEEL = "team", TEAM_FEATURE = "team-v1";
export const fout = (code: number, tekst: string) => Object.assign(new Error(tekst), { statusCode: code });
export const teamDicht = () => runtime.featuresBlocked() ?? (runtime.featureMissing(TEAM_FEATURE) ? "Je servers worden nog bijgewerkt. Dit kan zodra alle dataservers de nieuwste versie draaien." : null);
export const teamAan = () => !runtime.featureMissing(TEAM_FEATURE) && onderdeelAan(DEEL);

/** Wat Rooster (src/rooster) hier invult als het aan staat: hoeveel diensten iemand in deze dagen heeft, en wie er op een dag werkt. */
export const rooster = { tel: (_wie: number, _van: string, _tot: string): number => 0, dag: (_dag: string): Map<number, { begin: number; eind: number }> => new Map() };

/** Iedereen die nu kan inloggen. Gasten horen er niet bij. */
export const mensen = () => listUsers().filter((u) => u.status === "active").map((u) => ({ id: u.id, naam: u.name || u.address }));
export const naam = (id: number) => getUser(id)?.name || "Iemand";
/** De nummers die ook echt een collega zijn; anders een fout. */
export function collegas(ids: number[]): number[] {
  const mag = new Set(mensen().map((m) => m.id)), uit = [...new Set(ids)];
  if (uit.some((id) => !mag.has(id))) throw fout(400, "Kies mensen uit deze cloud");
  return uit;
}

const beheerdersVan = (wie: number) => [...new Set(groepenVan(wie).filter((g) => groepBeslist(g.id)).flatMap((g) => ledenVan(g.id)).filter((l) => l.beheer && l.id !== wie && getUser(l.id)?.status === "active").map((l) => l.id))];
/** Wie een aanvraag te zien krijgt. */
export const beslissers = (wie: number) => { const b = beheerdersVan(wie); return b.length ? b : [OWNER_ID].filter((id) => id !== wie); };
export const magBeslissen = (ik: number, wie: number) => ik === OWNER_ID || beheerdersVan(wie).includes(ik);
/** Groepen waar een beheerder namens schrijft, zoals een mededeling aan wie erin zit. */
export const beheerdeGroepen = (ik: number) => db.prepare("SELECT groep_id FROM groep_leden WHERE user_id = ? AND beheer = 1").pluck().all(ik) as number[];
/** Groepen waar hij ook over de mensen beslist: hun verlof, hun onkosten en hun rooster. */
export const geleideGroepen = (ik: number) => beheerdeGroepen(ik).filter(groepBeslist);
export const leidt = (ik: number) => ik === OWNER_ID || geleideGroepen(ik).length > 0;
export const zitIn = (groep: number | null, wie: number) => groep === null || isGroepslid(groep, wie);
