/** Wat de aanbieder belooft, zoals hoe snel hij antwoordt. */
import type { Ctx } from "./context.js";
import { getSetting } from "./db.js";

export interface Afspraken {
  /** Binnen hoeveel werkdagen een vraag antwoord krijgt, en binnen hoeveel werkdagen we aan een storing beginnen. */
  antwoordDagen: number; storingDagen: number;
  /** Hoeveel dagen vooraf klanten het horen als de aanbieder stopt. */
  stopDagen: number;
  /** Wie het overneemt als de eigenaar uitvalt. Alleen voor het beheer; klanten zien geen naam. */
  vervanger: string;
}
export const STANDAARD: Afspraken = { antwoordDagen: 2, storingDagen: 1, stopDagen: 60, vervanger: "" };
export const getAfspraken = (ctx: Ctx): Afspraken => ({ ...STANDAARD, ...getSetting<Partial<Afspraken>>(ctx.db, "afspraken") });
