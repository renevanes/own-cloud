// taal: niet vertalen (hier staan alleen tekeningen; de woorden komen van features/bouwstenen.js)
/**
 * De tekeningen van de stijlen: je dag, je cijfers, je post en de plekken van je cloud. Alleen rekenen en tekst: gegevens erin, SVG eruit. Een stijl
 * (stijlen/LEESMIJ.md) kiest per bouwsteen een vorm uit deze lijst en geeft hem kleur met zijn opmaak; hier staan dus alleen klassen, geen kleuren.
 * Een vorm erbij: een functie hier, zijn naam in VORMEN (src/stijlen/pakket.ts) en een standaard in bouwstenen.css. Wanneer welke tekening op het
 * scherm komt regelt web/features/bouwstenen.js. Een tekening zegt nooit iets wat er niet ook in tekst staat; hij is er voor wie kijkt.
 */
const r = (n) => Math.round(n * 10) / 10;
const svg = (b, h, in_, klas) => `<svg class="bs ${klas}" viewBox="0 0 ${r(b)} ${r(h)}" aria-hidden="true" focusable="false">${in_}</svg>`;
const lijn = (d, klas) => `<path class="${klas}" d="${d}"/>`;
const punt = (cx, cy, straal, graden) => { const a = ((graden - 90) * Math.PI) / 180; return [r(cx + straal * Math.cos(a)), r(cy + straal * Math.sin(a))]; };
/** Een stuk van een cirkel, met de klok mee; 0 is bovenaan. */
const boog = (cx, cy, straal, van, tot, klas) => { const t = Math.min(tot, van + 359.9), [a, b] = punt(cx, cy, straal, van), [c, d] = punt(cx, cy, straal, t); return lijn(`M${a} ${b}A${straal} ${straal} 0 ${t - van > 180 ? 1 : 0} 1 ${c} ${d}`, klas); };
/** Streepjes in een kring: `aantal` stuks van `binnen` naar `buiten`, alleen waar `om(i)` klopt. */
const kring = (cx, cy, binnen, buiten, aantal, klas, om = () => true, van = 0, over = 360) => { let d = ""; for (let i = 0; i < aantal; i++) if (om(i)) d += `M${punt(cx, cy, binnen, van + (i / aantal) * over)}L${punt(cx, cy, buiten, van + (i / aantal) * over)}`; return lijn(d, klas); };

// ───────── Je dag ─────────

/** De uren die in beeld komen: van 8 tot 18, en verder als er dan ook iets is. `items`: [{ a, b }] in uren; `nu` ook. */
export function uren(items, nu) { const van = Math.min(8, Math.floor(nu), ...items.map((x) => Math.floor(x.a))), tot = Math.max(18, Math.ceil(nu), ...items.map((x) => Math.ceil(x.b + 0.75))); return [Math.max(0, van), Math.min(24, tot)]; }
const om = (van, tot) => { const stap = tot - van > 14 ? 4 : 2, uit = []; for (let u = Math.ceil(van / stap) * stap; u <= tot; u += stap) uit.push(u); return uit; };

