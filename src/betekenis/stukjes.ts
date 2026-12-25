/**
 * Tekst opdelen in de woordstukjes die het zoekmodel kent (SentencePiece Unigram, zoals XLM-RoBERTa): de verdeling waarvan de scores
 * samen het hoogst zijn. Alleen wat dit model nodig heeft; betekenis-proef vergelijkt de uitkomst met de officiële bibliotheek.
 */
import fs from "node:fs";
import { leesStukjes } from "../photos/inhoud/woordstukjes.js";

const BEGIN = 0, EINDE = 2, ONBEKEND = 3, LENGTE = 480;
export class Stukjes {
  private readonly stukjes: Map<string, { id: number; score: number }>;
  private readonly langste: number; private readonly onbekend: number;
  constructor(bestand: string) {
    this.stukjes = leesStukjes(fs.readFileSync(bestand));
    for (const s of ["<unk>", "<s>", "</s>"]) this.stukjes.delete(s);
    let lang = 1, laagste = 0; for (const [t, s] of this.stukjes) { lang = Math.max(lang, t.length); laagste = Math.min(laagste, s.score); }
    this.langste = lang; this.onbekend = laagste - 10;
  }

  /** De nummers zoals het model ze kent: één hoger dan in het woordenbestand. */
  splits(tekst: string): number[] {
    const t = `▁${tekst.normalize("NFKC").replace(/[\s\u200b\ufeff]+/g, " ").trim().replaceAll(" ", "▁")}`; if (t === "▁") return [];
    const n = t.length, beste = new Float64Array(n + 1).fill(-Infinity), van = new Int32Array(n + 1), id = new Int32Array(n + 1); beste[0] = 0;
    for (let i = 0; i < n; i++) {
      if (beste[i] === -Infinity) continue;
      const teken = String.fromCodePoint(t.codePointAt(i)!).length; let los = false;
      for (let j = i + teken; j <= Math.min(n, i + this.langste); j++) {
        const s = this.stukjes.get(t.slice(i, j)); if (!s) continue;
        if (j === i + teken) los = true;
        if (beste[i] + s.score > beste[j]) { beste[j] = beste[i] + s.score; van[j] = i; id[j] = s.id + 1; }
      }
      const j = i + teken; if (!los && beste[i] + this.onbekend > beste[j]) { beste[j] = beste[i] + this.onbekend; van[j] = i; id[j] = ONBEKEND; }
    }
    const uit: number[] = [];
    for (let j = n; j > 0; j = van[j]) if (!(id[j] === ONBEKEND && uit.at(-1) === ONBEKEND)) uit.push(id[j]); // onbekende tekens achter elkaar tellen als één
    return uit.reverse();
  }
  voorModel(tekst: string): BigInt64Array { return BigInt64Array.from([BEGIN, ...this.splits(tekst).slice(0, LENGTE), EINDE], BigInt); }
}
