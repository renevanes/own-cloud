import { maakGedrag } from "../gedrag.js";

/**
 * Wat de assistent klaarzet (Instellingen, Assistent). `ochtend`: hij schrijft het overzicht zelf, je ziet alleen de feiten, of het staat uit.
 * `tot`: tot hoe laat het op Vandaag staat. `wacht`: laten zien welke mail op je antwoord wacht. `antwoord`: de knop voor een voorstel in een mail.
 */
export const assistentgedrag = maakGedrag("assistentgedrag", {
  ochtend: ["schrijft", "feiten", "uit"], tot: ["12", "18", "24"], wacht: ["ja", "nee"], antwoord: ["ja", "nee"], toon: ["gewoon", "kort", "uitgebreid"],
});
