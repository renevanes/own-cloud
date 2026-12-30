/** De rollen die klaarstaan. Je kunt ze niet wijzigen, wel overnemen als begin van een eigen rol. Dit is alleen gegevens. */

/** Per punt: mag het (true) of niet (false)? Wat er niet in staat, blijft zoals het voor iedereen is. */
export type Keuzes = Record<string, boolean>;
export interface Rol { id: string; naam: string; uitleg: string; keuzes: Keuzes; /** Door de eigenaar gemaakt. */ eigen?: boolean }

const alleen = (...apps: string[]): Keuzes => ({ "apps-overig": false, ...Object.fromEntries(apps.map((a) => [a, true])) });
const niet = (...punten: string[]): Keuzes => Object.fromEntries(punten.map((p) => [p, false]));

/** De eerste is wie geen rol heeft. */
export const KLAAR: Rol[] = [
  { id: "lid", naam: "Lid", uitleg: "Doet gewoon mee. Wat voor iedereen geldt, geldt ook hier.", keuzes: {} },
  { id: "mail-agenda", naam: "Alleen mail en agenda", uitleg: "Mail, Agenda en Contacten. De andere apps staan uit.", keuzes: alleen("app-mail", "app-agenda", "app-contacten") },
  { id: "werkvloer", naam: "Werkvloer", uitleg: "Rooster, Team, Onkosten, Chat, Agenda en Taken. De andere apps staan uit.", keuzes: alleen("app-agenda", "app-taken", "deel-rooster", "deel-team", "deel-onkosten", "deel-chat") },
  { id: "tijdelijk", naam: "Tijdelijke kracht", uitleg: "Alle apps, maar niets delen met of koppelen aan iets buiten je cloud.", keuzes: niet("delen-buiten", "delen-clouds", "delen-nextcloud", "gasten-uitnodigen", "machtigen", "meekijken", "koppelen", "eigen-programmas") },
  { id: "betaler", naam: "Betaler", uitleg: "Ziet alle kosten en stelt het budget in.", keuzes: { "recht-kosten": true } },
  { id: "controleur", naam: "Controleur", uitleg: "Ziet wie waarbij kan en het logboek, en kan niets wijzigen.", keuzes: { "recht-logboek": true } },
  { id: "administratie", naam: "Administratie", uitleg: "Ziet goedgekeurde onkosten en houdt bij wat er is uitbetaald.", keuzes: { "recht-onkosten": true } },
  { id: "techniek", naam: "Technisch beheerder", uitleg: "Regelt updates, back-ups, servers en kosten, en kan nooit bij mail, bestanden of sleutels.", keuzes: { "recht-techniek": true, "recht-kosten": true } },
];
