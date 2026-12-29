/**
 * Wat het filter geleerd heeft van één postvak: hoe vaak elk kenmerk voorkwam in goede mail en in spam. De som erachter is die van Gary Robinson
 * ("A statistical approach to the spam problem", Linux Journal 107): uit de kenmerken die het meeste zeggen volgt een kans. Alleen het gewicht van
 * iets wat zelden voorkwam rekenen we anders. Iedereen heeft veel meer goede mail dan spam, en dan zegt een woord dat één keer in goede mail stond weinig.
 *
 * Er staan geen woorden in, alleen een getal per kenmerk. Het geheel is een paar honderd kB, past in één rij en is te lezen zonder het uit te pakken.
 */
import { promisify } from "node:util";
import { gunzipSync, gzip } from "node:zlib";

/** Zoveel kenmerken onthouden we hooguit. Bij meer valt weg wat maar één keer voorkwam. */
export const HOOGUIT = 60_000;
/** Zoveel berichten van elke soort zijn nodig voordat het meetelt, en vanaf hoeveel spam het in zijn eentje mag beslissen. */
export const NODIG = { goed: 20, spam: 8, zeker: 25 };
/** Bij zoveel berichten telt alles nog maar half. */
export const VERGEET = 6000;
const MAX = 65_535;

/** FNV-1a, 32 bits. */
export function nummer(k: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < k.length; i++) { h ^= k.charCodeAt(i); h = Math.imul(h, 0x01000193); }
  h ^= h >>> 15; h = Math.imul(h, 0x2c1b3c6d); h ^= h >>> 12;
  return h >>> 0;
}

export class Model {
  /** Oplopend gesorteerd; `goed[i]` en `spam[i]` horen bij `nr[i]`. */
  constructor(readonly aantalGoed = 0, readonly aantalSpam = 0, private nr = new Uint32Array(0), private goed = new Uint16Array(0), private spam = new Uint16Array(0)) {}

  static lees(b: Buffer): Model {
    const d = gunzipSync(b), n = d.readUInt32LE(12), uit = new Uint8Array(d.length - 16); uit.set(d.subarray(16));
    if (d.readUInt32LE(0) !== 1 || uit.length !== n * 8) throw new Error("Onbekende vorm");
    return new Model(d.readUInt32LE(4), d.readUInt32LE(8), new Uint32Array(uit.buffer, 0, n), new Uint16Array(uit.buffer, n * 4, n), new Uint16Array(uit.buffer, n * 6, n));
  }
  bewaar(): Promise<Buffer> {
    const kop = Buffer.alloc(16); [1, this.aantalGoed, this.aantalSpam, this.nr.length].forEach((x, i) => kop.writeUInt32LE(x, i * 4));
    return promisify(gzip)(Buffer.concat([kop, ...[this.nr, this.goed, this.spam].map((a) => Buffer.from(a.buffer, a.byteOffset, a.byteLength))]), { level: 6 });
  }
  get grootte() { return this.nr.length; }
  get genoeg() { return this.aantalGoed >= NODIG.goed && this.aantalSpam >= NODIG.spam; }

  private zoek(n: number): number {
    let laag = 0, hoog = this.nr.length - 1;
    while (laag <= hoog) { const m = (laag + hoog) >> 1; if (this.nr[m] === n) return m; if (this.nr[m] < n) laag = m + 1; else hoog = m - 1; }
    return -1;
  }

