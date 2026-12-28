// taal: niet vertalen (hier staan alleen tekeningen; de woorden komen van features/bouwstenen.js)
/**
 * Vijf families tekeningen voor een zakelijke stijl, elk voor je dag, je cijfers en je post (zie bouwstenen.js voor hoe dat werkt):
 *   koers      een grafiek zoals in een krant: hoe je dag volloopt, met de uren aan de rechterkant.
 *   halten     een lijn op een vervoerskaart: een afspraak is een stuk spoor hoger, met een halte waar hij begint.
 *   plan       een bouwtekening: elke afspraak is een kamer, met maatlijnen eronder. Bij de cijfers heet hij `maten`.
 *   guilloche  een lint van fijne lijnen zoals op een waardepapier, dat uitzet waar je iets hebt. Bij de cijfers heet hij `rozetten`.
 *   ramen      gebouwen in de avond: elke afspraak is een toren met licht aan.
 * Net als daar: alleen rekenen, en klassen in plaats van kleuren.
 */
import { blokjes, hoogste, lijn, om, punt, r, svg, uren } from "./tekenen.js";

const cirkel = (x, y, straal, klas) => `<circle class="${klas}" cx="${r(x)}" cy="${r(y)}" r="${straal}"/>`;
const vak = (x, y, b, h, klas) => `<rect class="${klas}" x="${r(x)}" y="${r(y)}" width="${r(Math.max(0, b))}" height="${r(Math.max(0, h))}"/>`;
const woord = (x, y, tekst, klas = "", hoe = "middle") => `<text class="${klas}" x="${r(x)}" y="${r(y)}" text-anchor="${hoe}">${tekst}</text>`;
const soort = (x, nu) => (x.eerst ? "bs-eerst" : x.b <= nu ? "bs-geweest" : "bs-later");
/** De uren onder een tekening; de eerste en de laatste staan binnen de rand. */
const urenRij = (van, tot, X, y) => om(van, tot).map((u) => woord(X(u), y, u, "", u === van ? "start" : u === tot ? "end" : "middle")).join("");
/** Welke tijden erbij kunnen zonder elkaar te raken: die van je volgende afspraak gaat voor. */
function metRuimte(items, X, ruimte) { const uit = []; for (const x of [...items].sort((a, b) => Number(!!b.eerst) - Number(!!a.eerst) || a.a - b.a)) if (uit.every((y) => Math.abs(X(y.a) - X(x.a)) >= ruimte)) uit.push(x); return uit; }
/** Afspraken die in elkaar overlopen, of dichter op elkaar staan dan `kier` uur, als één stuk. */
function stukken(items, kier = 0) { const uit = []; for (const { a, b } of [...items].sort((x, y) => x.a - y.a)) { const vorig = uit.at(-1); if (vorig && a <= vorig[1] + kier) vorig[1] = Math.max(vorig[1], b); else uit.push([a, b]); } return uit; }

// ───────── Koers ─────────

