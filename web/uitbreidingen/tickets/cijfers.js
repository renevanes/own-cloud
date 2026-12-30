import { icoon } from "/shared/iconen.js";
import { leeg } from "/shared/deelscherm.js";
import { dag, SOORT, werktijd } from "./woorden.js";

const PERIODEN = [["30", "30 dagen"], ["90", "3 maanden"], ["365", "Een jaar"]];
/** Hoe het gaat, per loket en voor alles samen. Nooit per persoon: dit is om het werk te verbeteren, niet om mensen te vergelijken. */
export function maakCijfers({ st, zet, esc, vak, teken }) {
  const keus = { dagen: "90", loket: 0, staaf: -1 }; let c = null;
  const tegel = (naam, getal, klein = "", let_ = false) => `<div class="tk-tegel" ${let_ ? "data-let" : ""}><small>${naam}</small><b>${getal}</b>${klein ? `<small>${klein}</small>` : ""}</div>`;
  const procent = (n) => (n === null ? "–" : `${n}%`);
  const zin = (p) => `Vanaf ${dag(p.van)}: ${p.bij} gemeld, ${p.klaar} opgelost`;
  /** Twee staven per periode: gemeld en opgelost. Een tik (of de muis) op een periode zegt de getallen, en die blijven staan als het scherm zich ververst. */
  function staven() {
    const top = Math.max(1, ...c.per.flatMap((p) => [p.bij, p.klaar]));
    return `<figure class="tk-staven"><figcaption><span><i></i>Gemeld</span><span><i data-klaar></i>Opgelost</span></figcaption><div>${c.per.map((p, i) => `<button type="button" data-doe="staaf" data-i="${i}" aria-label="${zin(p)}"><i style="--h:${p.bij / top}"></i><i data-klaar style="--h:${p.klaar / top}"></i></button>`).join("")}</div><p class="muted" role="status">${c.per[keus.staaf] ? zin(c.per[keus.staaf]) : `Vanaf ${dag(c.per[0].van)} tot nu`}</p></figure>`;
  }
  async function html() {
    c = await zet(`/cijfers?${new URLSearchParams({ dagen: keus.dagen, ...(keus.loket ? { loket: keus.loket } : {}) })}`, "GET");
    const kies = `<div class="tk-zeef"><div class="ds-chips" data-geen-icoon>${PERIODEN.map(([w, n]) => `<button type="button" data-doe="periode" data-dagen="${w}" aria-pressed="${w === keus.dagen}">${n}</button>`).join("")}</div>${c.loketten.length > 1 ? `<select data-doe-loket aria-label="Loket"><option value="0">Elk loket</option>${c.loketten.map((l) => `<option value="${l.id}" ${l.id === keus.loket ? "selected" : ""}>${esc(l.naam)}</option>`).join("")}</select>` : ""}</div>`;
    setTimeout(() => { const s = vak.querySelector("[data-doe-loket]"); if (s) s.onchange = () => { keus.loket = Number(s.value); keus.staaf = -1; teken(); }; });
    if (!c.nieuw && !c.klaar && !c.open) return `${kies}${leeg("overzicht", "In deze periode is er niets gemeld.")}`;
    const meeste = Math.max(1, ...c.vaak.map((v) => v.n));
    return `${kies}<div class="tk-tegels">${tegel("Nu open", c.open, c.vrij ? `${c.vrij} nog van niemand` : "")}${tegel("Nu te laat", c.laat, "", c.laat > 0)}${tegel("Op tijd klaar", procent(c.opTijd), c.snel === null ? "" : `Eerste reactie ${procent(c.snel)}`)}${tegel("Gemiddeld klaar in", c.duur === null ? "–" : werktijd(c.duur), "Alleen werktijd")}${tegel("Goed geholpen", procent(c.goed), c.oordelen === 1 ? "1 oordeel" : `${c.oordelen} oordelen`)}${tegel("Weer opengezet", c.heropend)}</div>
      ${staven()}${c.vaak.length ? `<h3 data-teken="overzicht">Vaakst gemeld</h3><ul class="tk-vaak">${c.vaak.slice(0, 5).map((v) => `<li><span>${esc(v.naam ?? `${SOORT[v.soort]}, iets anders`)}</span><i style="--b:${v.n / meeste}"></i><b>${v.n}</b></li>`).join("")}</ul>` : ""}
      <p class="tk-links">${st.stand.helpt ? `<button type="button" class="link" data-doe="csv">${icoon("ophalen", "klein")}Downloaden voor een spreadsheet</button>` : ""}</p>`;
  }
  return { html, doe: {
    periode: (d) => { keus.dagen = d.dagen; keus.staaf = -1; return teken(); }, staaf: (d, b) => { keus.staaf = Number(d.i); const p = vak.querySelector(".tk-staven p"); if (p) p.textContent = b.getAttribute("aria-label"); },
    csv: () => { const a = document.createElement("a"); a.href = `/api/tickets/export.csv?dagen=${keus.dagen}`; a.download = ""; a.click(); },
  } };
}
