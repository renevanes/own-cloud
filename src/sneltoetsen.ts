import { maakGedrag } from "./gedrag.js";

/** Of losse letters iets doen als je niet typt. Welke er zijn, het overzicht en het scherm staan in web/features/sneltoetsen.js. */
export const sneltoetsen = maakGedrag("sneltoetsen", { letters: ["ja", "nee"] });
