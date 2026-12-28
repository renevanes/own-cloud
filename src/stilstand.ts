// taal: niet vertalen (dit gaat alleen naar het logboek van de server, achter een regel die ook Nederlands is)
/**
 * Waardoor stond deze server stil? Alles van je cloud loopt in één draad: is die ergens mee bezig, dan krijgt niemand antwoord, en na een paar
 * tellen neemt de reserve het over. Van een stilstand van enkele tellen komt hier waar de tijd bleef: vragen aan de database (ook veel korte
 * achter elkaar), rekenen, wachten op een plek op de processor, en wat overblijft: wachten op de schijf.
 */
import fs from "node:fs";
import { vragenSinds, type Vragen } from "./tragevragen.js";

/** Tellers van de hoofddraad, in ms; `lezen`: zo vaak moest er iets van het programma opnieuw van de schijf komen, omdat het geheugen krap was. */
export interface Tellers { rekenen: number; rij: number; lezen: number }
const TAAK = `/proc/self/task/${process.pid}`;
export function tellers(): Tellers {
  const uit = { rekenen: process.cpuUsage().user / 1000, rij: 0, lezen: 0 };
  try {
    const [cpu, rij] = fs.readFileSync(`${TAAK}/schedstat`, "utf8").split(" ").map((n) => Number(n) / 1e6);
    if (cpu) Object.assign(uit, { rekenen: cpu, rij });
    uit.lezen = Number(fs.readFileSync(`${TAAK}/stat`, "utf8").split(") ")[1].split(" ")[9]);
  } catch { /* geen Linux: dan zonder */ }
  return uit;
}

let vorige = tellers();
/** Wat er sinds de vorige keer gebeurde; druk.ts vraagt dit twee keer per seconde. */
export function sindsVorige(): Tellers & { vragen: Vragen } {
  const nu = tellers(), was = vorige; vorige = nu;
  return { rekenen: nu.rekenen - was.rekenen, rij: nu.rij - was.rij, lezen: nu.lezen - was.lezen, vragen: vragenSinds() };
}

const s = (ms: number) => `${(ms / 1000).toFixed(1)} s`;
/** Voor het logboek. Alleen de soort vraag staat erin, nooit wat er gezocht werd. */
export const waardoor = ({ vragen: v, rekenen, rij, lezen }: Tellers & { vragen: Vragen }) => [
  v.aantal ? `${s(v.ms)} in ${v.aantal} vragen aan de database (langste ${s(v.langste)}: ${v.wat})` : "geen vragen aan de database",
  `${s(rekenen)} rekenen`, `${s(rij)} wachten op de processor`, `${lezen} keer geheugen terug van de schijf`,
].join("; ");
