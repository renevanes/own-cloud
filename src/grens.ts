/** Tijdslimiet voor `fetch`: een aanbieder die niets meer zegt mag een taak niet minutenlang vasthouden. `fetch(url, { signal: grens(), … })` */
export const grens = (ms = 30_000) => AbortSignal.timeout(ms);
