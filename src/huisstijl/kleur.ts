// taal: niet vertalen (alleen kleuren en css)
/**
 * Van één gekozen kleur een setje dat overal leesbaar is: in licht en in donker. De tint blijft gelijk; alleen de helderheid schuift
 * tot tekst in die kleur genoeg afsteekt (4,5 op 1, de norm van WCAG AA) tegen elke achtergrond waar hij op staat.
 */
type Rgb = [number, number, number];
export const KLEUR = /^#[0-9a-f]{6}$/;
const lees = (hex: string): Rgb => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)) as Rgb;
const schrijf = (c: Rgb) => `#${c.map((n) => Math.round(Math.min(255, Math.max(0, n))).toString(16).padStart(2, "0")).join("")}`;
const meng = (a: Rgb, b: Rgb, deel: number): Rgb => a.map((n, i) => n + (b[i] - n) * deel) as Rgb;
const licht = (hex: string) => { const [r, g, b] = lees(hex).map((n) => { const s = n / 255; return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
export const contrast = (a: string, b: string) => { const [x, y] = [licht(a), licht(b)].sort((m, n) => n - m); return (x + 0.05) / (y + 0.05); };

const WIT: Rgb = [255, 255, 255], ZWART: Rgb = [0, 0, 0];
/** De vlakken uit web/shared/tokens.css waar tekst in de accentkleur op staat. */
export const VLAKKEN = { licht: ["#ffffff", "#f3f5f4", "#edf0ef"], donker: ["#141b19", "#0c1110", "#1d2623"] } as const;
export interface Setje { accent: string; ink: string; zacht: string }

function setje(kleur: Rgb, donker: boolean): Setje {
  const naar = donker ? WIT : ZWART, vlakken = donker ? VLAKKEN.donker : VLAKKEN.licht, papier = lees(vlakken[0]);
  let uit!: Setje;
  for (let deel = 0; deel <= 1; deel += 0.02) {
    const c = meng(kleur, naar, deel), accent = schrijf(c), zacht = schrijf(meng(papier, c, donker ? 0.18 : 0.12));
    uit = { accent, zacht, ink: donker ? schrijf(meng(c, ZWART, 0.88)) : "#ffffff" };
    if ([...vlakken, zacht, uit.ink].every((v) => contrast(accent, v) >= 4.5)) break;
  }
  return uit;
}
export const setjes = (hex: string) => ({ licht: setje(lees(hex), false), donker: setje(lees(hex), true) });

const zet = (s: Setje) => `--accent:${s.accent};--accent-ink:${s.ink};--accent-soft:${s.zacht};`;
/** Dezelfde keuzes voor licht en donker als in tokens.css; dit bestand komt erna, dus het gaat voor. Een eigen thema (web/shared/stijl.js) gaat daar weer voor, en kan `--huis-kleur` overnemen. */
export function css(hex: string) {
  const s = setjes(hex), c = lees(s.licht.accent), vlak = `linear-gradient(150deg,${schrijf(meng(c, WIT, 0.1))},${s.licht.accent} 40%,${schrijf(meng(c, ZWART, 0.5))})`;
  return `:root{${zet(s.licht)}--huis-vlak:${vlak};--huis-kleur:${hex};}\n@media (prefers-color-scheme:dark){:root:not([data-thema=licht]){${zet(s.donker)}}}\n:root[data-thema=donker]{${zet(s.donker)}}\n`;
}
/** Wit of zwart, wat het best leesbaar is op deze kleur. */
export const opKleur = (hex: string) => (contrast(hex, "#ffffff") >= contrast(hex, "#000000") ? "#ffffff" : "#000000");

/** De meest voorkomende echte kleur in een logo (rgba-pixels), of null bij een zwart-wit logo. */
export function uitLogo(pixels: Buffer): string | null {
  const bakjes = new Map<number, [number, number, number, number]>();
  for (let i = 0; i + 3 < pixels.length; i += 4) {
    const [r, g, b, a] = pixels.subarray(i, i + 4), hoog = Math.max(r, g, b), laag = Math.min(r, g, b);
    if (a < 128 || hoog < 40 || (hoog - laag) / hoog < 0.3) continue;
    const k = ((r >> 5) << 6) | ((g >> 5) << 3) | (b >> 5), o = bakjes.get(k) ?? [0, 0, 0, 0];
    bakjes.set(k, [o[0] + r, o[1] + g, o[2] + b, o[3] + 1]);
  }
  const top = [...bakjes.values()].sort((x, y) => y[3] - x[3])[0];
  return top ? schrijf([top[0] / top[3], top[1] / top[3], top[2] / top[3]]) : null;
}
