/** Terug en vooruit: de pijl bovenin, de terugknop van Android en de link naar je dienst. */
import { $, api, NATIVE, root } from "./basis.js";
import { huurt } from "./dashboard.js";
import { alsKlant } from "./klant.js";
import { render } from "./scherm.js";
import { config } from "./stand.js";

/**
 * Eén stap terug, zoals de pijl bovenin en de terugknop van Android: eerst de terugknop van het scherm zelf (Vorige stap,
 * Vorige, Terug), anders een stap terug in de geschiedenis, anders naar het begin. Geeft false op het beginscherm, zodat
 * Android de app dan gewoon sluit.
 */
export function goBack() {
  const open = $("dialog[open]");
  if (open) { open.close(); open.remove?.(); return true; }
  const own = $("[data-back]", root) ?? $("[data-wiz=prev]", root) ?? $("#aPrev:not([data-stop])", root) ?? $("#aBack", root) ?? $("#back", root);
  if (own && !own.disabled && own.offsetParent !== null) { own.click(); return true; }
  if (!location.hash.slice(1)) return false;
  if (history.length > 1 && document.referrer !== "about:blank") { const before = location.hash; history.back(); setTimeout(() => { if (location.hash === before) goHash(""); }, 300); }
  else goHash("");
  return true;
}

/** De pijl bovenin: alleen als er iets is om naar terug te gaan. */
export function updateBackBtn() {
  const b = $("#backBtn");
  if (b) b.hidden = !(location.hash.slice(1) || $("[data-back], [data-wiz=prev], #aPrev:not([data-stop]), #aBack, #back"));
}

/** Naar een adres binnen de console; ook als je er al bent (dan komt er geen hashchange). */
export function goHash(h) {
  if (location.hash.slice(1) === h) render(); else location.hash = h;
}

/** De link bovenin: "Aanbieder worden", of "<naam> beheren" zodra je Dienst er is. */
export async function updateDienstLink() {
  const l = $("#dienstLink");
  try {
    const a = await api("/api/aanbieder");
    l.textContent = a.hub ? `${a.company?.name || "Je dienst"} beheren` : a.started ? "Je dienst opzetten" : "Aanbieder worden";
    l.title = l.textContent;
    // Zonder eigen cloud is "Je dienst" het beginscherm; dan alleen bij "Eigen cloud maken" een weg terug.
    // Wie zijn cloud bij een aanbieder huurt, heeft niets aan die knop; met een eigen Dienst wel.
    l.hidden = alsKlant() || (huurt() && !a.hub && !a.started) || !!config?.alleenDienst && location.hash.slice(1) !== "jij";
    rememberDienst(a);
  } catch { l.hidden = true; }
}

/** De app onthoudt je eigen Dienst (adres en naam) voor het startscherm: "<naam> beheren". */
export function rememberDienst(a) {
  try { NATIVE?.rememberDienst?.(a?.hub ? a.url ?? "" : "", a?.hub ? a.company?.name ?? "" : "", config?.alleenDienst ? "1" : ""); } catch { /* oude app */ }
}
