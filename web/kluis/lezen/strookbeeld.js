/**
 * De strook (MRZ) uit een foto lezen, op het eigen toestel. Overgenomen uit René Tools (MrzOcr.java): zwart-wit maken, losse tekens
 * vinden, tot regels rijgen, regels van 30, 36 of 44 tekens zoeken, elk teken met de sjablonen vergelijken en met de
 * controlecijfers kiezen. Vier draairichtingen. Zonder netwerk en zonder scherm.
 */
import { ALFABET, beter, ontcijfer, onbekend, plek, VORMEN } from "./mrz.js";
import { DATA } from "./mrztekens.js";
const GW = 12, GH = 18, LANGSTE = 1800, MAX_VLAKKEN = 20000, KANDIDAAT = 20, STRENG = 85, MILD = 96;

/** Een grijsbeeld: { p, w, h }, p = 0..255 rij voor rij. */
export function grijs({ data, width: w, height: h }) {
  const p = new Uint8Array(w * h); for (let i = 0, j = 0; i < p.length; i++, j += 4) p[i] = (data[j] * 30 + data[j + 1] * 59 + data[j + 2] * 11) / 100;
  return { p, w, h };
}
/** q kwartslagen met de klok mee. */
export function draai(g, q) {
  q = ((q % 4) + 4) % 4; if (!q) return g;
  const { p, w, h } = g, nw = q % 2 ? h : w, nh = q % 2 ? w : h, o = new Uint8Array(nw * nh);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const nx = q === 1 ? h - 1 - y : q === 2 ? w - 1 - x : y, ny = q === 1 ? x : q === 2 ? h - 1 - y : w - 1 - x; o[ny * nw + nx] = p[y * w + x]; }
  return { p: o, w: nw, h: nh };
}
export function verklein(g, max) {
  const { p, w, h } = g; if (w <= max && h <= max) return g;
  const f = Math.max(w, h) / max, nw = Math.max(1, Math.trunc(w / f)), nh = Math.max(1, Math.trunc(h / f)), o = new Uint8Array(nw * nh);
  for (let y = 0; y < nh; y++) {
    const y0 = Math.trunc(y * f), y1 = Math.max(y0 + 1, Math.min(h, Math.trunc((y + 1) * f)));
    for (let x = 0; x < nw; x++) { const x0 = Math.trunc(x * f), x1 = Math.max(x0 + 1, Math.min(w, Math.trunc((x + 1) * f))); let s = 0; for (let b = y0; b < y1; b++) for (let a = x0; a < x1; a++) s += p[b * w + a]; o[y * nw + x] = s / ((y1 - y0) * (x1 - x0)); }
  }
  return { p: o, w: nw, h: nh };
}
/** Donker = minder dan `drempel` procent van het gemiddelde in de buurt (straal r). */
export function zwartwit({ p, w, h }, drempel = STRENG, r = Math.max(6, Math.trunc(Math.min(w, h) / 24))) {
  const som = new Float64Array((w + 1) * (h + 1)), d = new Uint8Array(w * h), b = w + 1;
  for (let y = 0; y < h; y++) { let rij = 0; for (let x = 0; x < w; x++) { rij += p[y * w + x]; som[(y + 1) * b + x + 1] = som[y * b + x + 1] + rij; } }
  for (let y = 0; y < h; y++) {
    const y0 = Math.max(0, y - r), y1 = Math.min(h - 1, y + r) + 1;
    for (let x = 0; x < w; x++) { const x0 = Math.max(0, x - r), x1 = Math.min(w - 1, x + r) + 1; if (p[y * w + x] * (x1 - x0) * (y1 - y0) * 100 < (som[y1 * b + x1] - som[y0 * b + x1] - som[y1 * b + x0] + som[y0 * b + x0]) * drempel) d[y * w + x] = 1; }
  }
  return d;
}
const cx = (b) => (b.x0 + b.x1) / 2, cy = (b) => (b.y0 + b.y1) / 2, breed = (b) => b.x1 - b.x0 + 1, hoog = (b) => b.y1 - b.y0 + 1;
function vlakken(d, w, h, label) {
  const uit = [], stapel = new Int32Array(w * h); let nr = 0;
  for (let i = 0; i < w * h; i++) {
    if (!d[i] || label[i]) continue;
    const b = { x0: w, y0: h, x1: 0, y1: 0, n: 0, label: ++nr }; let sp = 0; stapel[sp++] = i; label[i] = nr;
    while (sp) {
      const c = stapel[--sp], x = c % w, y = (c - x) / w; b.n++; if (x < b.x0) b.x0 = x; if (x > b.x1) b.x1 = x; if (y < b.y0) b.y0 = y; if (y > b.y1) b.y1 = y;
      for (let ny = Math.max(0, y - 1); ny <= Math.min(h - 1, y + 1); ny++) for (let nx = Math.max(0, x - 1); nx <= Math.min(w - 1, x + 1); nx++) { const k = ny * w + nx; if (d[k] && !label[k]) { label[k] = nr; stapel[sp++] = k; } }
    }
    if (b.n >= 6 && hoog(b) >= 5 && hoog(b) < Math.trunc(h / 5) && breed(b) < Math.trunc(w / 4)) uit.push(b);
  }
  return uit;
}
const midden = (v) => (v.length ? [...v].sort((a, b) => a - b)[v.length >> 1] : 0);
const stappen = (l) => l.slice(1).map((b, i) => cx(b) - cx(l[i]));
/** Rijgt vlakken van links naar rechts tot regels met een gelijke tekenafstand. */
function regels(alle) {
  const s = [...alle].sort((a, b) => cx(a) - cx(b)), gebruikt = new Uint8Array(s.length), uit = [];
  for (let i = 0; i < s.length; i++) {
    if (gebruikt[i]) continue;
    let hh = hoog(s[i]), helling = 0, nu = i; const rij = [i];
    for (;;) {
      const c = s[nu]; let best = -1, bd = Infinity;
      for (let j = nu + 1; j < s.length; j++) {
        const o = s[j], dx = cx(o) - cx(c); if (dx > 2.6 * hh) break; if (gebruikt[j] || dx < 0.25 * hh || hoog(o) > 1.7 * hh || hoog(o) < 0.25 * hh) continue;
        const af = Math.abs(cy(o) - cy(c) - helling * dx); if (af > 0.45 * hh) continue; if (dx + 3 * af < bd) { bd = dx + 3 * af; best = j; }
      }
      if (best < 0) break;
      rij.push(best); nu = best; const nb = s[best]; if (hoog(nb) > hh && hoog(nb) < 1.7 * hh) hh = Math.max(hh, hoog(nb) * 0.9 + hh * 0.1);
      if (rij.length >= 6) helling = (cy(nb) - cy(s[rij[0]])) / Math.max(1, cx(nb) - cx(s[rij[0]]));
    }
    if (rij.length < 20) continue;
    const v = rij.map((x) => s[x]), p0 = midden(stappen(v)); let van = 0, bv = 0, bt = 0;
    for (let k = 1; k <= v.length; k++) if (k === v.length || cx(v[k]) - cx(v[k - 1]) > 2.6 * p0) { if (k - van > bt - bv) { bv = van; bt = k; } van = k; } // andere tekst ernaast eraf
    for (const x of rij) gebruikt[x] = 1;
    if (bt - bv < 20) continue;
    const l = v.slice(bv, bt), dxs = stappen(l); let afstand = midden(dxs); if (afstand < 3) continue;
    const ks = [0]; for (const dx of dxs) ks.push(ks.at(-1) + Math.max(1, Math.round(dx / afstand)));
    let sk = 0, sx = 0, skk = 0, skx = 0; l.forEach((b, k) => { sk += ks[k]; sx += cx(b); skk += ks[k] ** 2; skx += ks[k] * cx(b); });
    const m = l.length, den = m * skk - sk * sk; let begin = cx(l[0]); if (den > 0) { afstand = (m * skx - sk * sx) / den; begin = (sx - afstand * sk) / m; }
    const hs = l.map(hoog).sort((a, b) => a - b);
    uit.push({ l, extra: [], afstand, hoogte: hs[Math.min(hs.length - 1, Math.trunc(hs.length * 0.85))], begin, lengte: ks.at(-1) + 1, y: cy(l[l.length >> 1]) });
  }
  // Stukjes van gebroken tekens die niet meededen, toch bij hun regel.
  const erin = new Set(uit.flatMap((r) => r.l));
  for (const b of alle) if (!erin.has(b)) for (const r of uit) {
    const f = r.l[0], z = r.l.at(-1); if (cx(b) < f.x0 - r.afstand / 2 || cx(b) > z.x1 + r.afstand / 2 || hoog(b) > 1.3 * r.hoogte) continue;
    const t = (cx(b) - cx(f)) / Math.max(1, cx(z) - cx(f)); if (Math.abs(cy(b) - cy(f) - t * (cy(z) - cy(f))) < 0.5 * r.hoogte) { r.extra.push(b); break; }
  }
  return uit;
}
/** Middellijn van een regel, zodat de vakjes een scheve foto volgen. In OCR-B staat < een tiende letterhoogte hoger. */
function as(r) {
  let n = 0, sx = 0, sy = 0, sxx = 0, sxy = 0;
  for (const b of r.l) { if (hoog(b) < 0.6 * r.hoogte || hoog(b) > 1.15 * r.hoogte) continue; const x = cx(b), y = cy(b) + (hoog(b) < 0.9 * r.hoogte ? 0.1 * r.hoogte : 0); n++; sx += x; sy += y; sxx += x * x; sxy += x * y; }
  if (n < 2) return [r.y, 0];
  const den = n * sxx - sx * sx, h = den > 0 ? (n * sxy - sx * sy) / den : 0; return [(sy - h * sx) / n, h];
}
let sjablonen = null;
const maten = () => (sjablonen ??= Array.from({ length: DATA.length / (GW * GH) }, (_, t) => Float64Array.from({ length: GW * GH }, (_, i) => parseInt(DATA[t * GW * GH + i], 16) / 15)));
function herken(v) {
  const t = maten(), per = t.length / ALFABET.length;
  const k = [...ALFABET].map((c, i) => { let best = Infinity; for (let j = 0; j < per; j++) { const s = t[i * per + j]; let d = 0; for (let x = 0; x < v.length; x++) d += (v[x] - s[x]) ** 2; if (d < best) best = d; } return [c, best]; }).sort((a, b) => a[1] - b[1]);
  return plek(k.map((x) => x[0]), k.map((x) => x[1]));
}
function vakje(b, r, pos, eigen) {
  const [a0, a1] = (r.as ??= as(r)), mx = r.begin + pos * r.afstand, my = a0 + a1 * mx, th = Math.atan(a1), cos = Math.cos(th), sin = Math.sin(th), cw = r.afstand / cos, ch = r.hoogte * 1.2, v = new Float64Array(GW * GH), S = 3, mag = new Set(eigen.map((x) => x.label));
  for (let gy = 0; gy < GH; gy++) for (let gx = 0; gx < GW; gx++) {
    let raak = 0;
    for (let sy = 0; sy < S; sy++) for (let sx = 0; sx < S; sx++) {
      const u = ((gx + (sx + 0.5) / S) / GW - 0.5) * cw, w = ((gy + (sy + 0.5) / S) / GH - 0.5) * ch, x = Math.round(mx + u * cos - w * sin), y = Math.round(my + u * sin + w * cos);
      if (x >= 0 && y >= 0 && x < b.w && y < b.h && b.label[y * b.w + x] && mag.has(b.label[y * b.w + x])) raak++;
    }
    v[gy * GW + gx] = raak / (S * S);
  }
  return v;
}
function lees(b, r, lengte, schuif) {
  const plekken = Array.from({ length: r.lengte }, () => []);
  for (const v of [...r.l, ...r.extra]) {
    let a = Math.round((v.x0 - r.begin) / r.afstand), z = Math.round((v.x1 - r.begin) / r.afstand); if (z - a < 1) a = z = Math.round((cx(v) - r.begin) / r.afstand);
    for (let i = Math.max(0, a); i <= Math.min(r.lengte - 1, z); i++) plekken[i].push(v);
  }
  return Array.from({ length: lengte }, (_, i) => { const p = plekken[i - schuif]; return !p ? onbekend() : herken(p.length ? vakje(b, r, i - schuif, p) : new Float64Array(GW * GH)); });
}
const samen = (g) => g.every((b, i) => {
  if (!i) return true; const a = g[i - 1], dy = b.y - a.y, hh = Math.max(a.hoogte, b.hoogte);
  return dy >= 1.1 * hh && dy <= 3.5 * hh && Math.abs(a.afstand - b.afstand) <= 0.15 * Math.max(a.afstand, b.afstand) && Math.abs(a.begin - b.begin) <= 2.5 * a.afstand;
});
/** Het vlak om de strook (links, boven, rechts, onder als deel van het beeld), terug naar het beeld voor het draaien. */
export function terugdraaien(v, q) {
  if (!v || !q) return v; const om = (u, t) => (q === 1 ? [t, 1 - u] : q === 2 ? [1 - u, 1 - t] : [1 - t, u]), a = om(v[0], v[1]), b = om(v[2], v[3]);
  return [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[0], b[0]), Math.max(a[1], b[1])];
}
function zoek(g, drempel) {
  const label = new Int32Array(g.w * g.h), alle = vlakken(zwartwit(g, drempel), g.w, g.h, label); if (alle.length > MAX_VLAKKEN) return { kans: false, best: null };
  const b = { w: g.w, h: g.h, label }, rs = regels(alle).sort((x, y) => x.y - y.y); let best = null;
  for (const vorm of VORMEN) {
    const past = rs.filter((r) => r.lengte >= vorm.lengte - 1 && r.lengte <= vorm.lengte);
    for (let i = 0; i + vorm.regels <= past.length; i++) {
      const groep = past.slice(i, i + vorm.regels); if (!samen(groep)) continue;
      let schuiven = [groep.map(() => 0)]; groep.forEach((r, l) => { if (r.lengte === vorm.lengte - 1) schuiven = [...schuiven, ...schuiven.map((s) => s.map((x, k) => (k === l ? 1 : x)))]; });
      for (const s of schuiven) {
        const r = ontcijfer(vorm, groep.map((x, l) => lees(b, x, vorm.lengte, s[l]))); if (!r || !beter(r, best)) continue;
        const v = groep.flatMap((x) => x.l); r.vlak = [Math.min(...v.map((x) => x.x0)) / g.w, Math.min(...v.map((x) => x.y0)) / g.h, (Math.max(...v.map((x) => x.x1)) + 1) / g.w, (Math.max(...v.map((x) => x.y1)) + 1) / g.h]; best = r;
      }
    }
  }
  return { kans: rs.some((r) => r.lengte >= KANDIDAAT), best };
}
/** De beste lezing van de strook op de foto, of null. `kwart` = zoveel kwartslagen met de klok mee staat hij rechtop. */
export function leesStrook(beeld) {
  const g = verklein(beeld, LANGSTE), kans = []; let best = null;
  const neem = (r, q) => { if (r && r.kwart < 0) { r.kwart = q; r.vlak = terugdraaien(r.vlak, q); } if (r && beter(r, best)) best = r; return best?.zeker && best.afwijking < 6; };
  for (let q = 0; q < 4; q++) { const z = zoek(draai(g, q), STRENG); kans[q] = z.kans; if (neem(z.best, q)) return best; }
  // Bleke, dunne tekens vallen bij de strenge drempel in stukjes: nog eens milder, alleen waar iets als een strook te zien was.
  if (!best?.bruikbaar || best.afwijkend) for (let q = 0; q < 4; q++) if ((kans[q] || kans[(q + 2) % 4]) && neem(zoek(draai(g, q), MILD).best, q)) break;
  return best;
}
