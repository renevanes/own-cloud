/** Wanneer het zware werk op de achtergrond mag: meteen, of alleen 's nachts. Voor een kleine server die overdag snel moet blijven. */
import { cloudGeldt } from "./beleid/index.js";
import { registreerInstelling } from "./beleid/lijst.js";
import { utcToWall } from "./calendar/recurrence.js";
import { STANDAARD } from "./calendar/tijdzone.js";
import { drukBron, type Taak } from "./druk.js";

registreerInstelling({ id: "zwaar-werk", naam: "Zwaar werk op de achtergrond", icoon: "draai", uitleg: "Zoals gezichten herkennen en foto's en documenten doorzoekbaar maken. 's Nachts is van 23.00 tot 7.00 uur; wat overdag binnenkomt is dan pas de volgende dag doorzoekbaar.",
  soort: "keuze", vak: "server", standaard: "meteen", alleenCloud: true, keuzes: [["meteen", "Meteen"], ["nacht", "Alleen 's nachts"]] });

/** Hier wacht niemand op. Mail en Drive ophalen, scans lezen en een opname uitschrijven gaan altijd door. */
const KAN_WACHTEN = new Set<Taak>(["fototekst", "documenten", "gezichten", "fotoinhoud", "kleinefotos", "fototijd", "notities", "inpakken", "programma"]);
export function magNu(taak: Taak, nu = Date.now()): boolean {
  if (!KAN_WACHTEN.has(taak) || cloudGeldt("zwaar-werk") !== "nacht") return true;
  const uur = new Date(utcToWall(nu, STANDAARD)).getUTCHours();
  return uur >= 23 || uur < 7;
}
drukBron.magNu = magNu;
