/**
 * Waar je alles over een server, schijf, adres of opslag vindt (web/features/onderdelen.js). `wat` is het kenmerk van het onderdeel, het nummer van een
 * server in je cloud, of de naam van een opslag. Noemt jouw scherm zo'n ding, maak er dan deze link van.
 */
export const onderdeelLink = (wat) => `#instellingen/onderdelen/${encodeURIComponent(wat)}`;
/** Alles wat er bij deze aanbieder staat, als lijst. */
export const allesBij = (aanbieder) => onderdeelLink(["bij", aanbieder].join(":"));
