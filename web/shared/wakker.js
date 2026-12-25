/**
 * Misschien gemist: liep een aflevering af terwijl je sliep? Dat denken we als de slaapstand aan stond en je de telefoon al even niet
 * aanraakte, of als er 's avonds of 's nachts al twee uur achter elkaar iets speelt en je een half uur niets deed. Tijden in ms.
 */
const MIN = 60_000, UUR = 60 * MIN, AVOND = 20, OCHTEND = 7;
/** Een beurt begint opnieuw na een half uur stilte. */
export const NIEUWE_BEURT = 30 * MIN;
export function misschienGemist({ nu, slaapstand, wakker, beurt }) {
  if (slaapstand) return nu - wakker > 5 * MIN;
  const d = new Date(nu), uur = d.getHours(); if (uur < AVOND && uur >= OCHTEND) return false;
  // Begon je 's middags al, dan telt het pas vanaf acht uur.
  const avond = new Date(d); avond.setHours(AVOND, 0, 0, 0); if (uur < OCHTEND) avond.setDate(avond.getDate() - 1);
  return nu - Math.max(beurt, avond.getTime()) >= 2 * UUR && nu - wakker > 30 * MIN;
}
