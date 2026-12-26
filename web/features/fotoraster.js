import { icoon } from "/shared/iconen.js";

/** Het rondje om te kiezen; fotoselectie.js doet de rest. */
const VINK = `<i class="ph-vink" aria-hidden="true">${icoon("vink")}</i>`;
const maand = (ms) => new Date(ms).toLocaleDateString("nl-NL", { month: "long", year: "numeric" });

/**
 * Het fotoraster, met een kop per maand. Wat er al stond blijft staan (de kleine foto's worden dus niet opnieuw
 * opgehaald) en komt er boven je iets bij, dan blijf je kijken waar je was.
 */
export function tekenRaster(raster, fotos, { esc, leeg, stip = () => "" }) {
  if (!fotos.length) { raster.innerHTML = `<p class="muted">${esc(leeg)}</p>`; return; }
  const oud = new Map([...raster.children].filter((el) => el.sleutel).map((el) => [el.sleutel, el])), nieuw = [];
  const neem = (sleutel, maak) => { const el = oud.get(sleutel) ?? maak(); el.sleutel = sleutel; nieuw.push(el); return el; };
  let vorige = "";
  fotos.forEach((f, i) => {
    const m = maand(f.taken_at);
    if (m !== vorige) neem(`maand ${vorige = m}`, () => { const h = document.createElement("h3"); h.textContent = m; h.insertAdjacentHTML("beforeend", VINK); return h; });
    neem([f.id, f.has_thumb, f.is_video, f.is_favorite, f.bewerkt, stip(f.omgeving)].join(), () => {
      const el = document.createElement("div"); el.className = "ph";
      el.innerHTML = `${f.has_thumb ? `<img loading="lazy" src="/api/photos/${f.id}/thumb${f.bewerkt ? `?v=${f.bewerkt}` : ""}" alt="">` : `<div class="muted" style="padding:8px;font-size:12px">${esc(f.filename)}</div>`}
      <span class="badge">${stip(f.omgeving)}${f.is_video ? icoon("speel", "klein vol") : ""}${f.is_favorite ? icoon("ster", "klein vol") : ""}</span>${VINK}`;
      return el;
    }).dataset.i = i;
  });
  const blijft = new Set(nieuw), scherm = raster.closest(".tab"), boven = scherm.getBoundingClientRect().top;
  // Bovenaan wil je het nieuwste juist zien; anders houden we de eerste foto in beeld op zijn plek.
  const anker = scherm.scrollTop > 80 ? [...raster.children].find((el) => blijft.has(el) && el.getBoundingClientRect().bottom > boven) : null, was = anker?.getBoundingClientRect().top;
  for (const el of [...raster.childNodes]) if (!blijft.has(el)) el.remove();
  let hier = raster.firstChild;
  for (const el of nieuw) if (el === hier) hier = hier.nextSibling; else raster.insertBefore(el, hier);
  if (anker) scherm.scrollTop += anker.getBoundingClientRect().top - was;
}