/** Een lijn door punten [x, y], met het vlak eronder tot aan `G`. */
const grafiek = (p, G) => lijn(`M${r(p[0][0])} ${G}L${p.map(([x, y]) => `${r(x)} ${r(y)}`).join("L")}V${G}z`, "bs-vlak");
const door = (p) => `M${p.map(([x, y]) => `${r(x)} ${r(y)}`).join("L")}`;
const raster = (B, max, Y, label) => [0, max / 2, max].map((v) => `${lijn(`M18 ${r(Y(v))}H${B - 18}`, v ? "bs-raster" : "bs-as")}${v ? woord(B - 18, Y(v) - 4, label(v), "", "end") : ""}`).join("");
function koers({ items, nu, breed: B }) {
  const H = 132, G = 106, T = 22, [van, tot] = uren(items, nu), X = (u) => 18 + ((u - van) / (tot - van)) * (B - 64), vol = (u) => items.reduce((s, x) => s + Math.min(Math.max(u, x.a), x.b) - x.a, 0);
  const max = Math.max(2, Math.ceil(vol(tot) / 2) * 2), Y = (v) => G - (v / max) * (G - T), knik = [...new Set([van, tot, nu, ...items.flatMap((x) => [x.a, x.b])])].filter((u) => u >= van && u <= tot).sort((a, b) => a - b), p = (us) => us.map((u) => [X(u), Y(vol(u))]);
  const eerst = items.find((x) => x.eerst), deel = (a, b) => p(knik.filter((u) => u >= a && u <= b)), hier = Math.min(tot, Math.max(van, nu));
  return svg(B, H, `${raster(B, max, Y, (v) => `${v}:00`)}${grafiek(p(knik), G)}${lijn(door(deel(van, hier)), "bs-geweest")}${lijn(door(deel(hier, tot)), "bs-komt")}${eerst ? lijn(door(deel(eerst.a, Math.min(tot, eerst.b))), "bs-sprong") : ""}
    ${items.map((x) => cirkel(X(x.a), Y(vol(x.a)), 3, `bs-stip ${soort(x, nu)}`)).join("")}${metRuimte(items, X, 40).map((x) => woord(X(x.a) - 2, Y(vol(x.a)) - 9, x.tijd, x.eerst ? "bs-naam" : "")).join("")}
    ${urenRij(van, tot, X, H - 7)}${lijn(`M${r(X(hier))} ${G}V${r(Y(vol(hier)))}`, "bs-nu-lijn")}${cirkel(X(hier), Y(vol(hier)), 5, "bs-nu")}`, "dag-koers");
}
/** Een klein lijntje zonder assen; wat nu telt krijgt een punt. */
function lijntjes(c) {
  if (!c.reeks) return blokjes(c, 96, 28);
  const B = 96, H = 28, m = hoogste(c.reeks), p = c.reeks.map((n, i) => [3 + (i / (c.reeks.length - 1)) * (B - 6), H - 3 - (n / m) * (H - 8)]), [x, y] = p[c.nu] ?? p[0];
  return svg(B, H, `${grafiek(p, H - 1)}${lijn(door(p), "bs-komt")}${cirkel(x, y, 3, "bs-stip bs-eerst")}`, "rijtje");
}
function koersPost({ reeks, uur, breed }) {
  const B = Math.max(200, breed), H = 74, G = 54, X = (u) => 18 + (u / 24) * (B - 52), som = []; let s = 0; for (const n of reeks) { som.push(s); s += n; } som.push(s);
  const max = Math.max(2, Math.ceil(s / 2) * 2), Y = (v) => G - (v / max) * (G - 16), tot = Math.min(24, uur + 1), p = som.slice(0, tot + 1).map((v, u) => [X(u), Y(v)]);
  return svg(B, H, `${raster(B, max, Y, (v) => v)}${grafiek(p, G)}${lijn(door(p), "bs-komt")}${cirkel(...p.at(-1), 4, "bs-nu")}${[0, 6, 12, 18].map((u) => woord(X(u), H - 5, u, "", u ? "middle" : "start")).join("")}`, "post-koers");
}

// ───────── Halten ─────────

