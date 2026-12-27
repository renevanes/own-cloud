/**
 * De kop bovenaan elk scherm op de telefoon: links waar je bent, rechts verversen, zoeken en meldingen. De titel is de naam
 * van de knop in de balk, en een laag dieper bij Instellingen of Meer het kopje van dat scherm. Staat dezelfde titel nog eens op het scherm zelf,
 * dan krijgt die de klasse `dubbel` en is hij op de telefoon niet te zien (shared/bovenbalk.css).
 */
function maak() {
  const $ = (s) => document.querySelector(s), titel = $("#schermTitel"), terug = $("#kopTerug"), instellingen = $("#tab-instellingen");
  const tekst = (el) => el?.textContent.replace(/\s+/g, " ").trim() ?? "";
  let tab = null;

  /** Een lange titel wordt kleiner en mag over twee regels, in plaats van dat het eind wegvalt. */
  function past() { titel.classList.remove("lang"); titel.classList.toggle("lang", titel.scrollWidth > titel.clientWidth); }
  // Ook als er een knop naast komt, of het lettertype pas later binnen is.
  new ResizeObserver(past).observe(titel); document.fonts?.ready.then(past);

  function bij() {
    if (!tab) return;
    const sec = tab === "instellingen" ? instellingen.querySelector(".settings-sec:not([hidden])") : null, diep = sec ? sec.dataset.sec !== "begin" : tab === "meer" && $("#meerThuis").hidden;
    const kop = sec ? sec.querySelector(":scope > h2, :scope > .sec-head h2") : [...$(`#tab-${tab}`).querySelectorAll(":scope > h2, .files-head h2, .deel h2, .deel-bericht h2, .meer-deel > h2")].find((h) => !h.closest("[hidden]"));
    const naam = sec && diep ? tekst(kop) || tekst($(`#settingsNav a[data-sec="${sec.dataset.sec}"]`)) : tab === "deel" || diep && kop ? tekst(kop) : tekst($(`.tabs [data-tab="${tab}"] span`));
    if (titel.textContent !== naam) { titel.textContent = naam; past(); }
    kop?.classList.toggle("dubbel", tekst(kop) === naam);
    terug.hidden = !diep;
  }
  // Een onderdeel tekent zijn kopje soms pas later, en in een map of de prullenbak verandert het.
  const kijker = new MutationObserver(bij);
  for (const el of [instellingen, $("#tab-deel"), $("#tab-meer"), $("#filesTitle"), $("#notesTitle"), $("#thuisTitel"), $("#werkTitel")]) kijker.observe(el, { childList: true, subtree: true, characterData: true });

  return { open(naam) { tab = naam; bij(); } };
}

export const onderdeel = { maak };
