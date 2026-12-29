/**
 * Werk dat doorloopt na het antwoord en daarna nog iets in de kluis moet zetten (overstappen, opslag maken). Zolang dat loopt gaat de kluis niet vanzelf op slot.
 */
let lopend = 0;
let opBezig: (aan: boolean) => void = () => {};
export const busy = () => lopend > 0;
/** De app wil het weten zodra er iets begint, en als alles klaar is. */
export const meldBezig = (f: (aan: boolean) => void) => { opBezig = f; };
export async function doorgaan<T>(werk: () => Promise<T>): Promise<T> {
  if (lopend++ === 0) opBezig(true);
  try { return await werk(); } finally { if (--lopend === 0) opBezig(false); }
}
