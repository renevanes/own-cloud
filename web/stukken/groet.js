import { groet } from "/shared/voorkant.js";

/** Goedemorgen, met de datum erbij. */
export const stuk = {
  scherm: ["vandaag"], dekt: ["ochtend"],
  maak(el) { el.innerHTML = `<div class="stuk-kopdag"></div><h3 class="groet-groot"></h3>`; return { kop: el.firstElementChild, teken(d) { el.lastElementChild.textContent = groet(new Date(d.nu).getHours()); } }; },
};
