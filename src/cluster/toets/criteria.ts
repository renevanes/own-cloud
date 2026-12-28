/**
 * Waarop je cloud aanbieders beoordeelt. Dit is de enige lijst: het scherm, de eisen per profiel en het advies volgen er vanzelf uit.
 *
 * Een criterium erbij: één blok hier, met zijn punten, en de feiten per aanbieder in feiten.ts. Zolang een profiel er niets over zegt
 * (eisen.ts) wordt het alleen getoond, dus een nieuw criterium verandert nooit ongevraagd een advies. Werkwijze: AANBIEDERS-TOETSEN.md.
 *
 * Dit bestand laadt niets.
 */
export type Cijfer = "goed" | "redelijk" | "zwak" | "onbekend";
/** Wat we van één punt weten. Weten we het niet, dan staat het punt er niet. */
export type Stand = "ja" | "deels" | "nee";
/** `zwaar`: een "nee" maakt het hele criterium zwak. */
export interface Punt { id: string; naam: string; zwaar?: boolean }
export interface Criterium { id: string; naam: string; waarom: string; meten: string; punten: Punt[] }

export const CRITERIA: Criterium[] = [
  { id: "soevereiniteit", naam: "Soevereiniteit", waarom: "Wie de eigenaar is, bepaalt welk land gegevens kan opeisen.",
    meten: "We kijken wie de eigenaar is, onder welk recht die valt, en of het bedrijf ook buiten Europa zit.", punten: [] },
  { id: "security", naam: "Beveiliging", waarom: "Een inbraak bij je aanbieder raakt ook jouw cloud.",
    meten: "We kijken naar onafhankelijke keuringen en naar datalekken in de laatste twee jaar.", punten: [
      { id: "iso", naam: "Keurmerk voor beveiliging (ISO 27001)" },
      { id: "keuring", naam: "Zwaardere keuring (C5, SOC 2 of SecNumCloud)" },
      { id: "lek", naam: "Geen groot datalek in twee jaar", zwaar: true }] },
  { id: "betrouwbaar", naam: "Betrouwbaarheid", waarom: "Hoe vaker een aanbieder uitvalt, hoe vaker je reserve het moet overnemen.",
    meten: "We kijken wat de aanbieder belooft, of hij storingen openbaar maakt, en hoe het laatste jaar ging.", punten: [
      { id: "belofte", naam: "Belooft minstens 99,9%, met geld terug" },
      { id: "status", naam: "Laat storingen openbaar zien" },
      { id: "storing", naam: "Geen grote storing in een jaar" }] },
  { id: "prijs", naam: "Prijs", waarom: "Wat je elke maand betaalt.",
    meten: "Je cloud vergelijkt de goedkoopste server die groot genoeg is, uit zijn eigen prijslijst. Van een aanbieder zonder sleutel is de prijs niet bekend.", punten: [] },
  { id: "privacy", naam: "Privacy en contract", waarom: "Staan er gegevens van anderen in je cloud, dan moet dit volgens de privacywet geregeld zijn.",
    meten: "We kijken of er een verwerkersovereenkomst is, of je ziet wie er meewerkt, en of gegevens in Europa blijven.", punten: [
      { id: "verwerker", naam: "Verwerkersovereenkomst", zwaar: true },
      { id: "lijst", naam: "Openbare lijst van wie er meewerkt" },
      { id: "europa", naam: "Gegevens blijven in Europa" }] },
  { id: "vertrek", naam: "Makkelijk weg kunnen", waarom: "Dan kun je altijd overstappen, ook als de prijs of de eigenaar verandert.",
    meten: "We kijken wat het kost om al je gegevens op te halen, en of je vastzit aan een contract.", punten: [
      { id: "ophalen", naam: "Gegevens ophalen kost weinig" },
      { id: "looptijd", naam: "Geen lang contract" }] },
];
export const CRITERIUM = Object.fromEntries(CRITERIA.map((c) => [c.id, c])) as Record<string, Criterium>;

/** Hoeveel maanden een voorval meetelt. Daarna verdwijnt het vanzelf uit de score; het blijft in voorvallen.ts staan. */
export const TELT_MEE = { lek: 24, storing: 12 } as const;

/**
 * De vaste regel van punten naar een cijfer. Niemand vult een cijfer in.
 *   zwak      een zwaar punt is "nee", of er klopt minder dan de helft
 *   onbekend  van meer dan de helft van de punten weten we niets
 *   goed      alles is bekend, niets is "nee" en hooguit één punt is "deels"
 *   redelijk  de rest
 */
export function cijfer(c: Pick<Criterium, "punten">, standen: Record<string, Stand | undefined>): Cijfer {
  const bekend = c.punten.flatMap((p) => (standen[p.id] ? [{ p, s: standen[p.id]! }] : []));
  if (bekend.some(({ p, s }) => p.zwaar && s === "nee")) return "zwak";
  if (!bekend.length || bekend.length < c.punten.length / 2) return "onbekend";
  const som = bekend.reduce((a, { s }) => a + (s === "ja" ? 1 : s === "deels" ? 0.5 : 0), 0) / bekend.length;
  if (som < 0.5) return "zwak";
  return bekend.length === c.punten.length && bekend.every(({ s }) => s !== "nee") && bekend.filter(({ s }) => s === "deels").length <= 1 ? "goed" : "redelijk";
}
