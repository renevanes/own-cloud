import { bytes } from "./weergave.js";

/** Hoeveel er nog bij kan, in hele zinnen. `r` is wat plaats() op de server geeft (src/krapste.ts): { vrij, server, onbekend }. */
export const vrijZin = (r) => (r.server ? `Elke server bewaart alles. De minste ruimte is er op ${r.server}: ${bytes(r.vrij)} vrij.` : `Je hebt ${bytes(r.vrij)} vrij.`);
/** Niet te zien is niet hetzelfde als genoeg. Leeg als elke server het zegt. */
export function onbekendZin(r) {
  const n = r.onbekend?.length;
  return !n ? "" : n === 1 ? `${r.onbekend[0]} zegt nu niet hoeveel er vrij is. Of het daar past is dus niet zeker.` : `Deze servers zeggen nu niet hoeveel er vrij is: ${r.onbekend.join(", ")}. Of het daar past is dus niet zeker.`;
}
