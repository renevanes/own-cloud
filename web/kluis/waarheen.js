/**
 * Waar bewaar je iets dat je in de Kluis maakt, zoals een ingevuld formulier of een kopie van je ID-bewijs? Je kiest zelf: gewoon in Bestanden, op slot in
 * de Kluis, of als bestand op dit apparaat. De eerste keer staat er niets klaar. Daarna wat je het laatst koos, of wat je bij Bestanden en Kluis instelde.
 */
import { doelen } from "./mappen.js";
import { zetInBestanden } from "./terug.js";

/**
 * Een map in Bestanden kiezen, of met `past` een bestand. Geeft { id, naam } van de map (0 = bovenaan), de regel van het bestand, of null als je sluit.
 * Een eigen venster, want het kan boven een ander venster opengaan.
 */
export function kiesInBestanden(k, { titel, nu = 0, past = null }) {
  const { esc, icoon } = k, d = document.createElement("dialog"); d.className = "kiezer"; document.body.append(d);
  return new Promise((klaar) => {
    let uit = null, beurt = 0; d.onclose = () => { d.remove(); klaar(uit); };
    d.onclick = (e) => { if (e.target === d || e.target.closest("[data-dicht]")) d.close(); };
    async function toon(id) {
      const mijn = ++beurt; let r, fout = "";
      try { r = await k.cloud("GET", `/api/kluis/naast/${id}`); } catch (err) { if (id && err.status === 404) return toon(0); fout = err.message; }
      if (mijn !== beurt || !d.isConnected) return; k.actief();
      const rijen = (r?.items ?? []).filter((f) => (f.isMap ? !f.kluis : past?.(f)));
      d.innerHTML = `<h2>${titel}</h2><div class="rij">${id ? `<button type="button" class="icoonknop" data-op aria-label="Terug">${icoon("links")}</button>` : ""}<b class="grow">${id && r ? esc(r.naam) : "Bestanden"}</b></div>
        <div class="keuzes">${rijen.map((f, i) => `<button type="button" class="keuze" data-i="${i}">${icoon(f.isMap ? "map" : "tekst")}<span>${esc(f.naam)}</span></button>`).join("") || `<p class="muted">${fout ? "" : past ? "Hier staat niets dat je kunt kiezen." : "Hier zijn geen mappen."}</p>`}</div><p class="fout" role="alert">${esc(fout)}</p>
        <div class="rij"><button type="button" class="grow" data-dicht>Annuleren</button>${past || !r ? "" : `<button type="button" class="primary grow" data-hier>Deze map</button>`}</div>`;
      d.querySelector("[data-op]")?.addEventListener("click", () => toon(r?.boven ?? 0));
      d.querySelector("[data-hier]")?.addEventListener("click", () => { uit = { id, naam: r.naam }; d.close(); });
      d.querySelectorAll("[data-i]").forEach((b) => (b.onclick = () => { const f = rijen[b.dataset.i]; if (f.isMap) return toon(f.id); uit = f; d.close(); }));
    }
    d.innerHTML = `<h2>${titel}</h2><p class="muted">Openen…</p>`; d.showModal(); toon(nu);
  });
}

/** Hoe een map in Bestanden heet. Is hij er niet meer, of is het een Kluismap, dan bovenaan. */
export async function plekIn(k, id) {
  try { const r = id ? await k.cloud("GET", `/api/kluis/naast/${id}`) : null; return r && !r.kluismap ? { id, naam: r.naam } : { id: 0, naam: "" }; } catch { return { id: 0, naam: "" }; }
}
export const plekTekst = (p) => (p.id ? p.naam : "Bovenaan in Bestanden");

/**
 * Het venster "waar bewaar je dit?". `maak()` geeft de blob, `extra` staat boven de keuze, `map` = waar het in Bestanden vandaan kwam, `sluit` = wat er op
 * de knop staat waarmee je niets bewaart. Geeft { waar: "bestanden", map, naam } of { waar: "kluis", item }, en null als je sluit. Op dit apparaat
 * bewaren sluit het venster niet: vaak wil je het daarnaast ook ergens anders hebben.
 */
