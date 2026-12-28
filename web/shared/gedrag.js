import { melding } from "../features/melding.js";

/** Eén keuze op een scherm als Hoe Mail werkt: [waarde, wat er staat]. */
export const kies = (naam, titel, opties, uitleg = "") => `<label>${titel}<select name="${naam}">${opties.map(([w, l]) => `<option value="${w}">${l}</option>`).join("")}</select>${uitleg ? `<small>${uitleg}</small>` : ""}</label>`;
export const JA_NEE = [["ja", "Ja"], ["nee", "Nee"]];

/**
 * Eigen keuzes voor hoe een onderdeel werkt (src/gedrag.ts): lezen, en elke wijziging op het scherm meteen bewaren. `teken(tekst)`
 * tekent het scherm, met een plek met role=status en een knop data-standaard; `na(wijziging)` past het toe in de rest van de app.
 */
export function maakKeuzes({ api, me, root, id, standaard, teken, na }) {
  let eigen = null;
  const alles = () => ({ ...standaard, ...(eigen ?? me()?.[id]) });
  /** "Terug naar standaard" staat er alleen als er iets anders staat dan standaard. */
  const metStandaard = () => { const knop = root.querySelector("[data-standaard]"), nu = alles(); if (knop) (knop.closest("[data-nofold]") ?? knop).hidden = Object.keys(standaard).every((k) => nu[k] === standaard[k]); };
  function toon(tekst = "") {
    if (root.hidden) return;
    teken(tekst); const nu = alles(); for (const el of root.querySelectorAll("[name]")) el.value = nu[el.name]; metStandaard();
  }
  /** Lukt het niet, dan staat er weer wat er stond. */
  async function bewaar(wijziging, klaar) {
    const staat = root.querySelector("[role=status]"); if (staat) staat.textContent = ""; // "Opgeslagen." van de vorige keuze telt niet voor deze
    try { eigen = (await api(`/api/settings/${id}`, { method: "PUT", body: wijziging }))[id]; void api("/api/me").catch(() => {}); /* zo kent de app je keuze ook zonder verbinding */ na(wijziging); if (klaar) { toon(); klaar(); } else { root.querySelector("[role=status]").textContent = "Opgeslagen."; metStandaard(); } }
    catch (err) { toon(); melding(err.message); }
  }
  root.addEventListener("change", (e) => { if (e.target.name && e.target.value) bewaar({ [e.target.name]: e.target.value }); });
  root.addEventListener("click", (e) => {
    if (!e.target.closest("[data-standaard]")) return;
    const oud = alles(); bewaar(Object.fromEntries(Object.keys(standaard).map((k) => [k, null])), () => melding("Alles staat weer zoals standaard.", () => bewaar(oud, () => {})));
  });
  return { alles, toon, is: (naam, waarde) => alles()[naam] === waarde };
}
