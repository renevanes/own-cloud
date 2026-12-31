/**
 * Korte schermen op de telefoon: elk kopje met wat eronder staat wordt een uitklapblok, en er staat er steeds hooguit
 * één open. Op een groot scherm verandert er niets. `keep` onthoudt welk blok open stond, zodat het na opnieuw tekenen
 * (bijv. na opslaan) open blijft en je het resultaat ziet.
 */
export const phoneScreen = () => matchMedia("(max-width: 900px)").matches;

const nameOf = (d) => d.dataset.fold ?? d.firstElementChild.textContent;

/** Van deze uitklapblokken staat er hooguit één open. */
export function oneOpen(all, keep = {}) {
  for (const d of all) {
    if (keep.open === nameOf(d)) d.open = true;
    // Al bij de tik, want "toggle" komt later: tekent het scherm zich juist dan opnieuw, dan klapte het blok weer dicht.
    d.querySelector(":scope > summary")?.addEventListener("click", () => { if (!d.open) keep.open = nameOf(d); else if (keep.open === nameOf(d)) keep.open = null; });
    d.addEventListener("toggle", () => {
      if (!d.isConnected) return; // het scherm is intussen opnieuw getekend: dit blok zegt niets meer over wat er nu open staat
      if (!d.open) { if (keep.open === nameOf(d)) keep.open = null; return; }
      keep.open = nameOf(d);
      // Ook de andere blokken van hetzelfde scherm (bijv. een uitleg onder een formulier), maar niet waar dit blok in zit.
      const rest = d.classList.contains("fold") ? d.closest(".settings-sec")?.querySelectorAll("details.fold[open]") ?? [] : [];
      for (const o of [...all, ...rest]) if (o !== d && !o.contains(d) && !d.contains(o)) o.open = false;
    });
  }
}

/** Kopjes (`head`, standaard h3) die direct in `root` staan. Een kopje met data-state krijgt die stand rechts in de regel. */
export function foldSections(root, keep = {}, head = "H3") {
  if (!phoneScreen()) return;
  for (const h of [...root.children].filter((e) => e.tagName === head)) {
    const d = document.createElement("details"); d.className = "fold"; d.dataset.fold = h.textContent;
    if (h.id) { d.id = h.id; h.removeAttribute("id"); }
    const s = document.createElement("summary"); s.textContent = h.textContent; if (h.dataset.teken) s.dataset.teken = h.dataset.teken; d.append(s);
    if (h.dataset.state) { const v = document.createElement("span"); v.className = "fold-state"; v.textContent = h.dataset.state; s.append(v); }
    for (let n = h.nextSibling; n && !(n.nodeType === 1 && (n.tagName === head || n.hasAttribute("data-nofold")));) { const next = n.nextSibling; d.append(n); n = next; }
    h.replaceWith(d);
  }
  oneOpen([...root.querySelectorAll(":scope > details.fold")], keep);
}

/** Een formulier met groepen (fieldset met legend): elke groep een uitklapblok, de knoppen blijven eronder staan. */
export function foldFieldsets(form, keep = {}) {
  if (!phoneScreen() || form.dataset.folded) return;
  form.dataset.folded = "1";
  const all = [];
  for (const fs of form.querySelectorAll(":scope > fieldset")) {
    const legend = fs.querySelector(":scope > legend"); if (!legend) continue;
    const d = document.createElement("details"); d.className = "fold";
    const s = document.createElement("summary"); s.textContent = legend.textContent; d.append(s);
    legend.remove(); d.append(...fs.childNodes); fs.append(d); fs.classList.add("folded"); all.push(d);
  }
  oneOpen(all, keep);
}

// Een verplicht veld in een dicht blok: klap het blok open, anders lijkt de knop niets te doen.
document.addEventListener("invalid", (e) => {
  for (let d = e.target.closest("details:not([open])"); d; d = d.parentElement?.closest("details:not([open])")) d.open = true;
}, true);
