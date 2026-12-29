import { gaten } from "/shared/nu.js";
import { tijd } from "/shared/weergave.js";

/** Een tegel met het eerste vrije stuk van je werkdag, en een knop om het vast te zetten om door te werken. */
export const stuk = {
  scherm: ["vandaag"], dekt: [],
  maak(el, { doe }) {
    let vorige = "", gat = null; el.onclick = (e) => { if (e.target.closest("button") && gat) doe.nieuw(gat[0], { end: Math.min(gat[1], gat[0] + 72e5), title: "Focustijd" }); };
    return {
      teken(d) {
        gat = d.mag("agenda") && !d.fout ? gaten(d)[0] ?? null : null; el.hidden = !gat; if (!gat) return;
        const html = `<div class="tegelknop"><span class="tg-label">Vrij</span><b class="tg-naam num">${tijd(gat[0])} tot ${tijd(gat[1])}</b><button type="button" class="tg-knop" data-geen-icoon>Plan focus</button></div>`; if (html !== vorige) { vorige = html; el.innerHTML = html; }
      },
    };
  },
};
