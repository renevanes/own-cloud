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

/**
 * Waar de ruimte voor is. post: nieuwe mail, wat je zelf schrijft en verstuurt, en kleine dingen zonder bestand. nieuw: foto's en bestanden die iemand er
 * nu bij zet. oud: alles wat al ergens anders staat en kan wachten, zoals oude mail, een import en bestanden van een andere dienst.
 */
export type Voor = "post" | "nieuw" | "oud";
/**
 * Zoveel blijft er vrij: dit deel van de schijf, en nooit meer dan het tweede getal. Zo stopt oud het eerst, dan nieuw, en gaat nieuwe mail het langst
 * door. Dit is de enige plek waar dat staat: moet nieuw tegelijk met oud wachten, geef het dan dezelfde getallen.
 */
const VRIJ: Record<Voor, [deel: number, hooguit: number]> = { post: [0.03, 1e9], nieuw: [0.05, 2e9], oud: [0.1, 5e9] };
const MINSTENS = 64 * 1024 ** 2;
/** Zoveel laten grote acties altijd vrij; voor alles wat geen bestand binnenhaalt is dat 3%, en nooit meer dan 1 GB. */
export const houdVrij = (totaal: number, voor: Voor = "post") => { const [deel, hooguit] = VRIJ[voor]; return Math.min(hooguit, Math.round(totaal * deel)); };
/** Hoeveel er nog bij kan voordat dit moet wachten. Onder nul: er kan niets meer bij. */
export const ruimteVoor = (r: Ruimte, voor: Voor) => r.vrij - Math.max(MINSTENS, houdVrij(r.totaal, voor));
/** Is er niet meer over dan dat? Niet te meten telt als ruimte genoeg. */
export function schijfVol(map: string): boolean {
  const r = schijfmeter.ruimte(map);
  return !!r && r.vrij < houdVrij(r.totaal);
}
/** Dezelfde code als het systeem zelf geeft bij een volle schijf, zodat iedereen die dat al afhandelt dit ook begrijpt (work.ts). */
export class SchijfVol extends Error { code = "ENOSPC"; constructor(tekst = "te weinig ruimte op de schijf") { super(tekst); } }
/** Er past niets meer bij van wat kan wachten. De zin zegt waar, en wat je kunt doen. */
export class ServerVol extends SchijfVol { statusCode = 507; }
/** Hele zinnen, anders zijn ze niet te vertalen. Zonder `server` gaat het over de enige server. */
export const wachtZin = (eigenaar: boolean, server?: string) => (!eigenaar ? "Een server van je cloud is bijna vol. Vraag de eigenaar om ruimte te maken. Daarna gaat het vanzelf verder. Nieuwe mail komt gewoon binnen."
  : server ? `Op ${server} is niet genoeg ruimte vrij. Maak ruimte of neem een grotere server. Daarna gaat het vanzelf verder. Nieuwe mail komt gewoon binnen.`
    : "Op je server is niet genoeg ruimte vrij. Maak ruimte of neem een grotere server. Daarna gaat het vanzelf verder. Nieuwe mail komt gewoon binnen.");
export function eisRuimte(map: string) { if (schijfVol(map)) throw new SchijfVol(); }
