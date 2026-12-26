/**
 * Beeldwerk voor papier scannen, op het apparaat zelf: het papier zoeken op een foto, rechtzetten en ophelderen.
 * Alleen rekenen, geen scherm: alles werkt op { data, width, height } zoals ImageData, en is zo ook in Node te testen.
 * Hoeken staan altijd in de volgorde linksboven, rechtsboven, rechtsonder, linksonder.
 */

const grijswaarden = ({ data, width, height }) => {
  const g = new Uint8ClampedArray(width * height);
  for (let i = 0, j = 0; i < g.length; i++, j += 4) g[i] = (data[j] * 77 + data[j + 1] * 151 + data[j + 2] * 28) >> 8;
  return g;
};

/** Gemiddelde over een vierkantje van 2r+1, eerst per rij en dan per kolom. */
function vervaag(g, w, h, r) {
  const een = (bron, n, m, stap, rij) => {
    const uit = new Float32Array(bron.length);
    for (let y = 0; y < m; y++) {
      const at = (x) => bron[y * rij + Math.min(n - 1, Math.max(0, x)) * stap];
      let som = 0; for (let x = -r; x <= r; x++) som += at(x);
      for (let x = 0; x < n; x++) { uit[y * rij + x * stap] = som / (2 * r + 1); som += at(x + r + 1) - at(x - r); }
    }
    return uit;
  };
  return een(een(g, w, h, 1, w), h, w, w, 1);
}

/** De grens tussen donker en licht die de twee groepen het best scheidt (Otsu). */
function grens(g) {
  const tel = new Uint32Array(256); let som = 0;
  for (const v of g) { tel[v | 0]++; som += v | 0; }
  let best = 0, waar = 127, n0 = 0, s0 = 0;
  for (let t = 0; t < 255; t++) {
    n0 += tel[t]; s0 += t * tel[t]; const n1 = g.length - n0;
    if (!n0 || !n1) continue;
    const verschil = s0 / n0 - (som - s0) / n1, v = n0 * n1 * verschil * verschil;
    if (v > best) { best = v; waar = t; }
  }
  return waar;
}

const oppervlak = (p) => Math.abs(p.reduce((s, [x, y], i) => { const [a, b] = p[(i + 1) % p.length]; return s + x * b - a * y; }, 0)) / 2;

/** De buitenrand van een groep punten, met de klok mee. */
function omhulsel(punten) {
  const p = punten.sort((a, b) => a[0] - b[0] || a[1] - b[1]), kruis = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const half = (rij) => { const uit = []; for (const q of rij) { while (uit.length > 1 && kruis(uit.at(-2), uit.at(-1), q) <= 0) uit.pop(); uit.push(q); } uit.pop(); return uit; };
  return [...half(p), ...half([...p].reverse())];
}

/** De vierhoek met het grootste oppervlak waarvan de hoeken op de buitenrand liggen. */
function vierhoek(rand) {
  // Punten die bijna op een rechte lijn liggen kosten alleen tijd: laat steeds het minst belangrijke weg.
  const p = [...rand];
  while (p.length > 24) {
    let klein = Infinity, weg = 0;
    for (let i = 0; i < p.length; i++) { const a = oppervlak([p.at(i - 1), p[i], p[(i + 1) % p.length]]); if (a < klein) { klein = a; weg = i; } }
    p.splice(weg, 1);
  }
  let best = 0, uit = null;
  for (let a = 0; a < p.length; a++) for (let b = a + 1; b < p.length; b++) for (let c = b + 1; c < p.length; c++) for (let d = c + 1; d < p.length; d++) {
    const o = oppervlak([p[a], p[b], p[c], p[d]]); if (o > best) { best = o; uit = [p[a], p[b], p[c], p[d]]; }
  }
  return uit;
}

/** Linksboven eerst, dan met de klok mee. */
function opVolgorde(p) {
  const mx = p.reduce((s, q) => s + q[0], 0) / 4, my = p.reduce((s, q) => s + q[1], 0) / 4;
  const rond = [...p].sort((a, b) => Math.atan2(a[1] - my, a[0] - mx) - Math.atan2(b[1] - my, b[0] - mx));
  const eerste = rond.reduce((k, q, i) => (q[0] + q[1] < rond[k][0] + rond[k][1] ? i : k), 0);
  return [...rond.slice(eerste), ...rond.slice(0, eerste)];
}

