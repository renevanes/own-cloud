const groet = (ms) => { const uur = new Date(ms).getHours(); return uur < 6 ? "Goedenacht" : uur < 12 ? "Goedemorgen" : uur < 18 ? "Goedemiddag" : "Goedenavond"; };

/** Goedemorgen, met de datum erbij. */
export const stuk = {
  scherm: ["vandaag"], dekt: ["ochtend"],
  maak(el) { el.innerHTML = `<div class="stuk-kopdag"></div><h3 class="groet-groot"></h3>`; return { kop: el.firstElementChild, teken(d) { el.lastElementChild.textContent = groet(d.nu); } }; },
};
