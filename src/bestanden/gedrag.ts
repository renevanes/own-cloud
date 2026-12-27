import { maakGedrag } from "../gedrag.js";

/** Hoe Bestanden werkt: hoe je mappen en bestanden ziet en in welke volgorde. Het scherm staat in web/features/bestandengedrag.js. */
export const bestandengedrag = maakGedrag("bestandengedrag", {
  weergave: ["laatst", "lijst", "compact", "tegels", "details"], sorteer: ["naam", "naam-af", "nieuw", "oud", "groot", "klein", "soort"],
  mappen: ["boven", "tussen"], voorbeeld: ["ja", "nee"], regel: ["beide", "datum", "grootte", "niets"],
});
