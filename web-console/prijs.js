// Waar het geld van een pakket heen gaat, zoals de aanbieder het laat zien (src/broker/prijs/kosten.ts).
const DELEN = [["servers", "Servers"], ["opslag", "Opslag"], ["betaling", "Betaling en domeinnaam"], ["vergoeding", "Vergoeding voor de aanbieder"], ["btw", "Btw"], ["totaal", "Samen per maand"]];
const bedrag = (v) => "€ " + String(v).replace(".", ",");

/** `pakketten`: [{ title, verdeling }]. Leeg als de aanbieder niets laat zien. */
export function geldHtml(pakketten, esc) {
  const met = (pakketten ?? []).filter((p) => p.verdeling);
  if (!met.length) return "";
  // Bij een jaar vast gaan de bedragen over het hele jaar.
  const kop = (k, naam) => (k === "totaal" && met.every((p) => p.jaar?.tot) ? "Samen voor het jaar" : naam);
  return `<details class="kort geld"><summary>Waar je geld heen gaat</summary><table>
    ${met.length > 1 ? `<thead><tr><td></td>${met.map((p) => `<th scope="col">${esc(p.title)}</th>`).join("")}</tr></thead>` : ""}
    <tbody>${DELEN.map(([k, naam]) => `<tr><th scope="row">${kop(k, naam)}</th>${met.map((p) => `<td>${bedrag(p.verdeling[k])}</td>`).join("")}</tr>`).join("")}</tbody></table>
    <p class="muted"><small>De kosten zijn een schatting.</small></p></details>`;
}