function halten({ items, nu, breed: B }) {
  const H = 134, laag = 96, hoog = 64, d = laag - hoog, [van, tot] = uren(items, nu), X = (u) => 18 + ((u - van) / (tot - van)) * (B - 36), perUur = X(van + 1) - X(van);
  // Het spoor: vlak, en bij elke afspraak schuin omhoog en weer terug. Te kort op elkaar voor zo'n bocht: dan blijft het hoog.
  const p = []; for (const [a, b] of stukken(items, (2 * d) / perUur)) { const [x, y] = [Math.max(18, X(a)), Math.min(B - 18, X(b))]; if (x - d > 18) p.push([x - d, laag], [x, hoog]); else p.push([18, hoog]); if (y + d < B - 18) p.push([y, hoog], [y + d, laag]); else p.push([B - 18, hoog]); }
  if (!p.length || p[0][0] > 18) p.unshift([18, laag]); if (p.at(-1)[0] < B - 18) p.push([B - 18, laag]);
  const hoogteOp = (x) => { const i = Math.max(1, p.findIndex((q) => q[0] >= x)), [[x1, y1], [x2, y2]] = [p[i - 1], p[i]]; return x2 === x1 ? y2 : y1 + ((y2 - y1) * (x - x1)) / (x2 - x1); }, hier = X(Math.min(tot, Math.max(van, nu)));
  return svg(B, H, `<defs><clipPath id="bsTotNu"><rect x="0" y="0" width="${r(hier)}" height="${H}"/></clipPath></defs>${tot > 12 ? vak(X(Math.max(van, 12)), 8, X(Math.min(tot, 18)) - X(Math.max(van, 12)), 104, "bs-zone") : ""}
    ${lijn(door(p), "bs-spoor")}<g clip-path="url(#bsTotNu)">${lijn(door(p), "bs-spoor bs-geweest")}</g>${[p[0], p.at(-1)].map(([x, y]) => lijn(`M${r(x)} ${y - 9}v18`, "bs-eind")).join("")}
    ${items.map((x) => { const q = Math.max(18, X(x.a)); return cirkel(q, hoogteOp(q), x.eerst ? 9 : 6.5, `bs-halte ${soort(x, nu)}`); }).join("")}${metRuimte(items, X, 26).map((x) => { const q = Math.max(18, X(x.a)), y = hoogteOp(q) - (x.eerst ? 15 : 12); return `<text class="${x.eerst ? "bs-naam" : ""}" transform="translate(${r(q + 3)} ${r(y)}) rotate(-45)">${x.tijd}</text>`; }).join("")}
    ${cirkel(hier, hoogteOp(hier), 5, "bs-nu")}${urenRij(van, tot, X, H - 5)}`, "dag-halten");
}
/** Een rechte lijn met een halte per dag, uur of taak: hoe meer, hoe groter. Niets is een stipje op de lijn. */
function spoor({ punten, nu, namen }, B, H, klas) {
  const m = hoogste(punten), y = namen ? H - 34 : H / 2, X = (i) => 10 + (punten.length > 1 ? i / (punten.length - 1) : 0.5) * (B - 20), groot = Math.min(9, (B - 20) / punten.length / 2 + 1.5);
  return svg(B, H, `${lijn(`M${X(0)} ${y}H${r(X(punten.length - 1))}`, "bs-spoor")}${punten.map((n, i) => (n ? cirkel(X(i), y, r(Math.max(3.5, 3.5 + (n / m) * (groot - 3.5))), `bs-halte ${i === nu ? "bs-eerst" : "bs-later"}`) : cirkel(X(i), y, 1.4, "bs-tussen"))).join("")}
    ${(namen ?? []).map((n, i) => (n === "" ? "" : woord(X(i), H - 4, n, i === nu ? "bs-naam" : ""))).join("")}`, klas);
}
const taken = ({ aantal, laat }) => { const n = Math.min(8, Math.max(5, aantal)); return Array.from({ length: n }, (_, i) => (i < aantal ? 1 : 0)).map((v, i) => (i < laat ? 2 : v)); };
const haltenCijfer = (c) => (c.reeks ? spoor({ punten: c.reeks, nu: c.nu, namen: c.namen }, c.namen ? 168 : 110, c.namen ? 54 : 24, "rijtje") : spoor({ punten: taken(c).map((v) => (v ? 1 : 0)), nu: c.laat ? 0 : -1 }, 110, 24, "blokjes"));
const haltenPost = ({ reeks, uur, breed }) => spoor({ punten: reeks, nu: uur, namen: reeks.map((_, i) => (i % 6 ? "" : i)) }, Math.max(200, breed) - 36, 56, "post-halten");

// ───────── Plan ─────────

