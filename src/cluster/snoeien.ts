/**
 * Tot waar oude wijzigingen weg mogen uit de lijst op de server. Ze blijven staan tot elke opslag en elke server ze heeft, maar niet
 * eindeloos: ligt er een lang stil, dan zou de lijst de schijf vullen van een cloud die verder gewoon werkt. Wie te ver achterloopt, krijgt als hij
 * terug is een volledige back-up in plaats van losse wijzigingen (service/opslag.ts en raft.ts).
 */
export const VASTHOUDEN = 100_000;

/** `bij`: tot welke wijziging elk is. `laatste`: de nieuwste. Zonder opslag of servers mag alles weg. */
export const totWaar = (bij: number[], laatste: number, vasthouden = VASTHOUDEN) => Math.min(...bij.map((x) => Math.max(x, laatste - vasthouden)));
