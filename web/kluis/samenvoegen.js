/**
 * Twee wijzigingen van hetzelfde item samenvoegen: per veld wint wat hier (`mijn`) echt anders is dan het was (`oud`), en de rest
 * komt van de andere plek (`ander`). Velden in velden (zoals `velden` van een stamgegeven) gaan net zo.
 */
const object = (x) => x && typeof x === "object" && !Array.isArray(x);
const gelijk = (a, b) => JSON.stringify(a) === JSON.stringify(b);
export function voegSamen(oud, mijn, ander) {
  const uit = {};
  for (const k of new Set([...Object.keys(ander), ...Object.keys(mijn)])) {
    const o = oud?.[k], m = mijn[k], a = ander[k];
    const v = object(m) && object(a) ? voegSamen(object(o) ? o : {}, m, a) : gelijk(m, o) ? a : m;
    if (v !== undefined) uit[k] = v;
  }
  return uit;
}