const arcering = (id, klas) => `<pattern id="${id}" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><path class="${klas}" d="M3 0V6"/></pattern>`;
/** Een maatlijn van `a` naar `b`, met bij elk punt het schuine streepje dat een tekenaar zet. */
const maatlijn = (y, punten) => `${lijn(`M${r(punten[0] - 6)} ${y}H${r(punten.at(-1) + 6)}`, "bs-maat")}${lijn(punten.map((x) => `M${r(x - 4)} ${y + 4}l8 -8`).join(""), "bs-tik")}`;
function plan({ items, nu, breed: B }) {
  const H = 136, T = 26, G = 90, [van, tot] = uren(items, nu), X = (u) => 22 + ((Math.min(tot, Math.max(van, u)) - van) / (tot - van)) * (B - 44), hier = X(nu);
  const kamer = (x) => { const a = X(x.a), b = Math.max(a + 6, X(x.b)), k = soort(x, nu); return `${vak(a, T + 4, b - a, G - T - 8, `bs-kamer ${k}`)}${k === "bs-geweest" ? "" : `<rect x="${r(a)}" y="${T + 4}" width="${r(b - a)}" height="${G - T - 8}" fill="url(#${x.eerst ? "bsArceerEerst" : "bsArceer"})"/>`}${b - a > 20 ? lijn(`M${r(a)} ${G - 20}A16 16 0 0 1 ${r(a + 16)} ${G - 4}`, "bs-fijn") : ""}`; };
  const randen = [...new Set([van, tot, ...items.flatMap((x) => [x.a, x.b])].map(X))].sort((a, b) => a - b), namen = metRuimte([...items, { a: van, tijd: `${van}:00` }, { a: tot, tijd: `${tot}:00` }], X, 40);
  return svg(B, H, `<defs>${arcering("bsArceer", "bs-arceer")}${arcering("bsArceerEerst", "bs-arceer bs-eerst")}</defs>${vak(18, T, B - 36, G - T, "bs-muur")}${vak(22, T + 4, B - 44, G - T - 8, "bs-muur")}${items.map(kamer).join("")}
    ${lijn(randen.map((x) => `M${r(x)} ${G + 4}V${G + 22}`).join(""), "bs-fijn")}${maatlijn(G + 17, randen)}${namen.map((x) => woord(X(x.a), H - 5, x.tijd, x.eerst ? "bs-naam" : "", X(x.a) < 34 ? "start" : X(x.a) > B - 34 ? "end" : "middle")).join("")}
    ${lijn(`M${r(hier)} 18V${G + 10}`, "bs-snede")}${cirkel(hier, 11, 6.5, "bs-nu")}${lijn(`M${r(hier - 3.5)} 9h7l-3.5 5.5z`, "bs-pijl")}`, "dag-plan");
}
/** Staven als omtrek, met een maatlijn eronder. `raster` is de smalle vorm zonder namen. */
function maten({ punten, nu, namen }, B, H, kier, klas) {
  const w = (B - 8 + kier) / punten.length - kier, voet = namen ? 28 : 9, m = hoogste(punten), X = (i) => 4 + i * (w + kier), y = (n) => 4 + (n / m) * (H - voet - 6);
  return svg(B, H, `${punten.map((n, i) => (n ? vak(X(i), H - voet - y(n), w, y(n), i === nu ? "bs-omtrek bs-eerst" : "bs-omtrek") : "")).join("")}${lijn(`M0 ${H - voet}H${B}`, "bs-maat")}${maatlijn(H - voet + 6, namen ? punten.map((_, i) => X(i) + w / 2).filter((_, i) => namen[i] !== "") : [4, B - 4])}
    ${(namen ?? []).map((n, i) => (n === "" ? "" : woord(X(i) + w / 2, H - 3, n, i === nu ? "bs-naam" : ""))).join("")}`, klas);
}
const matenCijfer = (c) => (c.reeks ? maten({ punten: c.reeks, nu: c.nu, namen: c.namen }, c.namen ? 168 : 110, c.namen ? 84 : 34, c.namen ? 7 : 3, "rijtje") : maten({ punten: taken(c).map((v) => (v ? 1 : 0)), nu: c.laat ? 0 : -1 }, 110, 26, 5, "blokjes"));
function matenPost({ reeks, uur, breed }) { const B = Math.max(200, breed) - 36; return maten({ punten: reeks, nu: uur, namen: reeks.map((_, i) => (i % 6 ? "" : i)) }, B, 74, 3, "post-maten"); }

// ───────── Guilloche ─────────

