/**
 * De delen van de kluis: schermen met een eigen soort gegevens, zoals stamgegevens. Eén regel per deel:
 *   export { deel as naam } from "./naam/scherm.js";
 * en in dat bestand
 *   export const deel = { id, naam, icoon, soorten, onderdeel, maak };
 * - id: het adres (#id en #id/…). icoon: een naam uit shared/iconen.js.
 * - soorten: welke `soort` in de kop van dit deel is; die items staan dan niet in de gewone lijst. Een bestand dat bij een item
 *   hoort (een foto) krijgt `bij: <id van het item>` in de kop en staat daar ook niet.
 * - onderdeel: het id uit registreerOnderdeel (src/gebruik). Staat dat uit, dan is het deel er niet; de gegevens blijven.
 * - maak(k): geeft { toon(pad), weg?(), terug?(), dicht?() }. `k` staat in kluis.js. toon tekent in k.main; weg = je gaat naar een ander
 *   scherm; terug = de terugknop, true als je hem zelf afhandelde; dicht = de kluis gaat op slot, gooi alles weg wat leesbaar is.
 * Een kop mag hooguit zo'n 150 kB zijn en een kluis heeft hooguit 5000 items: bundel dus kleine metingen.
 */
export { deel as checkin } from "./gezond/checkin.js";
export { deel as cpap } from "./gezond/cpap.js";
export { deel as slaappraat } from "./gezond/slaap.js";
