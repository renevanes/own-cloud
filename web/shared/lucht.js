import { contrast, oklch } from "./stijl.js";

/**
 * De lucht boven Vandaag (web/stukken/lucht.js): de kleuren van nu, en de boog die je dag is. De kleuren volgen hoe hoog de zon staat, dus in de winter is
 * het om vijf uur donker en in de zomer nog licht. Waar je bent weet de app niet en vraagt hij niet: de tijdzone van je toestel is genoeg voor een lucht.
 * Rekent alleen; de letters erop zijn altijd goed te lezen.
 */
const RAD = Math.PI / 180;

/** Hoe hoog de zon staat, in graden; onder nul is hij onder. `zone`: hoeveel minuten je klok in de winter voorloopt op Greenwich. */
export function zonnestand(ms, zone = 60) {
  const d = new Date(ms), dag = (ms - Date.UTC(d.getUTCFullYear(), 0, 0)) / 864e5, hel = -23.44 * Math.cos(RAD * (360 / 365.24) * (dag + 10)), breedte = 51 * RAD;
  const uur = (d.getUTCHours() + d.getUTCMinutes() / 60 + Math.min(14, Math.max(-12, zone / 60 - 0.6)) - 12) * 15 * RAD;
  return Math.asin(Math.sin(breedte) * Math.sin(hel * RAD) + Math.cos(breedte) * Math.cos(hel * RAD) * Math.cos(uur)) / RAD;
}
/** Hoeveel de klok hier in de winter voorloopt op Greenwich, in minuten. */
export const winterzone = (jaar = new Date().getFullYear()) => -Math.max(new Date(jaar, 0, 1).getTimezoneOffset(), new Date(jaar, 6, 1).getTimezoneOffset());

/** Zonnestand, dan boven, midden, onder en de zon zelf, als [helderheid, sterkte, tint]. De ochtend is roze, de avond oranje. */
const NACHT = [[0.21, 0.06, 272], [0.29, 0.085, 276], [0.39, 0.1, 284], [0.9, 0.045, 270]];
const LUCHT = {
  ochtend: [[-14, ...NACHT], [-5, [0.33, 0.09, 268], [0.5, 0.1, 296], [0.76, 0.115, 38], [0.9, 0.09, 70]], [3, [0.7, 0.095, 250], [0.85, 0.05, 268], [0.92, 0.065, 68], [0.86, 0.14, 72]], [14, [0.7, 0.125, 248], [0.84, 0.075, 240], [0.95, 0.03, 220], [0.9, 0.14, 88]]],
  avond: [[-14, ...NACHT], [-5, [0.31, 0.095, 276], [0.46, 0.125, 330], [0.74, 0.15, 46], [0.9, 0.11, 66]], [3, [0.62, 0.095, 256], [0.78, 0.06, 296], [0.86, 0.11, 58], [0.84, 0.16, 62]], [14, [0.7, 0.12, 250], [0.84, 0.07, 242], [0.95, 0.035, 80], [0.9, 0.15, 84]]],
};
/** Tussen twee kleuren door, langs de korte weg en niet over de regenboog: van zand naar blauw komt er dan geen groen tussen. */
const tussen = ([l1, c1, h1], [l2, c2, h2], t) => { const mix = (a, b) => a + (b - a) * t, x = mix(c1 * Math.cos(h1 * RAD), c2 * Math.cos(h2 * RAD)), y = mix(c1 * Math.sin(h1 * RAD), c2 * Math.sin(h2 * RAD)); return [mix(l1, l2), Math.hypot(x, y), (Math.atan2(y, x) / RAD + 360) % 360]; };

/** De kleur van een knop op de lucht: een waas van de letters. Hetzelfde deel als bij `--op-lucht` (opbouw.css). */
export const WAAS = 0.12;
const delen = (k) => [1, 3, 5].map((i) => parseInt(k.slice(i, i + 2), 16));
export const metWaas = (vlak, inkt) => { const i = delen(inkt); return `#${delen(vlak).map((v, n) => Math.round(v * (1 - WAAS) + i[n] * WAAS).toString(16).padStart(2, "0")).join("")}`; };