/** Een lint van `n` lijnen die om elkaar heen draaien; `dik(x)` zegt hoe ver het daar uitzet. */
function lint(B, midden, dik, n, slag) {
  let d = "";
  for (let k = 0; k < n; k++) { const f = (k / n) * Math.PI * 2; for (let x = 0; x <= B; x += 3) d += `${x ? "L" : "M"}${x} ${r(midden + dik(x) * Math.sin((x / slag) * Math.PI * 2 + f))}`; }
  return d;
}
function guilloche({ items, nu, breed: B }) {
  const H = 140, M = 66, [van, tot] = uren(items, nu), X = (u) => 18 + ((u - van) / (tot - van)) * (B - 36), hier = X(Math.min(tot, Math.max(van, nu))), eerst = items.find((x) => x.eerst);
  const bult = (x) => items.reduce((s, i) => { const a = X(i.a), b = X(i.b), breedte = (b - a) / 2 + 12; return Math.max(s, Math.min(1, 0.62 + (i.b - i.a) * 0.16) * Math.exp(-(((x - (a + b) / 2) / breedte) ** 4))); }, 0), dik = (x) => 7 + 35 * bult(x);
  const fijn = lint(B, M, dik, 16, 58), stuk = (id, a, b) => `<clipPath id="${id}"><rect x="${r(a)}" y="0" width="${r(Math.max(0, b - a))}" height="${H}"/></clipPath>`, [a, b] = eerst ? [X(eerst.a) - 13, X(eerst.b) + 13] : [0, 0], vanaf = Math.max(hier, 0);
  return svg(B, H, `<defs>${stuk("bsVoor", 0, vanaf)}${stuk("bsNa", vanaf, B)}${stuk("bsStuk", a, b)}<path id="bsLint" d="${fijn}"/></defs><use href="#bsLint" class="bs-lint bs-geweest" clip-path="url(#bsVoor)"/><use href="#bsLint" class="bs-lint" clip-path="url(#bsNa)"/>${eerst ? '<use href="#bsLint" class="bs-lint bs-eerst" clip-path="url(#bsStuk)"/>' : ""}
    ${metRuimte(items.filter((x) => x.b > nu), X, 44).map((x) => woord((X(x.a) + X(x.b)) / 2, M - dik((X(x.a) + X(x.b)) / 2) - 7, x.tijd, x.eerst ? "bs-naam" : "")).join("")}${lijn(`M${r(hier)} ${M - 24}v48`, "bs-nu")}${cirkel(hier, M + 27, 3.5, "bs-nu")}${urenRij(van, tot, X, H - 7)}`, "dag-guilloche");
}
/** Een rozet om een getal: zoveel blaadjes als het getal, tussen vier en vierentwintig. */
function rozet(c) {
  const n = Math.min(24, Math.max(4, c.getal)), lijnen = []; for (let k = 0; k < 9; k++) { let d = ""; for (let i = 0; i <= 180; i++) { const g = i * 2, a = (g * Math.PI) / 180; d += `${i ? "L" : "M"}${punt(50, 50, 40 + (c.getal ? 8 : 0) * Math.sin(n * a + (k / 9) * Math.PI * 2), g)}`; } lijnen.push(d); }
  const t = String(c.getal); return svg(100, 100, `${lijn(lijnen.join(""), "bs-lint")}<circle class="bs-hart" cx="50" cy="50" r="28"/>${woord(50, t.length > 2 ? 57 : 61, t, "bs-getal")}`, "rozet");
}
function guillochePost({ reeks, breed }) {
  const B = Math.max(200, breed), H = 78, m = hoogste(reeks), X = (u) => 18 + (u / 24) * (B - 36), dik = (x) => 4 + 22 * reeks.reduce((s, n, i) => Math.max(s, (n ? 0.4 + (0.6 * n) / m : 0) * Math.exp(-(((x - X(i + 0.5)) / 13) ** 2))), 0);
  return svg(B, H, `${lijn(lint(B, 30, dik, 12, 46), "bs-lint")}${[0, 6, 12, 18].map((u) => woord(X(u), H - 5, u, "", u ? "middle" : "start")).join("")}`, "post-guilloche");
}

// ───────── Ramen ─────────

