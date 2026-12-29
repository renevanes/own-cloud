/** Van signalen en wat er geleerd is naar één oordeel, met de redenen erbij. Zonder database, zodat het los te testen en te meten is. */
import { kenmerken, type Bericht } from "./kenmerken.js";
import { NODIG, type Model } from "./model.js";
import { signalen, type Omstandigheden, type Signaal } from "./signalen.js";

/** Vanaf zoveel punten gaat iets naar Spam. */
export const GRENS = { voorzichtig: 7, gewoon: 5, streng: 3.5 } as const;
export type Streng = keyof typeof GRENS;
export interface Oordeel { spam: boolean; punten: number; kans: number | null; redenen: string[] }

/** Wat het geleerde waard is in punten. Alleen als het heel zeker is én genoeg spam zag, is dat in zijn eentje genoeg. */
export function puntenVan(kans: number, aantalSpam: number): number {
  const p = kans >= 0.999 ? 6 : kans >= 0.99 ? 5 : kans >= 0.95 ? 3.5 : kans >= 0.8 ? 1.5 : kans > 0.2 ? 0 : kans > 0.01 ? -1.5 : -4;
  return aantalSpam < NODIG.zeker ? Math.min(3, p) : p;
}

export function beoordeel(b: Bericht, o: Omstandigheden, model: Model | null, streng: Streng, ook: Signaal[] = []): Oordeel {
  const s = [...signalen(b, o), ...ook], g = model?.kans(kenmerken(b)) ?? null, geleerd = g ? puntenVan(g.kans, model!.aantalSpam) : 0;
  // Wat hier geleerd is mag niet goedpraten wat iemand met opzet verbergt, maar wel een toevallig vreemd trekje.
  const punten = Math.round((s.reduce((n, x) => n + x.punten, 0) + geleerd) * 10) / 10;
  const redenen = [...(geleerd > 0 ? ["Het lijkt op berichten die jij eerder spam noemde"] : []), ...s.sort((a, c) => c.punten - a.punten).map((x) => x.zin)];
  return { spam: punten >= GRENS[streng], punten, kans: g?.kans ?? null, redenen };
}