/** Je dag als bergrug: elke afspraak een top, hoe langer hoe hoger. Wat geweest is wordt stil, je volgende krijgt de kleur. */
function rug({ items, nu, breed: B }) {
  const H = 146, G = 116, [van, tot] = uren(items, nu), X = (u) => 18 + ((u - van) / (tot - van)) * (B - 36), top = ({ a, b }) => 30 + Math.min(b - a, 2.5) * 34, smal = ({ a, b }) => 0.3 + (b - a) * 0.42;
  const ruw = (u) => items.reduce((s, x) => s + top(x) * Math.exp(-(((u - (x.a + x.b) / 2) / smal(x)) ** 2)), 6 + 3.5 * Math.sin(u * 1.7) + 2.5 * Math.sin(u * 3.1));
  let hoogste = 0; for (let u = van; u <= tot; u += 0.1) hoogste = Math.max(hoogste, ruw(u));
  const maat = Math.min(1, 94 / hoogste), Y = (u) => G - ruw(u) * maat;
  const pad = (a, b) => { let d = ""; for (let i = 0, n = Math.max(1, Math.ceil((b - a) / 0.1)); i <= n; i++) { const u = a + ((b - a) * i) / n; d += `${i ? "L" : ""}${r(X(u))} ${r(Y(u))}`; } return d; };
  const eerst = items.find((x) => x.eerst), nuIn = Math.min(tot, Math.max(van, nu)), vlak = `M0 ${G}V${r(Y(van))}L${pad(van, tot)}L${B} ${r(Y(tot))}V${G}z`;
  const vak = eerst && [Math.max(van, eerst.a - 0.75 - (eerst.b - eerst.a) * 0.1), Math.min(tot, eerst.b + 0.55 + (eerst.b - eerst.a) * 0.1)];
  const namen = items.filter((x) => !x.eerst && x.b > nu).map((x) => (x.a + x.b) / 2).filter((u, i, alle) => (!i || X(u) - X(alle[i - 1]) > 44) && (!eerst || Math.abs(X(u) - X((eerst.a + eerst.b) / 2)) > 40));
  const bij = (u) => items.find((x) => (x.a + x.b) / 2 === u);
  return svg(B, H, `<defs><linearGradient id="bsRug" x1="0" y1="0" x2="0" y2="1"><stop class="bs-stop1" offset="0"/><stop class="bs-stop2" offset="1"/></linearGradient><linearGradient id="bsTop" x1="0" y1="0" x2="0" y2="1"><stop class="bs-stop3" offset="0"/><stop class="bs-stop4" offset="1"/></linearGradient></defs>
    ${lijn(vlak, "bs-dek")}<path d="${vlak}" fill="url(#bsRug)"/>${vak ? `<path d="M${r(X(vak[0]))} ${G}L${pad(...vak)}V${G}z" fill="url(#bsTop)"/>` : ""}
    ${lijn(`M0 ${r(Y(van))}L${pad(van, nuIn)}`, "bs-geweest")}${lijn(`M${pad(nuIn, tot)}L${B} ${r(Y(tot))}`, "bs-komt")}${lijn(`M0 ${G}H${B}`, "bs-as")}
    ${om(van, tot).map((u) => `${lijn(`M${r(X(u))} ${G}v5`, "bs-as")}<text x="${r(X(u))}" y="${H - 10}" text-anchor="${u === van ? "start" : u === tot ? "end" : "middle"}" ${u === van ? 'dx="-4"' : u === tot ? 'dx="4"' : ""}>${u}</text>`).join("")}
    ${namen.map((u) => `<text class="bs-naam" x="${r(X(u))}" y="${r(Math.max(12, Y(u) - 9))}" text-anchor="middle">${bij(u).tijd}</text>`).join("")}
    ${nu >= van && nu <= tot ? `<circle class="bs-nu" cx="${r(X(nu))}" cy="${r(Y(nu))}" r="7"/><circle class="bs-nu-in" cx="${r(X(nu))}" cy="${r(Y(nu))}" r="3"/>` : ""}`, "dag-rug");
}

/** Je dag als blokken op een lijn. */
function balken({ items, nu, breed: B }) {
  const H = 88, [van, tot] = uren(items, nu), X = (u) => 18 + ((u - van) / (tot - van)) * (B - 36);
  return svg(B, H, `${om(van, tot).map((u) => `${lijn(`M${r(X(u))} 6v58`, "bs-as")}<text x="${r(X(u))}" y="${H - 5}" text-anchor="${u === van ? "start" : u === tot ? "end" : "middle"}">${u}</text>`).join("")}
    ${items.map((x) => `<rect class="${x.eerst ? "bs-eerst" : x.b <= nu ? "bs-geweest" : "bs-later"}" x="${r(X(x.a))}" y="14" width="${r(Math.max(5, X(x.b) - X(x.a)))}" height="42"/>`).join("")}
    ${nu >= van && nu <= tot ? `${lijn(`M${r(X(nu))} 6v58`, "bs-nu")}<circle class="bs-nu" cx="${r(X(nu))}" cy="6" r="5"/>` : ""}`, "dag-balken");
}