/** De kleuren van een moment en hoe `hoog` de zon staat: `boven`, `midden`, `onder`, `zon`, `inkt` (de letters) en `papier` (de letters op een knop in de kleur van de inkt). `donker`: het scherm staat op donker. */
export function luchtkleuren(ms, { zone = 60, donker = false } = {}) {
  const hoog = zonnestand(ms, zone), rij = LUCHT[zonnestand(ms + 6e5, zone) >= hoog ? "ochtend" : "avond"], n = rij.findIndex(([h]) => h > hoog);
  const [a, b] = n < 0 ? [rij.at(-1), rij.at(-1)] : n === 0 ? [rij[0], rij[0]] : [rij[n - 1], rij[n]], t = a === b ? 0 : (hoog - a[0]) / (b[0] - a[0]);
  const [boven, midden, onder, zon] = [1, 2, 3, 4].map((i) => { const [l, c, h] = tussen(a[i], b[i], t); return donker && i < 4 ? [0.13 + l * (i === 3 ? 0.42 : 0.3), c * 0.8, h] : [l, c, h]; });
  // Donkere of witte letters: wat op de lucht zelf het beste te lezen is, en zo nodig wordt de lucht iets lichter of donkerder. De tint blijft, anders wordt een avondrood bruin.
  const inkt = [boven, midden].reduce((s, k) => s + Math.log(contrast(oklch(...k), "#0d1626") / contrast(oklch(...k), "#ffffff")), 0) > 0 ? "#0d1626" : "#ffffff", stap = inkt === "#ffffff" ? -0.01 : 0.01;
  // Boven en midden dragen ook knoppen met een waas van de inkt (`--op-lucht`), en daarop leest hetzelfde cijfer net wat slechter. In de schemer scheelt dat het meest.
  const goed = ([l, c, h], eis, waas = false) => { while (l > 0 && l < 1 && (contrast(oklch(l, c, h), inkt) < eis || waas && contrast(metWaas(oklch(l, c, h), inkt), inkt) < 4.6)) l += stap; return oklch(l, c, h); };
  return { hoog, boven: goed(boven, 5, true), midden: goed(midden, 5.6, true), onder: goed(onder, inkt === "#ffffff" ? 4.6 : 5), zon: oklch(...zon), inkt, papier: inkt === "#ffffff" ? "#0d1626" : "#ffffff" };
}

/** Staat het scherm op donker? */
export const isDonker = () => { const { colorScheme } = getComputedStyle(document.documentElement), { thema } = document.documentElement.dataset; return colorScheme.includes("dark") && !colorScheme.includes("light") || thema === "donker" || thema !== "licht" && matchMedia("(prefers-color-scheme: dark)").matches; };
/** Zet de lucht van dit moment als `--lucht-…` op een element, en geeft de kleuren terug. */
export function zetLucht(el, nu) {
  const kleuren = luchtkleuren(nu, { zone: winterzone(), donker: isDonker() }), { hoog: _, ...k } = kleuren, wit = k.inkt === "#ffffff"; for (const [naam, kleur] of Object.entries(k)) el.style.setProperty(`--lucht-${naam}`, kleur);
  el.style.setProperty("--lucht-gloed", wit ? "50%" : "72%"); el.style.setProperty("--lucht-val", wit ? ".19" : ".6"); return kleuren; // onder witte letters dooft de gloed snel, anders zijn ze niet te lezen
}

/** De boog over de volle breedte: waar een uur erop ligt, en een stukje van uur tot uur. `hoog` is hoe ver hij boven zijn uiteinden uitkomt. */
export function boog({ breed, hoog, top, van, tot }) {
  const r = (breed * breed) / (8 * hoog) + hoog / 2, x0 = breed / 2, y0 = top + r, half = Math.asin(breed / 2 / r), uur = (u) => ((Math.min(tot, Math.max(van, u)) - van) / (tot - van)) * 2 * half - half, rond = (n) => Math.round(n * 10) / 10;
  const plek = (u, erin = 0) => [rond(x0 + (r - erin) * Math.sin(uur(u))), rond(y0 - (r - erin) * Math.cos(uur(u)))];
  return { midden: [rond(x0), rond(y0)], plek, stuk: (a, b) => `M${plek(a).join(" ")}A${rond(r)} ${rond(r)} 0 0 1 ${plek(b).join(" ")}`, /** Hoeveel graden de zon draait van het begin tot dit uur. */ graden: (u) => rond((uur(u) + half) / RAD), perUur: (2 * half * r) / (tot - van) };
}
