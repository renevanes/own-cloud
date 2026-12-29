/** Mag iemand hier met andere clouds delen, en kunnen alle servers van deze cloud dat al? */
import { geldt } from "../beleid/index.js";
import { registreerInstelling } from "../beleid/lijst.js";
import { runtime } from "../cluster/runtime.js";
import { FEATURES } from "../cluster/updates.js";
import { gast } from "../groepen/index.js";
import { getUser } from "../users.js";
import { buur, type Mens } from "./schaduw.js";
import { fout } from "./vraag.js";

export const VERBONDEN_FEATURE = "clouds-delen-v1", MAPPEN_FEATURE = "clouds-mappen-v1", ALBUMS_FEATURE = "clouds-albums-v1", NEXTCLOUD_FEATURE = "clouds-nextcloud-v1";
FEATURES.push(VERBONDEN_FEATURE, MAPPEN_FEATURE, ALBUMS_FEATURE, NEXTCLOUD_FEATURE);
export const REGEL = "delen-clouds", REGEL_NEXTCLOUD = "delen-nextcloud";
registreerInstelling({ id: REGEL, naam: "Delen met andere clouds", icoon: "delen", uitleg: "Agenda's, takenlijsten, mappen en albums delen met iemand die een eigen cloud heeft. Staat dit uit, dan stopt ook wat er al gedeeld is, tot je het weer aanzet.", soort: "aan", vak: "delen", standaard: true, strengst: (a, b) => a && b, alleenBeheer: true, recht: true });
registreerInstelling({ id: REGEL_NEXTCLOUD, naam: "Ook delen met Nextcloud", icoon: "wolk", uitleg: "Mappen en bestanden delen met iemand die Nextcloud heeft. Nextcloud laat minder zeker zien wie er iets stuurt dan een Eigen Cloud. Daarom krijgt elke persoon een eigen adres dat niemand anders kent, en komt er niets binnen zonder jouw ja.", soort: "aan", vak: "delen", standaard: true, strengst: (a, b) => a && b, alleenBeheer: true, recht: true });

export const mag = (userId: number) => getUser(userId)?.status === "active" && !gast(userId) && geldt(REGEL, userId).waarde === true;
export const dicht = () => runtime.featuresBlocked() ?? (runtime.featureMissing(VERBONDEN_FEATURE) ? "Je servers worden nog bijgewerkt. Delen met andere clouds kan daarna." : null);
/** Mag deze persoon met iemand met Nextcloud delen? */
export const magNextcloud = (userId: number) => mag(userId) && geldt(REGEL_NEXTCLOUD, userId).waarde === true;
/** Mag er met deze kennis gedeeld worden? */
export const magMet = (m: Mens) => (buur(m.id) ? magNextcloud(m.user_id) : mag(m.user_id));
export const nextcloudDicht = () => dicht() ?? (runtime.featureMissing(NEXTCLOUD_FEATURE) ? "Je servers worden nog bijgewerkt. Delen met Nextcloud kan daarna." : null);
/** Mappen en albums kwamen er later bij dan agenda's en takenlijsten. */
export const soortDicht = (soort: string) => dicht() ?? (soort === "file" && runtime.featureMissing(MAPPEN_FEATURE) ? "Je servers worden nog bijgewerkt. Mappen delen met andere clouds kan daarna."
  : soort === "album" && runtime.featureMissing(ALBUMS_FEATURE) ? "Je servers worden nog bijgewerkt. Albums delen met andere clouds kan daarna." : null);
export function eisMag(userId: number) {
  const d = dicht(); if (d) throw fout(503, d);
  if (!mag(userId)) throw fout(403, "Delen met andere clouds staat hier uit. De eigenaar van je cloud kan het aanzetten.");
}