/** Fijn graveerwerk: in elkaar draaiende cirkels. */
const gravure = (c, d, straal, n) => `<g class="bs-gravure">${Array.from({ length: n }, (_, i) => { const [x, y] = punt(c, d, straal / 2, (i / n) * 360); return `<circle cx="${x}" cy="${y}" r="${straal / 2}"/>`; }).join("")}</g>`;
const plaat = (c, d, straal) => `<circle class="bs-rand" cx="${c}" cy="${d}" r="${straal}"/><circle class="bs-plaat" cx="${c}" cy="${d}" r="${r(straal * 0.965)}"/>`;
/** Je dag op een klok van 24 uur: middernacht onderaan, de middag bovenaan. In het midden is plaats voor tekst. */
function wijzerplaat({ items, nu }) {
  const c = 195, u = (h) => (h / 24) * 360 + 180, kort = (x) => Math.max(4, u(x.b) - u(x.a) - 6), wijs = u(nu);
  return svg(390, 390, `${plaat(c, c, 190)}${gravure(c, c, 122, 48)}${kring(c, c, 172, 177, 144, "bs-fijn", (i) => i % 6)}${kring(c, c, 167, 177, 24, "bs-streep")}
    ${[0, 3, 6, 9, 12, 15, 18, 21].map((h) => { const [x, y] = punt(c, c, 153, u(h)); return `<text x="${x}" y="${y + 6}" text-anchor="middle">${h || 24}</text>`; }).join("")}
    <circle class="bs-baan" cx="${c}" cy="${c}" r="130"/>${items.map((x) => boog(c, c, 130, u(x.a) + 3, u(x.a) + 3 + kort(x), `bs-boog ${x.eerst ? "bs-eerst" : x.b <= nu ? "bs-geweest" : "bs-later"}`)).join("")}
    <circle class="bs-hart" cx="${c}" cy="${c}" r="92"/>${lijn(`M${punt(c, c, 94, wijs)}L${punt(c, c, 152, wijs)}`, "bs-nu")}<circle class="bs-nu" cx="${punt(c, c, 160, wijs)[0]}" cy="${punt(c, c, 160, wijs)[1]}" r="5.5"/>`, "dag-wijzerplaat");
}
export const DAG = { rug, balken, wijzerplaat };

// ───────── Je cijfers ─────────

