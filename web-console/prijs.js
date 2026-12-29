// Waar het geld van een pakket heen gaat, zoals de aanbieder het laat zien (src/broker/prijs/kosten.ts).
import { eurStr } from "./basis.js";

const DELEN = [["servers", "Servers"], ["opslag", "Opslag"], ["betaling", "Betaling en domeinnaam"], ["vergoeding", "Vergoeding voor de aanbieder"], ["btw", "Btw"], ["totaal", "Samen per maand"]];
const bedrag = (v) => "€ " + String(v).replace(".", ",");

/** `pakketten`: [{ title, verdeling }]. Leeg als de aanbieder niets laat zien. */
export function geldHtml(pakketten, esc) {
  const met = (pakketten ?? []).filter((p) => p.verdeling);
  if (!met.length) return "";
  // Rekent de aanbieder een domeinnaam apart, dan zit hij er bij een gratis adres niet in.
  const zonder = met.every((p) => p.verdeling.zonderDomein);
  // Bij een jaar vast gaan de bedragen over het hele jaar.
  const kop = (k, naam) => (k === "totaal" && met.every((p) => p.jaar?.tot) ? "Samen voor het jaar" : k === "betaling" && zonder ? "Betaling" : naam);
  return `<details class="kort geld"><summary>Waar je geld heen gaat</summary><table>
    ${met.length > 1 ? `<thead><tr><td></td>${met.map((p) => `<th scope="col">${esc(p.title)}</th>`).join("")}</tr></thead>` : ""}
    <tbody>${DELEN.map(([k, naam]) => `<tr><th scope="row">${kop(k, naam)}</th>${met.map((p) => `<td>${bedrag(p.verdeling[k])}</td>`).join("")}</tr>`).join("")}</tbody></table>
    <p class="muted"><small>De kosten zijn een schatting.</small></p></details>`;
}

const viaAanbieder = (m) => m === "register" || m === "transfer";
/** Rekent de aanbieder een domeinnaam apart (src/broker/prijs/domeinnaam.ts), dan zijn dit de prijzen met die van jou erin. */
export const metDomeinnaam = (pakketten, m) => (viaAanbieder(m) ? pakketten.map((x) => ({ ...x, ...x.metDomein })) : pakketten);
export const domeinRegel = (info, m) => (info?.domeinPrijs && viaAanbieder(m) ? `<br><small>Je domeinnaam kost ${eurStr({ value: info.domeinPrijs })} per maand. Dat zit in de prijzen hierboven.</small>` : "");
