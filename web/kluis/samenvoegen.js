/**
 * Twee wijzigingen van hetzelfde item samenvoegen: per veld wint wat hier (`mijn`) echt anders is dan het was (`oud`), en de rest
 * komt van de andere plek (`ander`). Velden in velden (zoals `velden` van een stamgegeven) gaan net zo. Van een login (`versies`) blijft
 * ook bewaard wat het op de andere plek geworden was: een nieuw wachtwoord raakt zo nooit kwijt.
 */
const object = (x) => x && typeof x === "object" && !Array.isArray(x);
const gelijk = (a, b) => JSON.stringify(a) === JSON.stringify(b);
export function voegSamen(oud, mijn, ander) {
  const uit = {}; let botst = false;
  for (const k of new Set([...Object.keys(ander), ...Object.keys(mijn)])) {
    const o = oud?.[k], m = mijn[k], a = ander[k];
    if (k === "versies") continue;
    if (k !== "gewijzigd" && !gelijk(m, o) && !gelijk(a, o) && !gelijk(m, a)) botst = true;
    const v = object(m) && object(a) ? voegSamen(object(o) ? o : {}, m, a) : gelijk(m, o) ? a : m;
    if (v !== undefined) uit[k] = v;
  }
  const versies = eerder(mijn.versies, ander, botst); if (versies.length) uit.versies = versies;
  return uit;
}
function eerder(mijn = [], ander, botst) {
  const { versies = [], soort, bron, herkomst, gemaakt, wwSinds, map, favoriet, gewijzigd, ...velden } = ander, daar = botst && mijn.length ? [{ ...velden, van: gewijzigd, tot: Date.now(), door: "" }] : [];
  const alle = new Map([...daar, ...mijn, ...versies].map((v) => [JSON.stringify(v), v])); return [...alle.values()].sort((a, b) => (b.tot ?? 0) - (a.tot ?? 0)).slice(0, 50);
}
