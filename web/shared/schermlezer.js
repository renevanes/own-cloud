/**
 * Elk venster vertelt een schermlezer hoe het heet zodra het opent: de naam is het kopje dat erin staat. Een nieuw venster hoeft dus
 * niets te doen, behalve een kopje hebben. Heeft het er geen, zet dan data-titel op wat er bovenaan staat of geef het zelf een aria-label.
 * knopiconen.js zet dit aan, dus het werkt in de app, de Kluis, Beheer en de Dienst. test/helpers/voorlezen.ts kijkt het na.
 */
const volgt = new WeakSet();

/** De tekst van het eerste kopje dat je ziet. */
export function kopVan(venster) {
  for (const h of venster.querySelectorAll("h1, h2, h3, h4, [data-titel]")) { const tekst = h.textContent.replace(/\s+/g, " ").trim(); if (tekst && !h.closest("[hidden]")) return tekst; }
  return "";
}
function noem(venster) { const naam = kopVan(venster); if (naam && naam !== venster.getAttribute("aria-label")) venster.setAttribute("aria-label", naam); }

/** Eén keer per pagina. */
export function noemVensters() {
  const open = HTMLDialogElement.prototype.showModal;
  HTMLDialogElement.prototype.showModal = function (...a) {
    // Wat zelf al een naam heeft houdt die. Verandert de inhoud terwijl het openstaat (het laadde nog), dan verandert de naam mee.
    if (volgt.has(this)) noem(this);
    else if (!this.hasAttribute("aria-label") && !this.hasAttribute("aria-labelledby")) { volgt.add(this); noem(this); new MutationObserver(() => { if (this.open) noem(this); }).observe(this, { childList: true, subtree: true, characterData: true }); }
    return open.apply(this, a);
  };
}
