// taal: niet vertalen (alleen rekenen en tekenen)
/** Wat alle tekeningen van de stijlen delen (bouwstenen.js en bouwstenen-zakelijk.js): lijnen, cirkels, bogen en een rij staven als SVG. */
export const r = (n) => Math.round(n * 10) / 10;
export const svg = (b, h, in_, klas) => `<svg class="bs ${klas}" viewBox="0 0 ${r(b)} ${r(h)}" aria-hidden="true" focusable="false">${in_}</svg>`;
export const lijn = (d, klas) => `<path class="${klas}" d="${d}"/>`;
export const punt = (cx, cy, straal, graden) => { const a = ((graden - 90) * Math.PI) / 180; return [r(cx + straal * Math.cos(a)), r(cy + straal * Math.sin(a))]; };
/** Een stuk van een cirkel, met de klok mee; 0 is bovenaan. */
export const boog = (cx, cy, straal, van, tot, klas) => { const t = Math.min(tot, van + 359.9), [a, b] = punt(cx, cy, straal, van), [c, d] = punt(cx, cy, straal, t); return lijn(`M${a} ${b}A${straal} ${straal} 0 ${t - van > 180 ? 1 : 0} 1 ${c} ${d}`, klas); };
/** Streepjes in een kring: `aantal` stuks van `binnen` naar `buiten`, alleen waar `om(i)` klopt. */
export const kring = (cx, cy, binnen, buiten, aantal, klas, om = () => true, van = 0, over = 360) => { let d = ""; for (let i = 0; i < aantal; i++) if (om(i)) d += `M${punt(cx, cy, binnen, van + (i / aantal) * over)}L${punt(cx, cy, buiten, van + (i / aantal) * over)}`; return lijn(d, klas); };

/** De uren die in beeld komen: van 8 tot 18, en verder als er dan ook iets is. `items`: [{ a, b }] in uren; `nu` ook. */
export function uren(items, nu) { const van = Math.min(8, Math.floor(nu), ...items.map((x) => Math.floor(x.a))), tot = Math.max(18, Math.ceil(nu), ...items.map((x) => Math.ceil(x.b + 0.75))); return [Math.max(0, van), Math.min(24, tot)]; }
export const om = (van, tot) => { const stap = tot - van > 14 ? 4 : 2, uit = []; for (let u = Math.ceil(van / stap) * stap; u <= tot; u += stap) uit.push(u); return uit; };

export const hoogste = (reeks) => Math.max(1, ...reeks);
/** Een rij staven. `reeks`: getallen; `nu`: welke er uitspringt. Een lege staaf is een streepje. */
export const rij = ({ reeks, nu, namen }, B, H, kier, klas) => {
  const w = (B + kier) / reeks.length - kier, voet = namen ? 20 : 0, m = hoogste(reeks), y = (n) => 3 + (n / m) * (H - voet - 3);
  return svg(B, H, reeks.map((n, i) => `<rect class="${i === nu ? "bs-eerst" : n ? "bs-later" : "bs-leeg"}" x="${r(i * (w + kier))}" y="${r(H - voet - (n ? y(n) : 3))}" width="${r(w)}" height="${r(n ? y(n) : 3)}"/>${namen ? `<text class="${i === nu ? "bs-naam" : ""}" x="${r(i * (w + kier) + w / 2)}" y="${H - 4}" text-anchor="middle">${namen[i]}</text>` : ""}`).join(""), klas);
};
/** Losse dingen als blokjes naast elkaar, hooguit acht. `laat`: hoeveel er te laat zijn. */
export const blokjes = ({ aantal, laat }, B, H) => { const n = Math.min(8, Math.max(5, aantal)), w = (B + 4) / n - 4; return svg(B, H, Array.from({ length: n }, (_, i) => `<rect class="${i < laat ? "bs-eerst" : i < aantal ? "bs-later" : "bs-leeg"}" x="${r(i * (w + 4))}" y="${H - 9}" width="${r(w)}" height="8"/>`).join(""), "blokjes"); };
export const klein = (c, B, H) => (c.reeks ? rij(c, B, H, B / c.reeks.length > 14 ? 4 : 3, "rijtje") : blokjes(c, B, H));
