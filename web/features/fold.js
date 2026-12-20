/**
 * Korte schermen op de telefoon: elk kopje (h3) met wat eronder staat wordt een uitklapblok, en er staat er steeds
 * hooguit één open. Op een groot scherm verandert er niets. `keep` onthoudt welk blok open stond, zodat het na
 * opnieuw tekenen (bijv. na opslaan) open blijft en je het resultaat ziet.
 */
const phone = () => matchMedia("(max-width: 900px)").matches;

export function foldSections(root, keep = {}) {
  if (!phone()) return;
  for (const h of [...root.children].filter((e) => e.tagName === "H3")) {
    const d = document.createElement("details"); d.className = "fold";
    if (h.id) { d.id = h.id; h.removeAttribute("id"); }
    const s = document.createElement("summary"); s.textContent = h.textContent; d.append(s);
    for (let n = h.nextSibling; n && !(n.nodeType === 1 && n.tagName === "H3");) { const next = n.nextSibling; d.append(n); n = next; }
    h.replaceWith(d);
    if (keep.open === s.textContent) d.open = true;
  }
  const all = [...root.querySelectorAll(":scope > details.fold")];
  for (const d of all) d.addEventListener("toggle", () => {
    if (!d.open) { if (keep.open === d.firstChild.textContent) keep.open = null; return; }
    keep.open = d.firstChild.textContent;
    for (const o of all) if (o !== d) o.open = false;
  });
}