export const HELE_FOTO = [[0, 0], [1, 0], [1, 1], [0, 1]];

/** De grootste aaneengesloten plek boven de grens `t`: hoeveel punten, de buitenrand en de vierhoek die erin past. */
function grootsteVlak(g, w, h, t) {
  const gezien = new Uint8Array(g.length), stapel = new Int32Array(g.length); let groot = 0, rand = [];
  for (let s = 0; s < g.length; s++) {
    if (gezien[s] || g[s] <= t) continue;
    let n = 1, tel = 0; stapel[0] = s; gezien[s] = 1;
    const links = new Map(), rechts = new Map();
    while (n) {
      const i = stapel[--n], x = i % w, y = (i - x) / w; tel++;
      if (!(links.get(y) <= x)) links.set(y, x);
      if (!(rechts.get(y) >= x)) rechts.set(y, x);
      for (const [j, mag] of [[i - 1, x > 0], [i + 1, x < w - 1], [i - w, y > 0], [i + w, y < h - 1]]) if (mag && !gezien[j] && g[j] > t) { gezien[j] = 1; stapel[n++] = j; }
    }
    if (tel > groot) { groot = tel; rand = [...links].map(([y, x]) => [x, y]).concat([...rechts].map(([y, x]) => [x + 1, y])); }
  }
  const buiten = groot ? omhulsel(rand) : [], vier = buiten.length >= 4 ? vierhoek(buiten) : null; return { groot, buiten, vier };
}

/**
 * Zoekt een licht vel op een donkerder ondergrond, op een verkleinde foto (ongeveer 400 punten breed is genoeg).
 * Geeft de hoeken als deel van de foto (0 tot 1). gevonden = false: niet zeker, dan de hele foto.
 */
export function vindPapier(foto) {
  const { width: w, height: h } = foto, g = vervaag(grijswaarden(foto), w, h, Math.max(1, Math.round(Math.min(w, h) / 120))), t = grens(g);
  const nee = { hoeken: HELE_FOTO, gevonden: false };
  let licht = 0, donker = 0, nl = 0;
  for (const v of g) if (v > t) { licht += v; nl++; } else donker += v;
  if (!nl || nl === g.length || licht / nl - donker / (g.length - nl) < 35) return nee;
  const { groot, buiten, vier } = grootsteVlak(g, w, h, t); if (groot < g.length * 0.08) return nee;
  // Een vel vult zijn vierhoek; een grillige lichte plek (een raam, een tafelblad) niet.
  if (!vier || oppervlak(vier) / oppervlak(buiten) < 0.88 || groot / oppervlak(vier) < 0.72) return nee;
  const hoeken = binnenRand(vier, w, h); return { hoeken, gevonden: goedeVorm(hoeken) };
}
/** Een haartje naar binnen, anders blijft er een randje tafel in beeld. */
function binnenRand(vier, w, h) {
  const mx = vier.reduce((s, p) => s + p[0], 0) / 4, my = vier.reduce((s, p) => s + p[1], 0) / 4, krimp = 0.992;
  return opVolgorde(vier).map(([x, y]) => [Math.min(1, Math.max(0, (mx + (x - mx) * krimp) / w)), Math.min(1, Math.max(0, (my + (y - my) * krimp) / h))]);
}

/** Iets dat geen wit papier is, zoals een pas, een boek of een schilderij: het grootste vlak met een andere kleur dan de rand van de foto. */
export function vindVlak(foto) {
  const { data: d, width: w, height: h } = foto, nee = { hoeken: HELE_FOTO, gevonden: false }, rand = [[], [], []];
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (x < 2 || y < 2 || x >= w - 2 || y >= h - 2) for (let k = 0; k < 3; k++) rand[k].push(d[(y * w + x) * 4 + k]);
  const midden = rand.map((r) => r.sort((a, b) => a - b)[r.length >> 1]), anders = new Uint8Array(w * h);
  for (let i = 0; i < anders.length; i++) anders[i] = Math.min(255, midden.reduce((s, m, k) => s + Math.abs(d[i * 4 + k] - m), 0) / 2);
  // Halverwege de twee groepen: bij een egale ondergrond ligt de grens zelf vlak boven de ruis.
  const g = grens(anders); let hoog = 0, laag = 0, nh = 0; for (const v of anders) if (v > g) { hoog += v; nh++; } else laag += v;
  const t = (hoog / (nh || 1) + laag / (anders.length - nh || 1)) / 2; if (t < 10) return nee; // het lijkt te veel op de ondergrond
  const { groot, buiten, vier } = grootsteVlak(anders, w, h, t); if (groot < anders.length * 0.1 || !vier) return nee;
  if (oppervlak(vier) / oppervlak(buiten) < 0.88 || groot / oppervlak(vier) < 0.6 || oppervlak(vier) > anders.length * 0.97) return nee;
  const hoeken = binnenRand(vier, w, h); return { hoeken, gevonden: goedeVorm(hoeken) };
}

