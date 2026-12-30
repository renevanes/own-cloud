/** De kastjes thuis bij Gezondheid. Een kastje heeft geen scherm: wat er mis is, moet de eigenaar hier zien. */
import type { Check } from "../health.js";
import { VERS_MS } from "../zekerheid/kopiestand.js";
import { kastjes, type Kastje } from "./leden.js";
import type { REDENEN } from "./stand.js";

const DAG = 864e5, UUR = 36e5;
/** Zo lang mag een kastje stil zijn: het kan opnieuw starten, of je internet ligt eruit. */
export const STIL_MS = 2 * DAG;
const gb = (n: number) => `${Math.max(1, Math.ceil(n / 1e9))} GB`;
const REDEN: Record<(typeof REDENEN)[number], string> = {
  "schijf-weg": "De schijf voor de kopie is niet te vinden. Kijk of de kabel nog vastzit.",
  "schijf-anders": "Er zit een andere schijf in dan je koos. Kies bij Kastjes thuis opnieuw een schijf.",
  "schijf-klein": "De schijf is te klein voor een kopie van je cloud. Kies bij Kastjes thuis een grotere.",
  "schijf-stuk": "De schijf geeft fouten. Vervang hem snel, en kies bij Kastjes thuis de nieuwe.",
  "schijf-bezig": "De schijf is in gebruik voor iets anders. Start het kastje opnieuw.",
  klok: "Het kastje weet niet hoe laat het is en wacht daarom met de kopie. Start het opnieuw, en kijk of je internet het doet.",
  wissen: "De schijf klaarmaken lukt niet. Kies bij Kastjes thuis een andere schijf.",
  verbinding: "Het kastje kan de kopie niet ophalen. Kijk of je internet het doet.",
  opslag: "Je cloud kon de back-up niet lezen. Het kastje probeert het vanzelf weer.",
  schrijven: "Op de schijf schrijven lukt niet. Misschien gaat hij stuk.",
};

/** De laatste keer dat het helemaal goed ging, voor een kastje dat een kopie bewaart. */
export const kopieVers = (k: Kastje, nu = Date.now()) => !!k.stand.kopie?.heel && nu - k.stand.kopie.heel < VERS_MS;

export function kastjeCheck(k: Kastje, nu = Date.now()): Check | null {
  if (!k.rol) return null;
  const basis = { id: `backup.kastje.${k.id}`, group: "Back-up" as const, title: `Kopie op ${k.naam}` }, mis = (detail: string): Check => ({ ...basis, status: "warn", detail }), c = k.stand.kopie;
  const stil = nu - (k.gezien ?? k.gemaakt); if (stil >= STIL_MS) return mis(`Het kastje liet al ${Math.floor(stil / DAG)} dagen niets horen. Kijk of het aanstaat en of de netwerkkabel erin zit.`);
  // Vol gaat voor: dan komt er niets meer bij, ook al is de kopie van gisteren nog goed.
  if (c?.fase === "vol") return mis(`De schijf is vol: er is ${gb(c.tekort)} te weinig ruimte. Wat er al op staat blijft staan, maar nieuwe bestanden passen er niet bij. Kies bij Kastjes thuis een grotere schijf.`);
  if (k.stand.schijven.some((d) => d.id === k.schijf?.id && d.slecht)) return mis(REDEN["schijf-stuk"]);
  if (c?.fase === "mis" && c.reden && !["verbinding", "opslag"].includes(c.reden)) return mis(REDEN[c.reden]);
  if (c?.veel) return mis("In je cloud was ineens veel weg. Het kastje bewaart wat er stond een half jaar. Kijk of dat klopt.");
  if (!c?.heel) return nu - (k.rolOp ?? nu) < 2 * DAG || (c?.fase === "halen" && c.bestanden < c.totaal) ? { ...basis, status: "ok", detail: "Ingesteld. De eerste keer ophalen is nog niet klaar." } : mis(c?.reden ? REDEN[c.reden] : "Het kastje heeft nog niet alles opgehaald.");
  const uren = Math.floor((nu - c.heel) / UUR), dagen = Math.floor(uren / 24);
  if (!kopieVers(k, nu)) return mis(`De kopie is ${dagen} dagen oud. ${c.reden ? REDEN[c.reden] : "Kijk of je internet het doet."}`);
  return { ...basis, status: "ok", detail: dagen < 1 ? "Minder dan een dag oud" : dagen === 1 ? "Eén dag oud" : `${dagen} dagen oud` };
}
export const kastjeChecks = (nu = Date.now()) => kastjes().map((k) => kastjeCheck(k, nu)).filter((c): c is Check => !!c);
