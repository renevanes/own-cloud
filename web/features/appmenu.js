import { uitlegLink } from "./uitleg.js";

/** Schermen waarvan de keuzes in een eigen venster zitten: de knop op het scherm zelf, die hier uit beeld is en door het menu wordt ingedrukt. */
const vind = (s) => document.querySelector(s), OP_SCHERM = { thuis: () => vind("#thuisKeuzes"), werk: () => vind("#werkKeuzes"), deel: () => document.querySelector("#tab-deel > [data-deel]:not([hidden]) .ds-tandwiel") };

/**
 * Het menu achter de naam van de app, linksboven op elk scherm: de instellingen van deze app, verversen en de uitleg. Rechtsboven staat wat voor je hele
 * cloud geldt (zoeken, assistent, meldingen, instellingen). Allebei op dezelfde plek in elke stijl, op de telefoon en op de computer (keuze van Rene,
 * 29-12-2026). Welke instellingen bij welke app horen staat in shared/menu.js. Opmaak: shared/appmenu.css.
 */
function maak(_, delen) {
  const $ = vind, knop = $("#appMenuKnop"), menu = $("#appMenu"), instellen = $("#appInstellen"), ververs = menu.querySelector("[data-ververs]");
  const uitleg = uitlegLink("meer-row", "vraagteken", ""); uitleg.id = "appUitleg"; ververs.after(uitleg);
  const zet = (el, tekst) => { const s = el.querySelector("span"); if (s.textContent !== tekst) s.textContent = tekst; };
  let tab = null, keuzes = null;

  /** Hoe de app heet: zoals op zijn knop in de balk. Een lade dieper (een map, een klant) staat er boven het scherm iets anders. */
  const naam = () => $(`.tabs [data-tab="${tab === "deel" ? `deel-${location.hash.split("/")[1]}` : tab}"] span`)?.textContent ?? "";
  function vul() {
    const heet = naam(), scherm = tab === "instellingen", diep = !!location.hash.split("/")[1], eigen = OP_SCHERM[tab]?.(); keuzes = OP_SCHERM[tab] ? eigen && !eigen.hidden && { doe: () => eigen.click() } : delen.menu.vanApp(tab);
    instellen.hidden = !keuzes; zet(instellen, keuzes?.naam ?? `Instellingen van ${heet}`);
    zet(uitleg, scherm || !heet || tab === "meer" && diep ? "Uitleg over dit scherm" : `Uitleg over ${heet}`); uitleg.zet();
    menu.setAttribute("aria-label", heet ? `Menu van ${heet}` : "Menu");
  }
  // Een app uit de winkel wordt pas opgehaald als je hem opent, en Werk en Thuis laten hun knop pas zien als hun gegevens er zijn: komt die terwijl het
  // menu al openstaat, dan komt de regel erbij.
  const later = new MutationObserver(vul), kijk = () => { vul(); later.disconnect(); if (OP_SCHERM[tab]) later.observe($(`#tab-${tab}`), { childList: true, subtree: true, attributeFilter: ["hidden"] }); };
  knop.onclick = () => { kijk(); menu.showModal(); knop.setAttribute("aria-expanded", "true"); };
  menu.addEventListener("close", () => { later.disconnect(); knop.setAttribute("aria-expanded", "false"); });
  // Naast het menu tikken sluit het, en een keuze ook.
  menu.addEventListener("click", (e) => { if (e.target === menu || e.target.closest("a, button")) menu.close(); });
  instellen.onclick = () => (keuzes.doe ? keuzes.doe() : (location.hash = keuzes.href));

  return { /** Er staat een ander scherm. Wie heel snel is heeft het menu al open voor dat bekend is. */ open(nu) { tab = nu; knop.setAttribute("aria-label", naam() ? `Menu van ${naam()}` : "Menu"); if (menu.open) kijk(); } };
}

/** Hoe dit onderdeel in de app komt: zie index.js. */
export const onderdeel = { maak };
