/** Het rekenwerk van de kaart (fotokaart.js): plaatsen op het platte vlak, lijnen afknippen en foto's bij elkaar nemen. */
export const TEGEL = 256, MAX_ZOOM = 15;
const GRENS = 85.0511;
/** Van graden naar het vlak: x en y van 0 tot 1, zoals op elke webkaart (Mercator). */
export const naarX = (lon) => (lon + 180) / 360;
export const naarY = (lat) => { const s = Math.sin((Math.max(-GRENS, Math.min(GRENS, lat)) * Math.PI) / 180); return 0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI); };
export const naarLon = (x) => x * 360 - 180;
export const naarLat = (y) => (Math.atan(Math.sinh(Math.PI * (1 - 2 * y))) * 180) / Math.PI;

/** De rijen uit web/kaart uitpakken: per lijn de punten op het vlak en de rand eromheen. */
export function uitpakken(rijen, schaal) {
  return rijen.map((r) => {
    const p = new Float64Array(r.length); let lon = 0, lat = 0, x0 = 1, y0 = 1, x1 = 0, y1 = 0;
    for (let i = 0; i < r.length; i += 2) {
      lon += r[i]; lat += r[i + 1]; const x = p[i] = naarX(lon / schaal), y = p[i + 1] = naarY(lat / schaal);
      if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
    }
    return { p, x0, y0, x1, y1 };
  });
}
export const raakt = (v, b) => v.x1 >= b.x0 && v.x0 <= b.x1 && v.y1 >= b.y0 && v.y0 <= b.y1;
const binnen = (v, b) => v.x0 >= b.x0 && v.x1 <= b.x1 && v.y0 >= b.y0 && v.y1 <= b.y1;

/** Een vlak afknippen op het blok `b`, kant voor kant (Sutherland-Hodgman), zodat een heel werelddeel tekenen snel blijft. */
export function knipVlak(v, b) {
  if (binnen(v, b)) return v.p;
  let p = v.p;
  for (const [as, grens, richting] of [[0, b.x0, 1], [0, b.x1, -1], [1, b.y0, 1], [1, b.y1, -1]]) {
    const uit = [], n = p.length; if (!n) break;
    for (let i = 0; i < n; i += 2) {
      const j = i ? i - 2 : n - 2, a = (p[j + as] - grens) * richting, c = (p[i + as] - grens) * richting;
      if (a >= 0 !== c >= 0) { const t = a / (a - c); uit.push(p[j] + (p[i] - p[j]) * t, p[j + 1] + (p[i + 1] - p[j + 1]) * t); }
      if (c >= 0) uit.push(p[i], p[i + 1]);
    }
    p = uit;
  }
  return p;
}

/**
 * Foto's die op deze zoom bijna op elkaar liggen worden één groep. De vakken liggen vast op de kaart, dus schuiven verandert de groepen
 * niet; groepen die elkaar op het scherm zouden raken gaan samen. Geeft de grootste groep eerst.
 */
export function groepeer(fotos, zoom, afstand = 62) {
  const vak = afstand / (TEGEL * 2 ** zoom), vakken = new Map();
  for (const f of fotos) {
    const k = `${Math.floor(f.x / vak)},${Math.floor(f.y / vak)}`; let g = vakken.get(k);
    if (!g) vakken.set(k, (g = { fotos: [], sx: 0, sy: 0 }));
    g.fotos.push(f); g.sx += f.x; g.sy += f.y;
  }
  const uit = [], plek = new Map();
  for (const g of [...vakken.values()].sort((a, b) => b.fotos.length - a.fotos.length)) {
    const x = g.sx / g.fotos.length, y = g.sy / g.fotos.length, kx = Math.floor(x / vak), ky = Math.floor(y / vak); let bij = null;
    for (let i = -1; i <= 1 && !bij; i++) for (let j = -1; j <= 1 && !bij; j++) bij = plek.get(`${kx + i},${ky + j}`)?.find((o) => Math.hypot(o.x - x, o.y - y) < vak) ?? null;
    if (bij) { for (const f of g.fotos) bij.fotos.push(f); continue; }
    const nieuw = { x, y, fotos: g.fotos }, k = `${kx},${ky}`; uit.push(nieuw); plek.set(k, [...(plek.get(k) ?? []), nieuw]);
  }
  for (const g of uit) { g.fotos.sort((a, b) => b.taken_at - a.taken_at || b.id - a.id); g.x0 = g.y0 = 1; g.x1 = g.y1 = 0; for (const f of g.fotos) { g.x0 = Math.min(g.x0, f.x); g.x1 = Math.max(g.x1, f.x); g.y0 = Math.min(g.y0, f.y); g.y1 = Math.max(g.y1, f.y); } }
  return uit;
}

/** Waar de kaart moet staan zodat alles in `rand` in beeld is. */
export function passend(rand, breed, hoog, marge = 56, max = 11) {
  const w = Math.max(rand.x1 - rand.x0, 1e-9), h = Math.max(rand.y1 - rand.y0, 1e-9);
  const zoom = Math.min(max, Math.log2(Math.min(Math.max(40, breed - 2 * marge) / w, Math.max(40, hoog - 2 * marge) / h) / TEGEL));
  return { x: (rand.x0 + rand.x1) / 2, y: (rand.y0 + rand.y1) / 2, zoom };
}
