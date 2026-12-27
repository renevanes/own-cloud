import { icoon } from "/shared/iconen.js";
import { phoneScreen } from "/features/fold.js";
import { schermHoogte } from "/shared/schermhoogte.js";

/**
 * Bouwstenen voor de persoonlijke onderdelen in web/uitbreidingen: een kop met knoppen, een lijst die in bladzijden past, een venster met
 * een formulier, en je plek opvragen. Een onderdeel tekent zijn scherm met `teken` en vangt tikken op met data-doe="naam".
 */
export function maakBasis({ root, esc }) {
  const vak = document.createElement("div"); vak.className = "ps"; root.append(vak);
  let doen = {}, blad = 0, sleutel = "";
  vak.addEventListener("click", (e) => { const el = e.target.closest("[data-doe]"); if (el && !el.disabled) doen[el.dataset.doe]?.(el.dataset.id, el); });

  const knop = (k) => `<button type="button" class="${k.vol ? "primary" : "ghost"}${k.tekst ? "" : " icoonknop"}" data-doe="${k.doe}"${k.id ? ` data-id="${esc(k.id)}"` : ""}${k.uit ? " disabled" : ""}${k.tekst ? "" : ` aria-label="${k.naam}" title="${k.naam}"`}>${k.icoon ? icoon(k.icoon) : ""}${k.tekst ? `<span>${k.tekst}</span>` : ""}</button>`;
  return {
    vak, knop,
    kop: (titel, ...knoppen) => `<div class="files-head"><h2>${titel}</h2>${knoppen.filter(Boolean).map(knop).join("")}</div>`,
    /** Keuzeknoppen bovenaan: [id, tekst] per knop. */
    delen: (lijst, nu) => `<nav class="ps-delen" data-geen-icoon>${lijst.map(([id, tekst]) => `<button type="button" data-doe="deel" data-id="${id}" aria-pressed="${id === nu}">${tekst}</button>`).join("")}</nav>`,
    rij: (r) => `<li class="${r.klas ?? ""}">${`<button type="button" class="file-row" data-doe="${r.doe ?? "open"}" data-id="${esc(r.id)}">${r.icoon ? `<span class="tegel map">${icoon(r.icoon)}</span>` : ""}<span class="grow"><b class="${r.heel ? "vol" : ""}">${esc(r.titel)}</b>${r.sub ? `<small class="${r.heel ? "vol" : ""}">${r.sub}</small>` : ""}</span>${r.rechts ? `<span class="muted">${r.rechts}</span>` : ""}</button>`}${(r.knoppen ?? []).map(knop).join("")}</li>`,
    leeg: (naam, tekst) => `<li class="files-empty">${icoon(naam)}${tekst}</li>`,
    /** Zoveel als er past, met Vorige en Volgende eronder. `bij` onderscheidt lijsten, zodat een andere lijst weer vooraan begint. */
    bladen(items, regel, { bij = "", leeg = "", boven = 260, hoog = 60 } = {}) {
      if (sleutel !== bij) [sleutel, blad] = [bij, 0];
      const per = phoneScreen() ? Math.max(3, Math.floor((schermHoogte() - boven) / hoog)) : 25, n = Math.max(1, Math.ceil(items.length / per)); blad = Math.min(blad, n - 1);
      return `<ul class="file-list">${items.slice(blad * per, (blad + 1) * per).map(regel).join("") || leeg}</ul>${n > 1 ? `<div class="files-pager"><button type="button" class="ghost" data-doe="_blad" data-id="-1"${blad ? "" : " disabled"}>Vorige</button><span class="muted">${blad + 1} van ${n}</span><button type="button" class="ghost" data-doe="_blad" data-id="1"${blad < n - 1 ? "" : " disabled"}>Volgende</button></div>` : ""}`;
    },
    teken(html, acties) { doen = { ...acties, _blad: (d) => { blad += Number(d); acties._opnieuw?.(); } }; vak.innerHTML = html; },
    fout: (titel, e) => { vak.innerHTML = `<div class="files-head"><h2>${titel}</h2></div><p class="error" role="alert">${esc(e.message)}</p>`; },

    /**
     * Een venster met een formulier. `bewaar(velden, form)` wordt aangeroepen bij Opslaan; gooit hij een fout, dan blijft het venster open.
     * `doen` zijn knoppen binnen het venster (data-doe). Zonder `bewaar` staat er alleen Sluiten.
     */
    venster({ titel, html, bewaar, tekst = "Opslaan", weg, doen: knoppen = {}, na, vol = true }) {
      const dlg = document.createElement("dialog"); dlg.className = `dlg files-dlg${vol ? " vol" : ""}`; document.body.append(dlg);
      dlg.innerHTML = `<form><h3>${titel}</h3>${html}<p class="error" role="alert"></p><div class="row">${weg ? `<button type="button" class="ghost danger" data-doe="_weg">Verwijderen</button>` : ""}<span class="grow"></span>${bewaar ? `<button type="button" class="ghost" data-doe="_dicht">Annuleren</button><button class="primary">${tekst}</button>` : `<button type="button" class="primary" data-doe="_dicht">Sluiten</button>`}</div></form>`;
      const form = dlg.querySelector("form"), fout = form.querySelector(".error"), dicht = () => dlg.close();
      const probeer = async (f) => { fout.textContent = ""; try { return await f(); } catch (e) { fout.textContent = e.message; } };
      dlg.onclose = () => { dlg.remove(); na?.(); };
      dlg.onclick = (e) => { const el = e.target.closest("[data-doe]"); if (!el) return; const d = el.dataset.doe; if (d === "_dicht") dicht(); else if (d === "_weg") probeer(async () => { await weg(); dicht(); }); else probeer(() => knoppen[d]?.(el.dataset.id, el, form)); };
      form.onsubmit = (e) => {
        e.preventDefault(); if (!bewaar) return dicht();
        const b = form.querySelector(".row > .primary"); b.disabled = true;
        probeer(async () => { await bewaar(form.elements, form); dicht(); }).finally(() => { b.disabled = false; });
      };
      dlg.showModal(); return { dlg, form, dicht };
    },
  };
}

