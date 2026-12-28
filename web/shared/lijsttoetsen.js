/**
 * Een lijst of raster waar je met de muis of je vinger op tikt, ook te gebruiken met het toetsenbord en een schermlezer. Er is één plek waar
 * Tab stopt; met de pijltjes, Home en End ga je naar een andere rij of tegel, en Enter of spatie is hetzelfde als een tik. Wat er later in
 * komt doet vanzelf mee. Wordt de lijst opnieuw getekend terwijl je erin stond, dan sta je daarna weer op dezelfde rij, of op de rij die ervoor
 * in de plaats kwam.
 *
 * vak     het element om de lijst heen
 * rij     welke elementen erin je kunt kiezen
 * sleutel waaraan we een rij na het tekenen herkennen
 *
 * Geeft terug: naar(sleutel), dat de cursor op die rij zet.
 */
export function metToetsen(vak, rij, { sleutel = (el) => el.dataset.id ?? el.dataset.i } = {}) {
  let hier = null; // { sleutel, plek } van de rij waar je staat, zolang je in de lijst bent
  const alle = () => [...vak.querySelectorAll(rij)], rijen = () => alle().filter((el) => el.getClientRects().length);

  function bij() {
    const l = alle(); let stop = null;
    for (const el of l) {
      if (!el.hasAttribute("role")) el.setAttribute("role", "button");
      if (!el.hasAttribute("tabindex")) el.tabIndex = -1; else if (el.tabIndex === 0) { if (stop) el.tabIndex = -1; else stop = el; }
    }
    // Knoppen in een opsomming: een schermlezer noemt het dan een groep. Staat er alleen "Geen berichten", dan blijft het een lijst.
    if (vak.matches("ul, ol")) { if (l.length) vak.setAttribute("role", "group"); else vak.removeAttribute("role"); }
    if (!l.length) return;
    // Je stond in de lijst en bent nu nergens: het tekenen haalde je rij weg.
    if (hier && !vak.contains(document.activeElement)) {
      if (document.activeElement && document.activeElement !== document.body) hier = null;
      else return naar(l.find((el) => sleutel(el) === hier.sleutel) ?? l[Math.min(hier.plek, l.length - 1)], true);
    }
    if (!stop) (l.find((el) => el.matches(".active, .sel, .cur")) ?? l[0]).tabIndex = 0;
  }
  const onthoud = (el) => { hier = { sleutel: sleutel(el), plek: alle().indexOf(el) }; };
  function naar(el, stil = false) {
    if (!el) return;
    for (const was of alle()) if (was.tabIndex === 0) was.tabIndex = -1;
    el.tabIndex = 0; el.focus({ preventScroll: stil }); onthoud(el);
  }
  /** De rij erboven of eronder, zo recht mogelijk; in een lijst is dat gewoon de volgende. */
  function opOfNeer(el, kant) {
    const van = el.getBoundingClientRect(), midden = van.left + van.width / 2, l = rijen();
    let beste = null, regel = null, verschil = Infinity;
    for (let i = l.indexOf(el) + kant; i >= 0 && i < l.length; i += kant) {
      const r = l[i].getBoundingClientRect();
      if (kant > 0 ? r.top < van.bottom - 2 : r.bottom > van.top + 2) continue; // nog dezelfde regel
      if (regel !== null && Math.abs(r.top - regel) > r.height / 2) break; // al een regel te ver
      regel ??= r.top; const d = Math.abs(r.left + r.width / 2 - midden); if (d < verschil) { verschil = d; beste = l[i]; }
    }
    return beste;
  }
  vak.addEventListener("keydown", (e) => {
    const el = e.target; if (!el.matches?.(rij) || e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.key === "Enter" || e.key === " ") { e.preventDefault(); el.click(); return; }
    const l = rijen(), plek = l.indexOf(el);
    const doel = { ArrowDown: () => opOfNeer(el, 1), ArrowUp: () => opOfNeer(el, -1), ArrowRight: () => l[plek + 1], ArrowLeft: () => l[plek - 1], Home: () => l[0], End: () => l.at(-1) }[e.key];
    if (!doel) return;
    e.preventDefault(); naar(doel());
  });
  vak.addEventListener("focusin", (e) => { if (!e.target.matches?.(rij)) return; if (e.target.tabIndex === 0) onthoud(e.target); else naar(e.target, true); });
  vak.addEventListener("focusout", (e) => { if (e.relatedTarget) hier = null; });
  vak.addEventListener("pointerdown", () => { hier = null; });
  new MutationObserver(bij).observe(vak, { childList: true, subtree: true });
  bij();
  return { naar: (s) => naar(rijen().find((el) => sleutel(el) === String(s))) };
}
