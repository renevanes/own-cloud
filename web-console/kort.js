// Korte schermen op de telefoon: lange pagina's worden een lijstje uitklapblokken, met steeds hooguit één open.
// Op de computer verandert er niets.

export const telefoon = () => !!window.EigenNative || matchMedia("(max-width: 820px)").matches;

/** Welk blok per scherm open stond (null: alles dicht): een scherm dat zichzelf opnieuw tekent, houdt dat zo. */
const stand = new Map();
const plek = () => location.hash.split("/").slice(0, 2).join("/");

/**
 * Elk kopje (`sel`) direct in `root` met wat eronder staat wordt een uitklapblok, tot het volgende kopje, een los
 * <details> of iets uit `stop` (meldingen en knoppen blijven altijd in beeld). `open`: het blok dat eerst open staat
 * (-1: geen).
 */
export function vouw(root, sel, { open = 0, stop = ".msg, .results, .actions, .next, details:not(.uitleg)" } = {}) {
  if (!root || !telefoon()) return;
  const blokken = [];
  for (const h of [...root.children].filter((e) => e.matches(sel))) {
    const d = document.createElement("details"), s = document.createElement("summary"), b = document.createElement("div");
    d.className = "fold kort";
    b.className = "fields";
    s.append(...h.childNodes);
    d.append(s, b);
    for (let n = h.nextSibling; n && !(n.nodeType === 1 && (n.matches(sel) || n.matches(stop)));) { const v = n.nextSibling; b.append(n); n = v; }
    h.replaceWith(d);
    blokken.push(d);
  }
  zet(blokken, open);
  root.querySelectorAll(":scope > details:not(.fold, .uitleg)").forEach((d) => d.classList.add("fold", "kort"));
}

/** Kaders (.panel) met een vette titel of `data-titel` worden uitklapblokken. */
export function vouwKaders(root, { open = 0 } = {}) {
  if (!root || !telefoon()) return;
  const blokken = [];
  for (const p of root.querySelectorAll(":scope > .panel")) {
    const b = p.dataset.titel ? null : p.querySelector(":scope > div:first-child > b:first-child");
    if (!b && !p.dataset.titel) continue;
    const d = document.createElement("details"), s = document.createElement("summary");
    d.className = "fold kort";
    s.textContent = p.dataset.titel ?? b.textContent;
    if (b) { if (b.nextElementSibling?.tagName === "BR") b.nextElementSibling.remove(); b.remove(); }
    p.replaceWith(d);
    d.append(s, p);
    blokken.push(d);
  }
  zet(blokken, open);
}

function zet(blokken, open) {
  const was = stand.get(plek());
  const i = was === undefined ? open : blokken.findIndex((d) => titel(d) === was);
  blokken.forEach((d, k) => { d.open = k === i; });
}
const titel = (d) => d.firstElementChild.firstChild?.textContent.trim() ?? "";

// Eén blok open: gaat er een open, dan gaan de andere op hetzelfde scherm dicht.
document.addEventListener("toggle", (e) => {
  const d = e.target;
  if (!d.matches?.("details.kort") || !d.isConnected) return;
  if (!d.open) { if (stand.get(plek()) === titel(d)) stand.set(plek(), null); return; }
  stand.set(plek(), titel(d));
  (d.closest("dialog, .hubwrap, .pane, #root") ?? document).querySelectorAll("details.kort[open]").forEach((o) => { if (o !== d && !o.contains(d) && !d.contains(o)) o.open = false; });
}, true);

// Een verplicht veld in een dicht blok: dat blok openen, anders lijkt de knop niets te doen.
document.addEventListener("invalid", (e) => {
  for (let d = e.target.closest("details:not([open])"); d; d = d.parentElement?.closest("details:not([open])")) d.open = true;
}, true);
