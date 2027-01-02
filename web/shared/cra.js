/**
 * Tot wanneer er veiligheidsupdates komen, en of de Europese verklaring getekend is. Eén bestand voor de app, de openbare site, de Dienst en het
 * technische dossier (scripts/cra.mjs), zodat er nergens een andere datum staat. Uitleg: cra/LEESMIJ.md.
 */

/** Hoeveel jaar er na het jaar van een uitgave nog updates komen. De wet vraagt minstens vijf, tenzij iemand het product korter gebruikt. */
export const JAREN = 5;

/** Heeft de maker deze termijn gekozen? Ja: keuze van Rene, 30-12-2026. Bij nee staat hij nergens voor gebruikers en noemt het dossier hem een voorstel. */
export const GEKOZEN = true;

/** Stopt Eigen Cloud ooit, dan komt hier de laatste dag met updates ("2031-12-31"). Vanaf dan schuift hij niet meer op. */
export const STOPT = null;

/** De getekende verklaring: { versie, datum, plaats, naam, functie }. Leeg zolang er niets getekend is; dan staat er nergens een CE-markering. */
export const VERKLARING = null;

/** De laatste dag met updates voor een versie die op `uitgave` (2026-12-30) uitkwam. Rekent met die datum en nooit met vandaag. */
export const updatesTot = (uitgave, stopt = STOPT) => stopt ?? (/^\d{4}-/.test(uitgave ?? "") ? `${+uitgave.slice(0, 4) + JAREN}-12-31` : null);
/** Hetzelfde voor een scherm: niets zolang de termijn niet gekozen is. */
export const beloofdTot = (uitgave) => (GEKOZEN ? updatesTot(uitgave) : null);
