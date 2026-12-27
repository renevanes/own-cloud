/**
 * Wat we bij Google vragen om je agenda's, contacten en taken bij te houden. Alleen lezen, en steeds het kleinste recht dat werkt: dat eist
 * Google. De knop van de aanbieder (src/broker/google.ts) vraagt precies dit, en dus nooit om Drive of Gmail: dat zijn bij Google zware rechten
 * met elk jaar een betaald onderzoek (keuze van Rene, 27-12-2026).
 */
const AUTH = "https://www.googleapis.com/auth/";
export const RECHTEN = {
  agenda: [`${AUTH}calendar.calendarlist.readonly`, `${AUTH}calendar.events.readonly`],
  contacten: [`${AUTH}contacts.readonly`],
  taken: [`${AUTH}tasks.readonly`],
};
/** Tot 27-12-2026 vroegen we dit ene, bredere recht voor de agenda. Wie toen inlogde, houdt dat. */
export const AGENDA_OUD = `${AUTH}calendar.readonly`;
export const GOOGLE_VRAAGT = ["openid", "email", ...Object.values(RECHTEN).flat()].join(" ");
