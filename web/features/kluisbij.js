import { icoon } from "/shared/iconen.js";

/**
 * Je Kluis in Bestanden (src/kluis/plek.ts). De Kluis is een eigen pagina, want alleen daar is de sleutel: hier staan dus alleen de weg erheen, de
 * Kluismappen met hun slotje, en hoeveel er nog op slot moet.
 */
const adres = (waar = "") => `/kluis/?van=bestanden${waar ? `#${waar}` : ""}`;
export const naarKluis = (waar) => { location.href = adres(waar); };

/** De regel boven je bestanden; met een zoekterm: verder zoeken in de Kluis. Die term gaat niet mee naar je cloud. */
export function kluisRij(kluis, q, esc) {
  if (!kluis) return "";
  const [waar, naam, uitleg] = q ? [`zoek/${encodeURIComponent(q)}`, "Zoeken in je Kluis", "Je toestel zoekt, je cloud ziet dit niet"]
    : ["", "Kluis", kluis.wacht === 1 ? "1 bestand kan op slot" : kluis.wacht ? `${kluis.wacht} bestanden kunnen op slot` : "Op slot, alleen jij kunt erbij"];
  return `<li><a class="file-row" id="${q ? "kluisZoek" : "kluisRij"}" href="${esc(adres(waar))}"><span class="tegel">${icoon("slot")}</span><span class="grow"><b>${naam}</b><small>${uitleg}</small></span></a></li>`;
}
/** Boven een map die bij een Kluismap hoort. */
export const kluisNoot = (id) => `Wat hier staat is nog niet op slot. Dat gebeurt zodra je je Kluis opent. <a href="${adres(`map-bij/${Number(id)}`)}">Nu op slot zetten</a>`;

const regel = (waar, icon, tekst) => `<li><a class="meer-row" href="${adres(waar)}" data-close>${icoon(icon)}<span class="grow">${tekst}</span></a></li>`;
/** Bij Meer voor een map of bestand van jezelf. `formulieren` = dat onderdeel staat aan. */
export function kluisActies(f, formulieren) {
  if (f.kluis) return regel(`map-bij/${f.id}`, "slot", "Openen in je Kluis") + `<li><button type="button" class="meer-row" data-act="inzien">${icoon("map")}<span class="grow">Wat nog niet op slot staat</span></button></li>` + regel(`map-uit/${f.id}`, "map", "Weer een gewone map van maken");
  return (formulieren && f.soort === "application/pdf" ? regel(`formulieren/${f.id}`, "schrijf", "Formulier invullen") : "") + regel(`${f.isMap ? "opslot" : "bestand"}/${f.id}`, "slot", "Op slot zetten in je Kluis");
}
