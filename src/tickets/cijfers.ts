/** Hoe het gaat aan een loket: hoeveel er binnenkomt, wat er op tijd klaar is en waar het vaak over gaat. Nooit per medewerker: dit is geen beoordeling van mensen. */
import { db } from "../db.js";
import { ernaast } from "../leesdraad.js";
import { OWNER_ID } from "../users.js";
import { loketten, mijnLoketten, naam, OPEN } from "./basis.js";

const DAG = 864e5;
/** De eigenaar ziet van elk loket de aantallen, ook als hij er niet achter zit: tellen laat niet zien wat iemand schreef. */
export const telbaar = (ik: number) => loketten().filter((l) => ik === OWNER_ID || mijnLoketten(ik).includes(l.id));
export async function cijfers(ik: number, dagen: number, een: number | null, nu = Date.now()) {
  const l = telbaar(ik).filter((x) => een === null || x.id === een), ids = l.map((x) => x.id).join(",") || "-1", sinds = nu - dagen * DAG, waar = `loket IN (${ids})`, week = Math.max(1, Math.round(dagen / 12));
  const som = await ernaast(`SELECT SUM(stand IN ${OPEN}) AS open, SUM(stand IN ${OPEN} AND wie IS NULL) AS vrij, SUM(stand IN ${OPEN} AND klaar_voor < ?) AS laat, SUM(gemaakt >= ?) AS nieuw, SUM(opgelost >= ? AND stand IN ('opgelost','dicht')) AS klaar,
    SUM(opgelost >= ? AND op_tijd = 1) AS op_tijd, SUM(opgelost >= ? AND op_tijd = 0) AS niet_op_tijd, SUM(gereageerd >= ? AND reactie_op_tijd = 1) AS snel, SUM(gereageerd >= ? AND reactie_op_tijd = 0) AS niet_snel,
    SUM(opgelost >= ? AND cijfer = 1) AS goed, SUM(opgelost >= ? AND cijfer = 0) AS beter, SUM(opgelost >= ? AND heropend > 0) AS heropend, AVG(CASE WHEN opgelost >= ? AND stand IN ('opgelost','dicht') THEN duur END) AS duur FROM tickets WHERE ${waar}`)
    .get(nu, ...Array(10).fill(sinds)) as Record<string, number | null>;
  const vaak = await ernaast(`SELECT k.naam, t.soort, COUNT(*) AS n FROM tickets t LEFT JOIN ticket_keuzes k ON k.id = t.keuze WHERE t.${waar} AND t.gemaakt >= ? GROUP BY t.keuze, CASE WHEN t.keuze IS NULL THEN t.soort END ORDER BY n DESC LIMIT 6`).all(sinds) as { naam: string | null; soort: string; n: number }[];
  const stuk = await ernaast(`SELECT CAST((? - gemaakt) / ? AS INTEGER) AS w, COUNT(*) AS n FROM tickets WHERE ${waar} AND gemaakt >= ? GROUP BY w`).all(nu, week * DAG, sinds) as { w: number; n: number }[];
  const af = await ernaast(`SELECT CAST((? - opgelost) / ? AS INTEGER) AS w, COUNT(*) AS n FROM tickets WHERE ${waar} AND opgelost >= ? AND stand IN ('opgelost','dicht') GROUP BY w`).all(nu, week * DAG, sinds) as { w: number; n: number }[];
  const per = Array.from({ length: Math.ceil(dagen / week) }, (_x, i) => ({ van: nu - (i + 1) * week * DAG, bij: stuk.find((s) => s.w === i)?.n ?? 0, klaar: af.find((s) => s.w === i)?.n ?? 0 })).reverse();
  const deel = (a: number | null, b: number | null) => ((a ?? 0) + (b ?? 0) ? Math.round((100 * (a ?? 0)) / ((a ?? 0) + (b ?? 0))) : null);
  return { loketten: telbaar(ik).map(({ id, naam: n }) => ({ id, naam: n })), open: som.open ?? 0, vrij: som.vrij ?? 0, laat: som.laat ?? 0, nieuw: som.nieuw ?? 0, klaar: som.klaar ?? 0, opTijd: deel(som.op_tijd, som.niet_op_tijd), snel: deel(som.snel, som.niet_snel), goed: deel(som.goed, som.beter), oordelen: (som.goed ?? 0) + (som.beter ?? 0), heropend: som.heropend ?? 0, duur: som.duur === null ? null : Math.round(som.duur), vaak, per };
}
export interface CsvRij { id: number; loket: string; soort: string; stand: string; titel: string; melder: string; wie: string; voorrang: number; gemaakt: number; gereageerd: number | null; opgelost: number | null; duur: number | null; op_tijd: number | null; cijfer: number | null }
/** Voor een spreadsheet: alleen van de loketten waar iemand achter zit, want hier staan titels en namen in. */
export const csvRijen = (ik: number, sinds: number): CsvRij[] => (db.prepare(`SELECT t.id, l.naam AS loket, t.soort, t.stand, t.titel, t.melder, (SELECT b.naam FROM ticket_buiten b WHERE b.ticket_id = t.id) AS klant, t.wie, t.voorrang, t.gemaakt, t.gereageerd, t.opgelost, t.duur, t.op_tijd, t.cijfer FROM tickets t JOIN ticket_loketten l ON l.id = t.loket WHERE t.loket IN (${mijnLoketten(ik).join(",") || "-1"}) AND t.gemaakt >= ? ORDER BY t.id DESC LIMIT 20000`).all(sinds) as (Omit<CsvRij, "melder" | "wie"> & { melder: number | null; klant: string | null; wie: number | null })[])
  .map((r) => ({ ...r, melder: r.melder ? naam(r.melder) : r.klant ?? "", wie: r.wie ? naam(r.wie) : "" }));
