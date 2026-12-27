import { vertaalBericht } from "../taal/berichten.js";

/** Een zin in de taal van wie hem leest, met wat erin hoort op de plek van {0}, {1} … Zo wordt een naam of onderwerp zelf nooit vertaald. */
export type Zeg = (zin: string, ...waarden: (string | number)[]) => string;
export const zegIn = (taal: string): Zeg => (zin, ...waarden) => vertaalBericht(taal, zin, { los: true }).replace(/\{(\d)\}/g, (heel, n) => String(waarden[Number(n)] ?? heel));
