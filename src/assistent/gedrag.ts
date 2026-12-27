import { maakGedrag } from "../gedrag.js";

/**
 * Wat de assistent klaarzet (Instellingen, Assistent). `ochtend`: vaste zinnen die altijd
 * kloppen, een tekst die hij zelf schrijft, of niets. Vast is de standaard: in de proef met de echte modellen (motor/proef-klaarzet.mjs) schreef alleen
 * het grootste model een overzicht dat klopte.
 * `tot`: tot hoe laat het op Vandaag staat. `wacht`: laten zien welke mail op je antwoord wacht. `antwoord`: de knop voor een voorstel in een mail.
 */
export const assistentgedrag = maakGedrag("assistentgedrag", {
  ochtend: ["feiten", "schrijft", "uit"], tot: ["12", "18", "24"], wacht: ["ja", "nee"], antwoord: ["ja", "nee"], toon: ["gewoon", "kort", "uitgebreid"],
});
