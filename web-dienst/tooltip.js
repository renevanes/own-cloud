/**
 * Een knop met alleen een icoon vertelt wat hij doet zodra je er met de muis op staat, of er met Tab op komt. De tekst is het title of het
 * aria-label van de knop: een nieuwe knop hoeft dus niets te doen, behalve zo'n naam hebben (test/browser/tooltips.spec.ts).
 * Staat de tekst al op de knop, dan komt er alleen iets als er een title is. Met een vinger gebeurt er niets.
 * knopiconen.js zet dit aan, dus het werkt in de app, de Kluis, Beheer en de Dienst.
 */
const WACHT = 350, DOEL = ["button", "a", "summary", "label", "select", "[role=button]", "[role=tab]", "[role=img]", "[title]"].join();

/** Staat er een leesbaar woord op? Een cijfer of teken zoals 3, + of × telt niet als uitleg. */
export function woordenOp(el) {
  const loop = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  for (let t = loop.nextNode(); t; t = loop.nextNode()) {
    const p = t.parentElement; if (!/\p{L}{2}/u.test(t.data) || !p.checkVisibility() || parseFloat(getComputedStyle(p).fontSize) < 2) continue;
    const vak = document.createRange(); vak.selectNodeContents(t); const r = vak.getBoundingClientRect(), b = p.getBoundingClientRect();
    if (r.width > 2 && (p === el || getComputedStyle(p).display === "inline" || b.width > 2)) return true; // een vak van één pixel is er alleen voor schermlezers
  }
  return false;
}
/** Wat er in het wolkje hoort, of "" als er niets te vertellen is. */
export function uitlegVan(el) {
  const title = el.getAttribute("title")?.trim(); if (title) return title;
  if (el.matches("select, label, [title]")) return "";
  return woordenOp(el) ? "" : el.getAttribute("aria-label")?.trim() ?? "";
}

let wolk = null, nu = null, wacht = 0, laatst = 0;
function maak() {
  wolk = document.createElement("div"); wolk.id = "tooltip"; wolk.popover = "manual"; wolk.setAttribute("aria-hidden", "true");
  wolk.style.cssText = `position:fixed;inset:auto;margin:0;padding:5px 9px;border:1px solid #ffffff30;border-radius:8px;background:#101916;color:#fff;font:500 13px/1.35 var(--font, system-ui, sans-serif);width:max-content;max-width:280px;white-space:pre-line;overflow-wrap:anywhere;pointer-events:none;box-shadow:0 4px 14px #0005`;
  document.documentElement.append(wolk); // niet in body: die is vergroot bij grotere letters
}
function weg() {
  clearTimeout(wacht); if (!nu) return; const { el, title, naam } = nu; nu = null;
  if (title !== null && !el.hasAttribute("title")) el.setAttribute("title", title); if (naam) el.removeAttribute("aria-label");
  if (wolk?.matches(":popover-open")) { wolk.hidePopover(); laatst = Date.now(); }
}
function toon(el) {
  const tekst = el.isConnected && uitlegVan(el); if (!tekst) return; if (!wolk) maak();
  // De browser zou bij een title straks zijn eigen wolkje erbij zetten: even weg, en de naam voor een schermlezer blijft.
  const title = el.getAttribute("title"), naam = title !== null && !el.hasAttribute("aria-label") && !el.textContent.trim(); if (naam) el.setAttribute("aria-label", title); el.removeAttribute("title");
  nu = { el, title, naam }; wolk.textContent = tekst; wolk.showPopover();
  const r = el.getBoundingClientRect(), b = wolk.offsetWidth, h = wolk.offsetHeight, onder = r.bottom + 6 + h <= innerHeight;
  wolk.style.left = `${Math.max(6, Math.min(innerWidth - b - 6, r.left + r.width / 2 - b / 2))}px`; wolk.style.top = `${onder ? r.bottom + 6 : Math.max(6, r.top - h - 6)}px`;
}

/** Eén keer per pagina. */
export function volgTooltips() {
  if (!HTMLElement.prototype.showPopover) return; // een oude browser houdt zijn eigen title
  let op = null;
  const zoek = (t) => {
    const el = t.closest?.(DOEL) ?? null; if (el?.matches("iframe")) return null;
    return nu?.el.contains(t) && (!el || el.contains(nu.el)) ? nu.el : el; // het title is er nu even af, maar je staat er nog steeds op
  };
  const straks = (el) => { weg(); op = el; if (el) wacht = setTimeout(() => { if (op === el) toon(el); }, Date.now() - laatst < 400 ? 0 : WACHT); };
  document.addEventListener("pointerover", (e) => { if (e.pointerType === "touch") return; const el = zoek(e.target); if (el !== op) straks(el); });
  document.documentElement.addEventListener("pointerleave", () => straks(null));
  document.addEventListener("focusin", (e) => { if (e.target.matches?.(":focus-visible") && !e.target.matches("input, textarea, select")) straks(zoek(e.target)); });
  document.addEventListener("focusout", () => straks(null));
  // Drukken, typen of schuiven: dan ben je al bezig. Pas bij de volgende knop komt er weer een.
  for (const s of ["pointerdown", "keydown", "wheel", "scroll"]) document.addEventListener(s, weg, { capture: true, passive: true });
}
