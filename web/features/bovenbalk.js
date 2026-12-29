/**
 * De kop bovenaan elk scherm: links waar je bent (met een menu erachter, zie appmenu.js), rechts altijd zoeken, assistent, meldingen en instellingen. De titel is
 * de naam van de knop in de balk, en een laag dieper bij Instellingen of Meer het kopje van dat scherm. Staat dezelfde titel nog eens op het scherm zelf,
 * dan krijgt die de klasse `dubbel` en is hij niet te zien, wel te horen (shared/bovenbalk.css). De titel van het tabblad loopt mee.
 */
function maak(_, delen) {
  const $ = (s) => document.querySelector(s), titel = $("#schermTitel"), terug = $("#kopTerug"), instellingen = $("#tab-instellingen");
  const tekst = (el) => el?.textContent.replace(/\s+/g, " ").trim() ?? "";
  const balk = titel.closest(".bovenbalk"); let tab = null, cloud = document.title, heet = "", vol = titel.textContent;

  /** Een lange titel wordt kleiner en mag over twee regels, in plaats van dat het eind wegvalt. De datum boven Vandaag wordt dan eerst korter. */
  function past() {
    const zet = (t) => { if (titel.textContent !== t) titel.textContent = t; return titel.scrollWidth > titel.clientWidth; }; titel.classList.remove("lang"); titel.classList.toggle("woord", !vol.includes(" "));
    if (zet(vol)) { const kort = delen.opbouw?.titel(tab, true); if (!kort || zet(kort)) titel.classList.add("lang"); }
  }
  // Ook als er een knop naast komt, of het lettertype pas later binnen is.
  new ResizeObserver(past).observe(titel); document.fonts?.ready.then(past);

  function bij() {
    if (!tab) return;
    const sec = tab === "instellingen" ? instellingen.querySelector(".settings-sec:not([hidden])") : null, diep = sec ? sec.dataset.sec !== "begin" : tab === "meer" && $("#meerBegin").hidden;
    const kop = sec ? sec.querySelector(":scope > h2, :scope > .sec-head h2") : [...$(`#tab-${tab}`).querySelectorAll(":scope > h2, .files-head h2, .deel h2, .deel-bericht h2, .meer-deel > h2")].find((h) => !h.closest("[hidden]"));
    const naam = sec && diep ? tekst(kop) || tekst($(`#settingsNav a[data-sec="${sec.dataset.sec}"]`)) : (tab === "deel" || diep && kop) && tekst(kop) || tekst($(`.tabs [data-tab="${tab === "deel" ? `deel-${location.hash.split("/")[1]}` : tab}"] span`));
    const toon = delen.opbouw?.titel(tab) ?? naam; heet = naam; if (vol !== toon) { vol = toon; past(); } // een stijl kan boven Vandaag een groet of de datum zetten
    const dubbel = !!kop && !!naam && tekst(kop) === naam;
    if (kop) { kop.classList.toggle("dubbel", dubbel); if (dubbel) kop.setAttribute("aria-level", "1"); else kop.removeAttribute("aria-level"); }
    balk.classList.toggle("alleen", !!naam && !dubbel); tabblad();
    terug.hidden = !diep;
  }
  function tabblad() { const t = [tab ? heet : "", cloud].filter(Boolean).join(" · "); if (document.title !== t) document.title = t; }
  // Een onderdeel tekent zijn kopje soms pas later, en in een map of de prullenbak verandert het.
  const kijker = new MutationObserver(bij);
  for (const el of [instellingen, $("#tab-deel"), $("#tab-meer"), $("#filesTitle"), $("#notesTitle"), $("#thuisTitel"), $("#werkTitel")]) kijker.observe(el, { childList: true, subtree: true, characterData: true });

  return { bij, open(naam) { tab = naam; bij(); }, /** Hoe deze cloud heet, met een eigen huisstijl. */ cloud(naam) { cloud = naam; tabblad(); } };
}

export const onderdeel = { maak };
