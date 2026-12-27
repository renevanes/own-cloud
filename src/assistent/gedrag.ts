import { maakGedrag } from "../gedrag.js";

/**
 * Wat de assistent klaarzet (Instellingen, Assistent). `ochtend`: het overzicht op Vandaag, en `tot` hoe laat het er staat. `wacht`: laten zien
 * welke mail op je antwoord wacht. `antwoord`: de knop voor een voorstel in een mail, en `toon` hoe lang dat is.
 */
export const assistentgedrag = maakGedrag("assistentgedrag", {
  ochtend: ["ja", "nee"], tot: ["12", "18", "24"], wacht: ["ja", "nee"], antwoord: ["ja", "nee"], toon: ["gewoon", "kort", "uitgebreid"],
});