  /** Een nieuw model met deze berichten erbij (`keer` 1) of er weer uit (`keer` -1). */
  met(berichten: { kenmerken: Iterable<string>; spam: boolean; keer: 1 | -1 }[]): Model {
    const erbij = new Map<number, [number, number]>(); let g = this.aantalGoed, s = this.aantalSpam;
    for (const b of berichten) {
      if (b.spam) s += b.keer; else g += b.keer;
      for (const k of b.kenmerken) { const n = nummer(k), r = erbij.get(n); if (r) r[b.spam ? 1 : 0] += b.keer; else erbij.set(n, b.spam ? [0, b.keer] : [b.keer, 0]); }
    }
    // Wat al bekend was staat op volgorde. Alleen het nieuwe sorteren en ertussen ritsen: dit loopt bij elke tik op Spam, in de cloud zelf.
    const nieuw = Uint32Array.from(erbij.keys()).sort(), ruim = this.nr.length + nieuw.length, nr = new Uint32Array(ruim), goed = new Uint16Array(ruim), spam = new Uint16Array(ruim);
    // Af en toe telt alles nog maar half: wat je van je mail vindt verandert, en spam ook.
    const half = g + s > VERGEET ? 1 : 0, keer = (x: number) => Math.max(0, Math.min(MAX, x)) >> half;
    let n = 0;
    const zet = (k: number, a: number, b: number) => { const x = keer(a), y = keer(b); if (x || y) { nr[n] = k; goed[n] = x; spam[n] = y; n++; } };
    for (let i = 0, j = 0; i < this.nr.length || j < nieuw.length;) {
      const oud = i < this.nr.length ? this.nr[i] : Infinity, k = j < nieuw.length ? nieuw[j] : Infinity, [a, b] = k <= oud ? erbij.get(k)! : [0, 0];
      if (oud <= k) { zet(oud, this.goed[i] + a, this.spam[i] + b); i++; } else zet(k, a, b);
      if (k <= oud) j++;
    }
    for (let onder = 1; n > HOOGUIT; onder++) {
      let weg = n - HOOGUIT, m = 0;
      for (let i = 0; i < n; i++) { if (weg > 0 && goed[i] + spam[i] <= onder) { weg--; continue; } nr[m] = nr[i]; goed[m] = goed[i]; spam[m] = spam[i]; m++; }
      n = m;
    }
    return new Model(Math.max(0, g) >> half, Math.max(0, s) >> half, nr.slice(0, n), goed.slice(0, n), spam.slice(0, n));
  }

  /** Hoe erg dit kenmerk op spam wijst, van 0 tot 1. Zelden gezien = dicht bij een half. */
  private weegt(k: string): number {
    const i = this.zoek(nummer(k)); if (i < 0) return 0.5;
    const erbij = 1 / (this.aantalGoed + this.aantalSpam), pg = this.goed[i] / this.aantalGoed + erbij, ps = this.spam[i] / this.aantalSpam + erbij;
    return ps / (pg + ps);
  }
  /** Kwam dit al voor in goede mail? */
  inGoed(k: string): boolean { const i = this.zoek(nummer(k)); return i >= 0 && this.goed[i] > 0; }
  /** Al vaker in goede mail, en nooit in spam. */
  vertrouwd(k: string): boolean { const i = this.zoek(nummer(k)); return i >= 0 && this.goed[i] >= 3 && !this.spam[i]; }
  /** De kans op spam, of null als er nog te weinig geleerd is. `woorden`: wat het zwaarst telde, voor de uitleg. */
  kans(kenmerken: Iterable<string>): { kans: number; woorden: string[] } | null {
    if (!this.genoeg) return null;
    const alles: { k: string; p: number; d: number }[] = [];
    for (const k of kenmerken) { const p = this.weegt(k), d = Math.abs(p - 0.5); if (d >= 0.1) alles.push({ k, p, d }); }
    alles.sort((a, b) => b.d - a.d); const top = alles.slice(0, 150);
    if (!top.length) return { kans: 0.5, woorden: [] };
    let ls = 0, lg = 0; for (const { p } of top) { ls += Math.log(1 - p); lg += Math.log(p); }
    const s = 1 - chi2(-2 * ls, 2 * top.length), g = 1 - chi2(-2 * lg, 2 * top.length);
    return { kans: (s - g + 1) / 2, woorden: top.filter((t) => t.p > 0.8).slice(0, 12).map((t) => t.k) };
  }
}

/** De kans op minstens deze waarde bij een chi-kwadraatverdeling met een even aantal vrijheidsgraden. */
export function chi2(x: number, v: number): number {
  const m = x / 2; let term = Math.exp(-m), som = term;
  // Bij grote getallen is e^-m nul: dan met logaritmen.
  if (term > 0) { for (let i = 1; i < v / 2; i++) { term *= m / i; som += term; } return Math.min(1, som); }
  let log = -m, top = -Infinity; const logs = [log];
  for (let i = 1; i < v / 2; i++) { log += Math.log(m / i); logs.push(log); if (log > top) top = log; }
  return Math.min(1, Math.exp(top) * logs.reduce((n, l) => n + Math.exp(l - top), 0));
}
