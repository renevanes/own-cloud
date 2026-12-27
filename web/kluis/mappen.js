/**
 * Mappen in de kluis, en een map uit Bestanden op slot zetten. Een map is een gewoon item met soort "map"; wat erin zit heeft in zijn
 * kop `in: <id van de map>`. De server ziet dus niet dat er mappen zijn, en ook niet hoe ze heten.
 *
 * Op slot zetten: het toestel leest elk bestand, versleutelt het en zet het in de kluis. Pas als alles er staat gaat het origineel weg
 * (src/kluis/bron.ts). Breekt het af, dan staat het origineel er nog en gaat de volgende keer alleen verder wat nog miste: aan `bron`
 * in de kop is te zien welk bestand al binnen is.
 */
import { DEEL } from "./geheim.js";

const MAX_ITEMS = 5000, MAX_BESTAND = 250e6;

export const isMap = (i) => i?.soort === "map";

/** De map waar een item in zit, of null: bovenaan, ook als zijn map er niet (meer) is. */
export function mapVan(items, i) {
  const m = items.get(i.in); return isMap(m) && !m.weg === !i.weg ? m : null;
}
export function pad(items, id) {
  const uit = []; for (let m = items.get(id); isMap(m) && !uit.includes(m); m = mapVan(items, m)) uit.unshift(m);
  return uit;
}
/** Alles in een map, hoe diep ook, zonder de map zelf. `weg` = kijk in de prullenbak. */
export function inhoudVan(items, id, weg = false) {
  const uit = new Map(), kijk = (m) => { for (const i of items.values()) if (i.in === m && !!i.weg === weg && !uit.has(i.id) && i.id !== id) { uit.set(i.id, i); if (isMap(i)) kijk(i.id); } };
  kijk(id); return [...uit.values()];
}
/** Waar een item naartoe kan: elke map, behalve waar hij al in zit, en een map niet in zichzelf. */
export function doelen(items, i) {
  const zelf = new Set([i.id, ...(isMap(i) ? inhoudVan(items, i.id).map((x) => x.id) : [])]);
  return [...items.values()].filter((m) => isMap(m) && !m.weg && !zelf.has(m.id) && m.id !== mapVan(items, i)?.id)
    .map((m) => ({ id: m.id, naam: pad(items, m.id).map((x) => x.naam).join(" / ") })).sort((a, b) => a.naam.localeCompare(b.naam, "nl"));
}

/** Kan deze map op slot? Geeft een uitleg als het niet kan, anders "". */
export function bezwaar(bron, items) {
  if (bron.weigering) return bron.weigering;
  const groot = bron.items.filter((f) => !f.isMap && f.grootte > MAX_BESTAND);
  if (groot.length) return `Een bestand groter dan 250 MB past niet in de kluis: ${groot.slice(0, 3).map((f) => f.naam).join(", ")}`;
  if (items.size + bron.items.length + 1 > MAX_ITEMS) return "Deze map heeft te veel bestanden voor je kluis. Zet liever een map die erin zit op slot.";
  return "";
}

/** Een bestand uit Bestanden, in stukken opgehaald. `per` wordt voor elk stuk aangeroepen, met hoeveel procent er is. */
export async function leesBron(k, f, per) {
  const stukken = [], delen = Math.max(1, Math.ceil(f.grootte / DEEL));
  for (let n = 0; n < delen; n++) { per?.(Math.round((n / delen) * 100)); stukken.push(new Blob([await k.api("GET", `/api/kluis/bron/deel/${f.id}/${f.sha}/${n}`)])); }
  const blob = new Blob(stukken); if (blob.size !== f.grootte) throw new Error(`${f.naam} kwam niet helemaal over. Probeer het opnieuw.`);
  return blob;
}

/**
 * Een map uit Bestanden overnemen. `k` = { items(), schrijf(inhoud), zet(blob, naam, extra), api, stop() }. Geeft { aantal, map }.
 * Bestaat de map al van een vorige, afgebroken keer, dan gaat het daarin verder.
 */
export async function zetOpSlot(k, bron, { definitief = false, voortgang } = {}) {
  const al = new Map([...k.items().values()].filter((i) => !i.weg && i.bron).map((i) => [isMap(i) ? `map ${i.bron.id}` : `${i.bron.id} ${i.bron.sha}`, i]));
  const maakMap = async (id, naam, ouder) => al.get(`map ${id}`) ?? k.schrijf({ soort: "map", naam: naam.slice(0, 240), ...(ouder ? { in: ouder } : {}), bron: { id }, gewijzigd: Date.now() });
  const mappen = new Map([[bron.id, await maakMap(bron.id, bron.naam, null)]]);
  // Van boven naar beneden, zodat de map waar iets in komt er altijd al is.
  let nog = bron.items.filter((f) => f.isMap);
  while (nog.length) {
    const nu = nog.filter((f) => mappen.has(f.ouder)); if (!nu.length) break;
    for (const f of nu) { stop(k); mappen.set(f.id, await maakMap(f.id, f.naam, mappen.get(f.ouder).id)); }
    nog = nog.filter((f) => !mappen.has(f.id));
  }
  const bestanden = bron.items.filter((f) => !f.isMap), totaal = bestanden.reduce((s, f) => s + f.grootte, 0) || 1, klaar = []; let gedaan = 0;
  for (const f of bestanden) {
    stop(k);
    let i = al.get(`${f.id} ${f.sha}`);
    if (!i) {
      voortgang?.(f.naam, Math.floor((gedaan / totaal) * 100));
      const blob = await leesBron(k, f, () => stop(k));
      i = await k.zet(blob, f.naam, { in: mappen.get(f.ouder)?.id ?? mappen.get(bron.id).id, bron: { id: f.id, sha: f.sha }, gewijzigd: f.gewijzigd });
    }
    klaar.push({ id: f.id, sha: f.sha, item: i.id }); gedaan += f.grootte; voortgang?.(f.naam, Math.floor((gedaan / totaal) * 100));
  }
  stop(k);
  await k.api("POST", "/api/kluis/bron/klaar", { map: bron.id, bestanden: klaar, definitief });
  return { aantal: klaar.length, map: mappen.get(bron.id) };
}
const stop = (k) => { if (k.stop()) throw new Error("Gestopt. Je map staat nog gewoon in Bestanden."); };