const hoogste = (reeks) => Math.max(1, ...reeks);
/** Een rij staven. `reeks`: getallen; `nu`: welke er uitspringt. Een lege staaf is een streepje. */
const rij = ({ reeks, nu, namen }, B, H, kier, klas) => {
  const w = (B + kier) / reeks.length - kier, voet = namen ? 20 : 0, m = hoogste(reeks), y = (n) => 3 + (n / m) * (H - voet - 3);
  return svg(B, H, reeks.map((n, i) => `<rect class="${i === nu ? "bs-eerst" : n ? "bs-later" : "bs-leeg"}" x="${r(i * (w + kier))}" y="${r(H - voet - (n ? y(n) : 3))}" width="${r(w)}" height="${r(n ? y(n) : 3)}"/>${namen ? `<text class="${i === nu ? "bs-naam" : ""}" x="${r(i * (w + kier) + w / 2)}" y="${H - 4}" text-anchor="middle">${namen[i]}</text>` : ""}`).join(""), klas);
};
/** Losse dingen als blokjes naast elkaar, hooguit acht. `laat`: hoeveel er te laat zijn. */
const blokjes = ({ aantal, laat }, B, H) => { const n = Math.min(8, Math.max(5, aantal)), w = (B + 4) / n - 4; return svg(B, H, Array.from({ length: n }, (_, i) => `<rect class="${i < laat ? "bs-eerst" : i < aantal ? "bs-later" : "bs-leeg"}" x="${r(i * (w + 4))}" y="${H - 9}" width="${r(w)}" height="8"/>`).join(""), "blokjes"); };
const klein = (c, B, H) => (c.reeks ? rij(c, B, H, B / c.reeks.length > 14 ? 4 : 3, "rijtje") : blokjes(c, B, H));
/** Een rond metertje. De tekst in het midden is het getal zelf. */
function klokje(c) {
  const n = String(c.getal), m = 50, stukken = (aantal, vol, laat) => { const s = Math.min(10, Math.max(4, aantal)), w = 360 / s; return Array.from({ length: s }, (_, i) => boog(m, m, 36, i * w + 7, (i + 1) * w - 7, `bs-ring ${i < laat ? "bs-eerst" : i < vol ? "bs-later" : "bs-leeg"}`)).join(""); };
  const stralen = () => { const g = hoogste(c.reeks); return c.reeks.map((x, i) => { const a = (i / c.reeks.length) * 360; return lijn(`M${punt(m, m, 27, a)}L${punt(m, m, x ? 31 + (x / g) * 10 : 30, a)}`, `bs-straal ${i === c.nu ? "bs-eerst" : x ? "bs-later" : "bs-leeg"}`); }).join(""); };
  return svg(100, 100, `${plaat(m, m, 48)}${c.reeks ? stralen() : stukken(c.aantal, c.aantal, c.laat)}<text x="50" y="${n.length > 2 ? 58 : 61}" text-anchor="middle" font-size="${n.length > 2 ? 22 : 30}">${n}</text>`, "klokje");
}
export const CIJFERS = { staafjes: (c) => klein({ ...c, namen: null }, 96, 28), getallen: (c) => (c.namen ? rij(c, 168, 80, 7, "rijtje groot") : ""), klokjes: klokje };

// ───────── Je post ─────────

/** Wanneer er vandaag iets binnenkwam: `reeks` is 24 getallen, één per uur. */
const post = {
  staafjes: ({ reeks, uur }) => { const van = Math.max(0, Math.min(uur - 8, 15)), stuk = reeks.slice(van, van + 9), b = 150; return rij({ reeks: stuk, nu: stuk.indexOf(Math.max(...stuk)), namen: stuk.map((_, i) => (i % 4 ? "" : van + i)) }, b, 62, 6, "post-staafjes"); },
  balken: ({ reeks, breed: B }) => rij({ reeks, nu: -1, namen: reeks.map((_, i) => (i % 6 ? "" : i)) }, B - 36, 66, 4, "post-balken"),
  wijzerplaat({ reeks, uur }) {
    const c = 195, d = 200, m = hoogste(reeks), g = (h) => -90 + (h / 24) * 180;
    return svg(390, 200, `${plaat(c, d, 188)}${gravure(c, d, 118, 48)}${kring(c, d, 170, 176, 96, "bs-fijn", () => true, -90, 180)}${[3, 6, 9, 12, 15, 18, 21].map((h) => { const [x, y] = punt(c, d, 154, g(h)); return `<text x="${x}" y="${y + 6}" text-anchor="middle">${h}</text>`; }).join("")}
      ${reeks.map((n, h) => (n ? lijn(`M${punt(c, d, 96, g(h + 0.5))}L${punt(c, d, 104 + (n / m) * 34, g(h + 0.5))}`, `bs-straal ${h === uur ? "bs-eerst" : "bs-later"}`) : "")).join("")}<circle class="bs-hart" cx="${c}" cy="${d}" r="82"/>`, "post-wijzerplaat");
  },
};
export const POST = post;
