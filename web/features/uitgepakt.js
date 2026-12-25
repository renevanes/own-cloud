import { icoon } from "/shared/iconen.js";

/**
 * Een bijlage uit een bewaarde e-mail of een bestand uit een zip: het staat nog nergens, het zit in het geheugen als `f.data`. Je kunt
 * het bekijken als elk ander bestand (bestanden.js) en apart bewaren. Terug gaat naar de e-mail of de zip.
 */
const SOORT = { pdf: "application/pdf", jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png", gif: "image/gif", webp: "image/webp", avif: "image/avif", bmp: "image/bmp", mp3: "audio/mpeg", m4a: "audio/mp4", ogg: "audio/ogg", wav: "audio/wav", mp4: "video/mp4", webm: "video/webm", txt: "text/plain", log: "text/plain" };

export const soortVan = (naam) => SOORT[/\.(\w+)$/.exec(naam)?.[1].toLowerCase()] ?? "application/octet-stream";

export function createUitgepakt({ api, esc, open, dialog, view, klaar }) {
  let stapel = [], adressen = new Map();
  /** Een adres waar de browser zelf bij kan, voor een plaatje, een film of downloaden. */
  function adres(f) { if (!adressen.has(f)) adressen.set(f, URL.createObjectURL(new Blob([f.data], { type: f.soort }))); return adressen.get(f); }
  async function kijk({ naam, haal }, van) {
    const data = await haal(), kort = naam.split("/").pop(), f = { naam: kort, soort: soortVan(kort), grootte: data.length, isMap: false, data };
    stapel.push(van); history.pushState({ uitgepakt: stapel.length }, ""); await view(f);
  }
  /** Terug naar waar het in zat. Geeft false als er niets was. */
  function terug() { const van = stapel.pop(); if (van) view(van); return !!van; }
  function leeg() { for (const a of adressen.values()) URL.revokeObjectURL(a); adressen = new Map(); stapel = []; }
  function bewaar(f) {
    open(`<div class="row"><h3 class="grow">${esc(f.naam)}</h3><button type="button" class="ghost icoonknop" data-close aria-label="Sluiten">${icoon("sluit")}</button></div>
      <ul class="files-acts"><li><button type="button" class="meer-row" data-zet>${icoon("map-in")}<span class="grow">Bewaren in Bestanden</span></button></li></ul><p class="error" role="alert"></p>`);
    dialog.querySelector("[data-zet]").onclick = async (e) => {
      const knop = e.currentTarget, fout = dialog.querySelector(".error"); knop.disabled = true;
      try {
        const map = stapel.find((x) => x.map !== undefined && !x.adres)?.map, fd = new FormData(); fd.append("file", new Blob([f.data], { type: f.soort }), f.naam); const [r] = await api(`/api/bestanden/upload${map ? `?map=${map}` : ""}`, { method: "POST", body: fd }); if (r?.fout) throw new Error(r.fout);
        knop.querySelector(".grow").textContent = "Staat in Bestanden"; klaar();
      } catch (err) { fout.textContent = err.message; knop.disabled = false; }
    };
  }
  return { adres, kijk, terug, leeg, bewaar };
}
