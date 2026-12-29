import { nuVan } from "/shared/nu.js";
import { wanneer } from "/shared/wanneer.js";
import { tijd } from "/shared/weergave.js";

/** Zo lang moet het tussen twee afspraken zijn om "vrij" te heten, en zo ver weg mag een afspraak zijn om met de tijd te beginnen. */
const VRIJ = 30 * 6e4, DICHTBIJ = 90 * 6e4;

/** Je dag in één zin, groot: wat er nu is of zo komt, en wat daarna. Wat telt staat vol, de rest is stil. De gloed erachter heeft de kleur van die afspraak (`--dag-kleur` op #app). */
export const stuk = {
  scherm: ["vandaag"], dekt: ["ochtend"],
  maak(el, { esc, doe, app }) {
    let vorige = ""; el.innerHTML = `<div class="stuk-kopdag"></div><div class="zin-tekst"></div>`; const tekst = el.lastElementChild;
    function zeg(d) {
      if (!d.mag("agenda")) return [`<b>${new Date(d.nu).toLocaleDateString("nl-NL", { weekday: "long", day: "numeric", month: "long" }).replace(/^./, (c) => c.toUpperCase())}</b>`];
      if (d.fout) return [esc(d.fout)];
      const { van, tot, bezig, straks, dan, daarna, geweest } = nuVan(d), naam = (e) => esc(e.title);
      /** Wat er na deze afspraak komt. */
      const erna = (e) => { const x = daarna.find((y) => y !== e); return !x ? `Daarna ben je <b>vrij</b>.` : van(x) - tot(e) >= VRIJ ? `Daarna ben je <b>vrij tot ${tijd(van(x))}</b>.` : `Daarna <b>${naam(x)}</b>.`; };
      if (bezig) return [`<b>${naam(bezig)}</b> tot <b>${tijd(tot(bezig))}</b>.`, erna(bezig), bezig];
      const e = straks[0]; if (e) return van(e) - d.nu <= DICHTBIJ ? [`Om <b>${tijd(van(e))}</b> ${naam(e)}.`, erna(e), e] : [`Je bent <b>vrij tot ${tijd(van(e))}</b>.`, `Dan ${naam(e)}.`, e];
      return [geweest ? `Je dag zit <b>erop</b>.` : `Je dag is <b>vrij</b>.`, dan ? `${wanneer(van(dan), d)} <b>${naam(dan)}</b>.` : "", dan];
    }
    return {
      kop: el.firstElementChild,
      teken(d) {
        const [een, twee = "", e] = zeg(d), html = `${een}${twee ? ` ${twee}` : ""}`, dag = e && d.grens(e)[0] < new Date(d.begin).setHours(24, 0, 0, 0);
        app.style.setProperty("--dag-kleur", dag ? d.kleur(e) : "var(--accent)");
        if (html !== vorige) { vorige = html; const had = tekst.contains(document.activeElement); tekst.innerHTML = e ? `<button type="button" data-geen-icoon>${html}</button>` : `<p>${html}</p>`; if (had) tekst.firstElementChild.focus({ preventScroll: true }); }
        if (e) tekst.firstElementChild.onclick = () => doe.afspraak(e);
      },
      weg() { app.style.removeProperty("--dag-kleur"); },
    };
  },
};
