import { icoon } from "/shared/iconen.js";
import { boog, luchtkleuren, winterzone } from "/shared/lucht.js";
import { duur } from "/shared/duur.js";
import { tijd } from "/shared/weergave.js";

const UUR = 36e5;
/** Sterren als het donker is, altijd op dezelfde plek: hoe ver over de breedte, hoe hoog boven de boog, en hoe helder. */
const STERREN = Array.from({ length: 34 }, (_, i) => { const r = (n) => { const x = Math.sin((i + 1) * n) * 43758.5453; return x - Math.floor(x); }; return [r(12.9898), r(78.233) * 210 - 118, 0.25 + r(37.719) * 0.6]; });
/** Een plaats die op de kaart te vinden is: met een komma, een postcode of een straat erin. "Vergaderkamer 2" hoort daar niet bij. */
const ADRES = /,|\b\d{4} ?[A-Z]{2}\b|(straat|weg|laan|plein|kade|gracht|dijk|singel|hof|markt|street|road|avenue|square)\b.*\d/i;
/** Zo ver vooruit tellen we af; is het verder weg, dan staat er tot hoe laat je vrij bent. */
const DICHTBIJ = 75 * 6e4;

/**
 * De lucht: groot wat er nu telt, onder een lucht die meeloopt met de dag. De boog is je dag van vroeg tot laat, elke afspraak een stuk ervan, en de zon staat
 * op nu. Op de telefoon loopt de lucht door achter de kop van de app (`--lucht-…` op #app).
 */
