/** Rekenen voor het bewerken van een foto (fotobewerken.js), zonder scherm. */

/** Zoveel graden kan de schuif naar elke kant. */
export const SCHEEF = 20;
/**
 * Scheef rechtzetten: de grootste rechthoek met dezelfde verhouding die gedraaid in de foto past. Dat zijn ook vier hoeken om recht te
 * trekken, dus de server hoeft er niets nieuws voor te kunnen. `graden` met de klok mee, zoals je de foto ziet draaien.
 */
export function scheefHoeken(graden, breed, hoog) {
  const a = -graden * Math.PI / 180, c = Math.cos(a), s = Math.sin(a), k = Math.min(breed / (breed * c + hoog * Math.abs(s)), hoog / (breed * Math.abs(s) + hoog * c)) / 2;
  return [[-1, -1], [1, -1], [1, 1], [-1, 1]].flatMap(([x, y]) => [0.5 + k * (x * c - y * hoog / breed * s), 0.5 + k * (x * breed / hoog * s + y * c)].map((n) => Math.max(0, Math.min(1, n))));
}
/** Hoeveel graden deze vier hoeken gedraaid zijn, of null als iemand ze zelf aanwees. */
export function gradenVan(recht, breed, hoog) {
  if (!recht) return 0; const g = Math.round(-Math.atan2((recht[3] - recht[1]) * hoog, (recht[2] - recht[0]) * breed) * 360 / Math.PI) / 2 || 0;
  return Math.abs(g) <= SCHEEF && scheefHoeken(g, breed, hoog).every((n, i) => Math.abs(n - recht[i]) < 0.004) ? g : null;
}
/** Licht en contrast die bij deze foto passen: het donkerste bijna zwart en het lichtste bijna wit, zonder te overdrijven. */
export function vanzelf({ data }) {
  const telling = new Uint32Array(256); let n = 0; for (let i = 0; i < data.length; i += 4) { telling[Math.round(0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2])]++; n++; }
  const bij = (deel) => { let som = 0, i = 0; while (i < 255 && (som += telling[i]) < n * deel) i++; return i; }, laag = bij(0.01), hoog = Math.max(laag + 1, bij(0.99)), midden = bij(0.5);
  // uit = (in * b - 127,5) * c + 127,5, zoals de browser en de server het doen. Zoek b en c waarbij laag 6 wordt en hoog 249.
  let c = Math.min(1.25, Math.max(1, 243 / (hoog - laag))), b = 1; for (let i = 0; i < 8; i++) { b = (127.5 + (249 - 127.5) / c) / hoog; const m = (midden * b - 127.5) * c + 127.5; if (m > 150) b *= 0.96; c = Math.min(1.25, Math.max(1, 243 / ((hoog - laag) * b))); }
  const rond = (x, max) => Math.max(-max, Math.min(max, Math.round(x * 200 / 5) * 5)); return { licht: rond(b - 1, 60), contrast: rond(c - 1, 60), kleur: 10 };
}
