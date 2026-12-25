// taal: niet vertalen, hier staat alleen rekenwerk.
/**
 * Hoort in een doorlopende microfoonstroom de stukjes waarin iemand praat. Overgenomen uit René Tools (SleepDetect.java): per blokje van
 * 20 ms de energie tussen 300 en 3400 Hz, met als ruis het zachtste moment van de laatste acht seconden. Een ventilator wordt zo vanzelf
 * stilte. Een stukje begint als 4 van de laatste 10 blokjes er duidelijk bovenuit komen, met 2 seconden voorloop, en eindigt na 1,5
 * seconde stilte.
 */
const VOORLOOP = 100, STIL = 75, NALOOP = 25, MIN_LUID = 15, MAX = 60 * 50, ZACHT = -62;
function filter(hoog, f, hz) {
  const w = (2 * Math.PI * f) / hz, cos = Math.cos(w), al = Math.sin(w) / (2 * 0.7071), a0 = 1 + al, b0 = hoog ? (1 + cos) / 2 : (1 - cos) / 2, b1 = hoog ? -(1 + cos) : 1 - cos, a1 = (-2 * cos) / a0, a2 = (1 - al) / a0;
  let x1 = 0, x2 = 0, y1 = 0, y2 = 0; return (x) => { const y = (b0 * x + b1 * x1 + b0 * x2) / a0 - a1 * y1 - a2 * y2; x2 = x1; x1 = x; y2 = y1; y1 = y; return y; };
}
const db = (kwadraat) => 10 * Math.log10(kwadraat + 1e-12);

/** gevoelig: 1 = hoort veel (8 dB), 2 = gewoon (12), 3 = alleen duidelijk (16). `stukje` krijgt { pcm, begin (ms), duur (ms), luid (dB) }. */
export function maakOor({ hz = 16_000, gevoelig = 2, stukje }) {
  const N = Math.round(hz / 50), marge = gevoelig <= 1 ? 8 : gevoelig >= 3 ? 16 : 12, hp = filter(true, 300, hz), lp = filter(false, 3400, hz);
  let rest = new Float32Array(N), vol = 0, nr = 0, warm = 50, blok = Infinity, inBlok = 0, ruis = -50, nu = null, niveau = -90; const minima = [], ring = [], recent = [];
  const klaar = () => { const c = nu; nu = null; recent.length = 0; if (c.luid < MIN_LUID) return; const pcm = new Float32Array(c.delen.length * N); c.delen.forEach((d, i) => pcm.set(d, i * N)); stukje({ pcm, begin: c.begin * 20, duur: c.delen.length * 20, luid: Math.round(c.piek) }); };
  function voer(f) {
    let alles = 0, band = 0; for (const x of f) { alles += x * x; const y = lp(hp(x)); band += y * y; } const b = db(band / N), t = db(alles / N); nr++; niveau = b;
    blok = Math.min(blok, b); if (++inBlok >= 25) { minima.push(blok); if (minima.length > 16) minima.shift(); inBlok = 0; blok = Infinity; }
    ruis = Math.max(Math.min(blok, ...minima) + 1.5, -90); if (warm > 0) warm--;
    const luid = warm <= 0 && b > ruis + marge && b > ZACHT; recent.push(luid); if (recent.length > 10) recent.shift();
    if (!nu) {
      if (recent.filter(Boolean).length < 4) { ring.push(f); if (ring.length > VOORLOOP) ring.shift(); return; }
      nu = { begin: nr - 1 - ring.length, delen: [...ring, f], luid: 1, stil: 0, piek: t }; ring.length = 0; return;
    }
    nu.delen.push(f); nu.piek = Math.max(nu.piek, t); if (luid) { nu.luid++; nu.stil = 0; } else nu.stil++;
    if (nu.stil >= STIL + NALOOP || nu.delen.length >= MAX) klaar();
  }
  return {
    hoor(s) { for (let i = 0; i < s.length;) { const n = Math.min(N - vol, s.length - i); rest.set(s.subarray(i, i + n), vol); vol += n; i += n; if (vol === N) { voer(rest); rest = new Float32Array(N); vol = 0; } } },
    /** Een lopend stukje afmaken. */
    stop() { if (nu) klaar(); },
    get hoortIets() { return !!nu; }, get niveau() { return Math.max(0, Math.min(1, (niveau - ruis) / 40)); },
  };
}

// ───────── Bewaren: wav met 8 bits per meting (µ-law), de helft van gewoon wav en overal af te spelen ─────────

function mu(x) {
  let s = Math.max(-32635, Math.min(32635, Math.round(x * 32767))); const teken = s < 0 ? 0x80 : 0; s = Math.abs(s) + 132; let e = 7; for (let m = 0x4000; e > 0 && !(s & m); m >>= 1) e--;
  return ~(teken | (e << 4) | ((s >> (e + 3)) & 15)) & 255;
}
export const naarMu = (pcm) => Uint8Array.from(pcm, mu);
export const KOP = 58;
export function wavMu(stukken, hz) {
  const n = stukken.reduce((s, x) => s + x.length, 0), b = new Uint8Array(KOP + n + (n & 1)), v = new DataView(b.buffer), t = (p, s) => [...s].forEach((c, i) => { b[p + i] = c.charCodeAt(0); });
  t(0, "RIFF"); v.setUint32(4, b.length - 8, true); t(8, "WAVEfmt "); v.setUint32(16, 18, true); v.setUint16(20, 7, true); v.setUint16(22, 1, true); v.setUint32(24, hz, true); v.setUint32(28, hz, true); v.setUint16(32, 1, true); v.setUint16(34, 8, true);
  t(38, "fact"); v.setUint32(42, 4, true); v.setUint32(46, n, true); t(50, "data"); v.setUint32(54, n, true); let p = KOP; for (const s of stukken) { b.set(s, p); p += s.length; } return b;
}
