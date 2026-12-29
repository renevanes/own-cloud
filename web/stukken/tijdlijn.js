import { icoon } from "/shared/iconen.js";
import { duur } from "/shared/duur.js";
import { contrast } from "/shared/stijl.js";
import { tijd } from "/shared/weergave.js";
import { columns } from "../features/week.js";

/** Hoe hoog een uur is, en vanaf hoeveel minuten vrije tijd tussen twee afspraken het de moeite is om te noemen. */
const HOOG = 58, VRIJ = 45;
const vrijeTijd = (min) => `${duur(min * 6e4)} vrij`, vanTot = (e) => `${tijd(e.occurrence_start)} tot ${tijd(e.occurrence_end)}`;
const minuten = (ms) => { const d = new Date(ms); return d.getHours() * 60 + d.getMinutes(); };

/**
 * Eén dag van boven naar beneden, met de tijd waar je nu bent, wat er zo komt in de volle kleur van zijn agenda, en de vrije tijd ertussen. Een tik op een
 * lege plek zet daar een afspraak neer. Het vak schuift zelf en krijgt de hoogte die er over is.
 */
export const stuk = {
  scherm: ["vandaag", "mail"], dekt: ["agenda"], vult: true,
  maak(el, { esc, doe }) {
    let vorige = "", dag = 0, items = [], heel = [];
    el.innerHTML = `<h3 class="tl-kop"></h3><div class="tl-heel" hidden></div><div class="tl-rol" tabindex="0" aria-label="Je dag per uur"><div class="tl-vlak" style="height:${24 * HOOG}px"></div></div>`;
    const [kop, boven, rol] = el.children, vlak = rol.firstElementChild;
    const inkt = (k) => (/^#[0-9a-f]{6}$/i.test(k) && contrast(k, "#ffffff") < 4 ? "#111111" : "#ffffff");

    /** Naar het moment dat telt: vandaag nu, op een andere dag de eerste afspraak. */
    function naar(d) { const begin = d.gekozen === d.begin ? minuten(d.nu) - 40 : Math.min(...items.map((x) => x.from), 9 * 60) - 20; rol.scrollTop = Math.max(0, (Math.min(begin, 1440 - 180) / 60) * HOOG); }

    function teken(d) {
      el.hidden = !d.mag("agenda"); if (el.hidden) return;
      const van = d.gekozen, tot = new Date(van).setHours(24, 0, 0, 0), vandaag = van === d.begin, nu = vandaag ? minuten(d.nu) : -1, hier = d.week.filter((e) => { const [a, b] = d.grens(e); return a < tot && b > van; });
      heel = hier.filter((e) => e.all_day); items = columns(hier.filter((e) => !e.all_day).map((e) => { const [a, b] = d.grens(e), from = a <= van ? 0 : minuten(a), eind = b >= tot ? 1440 : minuten(b); return { e, from, eind, to: Math.max(from + 30, eind) }; }));
      const zo = items.filter((x) => x.eind > nu).sort((a, b) => a.from - b.from)[0], px = (m) => Math.round((m / 60) * HOOG);
      kop.textContent = new Date(van).toLocaleDateString("nl-NL", { weekday: "long", day: "numeric", month: "long" }); boven.hidden = !heel.length;
      boven.innerHTML = heel.map((e, i) => `<button type="button" data-geen-icoon data-heel="${i}" style="--k:${esc(d.kleur(e))}">${esc(e.title)}</button>`).join("");
      const vrij = []; let eind = vandaag ? nu : -1;
      for (const x of [...items].sort((a, b) => a.from - b.from)) { if (eind >= 0 && x.from - eind >= VRIJ && (!vandaag || x.from > nu)) vrij.push([eind, x.from]); eind = Math.max(eind, x.to); }
      const html = `${Array.from({ length: 23 }, (_, u) => `<i style="top:${(u + 1) * HOOG}px"><small class="num">${u + 1}</small></i>`).join("")}<div class="tl-baan">
        ${vrij.map(([a, b]) => `<span class="tl-vrij" style="top:${px(a)}px;height:${px(b - a)}px">${icoon("klok")}<em>${vrijeTijd(b - a)}</em></span>`).join("")}
        ${items.map((x, i) => { const k = d.kleur(x.e), stand = vandaag && x.eind <= nu ? "klaar" : vandaag && x === zo ? "zo" : "", hoog = px(x.to - x.from) - 3; return `<button type="button" class="tl-blok ${stand}${hoog < 46 ? " laag" : ""}" data-geen-icoon data-i="${i}" style="--k:${esc(k)};--k-inkt:${inkt(k)};top:${px(x.from) + 1}px;height:${hoog}px;left:${(x.col / x.of) * 100}%;width:${100 / x.of}%"><b>${esc(x.e.title)}</b><small>${vanTot(x.e)}${x.e.location ? ` · ${esc(x.e.location)}` : ""}</small></button>`; }).join("")}</div>
        ${vandaag ? `<u class="tl-nu" style="top:${px(nu)}px"><small class="num">${tijd(d.nu)}</small></u>` : ""}`;
      if (html !== vorige) { vorige = html; const had = document.activeElement?.closest?.(".tl-blok")?.dataset.i; vlak.innerHTML = html; if (had) vlak.querySelector(`[data-i="${had}"]`)?.focus({ preventScroll: true }); }
      if (dag !== van && d.geladen) { dag = van; naar(d); }
    }
    el.onclick = (e) => {
      const b = e.target.closest("[data-i]"), h = e.target.closest("[data-heel]"); if (b) return doe.afspraak(items[b.dataset.i].e); if (h) return doe.afspraak(heel[h.dataset.heel]);
      if (!e.target.closest(".tl-vlak")) return; const zoom = Number(getComputedStyle(document.body).zoom) || 1, half = Math.max(0, Math.min(47, Math.floor(((e.clientY - vlak.getBoundingClientRect().top) / zoom / HOOG) * 2)));
      doe.nieuw(new Date(dag).setHours(Math.floor(half / 2), (half % 2) * 30, 0, 0));
    };
    return { teken, /** Het scherm gaat open: weer bij nu beginnen. */ open() { dag = 0; } };
  },
};
