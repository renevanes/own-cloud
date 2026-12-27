/** Of de mailregels al op alle servers kunnen. */
import { runtime } from "../cluster/runtime.js";

/**
 * Mailregels. Een regel heeft één of meer voorwaarden (die moeten allemaal kloppen) en doet één of meer dingen.
 * De eerste regel die verplaatst, bepaalt de map; labels, gelezen en ster van alle kloppende regels tellen op.
 *
 * Een eenvoudige regel (één voorwaarde, alleen verplaatsen) staat helemaal in mail_rules, zoals altijd. Al het andere staat
 * in mail_rule_extra; die maken we pas als alle servers dat begrijpen, want een oude server zou alleen de helft uitvoeren.
 */
const REGELS_FEATURE = "mailregels-v2";
export const regelsBlocked = () => runtime.featuresBlocked()
  ?? (runtime.featureMissing(REGELS_FEATURE) ? "Je servers worden nog bijgewerkt. Dit kan zodra alle dataservers de nieuwste versie draaien." : null);
export function assertRegels() {
  const why = regelsBlocked();
  if (why) throw Object.assign(new Error(why), { statusCode: 409 });
}
