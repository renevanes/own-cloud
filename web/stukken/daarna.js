import { nuVan } from "/shared/nu.js";
import { wanneer } from "/shared/wanneer.js";
import { tijd } from "/shared/weergave.js";

/** Een tegel voor wat er komt na de afspraak op de grote kaart, vandaag of anders morgen. */
export const stuk = {
  scherm: ["vandaag"], dekt: ["agenda"],
  maak(el, { esc, doe }) {
    let vorige = "", e = null; el.onclick = () => { if (e) doe.afspraak(e); else doe.naar("agenda"); };
    return {
      teken(d) {
        const { van, daarna, morgen, eerst } = nuVan(d), later = morgen.filter((x) => x !== eerst)[0]; el.hidden = !d.mag("agenda") || !!d.fout; if (el.hidden) return; e = daarna[0] ?? later ?? null;
        const html = `<button type="button" class="tegelknop" data-geen-icoon><span class="tg-label num">${!e ? "Daarna" : e === later ? wanneer(van(e), d) : tijd(van(e))}</span><b class="tg-naam">${e ? esc(e.title) : "Niets meer"}</b><small>${e ? esc(e.location && !/^https:/.test(e.location.trim()) ? e.location : "") : "De rest is vrij."}</small></button>`; if (html !== vorige) { vorige = html; el.innerHTML = html; }
      },
    };
  },
};
