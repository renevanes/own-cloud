import { plat } from "./plat.js";

/**
 * Een zoekveld boven een lange lijst, en eronder knoppen om te bladeren. De regels blijven in de pagina staan (alleen verborgen), dus een keuze in
 * een regel gaat niet verloren als je zoekt. Extra woorden waarop een regel te vinden is staan in `data-zoek`.
 *
 * Een korte lijst blijft zoals hij is. `onthoud` bewaart wat je zocht en waar je was, voor een scherm dat zichzelf opnieuw tekent.
 */
export function zoekLijst(lijst, { per = 7, tekst = "Zoek op naam of land", onthoud = {} } = {}) {
  const regels = [...lijst.children];
  if (regels.length <= per + 2) return;
  const boven = document.createElement("input"), leeg = document.createElement("p"), onder = document.createElement("div");
  boven.type = "search"; boven.placeholder = tekst; boven.setAttribute("aria-label", tekst); boven.className = "zoeklijst"; boven.value = onthoud.zoek ?? ""; boven.autocomplete = "off";
  leeg.className = "muted"; leeg.textContent = "Niets gevonden."; leeg.setAttribute("role", "status");
  onder.className = "zoekbladen"; onder.innerHTML = `<button type="button" class="ghost btn" data-zoekblad="-1">Vorige</button><span class="muted" aria-live="polite"></span><button type="button" class="ghost btn" data-zoekblad="1">Volgende</button>`;
  lijst.before(boven); lijst.after(leeg, onder);
  const [terug, verder] = onder.querySelectorAll("button"), stand = onder.querySelector("span"), waar = regels.map((r) => plat(`${r.textContent} ${r.dataset.zoek ?? ""}`));
  function toon() {
    const woorden = plat(boven.value).split(/\s+/).filter(Boolean), goed = regels.filter((_r, i) => woorden.every((w) => waar[i].includes(w)));
    const bladen = Math.max(1, Math.ceil(goed.length / per)), blad = Math.min(Math.max(0, onthoud.blad ?? 0), bladen - 1), nu = new Set(goed.slice(blad * per, (blad + 1) * per));
    onthoud.zoek = boven.value; onthoud.blad = blad;
    for (const r of regels) r.hidden = !nu.has(r);
    leeg.hidden = goed.length > 0; onder.hidden = bladen < 2; terug.disabled = !blad; verder.disabled = blad >= bladen - 1; stand.textContent = `${blad + 1} van ${bladen}`;
  }
  boven.addEventListener("input", () => { onthoud.blad = 0; toon(); });
  // Enter in een formulier zou anders het formulier versturen.
  boven.addEventListener("keydown", (e) => { if (e.key === "Enter") e.preventDefault(); });
  for (const k of [terug, verder]) k.onclick = () => { onthoud.blad += Number(k.dataset.zoekblad); toon(); };
  toon();
}

/** Tekent een scherm zichzelf opnieuw terwijl je typt? Geef `teken` hieraan door, dan sta je daarna nog in het zoekveld. */
export function behoudZoekveld(root, teken) {
  const actief = document.activeElement, was = actief?.classList?.contains("zoeklijst") && root.contains(actief) ? [actief.selectionStart, actief.selectionEnd] : null;
  teken();
  const nu = was && root.querySelector("input.zoeklijst");
  if (nu) { nu.focus({ preventScroll: true }); nu.setSelectionRange(...was); }
}
