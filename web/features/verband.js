import { icoon } from "/shared/iconen.js";
import { verbandVan } from "/shared/verband.js";
import { phoneScreen } from "./fold.js";

const KANT = { van: "Dit bepaalt mee", naar: "Dit verandert mee", eerst: "Dit komt ervoor", daarna: "Dit doe je hierna", erbij: "Dit hoort erbij" }, EERST = 6;

/**
 * "Hangt samen met": onder elk scherm van Instellingen (en Servers) de andere schermen die ermee te maken hebben, met één zin waarom en hoe het daar nu staat.
 * Welke dat zijn staat in shared/verband.js. Er is één blok voor alle schermen, buiten het scherm zelf: dat tekent zich steeds opnieuw.
 * Op de telefoon is het één dichte regel, want een scherm blijft kort. Hoe het nu staat halen we pas op als je de lijst ziet, en de lijst werkt ook zonder.
 */
function maak({ api, esc }, delen) {
  const el = document.createElement("section"); el.className = "verband"; el.hidden = true;
  let scherm = null, rijen = [], alles = false, open = false, nu = {};
  const vak = () => (scherm === "nodes" ? document.querySelector("#tab-nodes") : document.querySelector("#tab-instellingen"));

  const rij = (r) => `<li><a class="meer-row" href="${r.href}" data-verband="${r.sec}"><span class="tegel">${icoon(r.icoon)}</span><span class="grow"><span class="verband-naam"><span>${esc(r.naam)}</span><span class="val" ${nu[r.sec] ? "" : "hidden"}>${esc(nu[r.sec] ?? "")}</span></span><small>${esc(r.zin)}</small></span>${icoon("rechts", "chev")}</a></li>`;
  /** Een lange lijst (Regels) begint met de eerste zes; de rest staat achter één knop. */
  function lijst() {
    const toon = alles || rijen.length <= EERST + 1 ? rijen : rijen.slice(0, EERST);
    return `${Object.entries(KANT).map(([kant, kop]) => { const l = toon.filter((r) => r.kant === kant); return l.length ? `<h4>${kop}</h4><ul class="meer-group">${l.map(rij).join("")}</ul>` : ""; }).join("")}
      ${toon.length < rijen.length ? `<button type="button" class="ghost" data-alles>Alle ${rijen.length} tonen</button>` : ""}`;
  }
  function teken() {
    const namen = rijen.map((r) => r.naam).join(", ");
    el.innerHTML = phoneScreen() ? `<details class="fold" ${open ? "open" : ""}><summary>Hangt samen met<span class="fold-state">${esc(namen)}</span></summary><div>${lijst()}</div></details>` : `<h3>Hangt samen met</h3><div>${lijst()}</div>`;
  }
  async function haalNu() {
    const voor = scherm, r = await api("/api/verband").catch(() => null); if (!Array.isArray(r?.schermen) || voor !== scherm) return;
    nu = Object.fromEntries(r.schermen.map((s) => [s.sec, s.nu]));
    for (const a of el.querySelectorAll("[data-verband]")) { const v = a.querySelector(".val"), t = nu[a.dataset.verband] ?? ""; v.textContent = t; v.hidden = !t; }
  }
  const ziet = () => !!el.querySelector("[data-verband]") && (!phoneScreen() || open);

  el.addEventListener("click", (e) => { if (e.target.closest("[data-alles]")) { alles = true; teken(); el.querySelectorAll("[data-verband]")[EERST]?.focus(); } });
  // Op de telefoon staat er hooguit één blok open: gaat dit open, dan sluit de rest van het scherm, en andersom.
  for (const main of document.querySelectorAll("#tab-instellingen, #tab-nodes")) main.addEventListener("toggle", (e) => {
    const d = e.target; if (!d.open || !d.matches("details.fold")) { if (el.contains(d)) open = false; return; }
    if (!el.contains(d)) { if (open && main.contains(el) && !d.closest("dialog")) { open = false; el.querySelector("details").open = false; } return; }
    open = true; for (const o of main.querySelectorAll("details.fold[open]")) if (o !== d && !o.closest("[hidden], dialog")) o.open = false;
    el.scrollIntoView({ block: "nearest" }); void haalNu();
  }, true);
  addEventListener("resize", () => { if (scherm && !!el.querySelector("details") !== phoneScreen()) teken(); });

  return {
    /** Een ander scherm is open: wat hangt daarmee samen, voor zover jij daarbij kunt? */
    open(tab) {
      const nieuw = tab === "nodes" ? tab : tab === "instellingen" ? document.querySelector("#tab-instellingen > .settings-sec:not([hidden])")?.dataset.sec ?? null : null;
      if (nieuw !== scherm) { alles = false; open = false; }
      scherm = nieuw; rijen = [];
      for (const v of scherm ? verbandVan(scherm) : []) { const d = delen.menu.doel(v.sec); if (d && !rijen.some((r) => r.naam === d.naam)) rijen.push({ ...v, ...d }); }
      el.hidden = !rijen.length; if (!rijen.length) return;
      vak().append(el); teken(); if (ziet()) void haalNu();
    },
  };
}

/** Hoe dit onderdeel in de app komt: zie index.js. */
export const onderdeel = { maak };
