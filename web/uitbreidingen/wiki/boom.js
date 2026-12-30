import { haal, zet } from "/shared/lade.js";

/** De pagina's van een ruimte als boom: welke er in beeld zijn, wat erboven staat, en welke takken op dit toestel open staan. Rekent alleen. */
export function maakBoom(paginas) {
  const op = new Map(paginas.map((p) => [p.id, p])), kinderen = new Map();
  for (const p of paginas) { const b = op.has(p.boven) ? p.boven : null; if (!kinderen.has(b)) kinderen.set(b, []); kinderen.get(b).push(p); }
  const onder = (id) => kinderen.get(id) ?? [];
  /** Van boven naar beneden, zonder de pagina zelf. */
  const pad = (id) => { const uit = []; for (let p = op.get(op.get(id)?.boven); p && uit.length < 100; p = op.get(p.boven)) uit.unshift(p); return uit; };
  /** Alles wat je ziet als `open` deze takken zijn: { p, diep, heeft, open }. */
  function rijen(open) { const uit = []; (function loop(id, diep) { for (const p of onder(id)) { const heeft = onder(p.id).length > 0, is = heeft && open.has(p.id); uit.push({ p, diep, heeft, open: is }); if (is) loop(p.id, diep + 1); } })(null, 0); return uit; }
  /** Alle pagina's hieronder, en hoeveel het er zijn. */
  const alles = (id) => onder(id).flatMap((p) => [p.id, ...alles(p.id)]);
  /** Om uit te kiezen: elke pagina met zijn plek in de boom, zonder deze tak. */
  const lijst = (zonder) => { const uit = []; (function loop(id, diep) { for (const p of onder(id)) if (p.id !== zonder) { uit.push({ p, diep }); loop(p.id, diep + 1); } })(null, 0); return uit; };
  return { heeft: (id) => op.has(id), pagina: (id) => op.get(id), onder, pad, rijen, alles, lijst };
}

const NAAM = "wiki-takken";
/** Welke takken open staan. De laatste paar honderd zijn genoeg. */
export async function maakTakken() {
  const open = new Set(await haal(NAAM, [])), bewaar = () => void zet(NAAM, [...open].slice(-300));
  return { open, wissel(id, aan = !open.has(id)) { if (aan === open.has(id)) return; if (aan) open.add(id); else open.delete(id); bewaar(); } };
}
