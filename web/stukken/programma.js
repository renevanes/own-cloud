import { icoon } from "/shared/iconen.js";
import { duur } from "/shared/duur.js";
import { groot } from "/shared/wanneer.js";
import { tijd } from "/shared/weergave.js";

/** Vanaf zoveel vrije tijd tussen twee afspraken staat het erbij. */
const VRIJ = 45 * 6e4;
/** Voor zeven uur 's ochtends heet het geen vrije tijd. */
const VROEG = 7 * 36e5;

/** Je dag als een rij kaarten: wat geweest is stil, wat zo komt vol, en de vrije tijd ertussen als een plek om iets neer te zetten. Eronder hoe morgen begint. */
export const stuk = {
  scherm: ["vandaag", "mail"], dekt: ["agenda"], vult: true, dagen: true,
  maak(el, { esc, doe }) {
    let vorige = "", dag = 0, rij = [], vrij = [];
    el.innerHTML = `<div class="stuk-kopdag"><h3></h3></div><div class="pr-rol" tabindex="0" aria-label="Je afspraken"><ol class="pr-rij"></ol></div>`; const kop = el.querySelector("h3"), rol = el.lastElementChild, lijst = rol.firstElementChild;
    const kaart = (e, d, stand) => { const [a, b] = d.grens(e), i = rij.push(e) - 1; return `<li class="pr-kaart ${stand}" style="--k:${esc(d.kleur(e))}"><button type="button" data-geen-icoon data-i="${i}"><span class="pr-tijd num">${e.all_day ? "<b>Hele dag</b>" : `<b>${tijd(a)}</b><small>${tijd(b)}</small>`}</span><span class="pr-vak"><b>${esc(e.title)}</b>${e.location ? `<small>${esc(e.location)}</small>` : ""}</span></button></li>`; };
    function teken(d) {
      el.hidden = !d.mag("agenda"); if (el.hidden) return; rij = []; vrij = [];
      const van = d.gekozen, tot = new Date(van).setHours(24, 0, 0, 0), vandaag = van === d.begin, opDag = (a, b) => d.week.filter((e) => { const [x, y] = d.grens(e); return x < b && y > a; }), hier = opDag(van, tot), heel = hier.filter((e) => e.all_day), los = hier.filter((e) => !e.all_day);
      kop.textContent = vandaag ? "Je dag" : groot(new Date(van).toLocaleDateString("nl-NL", { weekday: "long", day: "numeric", month: "long" }));
      const delen = heel.map((e) => kaart(e, d, "heel")); let eind = vandaag ? Math.max(d.nu, van + VROEG) : 0, nu = !vandaag, zo = false;
      for (const e of los) {
        const [a, b] = d.grens(e); if (!nu && b > d.nu) { nu = true; delen.push(`<li class="pr-nu num" aria-label="Nu ${tijd(d.nu)}"><span>${tijd(d.nu)}</span></li>`); }
        if (eind && a - eind >= VRIJ) { const i = vrij.push([Math.ceil(eind / 9e5) * 9e5, a]) - 1; delen.push(`<li class="pr-vrij"><button type="button" data-geen-icoon data-vrij="${i}" aria-label="${duur(a - eind)} vrij, zet er iets neer">${icoon("plus")}<span>${duur(a - eind)} vrij</span></button></li>`); }
        const klaar = vandaag && b <= d.nu; delen.push(kaart(e, d, klaar ? "klaar" : vandaag && !zo ? "zo" : "")); if (!klaar) zo = true; eind = Math.max(eind, b);
      }
      if (!los.length) delen.push(`<li class="pr-leeg">${vandaag ? "Vandaag staat er niets in je agenda." : "Er staat niets in je agenda."}</li>`); else if (!nu) delen.push(`<li class="pr-nu num" aria-label="Nu ${tijd(d.nu)}"><span>${tijd(d.nu)}</span></li>`);
      const morgen = vandaag ? opDag(tot, new Date(tot).setHours(24, 0, 0, 0)).filter((e) => !e.all_day) : []; if (morgen.length) delen.push(`<li class="pr-dag"><h4>Morgen</h4></li>`, ...morgen.slice(0, 4).map((e) => kaart(e, d, "morgen")));
      const html = delen.join("");
      if (html !== vorige) { vorige = html; const had = document.activeElement?.closest?.("[data-i]")?.dataset.i, hier = lijst.contains(document.activeElement); lijst.innerHTML = html; if (hier && had) lijst.querySelector(`[data-i="${had}"]`)?.focus({ preventScroll: true }); }
      if (dag !== van && d.geladen) { dag = van; const bij = lijst.querySelector(".pr-nu"); rol.scrollTop = bij && vandaag ? Math.max(0, bij.offsetTop - 96) : 0; }
    }
    lijst.onclick = (e) => { const b = e.target.closest("[data-i], [data-vrij]"); if (!b) return; if (b.dataset.i) doe.afspraak(rij[b.dataset.i]); else { const [a, z] = vrij[b.dataset.vrij]; doe.nieuw(a, { end: Math.min(z, a + 36e5) }); } };
    return { teken, kop: el.firstElementChild, open() { dag = 0; } };
  },
};