/** Waar je nu bent. De browser of telefoon vraagt eerst of het mag. */
export function plek({ precies = true, wacht = 15_000, oud = 30_000 } = {}) {
  return new Promise((goed, fout) => {
    if (!navigator.geolocation) return fout(new Error("Dit apparaat kan je plek niet bepalen."));
    navigator.geolocation.getCurrentPosition((p) => goed({ lat: p.coords.latitude, lon: p.coords.longitude, straal: p.coords.accuracy }),
      (e) => fout(new Error(e.code === 1 ? "Je toestel geeft je plek niet door. Sta locatie toe voor deze app of website." : "Je plek is nu niet te bepalen. Probeer het buiten of bij een raam nog eens.")), { enableHighAccuracy: precies, timeout: wacht, maximumAge: oud });
  });
}
/** Een adres dat de kaart-app van je telefoon opent; op een computer OpenStreetMap. */
export const kaart = (lat, lon) => /Android/i.test(navigator.userAgent) ? `geo:${lat},${lon}?q=${lat},${lon}` : `https://www.openstreetmap.org/?mlat=${lat}&mlon=${lon}#map=17/${lat}/${lon}`;
export const afstandTekst = (m) => (m < 1000 ? `${Math.round(m)} m` : `${(m / 1000).toLocaleString("nl-NL", { minimumFractionDigits: 1, maximumFractionDigits: 1 })} km`);
export const duurTekst = (ms) => { const m = Math.round(ms / 60_000); return m < 60 ? `${m} min` : m % 60 ? `${Math.floor(m / 60)}:${String(m % 60).padStart(2, "0")} uur` : `${m / 60} uur`; };
export const dagKort = (ms) => { const d = new Date(ms); return d.toLocaleDateString("nl-NL", { weekday: "short", day: "numeric", month: "short", ...(d.getFullYear() === new Date().getFullYear() ? {} : { year: "numeric" }) }); };
/** Voor een veld datetime-local, in de tijd van dit toestel. */
export const lokaal = (ms) => { const d = new Date(ms - new Date(ms).getTimezoneOffset() * 60_000); return d.toISOString().slice(0, 16); };
export const kopieer = async (tekst) => { try { await navigator.clipboard.writeText(tekst); return true; } catch { return false; } };
/** Een onderdeel dat in de Kluis zit: doorsturen, met een knop voor als je terugkomt. */
export const naarKluis = (id, naam) => ({ root }) => {
  const adres = `/kluis/#${id}`;
  root.innerHTML = `<div class="ps"><h2>${naam}</h2><section class="ps-kaart"><p>Dit staat versleuteld in je Kluis. Alleen jij kunt het lezen.</p><div class="row-actions"><a class="btn primary" href="${adres}">${icoon("slot")}<span>Kluis openen</span></a></div></section></div>`;
  return { show: () => location.replace(adres) };
};
