/** Het zoekmodel voor foto's (motor/fotozoeken.json). Het ophalen en controleren staat in src/zoekmodel/ophalen.ts. */
import { maakOphaler } from "../../zoekmodel/ophalen.js";

/** MB vrij geheugen om te mogen beginnen, en wat een server in totaal hoort te hebben (gemeten met Fotozoek-proef). */
export const NODIG = { beeld: 400, tekst: 700, totaal: 1700 };
export const { MODEL, bestanden, grootte, aan, past, klaar, stand, zet, stopOphalen, haalModel } = maakOphaler<"beeld" | "tekst" | "woorden">({
  json: "fotozoeken.json", setting: "foto_inhoud", map: "foto-model", totaal: NODIG.totaal, krap: "Deze server heeft te weinig geheugen om foto's op inhoud te doorzoeken", log: "foto's op inhoud" });
