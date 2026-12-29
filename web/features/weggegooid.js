/** "Wat je weggooide" bij Back-ups (src/cluster/weggegooid.ts): wat er van weggegooide foto's, mail en bestanden nog in je back-ups staat, en wanneer het echt weg gaat. */
import { vlag } from "/shared/soevereiniteit.js";
import { bytes } from "/shared/weergave.js";
import { dag, nf } from "./backupdoelen.js";

/** De keuzes bij Regels (src/bewaren.ts). */
const BLIJFT = { 0: "Altijd", 183: "Een half jaar", 365: "Een jaar", 730: "Twee jaar" }, GEWOON = 365;
const SOORT = { fotos: "Foto's en video's", mail: "Mail en bijlagen", bestanden: "Bestanden", anders: "Kluis, voorbeelden en overig" };
export const KOP = "Wat je weggooide";
let gekozen = 0;

/** Een andere tijd bekijken, zonder iets te kiezen. */
export const kiesProef = (n) => { gekozen = n; };

export function weggegooid(d, esc) {
  const { dagen, plekken } = d ?? {}; if (!plekken?.length) return "";
  const kijk = gekozen || dagen || GEWOON, mag = !!dagen && kijk === dagen;
  const plek = (p) => {
    const [n, b] = p.klaar[kijk] ?? [0, 0], eerst = p.eerst + kijk * 864e5, soorten = Object.keys(SOORT).filter((s) => p.soorten[s]);
    const wat = !p.aantal ? "Hier staat niets meer van wat je weggooide." : n ? `Lang genoeg weg: ${nf(n)}, samen ${bytes(b)}.` : p.vast?.[0] === p.aantal ? "" : `Er is nog niets lang genoeg weg. De eerste gaat rond ${dag(eerst)}.`;
    return `<li><span class="grow"><b>${vlag(p.land)} ${esc(p.naam)}</b>${p.aantal ? `<small>${nf(p.aantal)} bestanden, samen ${bytes(p.bytes)}. ${soorten.map((s) => `${SOORT[s]}: ${nf(p.soorten[s][0])}, ${bytes(p.soorten[s][1])}.`).join(" ")}</small>` : ""}${wat ? `<small>${wat}</small>` : ""}
      ${p.vast ? `<small>Blijft zolang je een losse back-up bewaart die ze nodig heeft: ${nf(p.vast[0])}, samen ${bytes(p.vast[1])}.</small>` : ""}
      ${mag && p.eigen ? "<small>Deze machine ruimt zelf op. Wat weg mag ligt daar eerst nog 30 dagen apart.</small>" : mag && p.dicht && n ? "<small>Je cloud mag hier zelf niets wissen. Zo kan een inbreker je back-up niet weggooien. Wissen doe jij hier met je eigen sleutel in Beheer, bij Back-ups opruimen.</small>" : ""}</span></li>`;
  };
  return `<h3 data-teken="prullenbak" data-state="${BLIJFT[dagen]}">${KOP}</h3>
    <p>${dagen ? `Foto's, mail en bestanden die uit de prullenbak zijn, blijven nog ${BLIJFT[dagen].toLowerCase()} in je back-ups. Daarna gaan ze ook daar voorgoed weg.` : "Is iets uit de prullenbak, dan staat het nog in je back-ups. Daar gaat nu nooit iets van weg."} <a href="#instellingen/afspraken">Kiezen doe je bij Regels</a></p>
    <label class="bs-filter">Kijk wat er weg zou gaan na<select data-wegna>${Object.entries(BLIJFT).filter(([n]) => n > 0).map(([n, t]) => `<option value="${n}" ${Number(n) === kijk ? "selected" : ""}>${t}</option>`).join("")}</select></label>
    <ul class="feature-list" data-weggegooid>${plekken.map(plek).join("")}</ul>
    <details><summary>Goed om te weten</summary><ul>
      <li>De tijd telt vanaf de dag dat je cloud zag dat niets het bestand meer gebruikt. Welke naam het had, weet hij dan niet meer.</li>
      <li>Zet je een back-up terug van langer geleden, dan ontbreken daarin de foto's, mail en bestanden die gewist zijn.</li>
      <li>Namen, onderwerpen, afspraken en contacten staan in de back-ups van je gegevens zelf. Hoe lang die blijven, kies je bij Hoe lang ze blijven.</li>
      <li>Een kopie op je eigen NAS ruim je zelf op.</li>
    </ul></details>`;
}