export const stuk = {
  scherm: ["vandaag"], dekt: ["ochtend"],
  maak(el, { esc, doe, app }) {
    let vorige = "", laatst = null, zon = 0;
    el.innerHTML = `<svg class="lucht-boog" aria-hidden="true"></svg><div class="lucht-kop"></div><div class="lucht-tekst"></div>`;
    const [beeld, , tekst] = el.children;

    /** Wat er groot staat, met een regel over wat het is en een over wat erna komt. */
    function zeg(d) {
      const morgen = d.begin + 24 * UUR, los = d.week.filter((e) => !e.all_day), van = (e) => d.grens(e)[0], tot = (e) => d.grens(e)[1];
      const nu = los.filter((e) => van(e) <= d.nu && tot(e) > d.nu).sort((a, b) => tot(a) - tot(b))[0], straks = los.filter((e) => van(e) > d.nu), dan = straks[0], later = dan && van(dan) < new Date(d.begin).setHours(24, 0, 0, 0) ? dan : null;
      const naam = (e) => esc(e.title), naarNaam = (e, wanneer) => `<b>${naam(e)}</b> ${wanneer}`, wanneer = (e) => { const x = new Date(van(e)); return van(e) < morgen + 24 * UUR ? `Morgen om ${tijd(van(e))}` : `${x.toLocaleDateString("nl-NL", { weekday: "long" }).replace(/^./, (c) => c.toUpperCase())} om ${tijd(van(e))}`; };
      if (!d.mag("agenda")) return { groot: new Date(d.nu).toLocaleDateString("nl-NL", { weekday: "long" }).replace(/^./, (c) => c.toUpperCase()), een: new Date(d.nu).toLocaleDateString("nl-NL", { day: "numeric", month: "long" }) };
      if (d.fout) return { groot: "Even niet", een: esc(d.fout) };
      if (nu) return { groot: `Nog ${duur(tot(nu) - d.nu, true)}`, een: naarNaam(nu, `tot ${tijd(tot(nu))}`), twee: later ? (van(later) <= tot(nu) + 6e5 ? `Meteen daarna ${naam(later)}` : `Daarna vrij tot ${tijd(van(later))}`) : "Daarna ben je vrij", e: nu };
      if (later) return { groot: van(later) - d.nu <= DICHTBIJ ? `Over ${duur(van(later) - d.nu, true)}` : `Vrij tot ${tijd(van(later))}`, een: naarNaam(later, van(later) - d.nu <= DICHTBIJ ? `om ${tijd(van(later))}` : ""), twee: esc(later.location ?? "") || `Tot ${tijd(tot(later))}`, e: later };
      const geweest = los.filter((e) => van(e) < morgen && tot(e) <= d.nu).length;
      return { groot: geweest ? "Klaar" : "Vrij", een: geweest === 1 ? "Je hebt vandaag één afspraak gehad." : geweest ? `Je hebt vandaag ${geweest} afspraken gehad.` : "Vandaag staat er niets in je agenda.", twee: dan ? `${wanneer(dan)}: ${naam(dan)}` : "", ver: dan };
    }
    /** Een plaats wordt een route, een adres van een gesprek een knop om mee te doen. */
    const knop = (e) => {
      const plek = e?.location?.trim(); if (!plek) return ""; const online = /https:\/\/[^\s"<>]+/.exec(plek)?.[0];
      if (!online && !ADRES.test(plek)) return ""; return online ? `<a class="btn lucht-knop" target="_blank" rel="noopener noreferrer" href="${esc(online)}">${icoon("speel")}Meedoen</a>` : `<a class="btn lucht-knop" target="_blank" rel="noopener noreferrer" href="https://www.openstreetmap.org/search?query=${esc(encodeURIComponent(plek))}">${icoon("plek")}Kaart</a>`;
    };

    function teken(d) {
      laatst = d; const donker = getComputedStyle(document.documentElement).colorScheme.includes("dark") || document.documentElement.dataset.thema === "donker" || (document.documentElement.dataset.thema !== "licht" && matchMedia("(prefers-color-scheme: dark)").matches);
      const { hoog, ...k } = luchtkleuren(d.nu, { zone: winterzone(), donker }); zon = hoog; for (const [naam, kleur] of Object.entries(k)) app.style.setProperty(`--lucht-${naam}`, kleur);
      const wit = k.inkt === "#ffffff"; app.style.setProperty("--lucht-gloed", wit ? "50%" : "72%"); app.style.setProperty("--lucht-val", wit ? ".19" : ".6"); doe.rand(k.boven); // onder witte letters dooft de gloed snel, anders zijn ze niet te lezen
      const z = zeg(d), open = z.e ?? z.ver, regels = `<span>${z.een}</span>${z.twee ? `<span>${z.twee}</span>` : ""}`;
      const html = `<h3>${z.groot}</h3>${open ? `<button type="button" class="lucht-open" data-geen-icoon>${regels}</button>` : `<p>${regels}</p>`}${knop(z.e)}`;
      if (html !== vorige) { vorige = html; const had = tekst.contains(document.activeElement); tekst.innerHTML = html; if (had) tekst.querySelector("button")?.focus({ preventScroll: true }); }
      if (open) tekst.querySelector(".lucht-open").onclick = () => doe.afspraak(open);
      teken2(d);
    }
    /** De boog past zich aan de breedte aan, en loopt van je eerste tot je laatste afspraak, minstens van 8 tot 18 uur. */
    function teken2(d) {
      const breed = Math.round(beeld.clientWidth) || 390, hoog = Math.round(beeld.clientHeight) || 120, uurVan = (ms) => (ms - d.begin) / UUR, nu = uurVan(d.nu);
      const vandaag = d.mag("agenda") ? d.week.filter((e) => !e.all_day).map((e) => d.grens(e).map(uurVan)).filter(([a, b]) => a < 24 && b > 0) : [];
      const van = Math.max(0, Math.min(7, ...vandaag.map(([a]) => Math.floor(a) - 1))), tot = Math.min(24, Math.max(19, ...vandaag.map(([, b]) => Math.ceil(b) + 1))), b = boog({ breed, hoog: hoog - 46, top: 22, van: van - 0.6, tot: tot + 0.6 });
      const uren = [8, 12, 16, 20].filter((u) => u > van && u < tot), kier = Math.min(0.12, 4.5 / b.perUur), nacht = nu < van - 0.6 || nu > tot + 0.6, [x, y] = b.plek(nu), [mx, my] = b.midden;
      beeld.setAttribute("viewBox", `0 0 ${breed} ${hoog}`);
      const sterren = Math.max(0, Math.min(1, (-4 - zon) / 6)); if (nacht) app.style.setProperty("--lucht-zon", "transparent"); // geen zon, dus ook geen gloed
      beeld.innerHTML = `${sterren ? `<g class="lb-ster" opacity="${sterren.toFixed(2)}">${STERREN.map(([sx, sy, h]) => `<circle cx="${Math.round(sx * breed)}" cy="${Math.round(sy)}" r="${h > 0.7 ? 1.3 : 0.9}" opacity="${h.toFixed(2)}"/>`).join("")}</g>` : ""}<path class="lb-baan" d="${b.stuk(van - 0.6, tot + 0.6)}"/>${vandaag.map(([a, z]) => `<path class="lb-deel ${z <= nu ? "klaar" : ""}" d="${b.stuk(Math.max(van, a) + kier, Math.max(Math.max(van, a) + kier + 0.02, Math.min(tot, z) - kier))}"/>`).join("")}
        ${uren.map((u) => { const [ux, uy] = b.plek(u, 19); return uy > hoog - 46 ? "" : `<text x="${ux}" y="${uy + 4}" text-anchor="middle">${u}</text>`; }).join("")}
        ${nacht ? "" : `<g class="lb-zon" style="transform-origin:${mx}px ${my}px;--draai:-${Math.min(24, b.graden(nu))}deg"><circle class="lb-gloed" cx="${x}" cy="${y}" r="15"/><circle cx="${x}" cy="${y}" r="7.5"/></g>`}`;
      el.style.setProperty("--zon-lx", `${Math.round((x / breed) * 100)}%`); el.style.setProperty("--zon-ly", `${Math.round(beeld.getBoundingClientRect().top - el.getBoundingClientRect().top + y)}px`);
      app.style.setProperty("--zon-x", `${Math.round((x / breed) * 100)}%`); app.style.setProperty("--zon-y", `${Math.round(beeld.getBoundingClientRect().top - app.getBoundingClientRect().top + y)}px`);
    }
    const meter = new ResizeObserver(() => { if (laatst && beeld.clientWidth) teken2(laatst); }); meter.observe(beeld); meter.observe(app.querySelector("#tab-vandaag")); // schuift alles omlaag door een melding, dan schuift de gloed mee
    return { teken, kop: el.children[1], weg() { meter.disconnect(); doe.rand(null); } };
  },
};
