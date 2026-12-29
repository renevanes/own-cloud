/**
 * Mag een telefoon of je eigen opslag (opslagstem/) nu meestemmen? Een telefoon is er niet altijd: hij gaat uit, valt stil of verliest zijn verbinding. Daarom telt zijn stem alleen
 * zolang hij én de reserve er allebei zijn. Valt één van de twee weg, dan beslist de leider weer alleen (stemmers.ts) en werkt de cloud door.
 *
 * Meedoen gaat traag en weggaan snel. Bij meedoen valt er niets te winnen met haast, en elke wisseling maakt de telefoon wakker.
 */
export interface Lijn { id: string; /** Sinds wanneer de lijn met deze server open is. */ sinds: number; /** De laagste gaat voor; een telefoon komt na elke opslag. */ rang?: number }
export interface Stand { nu: number; /** Wanneer de leider de reserve voor het laatst hoorde, en of die alles heeft. */ reserve: { gehoord: number; bij: boolean }; /** Telefoons en opslag die de leider én de reserve bereiken. */ lijnen: Lijn[] }

/** De tijden hieronder zijn een veelvoud van de hartslag (500 ms), zodat proeven met een snellere hartslag dezelfde regels volgen. */
export const TIJDEN = { /** Zo lang is de telefoon er al. */ er: 120, /** Zo lang is de reserve er al, met alles erop. */ reserveEr: 60, /** Zo lang is de telefoon weg. */ weg: 120, /** Zo lang is de reserve stil. */ reserveWeg: 20, /** Zo lang is je opslag weg; die is dan al een paar keer geprobeerd. */ opslagWeg: 20, /** Zo lang is er al een betere. */ beter: 1200 };
const TELEFOON = 9, rang = (l: Lijn) => l.rang ?? TELEFOON;

export class TelefoonStem {
  /** De telefoon of opslag die meestemt. */
  stemt: string | null = null;
  private gezien = 0;
  private rang = TELEFOON;
  private reserveSinds = 0;

  constructor(private t: () => { heartbeat: number }) {}

  geen(): null { this.reserveSinds = 0; return (this.stemt = null); }

  kies({ nu, reserve, lijnen }: Stand): string | null {
    const na = (x: number) => x * this.t().heartbeat;
    if (nu - reserve.gehoord > na(TIJDEN.reserveWeg)) return this.geen();
    if (this.stemt) {
      const mijn = lijnen.find((l) => l.id === this.stemt); if (mijn) { this.gezien = nu; this.rang = rang(mijn); }
      // Een andere kan pas bij de volgende ronde: één wisseling tegelijk.
      if (nu - this.gezien > na(this.rang < TELEFOON ? TIJDEN.opslagWeg : TIJDEN.weg) || lijnen.some((l) => rang(l) < this.rang && nu - l.sinds >= na(TIJDEN.beter))) this.stemt = null;
      return this.stemt;
    }
    this.reserveSinds = reserve.bij ? this.reserveSinds || nu : 0;
    if (!this.reserveSinds || nu - this.reserveSinds < na(TIJDEN.reserveEr)) return null;
    const beste = lijnen.filter((l) => nu - l.sinds >= na(TIJDEN.er)).sort((a, b) => rang(a) - rang(b) || a.sinds - b.sinds)[0];
    if (!beste) return null;
    this.gezien = nu; this.rang = rang(beste);
    return (this.stemt = beste.id);
  }
}
