/**
 * De versleuteling die KeePass gebruikt en die een browser niet zelf kent: ChaCha20, Salsa20 en Twofish. Alleen om een bestand te
 * openen dat je binnenhaalt; je kluis zelf gebruikt dit niet.
 */
const links = (x, n) => (x << n) | (x >>> (32 - n));
const woorden = (b) => { const v = new DataView(b.buffer, b.byteOffset, b.byteLength); return Uint32Array.from({ length: b.byteLength >> 2 }, (_, i) => v.getUint32(i * 4, true)); };

/** Een stroom: geeft een functie die steeds de volgende bytes ontsleutelt, op volgorde. `blok` maakt 64 bytes uit de teller. */
function stroom(blok) {
  let rest = new Uint8Array(0), teller = 0;
  return (data) => {
    const uit = new Uint8Array(data.length);
    for (let i = 0; i < data.length;) { if (!rest.length) rest = blok(teller++); const n = Math.min(rest.length, data.length - i); for (let j = 0; j < n; j++) uit[i + j] = data[i + j] ^ rest[j]; rest = rest.subarray(n); i += n; }
    return uit;
  };
}
const VAST = woorden(new TextEncoder().encode("expand 32-byte k"));
/** Tel de begintoestand erbij op en maak er bytes van. */
function klaar(x, begin) { const uit = new Uint8Array(64), v = new DataView(uit.buffer); for (let i = 0; i < 16; i++) v.setUint32(i * 4, (x[i] + begin[i]) >>> 0, true); return uit; }

/** ChaCha20 (RFC 8439): sleutel van 32 bytes, nonce van 12. */
export function chacha20(sleutel, nonce) {
  const begin = new Uint32Array(16); begin.set(VAST); begin.set(woorden(sleutel), 4); begin.set(woorden(nonce), 13);
  const kwart = (x, a, b, c, d) => { x[a] += x[b]; x[d] = links(x[d] ^ x[a], 16); x[c] += x[d]; x[b] = links(x[b] ^ x[c], 12); x[a] += x[b]; x[d] = links(x[d] ^ x[a], 8); x[c] += x[d]; x[b] = links(x[b] ^ x[c], 7); };
  return stroom((n) => {
    begin[12] = n; const x = begin.slice();
    for (let r = 0; r < 10; r++) { kwart(x, 0, 4, 8, 12); kwart(x, 1, 5, 9, 13); kwart(x, 2, 6, 10, 14); kwart(x, 3, 7, 11, 15); kwart(x, 0, 5, 10, 15); kwart(x, 1, 6, 11, 12); kwart(x, 2, 7, 8, 13); kwart(x, 3, 4, 9, 14); }
    return klaar(x, begin);
  });
}
/** Salsa20: sleutel van 32 bytes, nonce van 8. */
export function salsa20(sleutel, nonce) {
  const k = woorden(sleutel), iv = woorden(nonce), begin = Uint32Array.of(VAST[0], k[0], k[1], k[2], k[3], VAST[1], iv[0], iv[1], 0, 0, VAST[2], k[4], k[5], k[6], k[7], VAST[3]);
  const kwart = (x, a, b, c, d) => { x[b] ^= links((x[a] + x[d]) | 0, 7); x[c] ^= links((x[b] + x[a]) | 0, 9); x[d] ^= links((x[c] + x[b]) | 0, 13); x[a] ^= links((x[d] + x[c]) | 0, 18); };
  return stroom((n) => {
    begin[8] = n; const x = begin.slice();
    for (let r = 0; r < 10; r++) { kwart(x, 0, 4, 8, 12); kwart(x, 5, 9, 13, 1); kwart(x, 10, 14, 2, 6); kwart(x, 15, 3, 7, 11); kwart(x, 0, 1, 2, 3); kwart(x, 5, 6, 7, 4); kwart(x, 10, 11, 8, 9); kwart(x, 15, 12, 13, 14); }
    return klaar(x, begin);
  });
}

// ───────── Twofish ─────────

