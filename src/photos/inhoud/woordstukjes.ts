/**
 * Een zoekzin opdelen in de woordstukjes die het zoekmodel kent (SentencePiece BPE, tokenizer.model van SigLIP 2).
 * Alleen wat dit model nodig heeft: kleine letters, spaties als ▁, onbekende tekens als losse bytes, en 64 plaatsen met een
 * eindteken erachter. fotozoek-proef vergelijkt de uitkomst met de officiële bibliotheek.
 */
import fs from "node:fs";

export const LENGTE = 64;
const LEEG = 0, EINDE = 1, ONBEKEND = 3;

/** De stukjes met hun score uit het protobuf-bestand: veld 1 = stukje { 1: tekst, 2: score }. */
export function leesStukjes(b: Buffer): Map<string, { id: number; score: number }> {
  const uit = new Map<string, { id: number; score: number }>();
  let at = 0, id = 0;
  const getal = () => { let n = 0, keer = 1; for (;;) { const c = b[at++]; if (c === undefined) throw new Error("Het woordenbestand is beschadigd"); n += (c & 127) * keer; if (c < 128) return n; keer *= 128; } };
  const slaOver = (soort: number) => { if (soort === 0) getal(); else if (soort === 1) at += 8; else if (soort === 5) at += 4; else if (soort === 2) { const n = getal(); at += n; } else throw new Error("Het woordenbestand is beschadigd"); };
  while (at < b.length) {
    const kop = getal();
    if (kop !== 10) { slaOver(kop & 7); continue; }
    const lengte = getal(), einde = at + lengte;
    let tekst = "", score = 0;
    while (at < einde) {
      const veld = getal();
      if (veld === 10) { const n = getal(); tekst = b.toString("utf8", at, at + n); at += n; }
      else if (veld === 21) { score = b.readFloatLE(at); at += 4; }
      else slaOver(veld & 7);
    }
    if (!uit.has(tekst)) uit.set(tekst, { id, score });
    id++;
  }
  return uit;
}

export class Woordstukjes {
  private readonly stukjes: Map<string, { id: number; score: number }>;
  constructor(bestand: string) { this.stukjes = leesStukjes(fs.readFileSync(bestand)); }

  /** De nummers van de stukjes, zonder eindteken en zonder aanvulling. */
  splits(zin: string): number[] {
    let delen = [...zin.normalize("NFC").toLowerCase().trim().replace(/\s+/g, " ").replaceAll(" ", "▁")];
    // Steeds de twee buren samenvoegen die samen het hoogst scoren, tot er niets meer past.
    for (;;) {
      let beste = -1, hoogste = -Infinity;
      for (let i = 0; i + 1 < delen.length; i++) {
        const s = this.stukjes.get(delen[i] + delen[i + 1]);
        if (s && s.score > hoogste) { hoogste = s.score; beste = i; }
      }
      if (beste < 0) break;
      delen = [...delen.slice(0, beste), delen[beste] + delen[beste + 1], ...delen.slice(beste + 2)];
    }
    return delen.flatMap((d) => {
      const s = this.stukjes.get(d);
      return s ? [s.id] : [...Buffer.from(d)].map((c) => this.stukjes.get(`<0x${c.toString(16).toUpperCase().padStart(2, "0")}>`)?.id ?? ONBEKEND);
    });
  }

  voorModel(zin: string): BigInt64Array {
    const uit = new BigInt64Array(LENGTE).fill(BigInt(LEEG));
    const ids = [...this.splits(zin.slice(0, 300)).slice(0, LENGTE - 1), EINDE];
    ids.forEach((n, i) => { uit[i] = BigInt(n); });
    return uit;
  }
}