export function waarheen(k, { titel, extra = "", naam, soort, maak, map, sluit }) {
  const { esc, icoon, $ } = k, keuze = k.plek().gedrag[soort] ?? "laatst", vorige = k.plek().laatst[soort], mappen = doelen(k.alles(), { id: "" });
  const nu = keuze === "laatst" ? vorige?.waar : keuze; let plek = { id: 0, naam: "" };
  const optie = (id, icon, kop, uitleg) => `<label class="waar"><input type="radio" name="waar" value="${id}" ${id === nu ? "checked" : ""}><span class="tegel">${icoon(icon)}</span><span><b>${kop}</b><small>${uitleg}</small></span></label>`;
  return new Promise((klaar) => {
    let uit = null;
    k.venster(`<form><h2>${titel}</h2>${extra}<label>Naam<input name="n" required maxlength="200" autocomplete="off" value="${esc(naam)}"></label>
      <fieldset><legend>Waar bewaar je het?</legend>${optie("bestanden", "map", "Bestanden", "Zoeken en delen werken gewoon")}${optie("kluis", "slot", "Kluis", "Op slot, alleen jij kunt erbij")}${optie("apparaat", k.inApp ? "telefoon" : "download", k.inApp ? "Deze telefoon" : "Dit apparaat", "Buiten je cloud, niet versleuteld")}</fieldset>
      <button type="button" class="keuze plek" id="plek" hidden>${icoon("map-in")}<span></span></button><label id="kluismap" hidden>Map in je Kluis<select name="m"><option value="">Bovenaan in je Kluis</option>${mappen.map((m) => `<option value="${m.id}" ${m.id === k.hier() ? "selected" : ""}>${esc(m.naam)}</option>`).join("")}</select></label>
      <p class="fout" role="status"></p><button class="primary">Bewaren</button><button type="button" class="link" data-dicht>${sluit}</button></form>`);
    const d = k.dialoog, f = $("form", d), zeg = (t) => { $(".fout", d).textContent = t; }, waar = () => f.elements.waar.value;
    const teken = () => { $("#plek", d).hidden = waar() !== "bestanden"; $("#plek span", d).textContent = plekTekst(plek); $("#kluismap", d).hidden = waar() !== "kluis" || !mappen.length; };
    d.addEventListener("close", () => klaar(uit), { once: true }); teken(); f.addEventListener("change", () => { zeg(""); teken(); });
    plekIn(k, map ?? vorige?.map).then((p) => { if (!plek.id && f.isConnected) { plek = p; teken(); } });
    $("#plek", d).onclick = async () => { const p = await kiesInBestanden(k, { titel: "Welke map?", nu: plek.id }); if (p && f.isConnected) { plek = p; teken(); } };
    k.formulier(f, async (e) => {
      const w = waar(); if (!w) throw new Error("Kies eerst waar je het bewaart");
      const heet = `${e.n.value.trim().replace(/[\\/:*?"<>|]/g, " ") || naam}.pdf`; const blob = await maak(); let r;
      if (w === "apparaat") { zeg(await k.bewaarBuiten(heet, blob) ? "Bewaard. Deze kopie is niet versleuteld." : ""); }
      else if (w === "kluis") r = { waar: w, item: await k.bewaarBestand(blob, heet, e.m.value ? { in: e.m.value } : {}) };
      else { const b = await zetInBestanden(k.cloud, blob, heet, plek.id); r = { waar: w, map: plek.id, naam: b.naam }; }
      k.onthoudPlek(soort, w, w === "bestanden" ? plek.id : vorige?.map ?? 0);
      if (r) { uit = r; k.sluitVenster(); }
    });
  });
}
/** Na het bewaren naar waar het staat. In de Kluis gaat het ook meteen open. */
export function naarWaarHetStaat(k, r) {
  if (r.waar === "bestanden") { k.meld(`${r.naam} staat in Bestanden.`); return k.naar(`bestanden${r.map ? `/${r.map}` : ""}`); }
  addEventListener("hashchange", () => setTimeout(() => k.isOpen() && k.bekijk(r.item), 50), { once: true }); k.naar(r.item.in ? `map/${r.item.in}` : "");
}
