import { icoon } from "/shared/iconen.js";
import { duur } from "/shared/duur.js";
import { nuVan, plekVan } from "/shared/nu.js";
import { wanneer } from "/shared/wanneer.js";
import { tijd } from "/shared/weergave.js";

/** Eén grote kaart voor waar het nu om gaat: de afspraak waar je in zit of die zo komt, met hoelang nog, waar, en een knop om te gaan. `--deel` is hoe ver je erin bent, of hoe dichtbij hij is. */
export const stuk = {
  scherm: ["vandaag"], dekt: ["ochtend"],
  maak(el, { esc, doe }) {
    let vorige = "", e = null;
    el.onclick = (x) => { if (x.target.closest("a")) return; if (x.target.closest("[data-nieuw]")) return doe.nieuw(Math.ceil(Date.now() / 18e5) * 18e5); if (x.target.closest("[data-open]") && e) doe.afspraak(e); };
    return {
      teken(d) {
        el.hidden = !d.mag("agenda"); if (el.hidden) return; const { van, tot, bezig, straks, dan } = nuVan(d); e = d.fout ? null : bezig ?? straks[0] ?? dan ?? null;
        const vandaag = e === bezig || e === straks[0], label = !e ? "Vandaag" : e === bezig ? "Nu" : vandaag ? "Straks" : "Vandaag klaar", over = !e || !vandaag ? "" : e === bezig ? `nog ${duur(tot(e) - d.nu, true)}` : `over ${duur(van(e) - d.nu, true)}`;
        const deel = !e ? 0 : e === bezig ? (d.nu - van(e)) / (tot(e) - van(e)) : vandaag ? Math.max(0, 1 - (van(e) - d.nu) / 36e5) : 0, plek = plekVan(e), waar = e?.location && !/^https:/.test(e.location.trim()) ? e.location.trim() : "";
        const uren = !e ? "" : vandaag ? `${tijd(van(e))} tot ${tijd(tot(e))}` : wanneer(van(e), d);
        const html = `<div class="st-kop"><span>${label}</span>${over ? `<b class="num">${over}</b>` : ""}</div>${e ? `<button type="button" class="st-open" data-geen-icoon data-open><b>${esc(e.title)}</b><span class="st-uren num">${uren}</span>${waar ? `<span class="st-waar">${esc(waar)}</span>` : ""}</button>` : `<div class="st-open"><b>${d.fout ? "Je agenda komt even niet" : "Je dag is vrij"}</b><span class="st-uren">${d.fout ? esc(d.fout) : "Er staat niets in je agenda."}</span></div>`}
          <div class="st-doen">${plek ? `<a class="btn st-knop" target="_blank" rel="noopener noreferrer" href="${esc(plek.adres)}">${icoon(plek.gesprek ? "speel" : "plek")}<span>${plek.gesprek ? "Meedoen" : "Kaart"}</span></a>` : !e && !d.fout ? `<button type="button" class="st-knop" data-geen-icoon data-nieuw>${icoon("plus")}<span>Afspraak maken</span></button>` : ""}</div>`;
        el.style.setProperty("--deel", Math.min(1, deel).toFixed(3)); el.style.setProperty("--k", e ? d.kleur(e) : "var(--accent)"); el.dataset.stand = e === bezig && e ? "nu" : vandaag && e ? "straks" : "vrij";
        if (html !== vorige) { vorige = html; const had = el.contains(document.activeElement); el.innerHTML = html; if (had) el.querySelector("button")?.focus({ preventScroll: true }); }
      },
    };
  },
};
