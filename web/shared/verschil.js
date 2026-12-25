/**
 * Twee teksten vergelijken per woord. Rekent alleen, zonder scherm. `a` en `b` zijn lijsten woorden; het antwoord is een lijst plekken
 * { a: [van, tot], b: [van, tot] }: wat er in a stond en wat er in b voor in de plaats kwam. null = te veel verschillen om iets aan te hebben.
 */
const MAX_VERSCHIL = 3000;
export function verschil(a, b) {
  let voor = 0, na = 0; while (voor < a.length && voor < b.length && a[voor] === b[voor]) voor++;
  while (na < a.length - voor && na < b.length - voor && a[a.length - 1 - na] === b[b.length - 1 - na]) na++;
  const n = a.length - voor - na, m = b.length - voor - na; if (!n && !m) return []; if (!n || !m) return [{ a: [voor, voor + n], b: [voor, voor + m] }];
  // Myers: het kleinste aantal woorden weg en erbij. v[k] is hoe ver je in a komt op diagonaal k.
  const max = Math.min(n + m, MAX_VERSCHIL), v = new Int32Array(2 * max + 3), spoor = []; let d = 0, klaar = false;
  for (; d <= max && !klaar; d++) {
    spoor.push(v.slice(max + 1 - d - 1, max + 1 + d + 2));
    for (let k = -d; k <= d; k += 2) {
      const o = max + 1 + k; let x = k === -d || (k !== d && v[o - 1] < v[o + 1]) ? v[o + 1] : v[o - 1] + 1, y = x - k;
      while (x < n && y < m && a[voor + x] === b[voor + y]) { x++; y++; } v[o] = x; if (x >= n && y >= m) { klaar = true; break; }
    }
  }
  if (!klaar) return null;
  const stappen = []; let x = n, y = m;
  for (d--; d > 0; d--) {
    const oud = spoor[d], bij = (k) => oud[k + d + 1], k = x - y, vorige = k === -d || (k !== d && bij(k - 1) < bij(k + 1)) ? k + 1 : k - 1, px = bij(vorige), py = px - vorige;
    stappen.push(vorige > k ? { a: [px, px], b: [py, py + 1] } : { a: [px, px + 1], b: [py, py] }); x = px; y = py;
  }
  // Losse woorden vlak bij elkaar horen bij dezelfde wijziging.
  const uit = [];
  for (const s of stappen.reverse()) { const l = uit.at(-1); if (l && s.a[0] - l.a[1] <= 2 && s.b[0] - l.b[1] <= 2) { l.a[1] = s.a[1]; l.b[1] = s.b[1]; } else uit.push({ a: [...s.a], b: [...s.b] }); }
  return uit.map((s) => ({ a: s.a.map((i) => i + voor), b: s.b.map((i) => i + voor) }));
}

/** Twee even grote beelden ({ data, width, height }): welk deel anders is, met die plekken in een nieuw beeld rood gemaakt. */
export function beeldVerschil(a, b, uit) {
  const { width: w, height: h } = a, grijs = (d, i) => (d[i] * 77 + d[i + 1] * 151 + d[i + 2] * 28) >> 8, anders = new Uint8Array(w * h);
  // Een haartje verschoven is niet anders: telt pas als er ook vlak ernaast niets op lijkt.
  const lijkt = (p, q, x, y) => { const g = grijs(p.data, (y * w + x) * 4); for (let j = Math.max(0, y - 1); j <= Math.min(h - 1, y + 1); j++) for (let i = Math.max(0, x - 1); i <= Math.min(w - 1, x + 1); i++) if (Math.abs(grijs(q.data, (j * w + i) * 4) - g) < 70) return true; return false; };
  let n = 0; for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (!lijkt(a, b, x, y) || !lijkt(b, a, x, y)) { anders[y * w + x] = 1; n++; }
  for (let i = 0, j = 0; i < anders.length; i++, j += 4) { const licht = 160 + grijs(b.data, j) * 95 / 255; uit.data[j] = anders[i] ? 214 : licht; uit.data[j + 1] = anders[i] ? 32 : licht; uit.data[j + 2] = anders[i] ? 32 : licht; uit.data[j + 3] = 255; }
  return n / anders.length;
}
