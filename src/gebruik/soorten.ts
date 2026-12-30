/** Waarvoor iemand zijn cloud gebruikt (index.ts). Los bestand, zodat een onderdeel het kan lezen zonder de rest. */
export const GEBRUIK = ["alleen", "gezin", "vereniging", "zelfstandige", "bedrijf"] as const;
export type Gebruik = (typeof GEBRUIK)[number];
/** Een server van voor deze versie kent de soort Vereniging niet, en zou dan alle apps uitzetten. */
export const VERENIGING_FEATURE = "vereniging-v1";
