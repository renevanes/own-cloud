// taal: niet vertalen, want de woorden zijn Nederlands en Engels door elkaar om bestandsnamen mee te herkennen
/**
 * Soorten documenten waarvan je kiest of ze in Bestanden of in je Kluis horen. Een soort herken je aan woorden in de naam van het bestand; hoe een
 * soort heet staat in web/shared/kluissoorten.js. Een kort woord (id, bsn) telt alleen als het los staat, een langer woord ook aan het begin van een ander
 * woord: "paspoort" vindt "Paspoortkopie.pdf", maar "akte" vindt "aktetas.jpg" niet.
 */
import { plat } from "../plat.js";

export const SOORTEN = {
  identiteit: ["paspoort", "passport", "id kaart", "idkaart", "id kopie", "id bewijs", "id card", "identiteit", "identity", "rijbewijs", "verblijfsvergunning", "bsn", "geboorteakte"],
  codes: ["wachtwoord", "password", "herstelcode", "herstelsleutel", "herstelblad", "recovery code", "recovery key", "pincode", "pukcode", "backupcodes"],
  medisch: ["medisch", "medical", "medicijn", "medicatie", "ziekenhuis", "hospital", "huisarts", "diagnose", "bloeduitslag", "labuitslag", "verwijsbrief", "patient", "vaccinatie"],
  akten: ["testament", "levenstestament", "akte", "notaris", "volmacht", "huwelijksakte", "samenlevingscontract", "erfenis", "echtscheiding"],
  geld: ["loonstrook", "salaris", "payslip", "jaaropgave", "belasting", "aangifte", "aanslag", "bankafschrift", "rekeningafschrift", "pensioen", "hypotheek"],
  wonen: ["huurcontract", "koopcontract", "koopakte", "polis", "verzekering", "insurance", "taxatie"],
} as const satisfies Record<string, readonly string[]>;
export type Soort = keyof typeof SOORTEN | "eigen";
/** De soorten van Papieren (src/papieren/soorten.ts) die hier ook bestaan. Bij de rest kijken we naar de naam. */
export const VAN_PAPIER: Record<string, Soort | undefined> = { zorg: "medisch", akte: "akten", belasting: "geld", bank: "geld", rekening: "geld", wonen: "wonen", verzekering: "wonen" };

const KORT = 4;
/** "Mijn ID-kaart_2025.pdf" wordt " mijn id kaart pdf ": elk woord begint met een spatie, en een cijfer plakt niet aan een woord vast. */
const los = (s: string) => ` ${plat(s).replace(/[^\p{L}]+/gu, " ").trim()} `;
/** Na `los` staan er alleen nog letters en spaties in een woord, dus er is niets dat in een patroon iets anders betekent. */
const patroon = (woorden: readonly string[]) => {
  const l = woorden.map(los).filter((w) => w.trim()).map((w) => (w.trim().length <= KORT ? w : w.trimEnd()));
  return l.length ? new RegExp(l.join("|"), "u") : null;
};
const VAST = Object.entries(SOORTEN).map(([soort, woorden]) => [soort as Soort, patroon(woorden)!] as const);

/** Zoekt bij een naam de soort. Je eigen woorden gaan voor. Maak hem één keer voor een hele lijst. */
export function soortZoeker(eigen: readonly string[] = []): (naam: string) => Soort | null {
  const mijn = patroon(eigen);
  return (naam) => { const n = los(naam); return mijn?.test(n) ? "eigen" : VAST.find(([, p]) => p.test(n))?.[0] ?? null; };
}
/** Wat iemand zelf intypt, met komma's of regels ertussen. */
export const eigenWoorden = (tekst: string) => [...new Map(tekst.split(/[,;\n]/).map((w) => [los(w), w.trim()] as const).filter(([l]) => l.trim()).reverse()).values()].reverse().slice(0, 50);
