import { duur } from "/shared/duur.js";
import { nuVan } from "/shared/nu.js";
import { tijd } from "/shared/weergave.js";

/** Zoveel regels hooguit; de rest staat in Agenda. */
const MEEST = 4;
/** Wat er vandaag na de volgende afspraak nog komt, in een paar regels. Is dat er niet, dan hoe morgen begint. */
export const stuk = {
  scherm: ["vandaag"], dekt: ["agenda"],
  maak(el, { esc, doe }) {
    let vorige = "", rij = []; el.innerHTML = `<div class="stuk-kop"><h3></h3><a href="#agenda">Agenda</a></div><ul class="lt-rij"></ul>`; const kop = el.querySelector("h3"), lijst = el.lastElementChild;
    lijst.onclick = (e) => { const b = e.target.closest("[data-i]"); if (b) doe.afspraak(rij[b.dataset.i]); };
    return {
      teken(d) {
        const { van, tot, daarna, morgen, eerst } = nuVan(d), straks = morgen.filter((e) => e !== eerst); el.hidden = !d.mag("agenda") || !!d.fout; if (el.hidden) return;
        rij = (daarna.length ? daarna : straks).slice(0, MEEST); kop.textContent = daarna.length ? "Later vandaag" : straks.length ? "Morgen" : "Later vandaag";
        const html = rij.map((e, i) => `<li><button type="button" data-geen-icoon data-i="${i}" style="--k:${esc(d.kleur(e))}"><span class="num">${tijd(van(e))}</span><i></i><b>${esc(e.title)}</b><small>${duur(tot(e) - van(e), true)}</small></button></li>`).join("") || `<li class="lt-leeg">Verder staat er niets.</li>`;
        if (html !== vorige) { vorige = html; lijst.innerHTML = html; }
      },
    };
  },
};
