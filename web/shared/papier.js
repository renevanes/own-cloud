/** Hoe we over een papier praten: op het scherm van Papieren en op Vandaag. */
export function dagTekst(dag, jaar = false) {
  const [j, m, d] = dag.split("-").map(Number); return new Date(j, m - 1, d).toLocaleDateString("nl-NL", { day: "numeric", month: "long", ...(jaar || j !== new Date().getFullYear() ? { year: "numeric" } : {}) });
}
/** Wat er staat te gebeuren (src/papieren/termijn.ts). Leeg als het papier geen einddatum heeft. */
export function wat(s, soort) {
  if (s.wat === "opzeggen") return `Opzeggen kan tot en met ${dagTekst(s.uiterlijk)}`;
  if (s.wat === "eind") return soort === "rekening" ? `Betalen kan tot en met ${dagTekst(s.eind)}` : soort === "garantie" ? `Garantie tot en met ${dagTekst(s.eind)}` : `Loopt tot en met ${dagTekst(s.eind)}`;
  if (s.wat === "opgezegd") return `Opgezegd, stopt na ${dagTekst(s.eind)}`;
  if (s.wat === "voorbij") return `Afgelopen op ${dagTekst(s.eind)}`;
  return s.wat === "doorlopend" ? "Loopt door, je kunt altijd opzeggen" : "";
}
export const standTekst = (p) => (p.vervangen ? "Vervangen door een nieuwer papier" : wat(p.stand, p.soort));