/** Een gevel van `rijen` hoog met ramen. Niet elk raam heeft licht; welke is steeds hetzelfde. */
function gevel(x, b, G, rijen, klas) {
  const n = Math.max(2, Math.round((b - 4) / 9)), w = (b - 4) / n; let uit = vak(x, G - rijen * 9 - 5, b, rijen * 9 + 5, `bs-gevel ${klas}`);
  for (let i = 0; i < n; i++) for (let j = 0; j < rijen; j++) uit += vak(x + 2 + i * w + (w - Math.min(5, w - 2)) / 2, G - (j + 1) * 9 - 1, Math.min(5, w - 2), 5.5, `bs-raam ${klas === "bs-stil" || (klas !== "bs-eerst" && (i * 7 + j * 5 + rijen) % 6 === 0) ? "bs-leeg" : klas}`);
  return uit;
}
function ramen({ items, nu, breed: B }) {
  const H = 140, G = 112, [van, tot] = uren(items, nu), X = (u) => 18 + ((u - van) / (tot - van)) * (B - 36), hier = X(Math.min(tot, Math.max(van, nu))), rijen = (x) => Math.round(Math.min(9, 5 + (x.b - x.a) * 1.6)); let straat = "";
  for (let x = 0, i = 0; x < B; i++) { const b = [34, 25, 43, 25, 34][i % 5]; straat += gevel(x, Math.min(b, B - x), G, [2, 3, 1, 2, 4, 2, 1][i % 7], "bs-stil"); x += b + 1; }
  return svg(B, H, `${straat}${items.map((x) => gevel(X(x.a), Math.max(15, Math.min(B - 18, X(x.b)) - X(x.a)), G, rijen(x), soort(x, nu))).join("")}${lijn(`M0 ${G}H${B}`, "bs-as")}
    ${metRuimte(items, X, 40).map((x) => woord(X(x.a) + Math.max(15, Math.min(B - 18, X(x.b)) - X(x.a)) / 2, G - rijen(x) * 9 - 12, x.tijd, x.eerst ? "bs-naam" : "")).join("")}${lijn(`M${r(hier)} ${G}v-8`, "bs-nu")}${cirkel(hier, G, 4, "bs-nu")}${urenRij(van, tot, X, H - 7)}`, "dag-ramen");
}
/** Een raster van ramen: per kolom zoveel licht als er is, hooguit `rijen` hoog. */
function raam({ punten, nu, namen }, B, rijen, klas) {
  const kier = 3, w = (B + kier) / punten.length - kier, h = Math.min(9, Math.max(5, w)), m = hoogste(punten), H = rijen * (h + kier) + (namen ? 18 : 0);
  return svg(B, H, `${punten.map((n, i) => { const aan = n ? Math.max(1, Math.round((n / m) * Math.min(rijen, m))) : 0; return Array.from({ length: rijen }, (_, j) => vak(i * (w + kier), (rijen - 1 - j) * (h + kier), w, h, `bs-raam ${j < aan ? (i === nu ? "bs-eerst" : "bs-later") : "bs-leeg"}`)).join(""); }).join("")}
    ${(namen ?? []).map((n, i) => (n === "" ? "" : woord(i * (w + kier) + w / 2, H - 3, n, i === nu ? "bs-naam" : "", klas === "post-ramen" && !i ? "start" : "middle"))).join("")}`, klas);
}
const ramenCijfer = (c) => (c.reeks ? raam({ punten: c.reeks, nu: c.nu, namen: c.namen }, c.namen ? 168 : 110, c.namen ? 5 : 3, "rijtje") : raam({ punten: taken(c), nu: c.laat ? 0 : -1 }, 110, 2, "blokjes"));
const ramenPost = ({ reeks, uur, breed }) => raam({ punten: reeks, nu: uur, namen: reeks.map((_, i) => (i % 6 ? "" : i)) }, Math.max(200, breed) - 36, 4, "post-ramen");

export const DAG_ZAKELIJK = { koers, halten, plan, guilloche, ramen };
export const CIJFERS_ZAKELIJK = { lijntjes, halten: haltenCijfer, maten: matenCijfer, rozetten: rozet, ramen: ramenCijfer };
export const POST_ZAKELIJK = { koers: koersPost, halten: haltenPost, maten: matenPost, guilloche: guillochePost, ramen: ramenPost };
