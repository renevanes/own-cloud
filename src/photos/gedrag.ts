import { maakGedrag } from "../gedrag.js";

/** Hoe Foto's werkt: hoe groot je ze ziet, met welke kopjes en wat erop staat. Het scherm staat in web/features/fotogedrag.js. */
export const fotogedrag = maakGedrag("fotogedrag", {
  weergave: ["laatst", "groot", "dagen", "maanden", "jaren", "heel"], kopjes: ["passend", "dag", "maand", "jaar", "geen"],
  rand: ["rond", "strak"], opfoto: ["tekens", "datum", "naam", "niets"],
});
