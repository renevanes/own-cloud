/** Tickets waar iemand nu zelf iets mee moet, voor de lijst met wat er nog openstaat op Vandaag (src/doen.ts). */
import { db } from "../db.js";
import { DEEL, OPEN, ticketsAan } from "./basis.js";

export function wachtOpJou(ik: number, nu = Date.now()): { id: string; soort: "mij"; titel: string; uitleg: string; naar: string; weg: boolean }[] {
  if (!ticketsAan(ik)) return [];
  const eerste = (w: string, ...p: unknown[]) => db.prepare(`SELECT COUNT(*) AS n, MIN(t.id) AS id FROM tickets t WHERE ${w}`).get(...p) as { n: number; id: number | null }, uit: ReturnType<typeof wachtOpJou> = [];
  const naar = (x: { n: number; id: number | null }, lijst: string) => (x.n === 1 ? `deel/${DEEL}/${x.id}` : `deel/${DEEL}/${lijst}`);
  const ja = eerste(`t.akkoord = 'gevraagd' AND t.stand IN ${OPEN} AND EXISTS (SELECT 1 FROM ticket_mensen m WHERE m.ticket_id = t.id AND m.user_id = ? AND m.rol = 'akkoord')`, ik), antwoord = eerste("t.melder = ? AND t.stand = 'wacht'", ik), laat = eerste(`t.wie = ? AND t.stand IN ${OPEN} AND t.klaar_voor < ?`, ik, nu);
  if (ja.n) uit.push({ id: "mij:ticketakkoord", soort: "mij", titel: ja.n === 1 ? "Een ticket wacht op jouw akkoord" : `${ja.n} tickets wachten op jouw akkoord`, uitleg: "Zeg of het mag. Zolang staat het stil.", naar: naar(ja, ""), weg: false });
  if (antwoord.n) uit.push({ id: "mij:ticketantwoord", soort: "mij", titel: antwoord.n === 1 ? "Een ticket wacht op jouw antwoord" : `${antwoord.n} tickets wachten op jouw antwoord`, uitleg: "Je krijgt pas hulp als je de vraag beantwoordt.", naar: naar(antwoord, ""), weg: true });
  if (laat.n) uit.push({ id: "mij:ticketlaat", soort: "mij", titel: laat.n === 1 ? "Een ticket van jou is te laat" : `${laat.n} tickets van jou zijn te laat`, uitleg: "De afgesproken tijd is voorbij.", naar: naar(laat, "werk"), weg: true });
  return uit;
}
