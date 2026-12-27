import { maakGedrag } from "../gedrag.js";

/**
 * Bestanden en Kluis: wat gewoon in Bestanden staat en wat op slot gaat (scherm in web/features/kluisgedrag.js, uitvoering in plek.ts en web/kluis/plek.js).
 * hoe = wat er gebeurt als je Kluis opengaat: alleen Kluismappen gaan vanzelf op slot, alles, of eerst vragen. Per soort document (soorten.ts) waar het
 * hoort. formulier en idkopie = wat er klaarstaat als je iets bewaart dat je in de Kluis maakt; vraag = niets, je kiest elke keer.
 */
export const kluisgedrag = maakGedrag("kluisgedrag", {
  hoe: ["mappen", "alles", "vragen"], origineel: ["prullenbak", "weg"], erbij: ["ja", "nee"],
  identiteit: ["kluis", "bestanden"], codes: ["kluis", "bestanden"], medisch: ["kluis", "bestanden"], akten: ["kluis", "bestanden"], eigen: ["kluis", "bestanden"],
  geld: ["bestanden", "kluis"], wonen: ["bestanden", "kluis"],
  formulier: ["laatst", "vraag", "bestanden", "kluis", "apparaat"], idkopie: ["laatst", "vraag", "bestanden", "kluis", "apparaat"],
});
