import { hulpAdres } from "/shared/hulpadres.js";
import { icoon } from "/shared/iconen.js";

/**
 * De uitleg bij het scherm waar je bent, op de openbare site (shared/hulpadres.js kiest de pagina). Hij staat in het menu achter de naam van de app (appmenu.js),
 * en op het inlogscherm onder de knoppen. Er gaat alleen de naam van een pagina mee, niets over jou of je cloud. Zonder `adres` is het het scherm dat je ziet.
 */
export function uitlegLink(klasse, teken, tekst, adres) {
  const a = document.createElement("a"), woord = document.createElement("span"); a.className = klasse; a.target = "_blank"; a.rel = "noopener noreferrer"; if (teken) a.innerHTML = icoon(teken); woord.textContent = tekst; a.append(woord);
  // Ook bij het openen nog eens kijken waar je bent: een scherm kan onderweg zijn adres veranderen.
  a.zet = () => { a.href = hulpAdres(adres ?? (location.hash || "#vandaag")); }; for (const e of ["pointerdown", "click"]) a.addEventListener(e, a.zet); a.zet(); return a;
}
function maak() {
  const inloggen = document.createElement("p"); inloggen.append(uitlegLink("login-hulp", "", "Hulp bij inloggen", "#inloggen")); document.querySelector("#loginKeuzes").after(inloggen);
  return {};
}

/** Hoe dit onderdeel in de app komt: zie index.js. */
export const onderdeel = { maak };
