/** Het proces waarin het zoekmodel voor foto's rekent (kind.ts, src/zoekmodel/proces.ts). */
import { maakProces } from "../../zoekmodel/proces.js";
import { bestanden, NODIG } from "./model.js";
export { GeenRuimte } from "../../zoekmodel/proces.js";

export interface Kijker { foto(bestand: string): Promise<Float32Array>; zin(zin: string): Promise<Float32Array> }
const proces = maakProces<"beeld" | "tekst">(new URL("./kind", import.meta.url), bestanden, NODIG);
export const stopProces = proces.stop;
export const model: Kijker = { foto: (foto) => proces.vraag("beeld", { foto }), zin: (zin) => proces.vraag("tekst", { zin }) };
