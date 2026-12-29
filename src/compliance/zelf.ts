/**
 * Hoe zelfstandig je cloud aan Compliance werkt. De eigenaar kiest dat per soort werk: vanzelf, klaarzetten en wachten op een ja, of niets doen. De beginstand
 * is de keuze van Rene van 28-12-2026: meten en bewijs gaan vanzelf, de rest staat klaar.
 *
 * Een tekst legt je cloud nooit zelf vast, en een AI ook niet. Een auditor vraagt of jullie echt zo werken, en dat weet alleen een mens.
 */
import { getSetting, setSetting } from "../db.js";

export type Niveau = "zelf" | "klaar" | "uit";
export type Werk = "bewijs" | "lijsten" | "instellingen" | "toegang" | "teksten" | "herinneren" | "nieuws";
interface Soort { id: Werk; naam: string; begin: Niveau; /** Wat er bij elke keuze gebeurt. Wat hier niet staat, kan niet. */ zo: Partial<Record<Niveau, string>> }
export const NIVEAUS: Record<Niveau, string> = { zelf: "Gaat vanzelf", klaar: "Staat klaar, jij keurt goed", uit: "Doe ik zelf" };
export const WERK: Soort[] = [
  { id: "bewijs", naam: "Bewijs bewaren", begin: "zelf", zo: { zelf: "Elke maand bewaart je cloud wat hij zag. Bij een voorval bewaart hij meteen wat er in de logboeken stond.", uit: "Je cloud meet wel, maar bewaart alleen wanneer er iets veranderde." } },
  { id: "lijsten", naam: "Lijsten laten kloppen", begin: "klaar", zo: { zelf: "Verandert er iets in je cloud, dan past hij de lijst aan. Wat jij zelf invulde blijft staan.", klaar: "Verandert er iets in je cloud, dan zie je wat er in de lijst anders moet.", uit: "Je houdt de lijsten zelf bij." } },
  { id: "instellingen", naam: "Instellingen veiliger zetten", begin: "klaar", zo: { zelf: "Je cloud zet een veilige instelling zelf aan, ook voor de andere mensen in je cloud.", klaar: "Je ziet welke instelling beter kan, en zet hem met één knop aan.", uit: "Je kijkt zelf bij Regels." } },
  { id: "toegang", naam: "Vergeten toestellen afsluiten", begin: "klaar", zo: { zelf: "Een toestel dat twee maanden niet gebruikt is, wordt vanzelf afgesloten.", klaar: "Je ziet welke toestellen al twee maanden niet gebruikt zijn, en sluit ze met één knop af.", uit: "Je kijkt zelf bij de toestellen." } },
  { id: "herinneren", naam: "Mensen herinneren aan de afspraken", begin: "klaar", zo: { zelf: "Wie de afspraken of lessen nog niet deed, krijgt elke maand een bericht in de lijst met meldingen.", klaar: "Je ziet wie nog niet klaar is, en herinnert iedereen met één knop.", uit: "Je vraagt het de mensen zelf." } },
  { id: "nieuws", naam: "Nieuws over lekken lezen", begin: "zelf", zo: { zelf: "Je cloud leest elke dag de adviezen van het Nationaal Cyber Security Centrum. Gaat er een over iets wat jullie gebruiken, dan staat het bij je taken.", uit: "Je cloud leest niets. Je volgt het nieuws zelf." } },
  { id: "teksten", naam: "Teksten voorbereiden", begin: "klaar", zo: { klaar: "Er staat een tekst klaar met wat je cloud al weet. Jij past hem aan en legt hem vast.", uit: "Je begint met een leeg veld." } },
];

const lees = <V>(sleutel: string, anders: V): V => { try { return (JSON.parse(getSetting(sleutel) ?? "") as V) ?? anders; } catch { return anders; } };
export const niveau = (id: Werk): Niveau => { const s = WERK.find((w) => w.id === id)!, n = lees<Partial<Record<Werk, Niveau>>>("compliance_zelf", {})[id]; return n && s.zo[n] ? n : s.begin; };
/** Geeft terug of dit kon. */
export function zetNiveau(id: string, n: string): boolean {
  const s = WERK.find((w) => w.id === id); if (!s || !Object.hasOwn(s.zo, n)) return false;
  setSetting("compliance_zelf", JSON.stringify({ ...lees("compliance_zelf", {}), [id]: n })); return true;
}

/** Wie er meeschrijft: het eigen model, niemand, of een AI van buiten die de eigenaar zelf koppelde (dan staat hier het nummer van die koppeling). */
export const aiKeuze = (): string => getSetting("compliance_ai") || "eigen";
export const zetAiKeuze = (w: string) => setSetting("compliance_ai", w);
