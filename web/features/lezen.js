import { icoon } from "/shared/iconen.js";

/**
 * Een geopend bericht op de telefoon: de tekst krijgt het scherm (shared/lezen.css). Van alles over de afzender blijft één regel
 * over; een tik daarop toont de adressen, de volledige datum, het gesprek en de knop voor een label.
 */
function createLezen({ esc }) {
  const reader = document.querySelector("#reader");
  reader.addEventListener("click", (e) => {
    const knop = e.target.closest(".lees-kort"); if (!knop) return;
    knop.setAttribute("aria-expanded", String(reader.classList.toggle("meer")));
  });
  return {
    /** De ene regel onder het onderwerp, met rondje en datum zoals in de lijst. Een nieuw bericht begint ingeklapt. */
    kort(m, rondje, datum, knoppen = "") {
      reader.classList.remove("meer");
      const aantal = m.thread.length > 1 ? `<span class="lees-aantal">${m.thread.length} berichten</span>` : "";
      return `<div class="lees-rij"><button type="button" class="lees-kort" aria-expanded="false" title="Afzender en datum">${rondje}<b>${esc(m.from_name || m.from_addr)}</b>${aantal}<span>${esc(datum)}</span>${icoon("rechts", "klein")}</button>${knoppen}<button type="button" class="ghost icoonknop" data-samenvat aria-label="Samenvatten">${icoon("samenvatten")}</button></div>`;
    },
  };
}

/** Hoe dit onderdeel in de app komt: zie index.js. */
export const onderdeel = { maak: createLezen };
