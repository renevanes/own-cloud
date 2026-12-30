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
    /** { titel, tekst, dingen: [{ soort, id, titel }], bron, soort } */
    async nieuw(wat) { (await delen.uitbreidingen.laad("tickets")).nieuw(wat); },
  };
}
/** Hoe dit onderdeel in de app komt: zie index.js. */
export const onderdeel = { maak: createTickets };
