import { icoon } from "/shared/iconen.js";

/**
 * Tickets buiten het eigen scherm: de regel "Ticket maken" in het menu van een mail en bij een probleem dat je doorgeeft. Het scherm zelf staat in
 * web/uitbreidingen/tickets.js en komt pas binnen als je het opent.
 */
function createTickets({ me }, delen) {
  const aan = () => !!me()?.onderdelen?.includes("tickets");
  return {
    aan,
    /** Leeg als het onderdeel uit staat. */
    actie: (act) => (aan() ? act("ticket", "hulp", "Ticket maken") : ""),
    /** Bovenaan een mail. */
    mailknop: () => (aan() ? `<button class="ghost" data-act="ticket" title="Ticket maken" aria-label="Ticket maken">${icoon("hulp")}</button>` : ""),
    /** De mail zelf hangt eraan (alleen jij kunt die openen); de tekst staat klaar in het formulier, en kun je nog aanpassen. */
    vanMail(m) {
      // Van iemand buiten je cloud: zit je achter het loket, dan staat hij alvast ingevuld als degene die het meldt.
      const eigen = (me()?.address ?? "").split("@")[1], vreemd = m.from_addr?.includes("@") && m.from_addr.split("@")[1].toLowerCase() !== eigen;
      return this.nieuw({ titel: m.subject || "", tekst: `${m.from_name || m.from_addr}:\n${(m.body_text || "").trim().slice(0, 15_000)}`, dingen: [{ soort: "mail", id: String(m.id), titel: m.subject || "" }], bron: "mail", ...(vreemd ? { buiten: { naam: m.from_name || m.from_addr, mail: m.from_addr } } : {}) });
    },
    /** { titel, tekst, dingen: [{ soort, id, titel }], bron, soort } */
    async nieuw(wat) { (await delen.uitbreidingen.laad("tickets")).nieuw(wat); },
  };
}
/** Hoe dit onderdeel in de app komt: zie index.js. */
export const onderdeel = { maak: createTickets };
