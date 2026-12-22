// Korte schermen op de telefoon: elk kopje (h2, h3) op een pagina wordt een uitklapblok met steeds hooguit één open, en
// lange lijsten gaan per bladzijde. Op de computer verandert er niets.

export const telefoon = () => matchMedia("(max-width: 900px)").matches;
const PER_BLAD = 5;
/** Per pagina: welk blok open stond, zodat het open blijft na opslaan (null: alles dicht). */
const stand = new Map();

export function kort(root) {
  if (!telefoon()) return;
  const pagina = location.hash.split("?")[0];
  root.querySelectorAll(":scope > .split").forEach((s) => { s.querySelectorAll(":scope > section").forEach((x) => x.replaceWith(...x.childNodes)); s.replaceWith(...s.childNodes); });
  const blokken = [];
  const maak = (titel, inhoud, plek) => {
    const d = document.createElement("details"), s = document.createElement("summary");
    d.className = "fold";
    s.textContent = titel;
    plek.replaceWith(d);
    d.append(s, ...inhoud);
    blokken.push(d);
  };
  for (const f of root.querySelectorAll("form.bundle")) maak(f.dataset.titel, [f], f);
  for (const h of [...root.children].filter((e) => /^H[23]$/.test(e.tagName))) {
    const inhoud = [];
    for (let n = h.nextSibling; n && !/^H[23]$/.test(n.nodeName); n = n.nextSibling) inhoud.push(n);
    maak(h.textContent, inhoud, h);
  }
  // Staat er boven de blokken al een formulier of kaarten, dan begint alles dicht.
  const vol = !!root.querySelector(":scope > form, :scope > .cards, :scope > .list, :scope > details:not(.fold)[open]");
  const was = stand.has(pagina) ? stand.get(pagina) : vol ? null : blokken[0]?.firstElementChild.textContent;
  blokken.forEach((d) => {
    d.open = d.firstElementChild.textContent === was;
    d.addEventListener("toggle", () => {
      const t = d.firstElementChild.textContent;
      if (!d.open) { if (stand.get(pagina) === t) stand.set(pagina, null); return; }
      stand.set(pagina, t);
      blokken.forEach((o) => { if (o !== d) o.open = false; });
    });
  });
  root.querySelectorAll(".list, .events, .thread, .data tbody").forEach(bladeren);
}

/** Een lange lijst per bladzijde, met Eerder en Verder eronder. */
export function bladeren(lijst) {
  const per = Number(lijst.dataset.per) || PER_BLAD;
  if (!telefoon() || lijst.children.length <= per + 1) return;
  // data-eind: begin bij het nieuwste (een gesprek).
  let blad = lijst.dataset.eind === undefined ? 0 : Infinity;
  const nav = document.createElement("div");
  nav.className = "blader";
  nav.innerHTML = `<button type="button" class="btn small">Eerder</button><span class="muted" aria-live="polite"></span><button type="button" class="btn small">Verder</button>`;
  const [eerder, tekst, verder] = nav.children;
  const toon = () => {
    const rijen = [...lijst.children], bladen = Math.ceil(rijen.length / per);
    blad = Math.max(0, Math.min(blad, bladen - 1));
    rijen.forEach((r, i) => { r.hidden = Math.floor(i / per) !== blad; });
    tekst.textContent = `${blad + 1} van ${bladen}`;
    eerder.disabled = blad === 0;
    verder.disabled = blad === bladen - 1;
  };
  eerder.onclick = () => { blad--; toon(); };
  verder.onclick = () => { blad++; toon(); };
  (lijst.closest(".table-wrap") ?? lijst).after(nav);
  toon();
}

// Een verplicht veld in een dicht blok: dat blok openen, anders lijkt de knop niets te doen.
document.addEventListener("invalid", (e) => {
  for (let d = e.target.closest("details:not([open])"); d; d = d.parentElement?.closest("details:not([open])")) d.open = true;
}, true);
