import { MENU } from "./menu.js";

/**
 * Schermen die een blok zijn in een lijst van Instellingen, in plaats van een eigen scherm (`binnen` in menu.js). Zo openen de instellingen van een app de keuzes zelf en niet
 * eerst een lijst met één regel. Hun adres blijft werken: #instellingen/mailgedrag opent Instellingen van Mail met dat blok open.
 */
export const BINNEN = new Map(Object.entries(MENU).flatMap(([lijst, m]) => m.regels.filter((r) => r.binnen).map((r) => [r.sec, { lijst, r }])));
/** Achter de naam van een blok hoe het ervoor staat, zoals Aan of Gekoppeld: dan hoef je het niet open te klappen om dat te zien. */
export function blokStand(root, tekst) {
  const kop = root.parentElement?.closest("[data-blok]")?.firstElementChild; if (!kop) return;
  let el = kop.querySelector(".fold-state"); if (!el) { el = document.createElement("span"); el.className = "fold-state"; kop.append(" ", el); }
  if (el.textContent !== tekst) el.textContent = tekst;
}
/** Op welk scherm je dan bent. */
export const schermVan = (sec) => BINNEN.get(sec)?.lijst ?? sec;
