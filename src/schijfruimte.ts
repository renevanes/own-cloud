/**
 * Hoeveel er nog bij kan op de schijf, en waar de cloud stopt. Een schijf die helemaal volloopt legt alles tegelijk stil: de database, het
 * terughalen, het bijwerken en het systeem eronder. Daarom blijft er altijd een stukje vrij waar grote dingen niet aan mogen komen.
 * Alleen meten: dit draait ook vóór het terughalen, dus zonder database. Ruimte maken staat in cluster/plaats.ts.
 */
import fs from "node:fs";
import path from "node:path";

export interface Ruimte { totaal: number; vrij: number }
/** Te vervangen in tests. Bij een proef met echte processen (EIGEN_SCHIJF_PROEF=1) geldt schijf-proef.json van die server, als dat er is. */
export const schijfmeter = {
  ruimte(map: string): Ruimte | null {
    try {
      const proef = process.env.EIGEN_SCHIJF_PROEF === "1" ? path.join(process.env.DATA_DIR ?? "", "schijf-proef.json") : "";
      if (proef && fs.existsSync(proef)) return JSON.parse(fs.readFileSync(proef, "utf8")) as Ruimte;
      const s = fs.statfsSync(map); return { totaal: s.blocks * s.bsize, vrij: s.bavail * s.bsize };
    } catch { return null; }
  },
};

/** Zoveel laten grote acties altijd vrij: 3%, en nooit meer dan 1 GB. */
export const houdVrij = (totaal: number) => Math.min(1e9, Math.round(totaal * 0.03));
/** Is er niet meer over dan dat? Niet te meten telt als ruimte genoeg. */
export function schijfVol(map: string): boolean {
  const r = schijfmeter.ruimte(map);
  return !!r && r.vrij < houdVrij(r.totaal);
}
/** Dezelfde code als het systeem zelf geeft bij een volle schijf, zodat iedereen die dat al afhandelt dit ook begrijpt (work.ts). */
export class SchijfVol extends Error { code = "ENOSPC"; constructor(tekst = "te weinig ruimte op de schijf") { super(tekst); } }
export function eisRuimte(map: string) { if (schijfVol(map)) throw new SchijfVol(); }
