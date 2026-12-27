/** Een regel bij Meldingen over iemand in een andere cloud. */
import { meld } from "../meldingen/index.js";
import { vertaalBericht } from "../taal/berichten.js";
import { taalVoor } from "../taal/gebruiker.js";
import { getUser } from "../users.js";
import type { Mens, Soort } from "./schaduw.js";

const vanWie = (m: Mens) => getUser(m.schaduw)?.name ?? m.naam;
export const laatWeten = (m: Mens, zin: (naam: string) => string, tekst = "") => meld(m.user_id, "delen.clouds", { vertaald: true, titel: vertaalBericht(taalVoor(m.user_id), zin(vanWie(m)), { los: true }), tekst });
export const nieuwGedeeld = (m: Mens, soort: Soort, naam: string) => laatWeten(m, (wie) => (soort === "calendar" ? `${wie} deelt een agenda met je` : soort === "file" ? `${wie} deelt een map of bestand met je` : soort === "album" ? `${wie} deelt een album met je` : `${wie} deelt een takenlijst met je`), naam);
export const nietMeerGedeeld = (m: Mens, naam: string) => laatWeten(m, (wie) => `${wie} deelt dit niet meer met je`, naam);
