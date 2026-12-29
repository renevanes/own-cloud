/** Wat iemand zelf op Vandaag zette (features/indeling.js) en nog in geen ander stuk zit: de gewone blokken, in de eigen volgorde. vandaag.js vult ze. */
export const stuk = { scherm: ["vandaag"], dekt: [], blokken: true, maak: (el) => ({ teken() { el.hidden = ![...el.children].some((b) => !b.hidden); } }) };
