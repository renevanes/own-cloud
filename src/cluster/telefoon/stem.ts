/**
 * Mag een telefoon nu meestemmen? Een telefoon is er niet altijd: hij gaat uit, valt stil of verliest zijn verbinding. Daarom telt zijn stem alleen
 * zolang hij én de reserve er allebei zijn. Valt één van de twee weg, dan beslist de leider weer alleen (stemmers.ts) en werkt de cloud door.
 *
 * Meedoen gaat traag en weggaan snel. Bij meedoen valt er niets te winnen met haast, en elke wisseling maakt de telefoon wakker.
 */
export interface Lijn { id: string; /** Sinds wanneer de lijn met deze server open is. */ sinds: number }
export interface Stand { nu: number; /** Wanneer de leider de reserve voor het laatst hoorde, en of die alles heeft. */ reserve: { gehoord: number; bij: boolean }; /** Telefoons die de leider én de reserve bereiken. */ lijnen: Lijn[] }

/** De tijden hieronder zijn een veelvoud van de hartslag (500 ms), zodat proeven met een snellere hartslag dezelfde regels volgen. */
export const TIJDEN = { /** Zo lang is de telefoon er al. */ er: 120, /** Zo lang is de reserve er al, met alles erop. */ reserveEr: 60, /** Zo lang is de telefoon weg. */ weg: 120, /** Zo lang is de reserve stil. */ reserveWeg: 20 };

export class TelefoonStem {
  /** De telefoon die meestemt. */
  stemt: string | null = null;
  private gezien = 0;
  private reserveSinds = 0;

  constructor(private t: () => { heartbeat: number }) {}

  geen(): null { this.reserveSinds = 0; return (this.stemt = null); }

  kies({ nu, reserve, lijnen }: Stand): string | null {
    const na = (x: number) => x * this.t().heartbeat;
    if (nu - reserve.gehoord > na(TIJDEN.reserveWeg)) return this.geen();
    if (this.stemt) {
      if (lijnen.some((l) => l.id === this.stemt)) this.gezien = nu;
      if (nu - this.gezien > na(TIJDEN.weg)) this.stemt = null; // een andere telefoon kan pas bij de volgende ronde: één wisseling tegelijk
      return this.stemt;
    }
    this.reserveSinds = reserve.bij ? this.reserveSinds || nu : 0;
    if (!this.reserveSinds || nu - this.reserveSinds < na(TIJDEN.reserveEr)) return null;
    const beste = [...lijnen].sort((a, b) => a.sinds - b.sinds)[0];
    if (!beste || nu - beste.sinds < na(TIJDEN.er)) return null;
    this.gezien = nu;
    return (this.stemt = beste.id);
  }
}
