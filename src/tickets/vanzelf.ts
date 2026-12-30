/** Wat zonder mensen gebeurt: een ticket als er iets stuk is aan de cloud, sluiten wat al een tijd is opgelost, en zeggen wat te laat is. */
import { ticketDagen } from "../bewaren.js";
import { runtime } from "../cluster/runtime.js";
import { db } from "../db.js";
import type { Check, Status } from "../health.js";
import { meld } from "../meldingen/index.js";
import { bijGezondheid } from "../meldingen/rondes.js";
import { vertaalBericht } from "../taal/berichten.js";
import { taalVoor } from "../taal/gebruiker.js";
import { OWNER_ID } from "../users.js";
import { begin, behandelaars, DEEL, loket, loketten, OPEN, ticketsAan, type Ticket } from "./basis.js";
import { maakTicket, opslaan, schrijfRegel, wijzig, zetKlok } from "./opslag.js";
import { regels } from "./tijden.js";

const DAG = 864e5, sleutel = (c: Check) => `gezondheid:${c.id}`;
const openVan = (s: string) => db.prepare(`SELECT id FROM tickets WHERE sleutel = ? AND stand IN ${OPEN} ORDER BY id DESC LIMIT 1`).pluck().get(s) as number | undefined;
/** Een controle die net misgaat wordt één ticket. Is het weer goed, dan lost het ticket zichzelf op, tenzij er iemand mee bezig is. */
export function gezondheidTickets(eerder: Record<string, Status>, checks: Check[], nu = Date.now()) {
  try {
    if (!runtime.isLeader() || !ticketsAan() || !Object.keys(eerder).length) return; const r = regels(), taal = taalVoor(OWNER_ID), t = (s: string) => vertaalBericht(taal, s, { los: true });
    for (const c of checks) {
      const er = openVan(sleutel(c));
      if (c.status === "fail" && eerder[c.id] !== "fail" && !er && r.vanzelf) { begin(); const l = (r.vanzelfLoket && loket(r.vanzelfLoket)) || loketten()[0]; if (l) maakTicket(0, { titel: t(c.title), tekst: t(c.detail), soort: "storing", loket: l.id, gevolg: 1, haast: 2 }, { bron: "cloud", sleutel: sleutel(c) }, nu); }
      else if (c.status === "ok" && er) {
        const x = db.prepare("SELECT * FROM tickets WHERE id = ?").get(er) as Ticket;
        if (x.wie === null) wijzig(0, er, { stand: "opgelost", oplossing: t("Je cloud ziet dat het weer goed is.") }, nu);
        else if (!db.prepare("SELECT 1 FROM ticket_regels WHERE ticket_id = ? AND wie = 0 AND soort = 'notitie' AND tijd > ?").get(er, nu - DAG)) schrijfRegel(er, "notitie", 0, t("Je cloud ziet dat het weer goed is."), {}, nu);
      }
    }
  } catch (e) { console.error("tickets:", (e as Error).message); } // een ticket mag de controle zelf nooit tegenhouden
}
bijGezondheid.push((eerder, checks) => gezondheidTickets(eerder, checks));

/** Elk kwartier. */
export function ticketRonde(nu = Date.now()) {
  if (!runtime.isLeader() || !ticketsAan()) return;
  const r = regels();
  if (r.sluitNa) for (const t of db.prepare("SELECT * FROM tickets WHERE stand = 'opgelost' AND opgelost < ? LIMIT 200").all(nu - r.sluitNa * DAG) as Ticket[]) db.transaction(() => { t.stand = "dicht"; t.gesloten = nu; t.gewijzigd = nu; opslaan(t); schrijfRegel(t.id, "stap", 0, "", { veld: "stand", van: "opgelost", naar: "dicht" }, nu); })();
  // 1 = de eerste reactie is te laat, 2 = de oplossing. Van elk één melding, aan wie het heeft of aan het hele loket.
  for (const t of db.prepare(`SELECT * FROM tickets WHERE stand IN ${OPEN} AND ((klaar_voor < @nu AND gewaarschuwd < 2) OR (reageer_voor < @nu AND gewaarschuwd < 1)) LIMIT 200`).all({ nu }) as Ticket[]) {
    const klaar = t.klaar_voor !== null && t.klaar_voor < nu, l = loket(t.loket); t.gewaarschuwd = klaar ? 2 : 1; opslaan(t);
    for (const id of t.wie ? [t.wie] : l ? behandelaars(l) : []) meld(id, "team.tickettijd", { titel: klaar ? `Ticket ${t.id} is te laat` : `Ticket ${t.id} wacht op een eerste reactie`, tekst: t.titel, link: `deel/${DEEL}/${t.id}`, sleutel: `ticket:${t.id}:laat:${t.gewaarschuwd}:${t.klaar_voor ?? t.reageer_voor}` });
  }
}
/** Elk uur: wat lang genoeg dicht is gaat weg, als de eigenaar daar een tijd voor koos (bij Regels). */
export function ruimTickets(nu = Date.now()) {
  if (!runtime.isLeader() || !ticketsAan()) return; const dagen = ticketDagen(); if (!dagen) return;
  for (const id of db.prepare("SELECT id FROM tickets WHERE stand = 'dicht' AND gesloten < ? LIMIT 500").pluck().all(nu - dagen * DAG) as number[]) wis(id);
}
export const wis = db.transaction((id: number) => {
  for (const t of ["ticket_regels", "ticket_mensen", "ticket_gezien", "ticket_stappen", "ticket_dingen", "ticket_bijlagen", "ticket_buiten", "ticket_oproepen"]) db.prepare(`DELETE FROM ${t} WHERE ticket_id = ?`).run(id);
  db.prepare("UPDATE ticket_mails SET ticket_id = NULL WHERE ticket_id = ?").run(id); // de mail blijft bekeken, anders komt het ticket vanzelf terug
  db.prepare("UPDATE tickets SET hoort_bij = NULL WHERE hoort_bij = ?").run(id); db.prepare("DELETE FROM tickets WHERE id = ?").run(id);
});
/** De eigenaar koos andere tijden of vrije dagen: reken alles wat openstaat opnieuw uit. */
export function herreken(nu = Date.now()) { for (const t of db.prepare(`SELECT * FROM tickets WHERE stand IN ${OPEN}`).all() as Ticket[]) { zetKlok(t, nu); opslaan(t); } }
