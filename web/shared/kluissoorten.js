/**
 * Soorten documenten waarvan je kiest of ze in Bestanden of in je Kluis horen. Aan welke woorden een soort te herkennen is staat in src/kluis/soorten.ts,
 * met dezelfde ids. `map` = hoe de map in je Kluis heet waar ze in komen.
 */
export const KLUISSOORTEN = {
  identiteit: { naam: "Paspoort, ID-kaart en rijbewijs", map: "Identiteitsbewijzen" },
  codes: { naam: "Wachtwoorden en codes", map: "Codes" },
  medisch: { naam: "Medisch", map: "Medisch" },
  akten: { naam: "Akten en testament", map: "Akten" },
  geld: { naam: "Loon, belasting en bank", map: "Geld" },
  wonen: { naam: "Huis en verzekeringen", map: "Huis en verzekeringen" },
  eigen: { naam: "Je eigen woorden", map: "Op slot" },
};
/** Hoe het werkt zolang je niets kiest; hetzelfde als in src/kluis/gedrag.ts. */
export const KLUISSTANDAARD = { hoe: "mappen", origineel: "prullenbak", erbij: "ja", identiteit: "kluis", codes: "kluis", medisch: "kluis", akten: "kluis", eigen: "kluis", geld: "bestanden", wonen: "bestanden", formulier: "laatst", idkopie: "laatst" };
