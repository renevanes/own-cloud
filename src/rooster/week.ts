/** De kop van een week: welke dagen, en wanneer het bedrijf dicht is. */
import { parseDay } from "../taken/store.js";
import { vrijeNaam } from "../team/vrijedagen.js";
import { vertaalBericht } from "../taal/berichten.js";
import { taalVoor } from "../taal/gebruiker.js";
import { plus } from "./basis.js";

export const dagen = (ik: number, week: string) => Array.from({ length: 7 }, (_, n) => { const dag = plus(week, n), dicht = vrijeNaam(parseDay(dag)); return { dag, dicht: dicht ? vertaalBericht(taalVoor(ik), dicht, { los: true }) : null }; });
