/**
 * Een handtekening van een foto halen: alleen de inkt blijft over, het papier wordt doorzichtig. Rekent alleen, zonder scherm.
 *
 * Per stukje foto kijken we hoe licht het papier daar is; wat duidelijk donkerder is, is inkt. Zo maakt een schaduw niet uit. Losse spikkels
 * en wat van buiten het beeld binnenkomt (de rand van het papier, de tafel) laten we weg.
 */
const VAK = 32, FLAUW = 0.14, VOL = 0.38;

/** `beeld` is { data, width, height } in rgba. Geeft { data, width, height, x, y }, strak om de handtekening heen; null als er geen in staat. */
export function haalInkt({ data, width: w, height: h }) {
  const grijs = new Uint8Array(w * h), kol = Math.ceil(w / VAK), rij = Math.ceil(h / VAK), tel = new Uint32Array(kol * rij * 32);
  for (let y = 0, i = 0; y < h; y++) for (let x = 0; x < w; x++, i++) { const o = i * 4; grijs[i] = data[o] * .3 + data[o + 1] * .59 + data[o + 2] * .11; tel[(Math.floor(y / VAK) * kol + Math.floor(x / VAK)) * 32 + (grijs[i] >> 3)]++; }
  // Zo licht is het papier: de lichtste helft van de omgeving. Een dikke streep in één vak verandert daar niets aan.
  const papier = new Float32Array(kol * rij);
  for (let r = 0; r < rij; r++) for (let k = 0; k < kol; k++) {
    const som = new Uint32Array(32); let n = 0; for (let a = Math.max(0, r - 1); a <= Math.min(rij - 1, r + 1); a++) for (let b = Math.max(0, k - 1); b <= Math.min(kol - 1, k + 1); b++) for (let v = 0; v < 32; v++) { const t = tel[(a * kol + b) * 32 + v]; som[v] += t; n += t; }
    let v = 31, op = 0; while (v > 0 && (op += som[v]) < n * .4) v--; papier[r * kol + k] = v * 8 + 4;
  }
  const kracht = new Float32Array(w * h);
  for (let y = 0, i = 0; y < h; y++) {
    const fy = Math.max(0, Math.min(rij - 1, y / VAK - .5)), r = Math.floor(fy), r2 = Math.min(rij - 1, r + 1), v = fy - r;
    for (let x = 0; x < w; x++, i++) { const fx = Math.max(0, Math.min(kol - 1, x / VAK - .5)), k = Math.floor(fx), k2 = Math.min(kol - 1, k + 1), u = fx - k, licht = (papier[r * kol + k] * (1 - u) + papier[r * kol + k2] * u) * (1 - v) + (papier[r2 * kol + k] * (1 - u) + papier[r2 * kol + k2] * u) * v; kracht[i] = 1 - grijs[i] / licht; }
  }
  // Vlekken: aaneengesloten stukken inkt.
  const van = new Int32Array(w * h), stapel = [], vlekken = [null];
  for (let s = 0; s < w * h; s++) {
    if (van[s] || kracht[s] < FLAUW) continue; const nr = vlekken.length, m = { n: 0, top: 0, x0: w, y0: h, x1: 0, y1: 0 }; vlekken.push(m); van[s] = nr; stapel.push(s);
    while (stapel.length) {
      const i = stapel.pop(), x = i % w, y = (i - x) / w; m.n++; if (kracht[i] > m.top) m.top = kracht[i]; if (x < m.x0) m.x0 = x; if (x > m.x1) m.x1 = x; if (y < m.y0) m.y0 = y; if (y > m.y1) m.y1 = y;
      for (let a = Math.max(0, y - 1); a <= Math.min(h - 1, y + 1); a++) for (let b = Math.max(0, x - 1); b <= Math.min(w - 1, x + 1); b++) { const j = a * w + b; if (!van[j] && kracht[j] >= FLAUW) { van[j] = nr; stapel.push(j); } }
    }
  }
  const echt = vlekken.map((m) => !!m && m.n >= 12 && m.top >= VOL && !(m.x0 === 0 || m.y0 === 0 || m.x1 === w - 1 || m.y1 === h - 1)), grootste = Math.max(0, ...vlekken.map((m, i) => (echt[i] ? m.n : 0)));
  let x0 = w, y0 = h, x1 = -1, y1 = -1, inkt = 0; const kleur = [0, 0, 0]; let kn = 0;
  vlekken.forEach((m, i) => { if (!echt[i]) return; if (m.n < grootste / 150) { echt[i] = false; return; } inkt += m.n; x0 = Math.min(x0, m.x0); y0 = Math.min(y0, m.y0); x1 = Math.max(x1, m.x1); y1 = Math.max(y1, m.y1); });
  if (x1 - x0 < 16 || inkt < 60 || inkt > w * h * .35) return null;
  for (let i = 0; i < w * h; i++) if (echt[van[i]] && kracht[i] >= VOL) { kn++; for (let c = 0; c < 3; c++) kleur[c] += data[i * 4 + c]; }
  x0 = Math.max(0, x0 - 2); y0 = Math.max(0, y0 - 2); const b = Math.min(w, x1 + 3) - x0, l = Math.min(h, y1 + 3) - y0, uit = new Uint8ClampedArray(b * l * 4), vast = kleur.map((c) => c / kn * .8);
  for (let y = 0; y < l; y++) for (let x = 0; x < b; x++) { const i = (y + y0) * w + x + x0; if (!echt[van[i]]) continue; const o = (y * b + x) * 4; uit[o] = vast[0]; uit[o + 1] = vast[1]; uit[o + 2] = vast[2]; uit[o + 3] = Math.min(1, (kracht[i] - FLAUW) / (VOL - FLAUW)) * 255; }
  return { data: uit, width: b, height: l, x: x0, y: y0 };
}
