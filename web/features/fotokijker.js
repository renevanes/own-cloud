import { vergrootFoto } from "/shared/vergroten.js";

/**
 * De foto in het grote venster (src/photos/beeld.ts). Eerst staat er meteen de kleine foto uit het overzicht, daarna de scherpe op
 * schermformaat. De vorige en volgende zijn dan al opgehaald, zodat bladeren direct gaat.
 */
const VERDER = [1, -1, 2];

export const beeldVan = (p) => `/api/photos/${p.id}/beeld${p.bewerkt ? `?v=${p.bewerkt}` : ""}`;
export const kleinVan = (p) => `/api/photos/${p.id}/thumb${p.bewerkt ? `?v=${p.bewerkt}` : ""}`;

function createFotokijker() {
  const vak = document.querySelector("#pvMedia"), klaar = new Map();
  let nu = null; vergrootFoto(vak, scherper);
  /** Ver ingezoomd is het schermformaat (2048 punten) te grof: dan de foto op volle grootte. Alleen formaten die elke browser kent. */
  function scherper(img) {
    const p = nu; if (!p || img.classList.contains("vast") || img.dataset.vol || Math.max(img.naturalWidth, img.naturalHeight) < 2048 || !(p.bewerkt || /\.(jpe?g|png|webp|avif)$/i.test(p.filename))) return;
    img.dataset.vol = "1"; const vol = new Image(); vol.src = `/api/photos/${p.id}/download${p.bewerkt ? `?v=${p.bewerkt}` : ""}`;
    vol.decode().then(() => { if (nu === p && img.isConnected) img.src = vol.src; }).catch(() => { delete img.dataset.vol; });
  }
  /** Eén keer ophalen per foto; er blijven er hooguit acht in het geheugen. */
  function haal(p) {
    const adres = beeldVan(p); let img = klaar.get(adres);
    if (img) klaar.delete(adres);
    else {
      img = new Image(); img.alt = ""; img.decoding = "async"; img.src = adres;
      img.addEventListener("error", () => klaar.delete(adres)); // straks nog eens
    }
    klaar.set(adres, img);
    if (klaar.size > 8) klaar.delete(klaar.keys().next().value);
    return img;
  }
  const buren = (lijst, i) => { for (const d of VERDER) { const p = lijst[i + d]; if (p && !p.is_video) haal(p); } };

  function toon(lijst, i) {
    const p = nu = lijst[i];
    if (p.is_video) {
      const v = document.createElement("video"); v.src = `/api/photos/${p.id}/original`; v.controls = v.autoplay = v.playsInline = true;
      vak.replaceChildren(v); return;
    }
    const img = haal(p);
    const scherp = () => { if (nu === p) { vak.replaceChildren(img); buren(lijst, i); } };
    if (img.complete && img.naturalWidth) return scherp();
    const klein = new Image(); klein.alt = ""; klein.className = "vast"; if (p.has_thumb) klein.src = kleinVan(p);
    vak.replaceChildren(klein);
    img.addEventListener("load", scherp, { once: true });
    img.addEventListener("error", () => {
      if (nu !== p || !navigator.onLine) return;
      const zin = document.createElement("p"); zin.className = "vast-fout"; zin.textContent = "Deze foto kan je cloud niet laten zien. Downloaden kan wel.";
      vak.replaceChildren(zin);
    }, { once: true });
  }
  document.querySelector("#photoDlg").addEventListener("close", () => { nu = null; klaar.clear(); });
  return { toon };
}

/** Hoe dit onderdeel in de app komt: zie index.js. */
export const onderdeel = { maak: createFotokijker };