const Q = [["817d6f320b59eca4", "ecb81235f4a6709d", "ba5e6d90c8f32471", "d7f4126e9b3085ca"], ["28bdf76e31940ac5", "1e2b4c376da5f908", "4c75169a0ed82b3f", "b951c3de647f208a"]].map((t) => {
  const s = t.map((r) => [...r].map((c) => parseInt(c, 16))), ror = (x) => ((x >> 1) | (x << 3)) & 15;
  return Uint8Array.from({ length: 256 }, (_, x) => {
    let a = x >> 4, b = x & 15;
    for (const n of [0, 2]) { const c = a ^ b, d = a ^ ror(b) ^ ((8 * a) & 15); a = s[n][c]; b = s[n + 1][d]; }
    return (b << 4) | a;
  });
});
const maal = (a, b, p) => { let r = 0; for (; b; b >>= 1) { if (b & 1) r ^= a; a <<= 1; if (a & 256) a ^= p; } return r; };
const MDS = [[0x01, 0xef, 0x5b, 0x5b], [0x5b, 0xef, 0xef, 0x01], [0xef, 0x5b, 0x01, 0xef], [0xef, 0x01, 0xef, 0x5b]];
const RS = [[0x01, 0xa4, 0x55, 0x87, 0x5a, 0x58, 0xdb, 0x9e], [0xa4, 0x56, 0x82, 0xf3, 0x1e, 0xc6, 0x68, 0xe5], [0x02, 0xa1, 0xfc, 0xc1, 0x47, 0xae, 0x3d, 0x19], [0xa4, 0x55, 0x87, 0x5a, 0x58, 0xdb, 0x9e, 0x03]];
/** Welke van de twee tabellen er per byte en per stap aan de beurt is, bij een sleutel van 32 bytes. */
const VOLG = [[1, 1, 0, 0, 1], [0, 1, 1, 0, 0], [0, 0, 0, 1, 1], [1, 0, 1, 1, 0]];
/** Per byte een tabel met het hele stuk h(X, L) al uitgerekend. `l` = vier woorden van vier bytes. */
function tabellen(l) {
  return [0, 1, 2, 3].map((b) => Uint32Array.from({ length: 256 }, (_, x) => {
    const q = VOLG[b]; let y = Q[q[0]][x] ^ l[3][b]; y = Q[q[1]][y] ^ l[2][b]; y = Q[q[2]][y] ^ l[1][b]; y = Q[q[3]][y] ^ l[0][b]; y = Q[q[4]][y];
    return (maal(MDS[0][b], y, 0x169) | (maal(MDS[1][b], y, 0x169) << 8) | (maal(MDS[2][b], y, 0x169) << 16) | (maal(MDS[3][b], y, 0x169) << 24)) >>> 0;
  }));
}
const h = (t, x) => t[0][x & 255] ^ t[1][(x >>> 8) & 255] ^ t[2][(x >>> 16) & 255] ^ t[3][x >>> 24];
/** Twofish-CBC ontsleutelen (sleutel van 32 bytes), met de aanvulling eraf. null = de sleutel past niet. */
export function twofishOpen(sleutel, iv, data) {
  if (!data.length || data.length % 16) return null;
  const deel = (n) => [...sleutel.subarray(n * 4, n * 4 + 4)], even = tabellen([deel(0), deel(2), deel(4), deel(6)]), oneven = tabellen([deel(1), deel(3), deel(5), deel(7)]);
  const s = [3, 2, 1, 0].map((i) => RS.map((r) => r.reduce((som, x, n) => som ^ maal(x, sleutel[i * 8 + n], 0x14d), 0))), g = tabellen(s), K = new Uint32Array(40);
  for (let i = 0; i < 20; i++) { const a = h(even, (2 * i * 0x01010101) >>> 0), b = links(h(oneven, ((2 * i + 1) * 0x01010101) >>> 0), 8); K[2 * i] = a + b; K[2 * i + 1] = links((a + 2 * b) | 0, 9); }
  const uit = new Uint8Array(data.length), v = new DataView(uit.buffer), c = woorden(data); let vorig = woorden(iv);
  for (let p = 0; p < c.length; p += 4) {
    let r0 = c[p] ^ K[4], r1 = c[p + 1] ^ K[5], r2 = c[p + 2] ^ K[6], r3 = c[p + 3] ^ K[7];
    for (let r = 15; r >= 0; r--) {
      const t0 = h(g, r0 >>> 0), t1 = h(g, links(r1, 8) >>> 0);
      r2 = links(r2, 1) ^ ((t0 + t1 + K[2 * r + 8]) | 0);
      r3 ^= (t0 + 2 * t1 + K[2 * r + 9]) | 0; r3 = links(r3, 31);
      if (r) [r0, r1, r2, r3] = [r2, r3, r0, r1];
    }
    [r0 ^ K[0], r1 ^ K[1], r2 ^ K[2], r3 ^ K[3]].forEach((x, i) => v.setUint32((p + i) * 4, (x ^ vorig[i]) >>> 0, true));
    vorig = c.subarray(p, p + 4);
  }
  const n = uit.at(-1); return n >= 1 && n <= 16 && uit.subarray(-n).every((x) => x === n) ? uit.subarray(0, -n) : null;
}