/** Bol en met de klok mee: anders is er niets recht te zetten. */
export const goedeVorm = (p) => p.every((b, i) => { const a = p.at(i - 1), c = p[(i + 1) % 4]; return (b[0] - a[0]) * (c[1] - b[1]) - (b[1] - a[1]) * (c[0] - b[0]) > 1e-4; });

/**
 * Breedte gedeeld door hoogte van het echte vel. Een schuin gehouden telefoon maakt het vel op de foto korter; uit het
 * perspectief en de kijkhoek van de camera is de echte vorm terug te rekenen. De kijkhoek volgt uit de foto als die scheef
 * genoeg is, anders nemen we die van een gewone telefooncamera.
 */
export function velVorm(hoeken, { width, height }) {
  const [a, b, , d, e, , g, i] = perspectief(hoeken.map(([x, y]) => [x - width / 2, y - height / 2])), lang = Math.max(width, height);
  const ff = -(a * b + d * e) / (g * i), f2 = Math.abs(g) > 0.05 && Math.abs(i) > 0.05 && ff > (lang * 0.55) ** 2 && ff < (lang * 1.6) ** 2 ? ff : (lang * 0.8) ** 2;
  return Math.sqrt(((a * a + d * d) / f2 + g * g) / ((b * b + e * e) / f2 + i * i));
}

/** Hoe groot het rechte vel wordt. Lijkt het op A4, dan wordt het precies A4. */
export function velMaat(hoeken, foto, maximum = 3000) {
  const lang = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]), [lb, rb, ro, lo] = hoeken;
  let w = Math.max(lang(lb, rb), lang(lo, ro)), h = Math.max(lang(lb, lo), lang(rb, ro));
  const echt = velVorm(hoeken, foto); if (echt > w / h) w = h * echt; else h = w / echt;
  const vorm = Math.max(w, h) / Math.min(w, h);
  if (Math.abs(vorm / Math.SQRT2 - 1) < 0.09) { if (h > w) h = w * Math.SQRT2; else w = h * Math.SQRT2; }
  const k = Math.min(1, maximum / Math.max(w, h));
  return { width: Math.max(1, Math.round(w * k)), height: Math.max(1, Math.round(h * k)) };
}

/** Van rechte bladzijde (0..1) naar de foto: de acht getallen van het perspectief. */
function perspectief([[x0, y0], [x1, y1], [x2, y2], [x3, y3]]) {
  const sx = x0 - x1 + x2 - x3, sy = y0 - y1 + y2 - y3, dx1 = x1 - x2, dx2 = x3 - x2, dy1 = y1 - y2, dy2 = y3 - y2, d = dx1 * dy2 - dx2 * dy1;
  const g = (sx * dy2 - dx2 * sy) / d, h = (dx1 * sy - sx * dy1) / d;
  return [x1 - x0 + g * x1, x3 - x0 + h * x3, x0, y1 - y0 + g * y1, y3 - y0 + h * y3, y0, g, h];
}

/** Een punt op het rechte vel (0..1) terug naar de foto, in dezelfde maat als de hoeken. */
export function naarSchuin(hoeken, [u, v]) { const [a, b, c, d, e, f, g, i] = perspectief(hoeken), z = g * u + i * v + 1; return [(a * u + b * v + c) / z, (d * u + e * v + f) / z]; }

