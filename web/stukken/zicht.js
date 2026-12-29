import { icoon } from "/shared/iconen.js";
import { duur } from "/shared/duur.js";
import { nuVan, plekVan } from "/shared/nu.js";
import { wanneer } from "/shared/wanneer.js";
import { tijd } from "/shared/weergave.js";
import { stuk as groet } from "./groet.js";

/** Los op de foto achter de app: een groet, en waar het nu om gaat. Geen vlak eromheen, zodat je de foto ziet; de letters krijgen de kleur die daarop te lezen is (features/achterfoto.js). */
export const stuk = {
  scherm: ["vandaag"], dekt: ["ochtend"],
  maak(el, { esc, doe }) {
    let vorige = "", e = null; el.innerHTML = `<div></div><div class="zi-nu"></div>`; const boven = groet.maak(el.firstElementChild), nu = el.lastElementChild;
    nu.onclick = (x) => { if (x.target.closest("[data-open]") && e) doe.afspraak(e); };
    return {
      kop: boven.kop,
      teken(d) {
        boven.teken(d); nu.hidden = !d.mag("agenda"); if (nu.hidden) return; const { van, tot, bezig, straks, dan } = nuVan(d); e = d.fout ? null : bezig ?? straks[0] ?? dan ?? null;
        const vandaag = !!e && (e === bezig || e === straks[0]), plek = plekVan(e), waar = e?.location && !/^https:/.test(e.location.trim()) ? e.location.trim() : "";
        const wacht = !e ? "" : e === bezig ? `Nog ${duur(tot(e) - d.nu, true)}` : vandaag ? `Over ${duur(van(e) - d.nu, true)}` : wanneer(van(e), d), uren = !e ? "" : vandaag ? `${tijd(van(e))} tot ${tijd(tot(e))}` : `tot ${tijd(tot(e))}`;
        const html = e ? `<button type="button" class="zi-open" data-geen-icoon data-open><span class="zi-over num">${esc(wacht)}</span><b>${esc(e.title)}</b><span class="num">${uren}${waar ? ` · ${esc(waar)}` : ""}</span></button>${plek ? `<a class="btn zi-knop" target="_blank" rel="noopener noreferrer" href="${esc(plek.adres)}">${icoon(plek.gesprek ? "speel" : "plek")}<span>${plek.gesprek ? "Meedoen" : "Kaart"}</span></a>` : ""}`
          : `<p>${d.fout ? esc(d.fout) : "Er staat niets in je agenda."}</p>`;
        if (html !== vorige) { vorige = html; const had = nu.contains(document.activeElement); nu.innerHTML = html; if (had) nu.querySelector("button")?.focus({ preventScroll: true }); }
        window.dispatchEvent(new Event("opfoto"));
      },
    };
  },
};
