import { soortVan } from "./uitgepakt.js";

/**
 * "Openen met Eigen Cloud" op de telefoon (OpenActivity.java): een document uit een andere app verschijnt meteen in de lezer van
 * Bestanden. Het staat dan nog nergens; bewaren in je cloud doe je daar zelf. De app meldt zich met "changed" als hij in beeld komt.
 */
function maak(kit, delen) {
  const telefoon = window.EigenPhone; let bezig = false;
  async function kijk() {
    if (bezig || typeof telefoon?.geopend !== "function" || !kit.me()) return; const wat = telefoon.geopend(); if (!wat) return;
    bezig = true;
    try {
      const { naam, grootte } = JSON.parse(wat), data = new Uint8Array(grootte); let at = 0;
      while (at < grootte) { const s = telefoon.geopendStuk(at); if (!s) break; const t = atob(s); for (let i = 0; i < t.length; i++) data[at + i] = t.charCodeAt(i); at += t.length; await new Promise((ok) => setTimeout(ok)); }
      telefoon.geopendKlaar(); if (at === grootte && grootte) await delen.bestanden.view({ naam, soort: soortVan(naam), grootte, isMap: false, data });
    } finally { bezig = false; }
  }
  addEventListener("eigenphone", (e) => { if (e.detail?.type === "changed") kijk(); });
  return { kijk };
}

/** Hoe dit onderdeel in de app komt: zie index.js. */
export const onderdeel = { maak };
