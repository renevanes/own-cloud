/**
 * Eén antwoord vraagt soms honderden keren hetzelfde aan de database, zoals dezelfde instelling voor elk onderdeel. Binnen `inEenKeer`
 * wordt zoiets één keer gelezen:
 *
 *   inEenKeer(() => onderdelen.filter((o) => onderdeelAan(o.id, me)))
 *
 * Het onthouden stopt zodra `lees` terugkomt, dus er blijft nooit iets ouds hangen: ook niet na een `await`, en ook niet als een andere
 * server of een ander proces intussen iets wijzigt. Alleen voor lezen. Een instelling die je er toch in zet, wordt opnieuw gelezen.
 */
let nu: Map<string, unknown> | null = null;

export function inEenKeer<T>(lees: () => T): T {
  if (nu) return lees();
  nu = new Map();
  try { return lees(); } finally { nu = null; }
}
/** Binnen inEenKeer: de eerste keer lezen, daarna hetzelfde antwoord. Daarbuiten: gewoon lezen. Wijzig het antwoord niet. */
export function eenmaal<T>(sleutel: string, lees: () => T): T {
  if (!nu) return lees();
  if (nu.has(sleutel)) return nu.get(sleutel) as T;
  const uit = lees(); nu?.set(sleutel, uit); return uit;
}
export const vergeet = (sleutel: string) => { nu?.delete(sleutel); };