/** Het vel tussen de hoeken (in beeldpunten van de foto) recht van voren. */
export function rechtzetten(foto, hoeken, { width, height }) {
  const { data, width: w, height: h } = foto, uit = new Uint8ClampedArray(width * height * 4), [a, b, c, d, e, f, g, i] = perspectief(hoeken);
  for (let y = 0, o = 0; y < height; y++) {
    const v = (y + 0.5) / height;
    for (let x = 0; x < width; x++, o += 4) {
      const u = (x + 0.5) / width, z = g * u + i * v + 1;
      const px = Math.min(w - 1.001, Math.max(0, (a * u + b * v + c) / z - 0.5)), py = Math.min(h - 1.001, Math.max(0, (d * u + e * v + f) / z - 0.5));
      const ix = px | 0, iy = py | 0, fx = px - ix, fy = py - iy, p = (iy * w + ix) * 4, q = p + (iy < h - 1 ? w * 4 : 0), r = ix < w - 1 ? 4 : 0;
      for (let k = 0; k < 3; k++) uit[o + k] = (data[p + k] * (1 - fx) + data[p + r + k] * fx) * (1 - fy) + (data[q + k] * (1 - fx) + data[q + r + k] * fx) * fy;
      uit[o + 3] = 255;
    }
  }
  return { data: uit, width, height };
}

/**
 * Schaduw en kleurzweem van het papier weg, letters donkerder. Per vakje van de bladzijde is de lichtste tint het papier;
 * elk punt wordt daarmee vergeleken. grijs = daarna zonder kleur. Wijzigt het beeld zelf.
 */
export function ophelderen(beeld, grijs = false) {
  const { data, width: w, height: h } = beeld, vak = Math.max(8, Math.round(Math.max(w, h) / 60)), kw = Math.ceil(w / vak), kh = Math.ceil(h / vak);
  const papier = [0, 1, 2].map(() => new Float32Array(kw * kh)), tel = new Uint32Array(256), stap = Math.max(1, vak >> 4);
  for (let ky = 0; ky < kh; ky++) for (let kx = 0; kx < kw; kx++) for (let k = 0; k < 3; k++) {
    tel.fill(0); let n = 0;
    for (let y = ky * vak; y < Math.min(h, (ky + 1) * vak); y += stap) for (let x = kx * vak; x < Math.min(w, (kx + 1) * vak); x += stap) { tel[data[(y * w + x) * 4 + k]]++; n++; }
    // De lichtste tien procent telt niet mee: dat kan een glimmend plekje zijn.
    let over = n * 0.1, v = 255; while (v > 0 && (over -= tel[v]) > 0) v--;
    papier[k][ky * kw + kx] = v;
  }
  // Een vakje vol inkt of foto krijgt de tint van het papier eromheen.
  const glad = papier.map((p) => {
    const ruim = new Float32Array(p.length);
    for (let y = 0; y < kh; y++) for (let x = 0; x < kw; x++) { let m = 0; for (let b = Math.max(0, y - 2); b <= Math.min(kh - 1, y + 2); b++) for (let a = Math.max(0, x - 2); a <= Math.min(kw - 1, x + 2); a++) m = Math.max(m, p[b * kw + a]); ruim[y * kw + x] = m; }
    return vervaag(ruim, kw, kh, 2);
  });
  // Onder 0,2 van het papier is zwart, boven 0,9 is wit.
  const tint = new Uint8ClampedArray(1025); for (let i = 0; i <= 1024; i++) tint[i] = ((i / 1024 - 0.2) / 0.7) * 255;
  for (let y = 0, o = 0; y < h; y++) {
    const vy = Math.min(kh - 1, Math.max(0, (y + 0.5) / vak - 0.5)), y0 = vy | 0, y1 = Math.min(kh - 1, y0 + 1), fy = vy - y0;
    for (let x = 0; x < w; x++, o += 4) {
      const vx = Math.min(kw - 1, Math.max(0, (x + 0.5) / vak - 0.5)), x0 = vx | 0, x1 = Math.min(kw - 1, x0 + 1), fx = vx - x0;
      for (let k = 0; k < 3; k++) {
        const p = glad[k], wit = (p[y0 * kw + x0] * (1 - fx) + p[y0 * kw + x1] * fx) * (1 - fy) + (p[y1 * kw + x0] * (1 - fx) + p[y1 * kw + x1] * fx) * fy;
        data[o + k] = tint[Math.min(1024, (data[o + k] / Math.max(40, wit)) * 1024) | 0];
      }
      if (grijs) data[o] = data[o + 1] = data[o + 2] = (data[o] * 77 + data[o + 1] * 151 + data[o + 2] * 28) >> 8;
    }
  }
  return beeld;
}
