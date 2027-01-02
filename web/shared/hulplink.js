// taal: niet vertalen (hier staan alleen adressen)
/** Het adres van de uitleg op de openbare site (site/). Welke pagina bij welk scherm van de app hoort staat in hulpadres.js. */
export const SITE = "https://renevanes.github.io/own-cloud/";
/** Het bestand op de site, zonder de map van de taal. Leeg = het begin van de hulp. */
export const hulpBestand = (pagina) => `hulp${pagina ? `-${pagina}` : ""}.html`;
const taalMap = (taal) => (!taal || taal === "nl" ? "" : `${taal}/`);
/** Het hele adres, in de taal waarin de app nu staat. Er gaat niets mee over wie je bent of welke cloud je hebt. */
export const hulpLink = (pagina, taal = globalThis.document?.documentElement.lang) => `${SITE}${taalMap(taal)}${hulpBestand(pagina)}`;
/** De pagina over veiligheid: tot wanneer er updates komen, opgeloste lekken en waar je er een meldt. */
export const veiligheidLink = (taal = globalThis.document?.documentElement.lang) => `${SITE}${taalMap(taal)}veiligheid.html`;
