/** Na elke wijziging in de kluis: gelijk trekken met de draaiende cloud, en de kopieën in de opslag bijwerken. */
import { saveAdminCopy, zonderSterk } from "../cluster/admin.js";
import { afdruk } from "../cluster/beheerstand.js";
import { saveDienstCopy } from "./aanbieder.js";
import { DIENST_URL } from "./extras.js";
import { bladElders, kopieen, neemKopie, pushAdminConfig } from "./gelijk.js";
import { bewaarKluis } from "./herstelsleutel.js";
import type { AdminConfig } from "./vault.js";

/** Bewaart de kluis op dit toestel; `was` is hoe hij eruitzag voordat er iets bij kwam. */
export type Bewaar = (was: AdminConfig, nieuw: AdminConfig) => void;

/** Eerst ophalen wat er elders veranderde, dan pas de kopieën schrijven: zo staat er nooit iets ouds overheen. */
async function allesBij(c: AdminConfig, bewaar: Bewaar) {
  const was = JSON.stringify(c), [door, daar] = await Promise.all([pushAdminConfig(c, DIENST_URL()).catch(() => false), kopieen(c)]);
  if (!door && daar[0]) neemKopie(c, daar[0]);
  const elders = bladElders(c, daar);
  if (elders) c.console.bladElders = true; else delete c.console.bladElders;
  if (JSON.stringify(c) !== was) bewaar(JSON.parse(was) as AdminConfig, c);
  if (elders) return; // het andere toestel houdt de kopieën bij, en de cloud zijn eigen instellingen
  // Staat het er al precies zo, dan schrijven we niet: elke keer schrijven bewaart in een back-up ook een oude versie.
  const zo = afdruk(zonderSterk(c)), klopt = daar.length === c.stores.length && daar.every((k) => afdruk(k) === zo);
  await Promise.all([klopt ? null : saveAdminCopy(c), bewaarKluis(c)]);
}

let rij: Promise<unknown> = Promise.resolve();
/** Loopt op de achtergrond, om de beurt; lukt het nu niet, dan de volgende keer. */
export function werkBij(c: AdminConfig, bewaar: Bewaar) {
  if (c.console.techniek) return;
  if (c.console.done) rij = rij.then(() => allesBij(c, bewaar)).catch(() => {});
  // Zonder eigen cloud: de herstelkopie in de back-upbucket van de Dienst (zodra die er is).
  else if (c.console.alleenDienst) void saveDienstCopy(c).catch(() => {});
}
/** Klaar met alles wat er nog liep (voor proeven, en voordat iets de kopieën nodig heeft). */
export const bijgewerkt = () => rij;
