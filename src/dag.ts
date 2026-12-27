import { STANDAARD } from "./calendar/tijdzone.js";

const klok = new Intl.DateTimeFormat("sv-SE", { timeZone: STANDAARD });
/** De dag (jjjj-mm-dd) hier in Nederland. Niet `toISOString`: dat is wereldtijd, en dan heet het tussen middernacht en 1 of 2 uur nog gisteren. */
export const dagHier = (ms = Date.now()) => klok.format(ms);
