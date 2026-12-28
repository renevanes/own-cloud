import { fotoAdres } from "/shared/fotoadres.js";
import { icoon } from "/shared/iconen.js";
import { kopVan, WEERGAVEN } from "./fotoweergave.js";

/** Het rondje om te kiezen; fotoselectie.js doet de rest. */
const VINK = `<i class="ph-vink" aria-hidden="true">${icoon("vink")}</i>`;
const dag = (ms) => new Date(ms).toLocaleDateString("nl-NL", { day: "numeric", month: "short", year: "numeric" });

/**
 * Het fotoraster, met een kop per dag, maand of jaar. Wat er al stond blijft staan (de kleine foto's worden dus niet opnieuw
 * opgehaald) en komt er boven je iets bij, dan blijf je kijken waar je was. `vanaf`: tot daar staat alles er al precies zo, er komt
 * alleen onderaan iets bij. `vorm`: een van WEERGAVEN, met de keuzes uit fotogedrag.js: `kopjes`, `rand` en `opfoto`.
 */
export function tekenRaster(raster, fotos, { esc, leeg, stip = () => "", vanaf = 0, vorm = "maanden", kopjes = "passend", rand = "rond", opfoto = "tekens" }) {
  const klas = () => { raster.dataset.aanzicht = vorm; raster.classList.toggle("strak", rand === "strak"); };
  if (!fotos.length) { klas(); raster.innerHTML = `<p class="muted">${esc(leeg)}</p>`; return; }
  const groep = kopjes === "passend" ? WEERGAVEN[vorm].groep : kopjes, tekst = (f) => (vorm === "jaren" ? "" : opfoto === "datum" ? dag(f.taken_at) : opfoto === "naam" ? f.description || f.filename : "");
  const oud = new Map(vanaf ? [] : [...raster.children].filter((el) => el.sleutel).map((el) => [el.sleutel, el])), nieuw = [];
  const neem = (sleutel, maak) => { const el = oud.get(sleutel) ?? maak(); el.sleutel = sleutel; nieuw.push(el); return el; };
  let vorige = vanaf ? kopVan(fotos[vanaf - 1].taken_at, groep) : "";
  fotos.slice(vanaf).forEach((f, n) => {
    const m = kopVan(f.taken_at, groep);
    if (m !== vorige) {
      // Bij hele foto's vult dit de rest van de laatste regel, anders worden die foto's opgeblazen.
      if (vorm === "heel" && vorige) neem(`vul ${vorige}`, () => { const v = document.createElement("i"); v.className = "vul"; return v; });
      neem(`kop ${vorige = m}`, () => { const h = document.createElement("h3"); h.textContent = m; h.insertAdjacentHTML("beforeend", VINK); return h; });
    }
    neem([f.id, f.has_thumb, f.is_video, f.is_favorite, f.bewerkt, stip(f.omgeving), opfoto === "niets", tekst(f)].join(), () => {
      const el = document.createElement("div"), onder = tekst(f); el.className = "ph"; el.setAttribute("role", "button"); el.setAttribute("aria-label", [f.is_video ? "Film" : "Foto", dag(f.taken_at), f.description].filter(Boolean).join(", ")); el.style.setProperty("--vorm", Math.min(3, Math.max(0.4, f.width && f.height ? f.width / f.height : 1)).toFixed(3));
      el.innerHTML = `${f.has_thumb ? `<img loading="lazy" src="${fotoAdres(f.id, "thumb", f.bewerkt)}" alt="">` : `<div class="muted" style="padding:8px;font-size:12px">${esc(f.filename)}</div>`}
      ${onder ? `<span class="ph-tekst">${esc(onder)}</span>` : ""}<span class="badge">${opfoto === "niets" ? "" : `${stip(f.omgeving)}${f.is_video ? icoon("speel", "klein vol") : ""}${f.is_favorite ? icoon("ster", "klein vol") : ""}`}</span>${VINK}`;
      return el;
    }).dataset.i = vanaf + n;
  });
  if (vanaf) return raster.append(...nieuw);
  const blijft = new Set(nieuw), scherm = raster.closest(".tab"), boven = scherm.getBoundingClientRect().top;
  // Bovenaan wil je het nieuwste juist zien; anders houden we de eerste foto in beeld op zijn plek. Een kop telt niet mee: die blijft bovenaan hangen.
  // Bladerde je sinds de vorige keer niet, dan blijft het dezelfde foto: steeds een andere kiezen laat alles langzaam wegschuiven als er veel foto's na elkaar binnenkomen.
  const top = (el) => el.getBoundingClientRect().top, vast = raster.anker, stil = vast && blijft.has(vast.el) && vast.el.isConnected && Math.abs(top(vast.el) - vast.top) < 1;
  const anker = scherm.scrollTop <= 80 ? null : stil ? vast.el : [...raster.children].find((el) => el.tagName !== "H3" && blijft.has(el) && el.getBoundingClientRect().bottom > boven), was = anker && top(anker);
  klas();
  for (const el of [...raster.childNodes]) if (!blijft.has(el)) el.remove();
  let hier = raster.firstChild;
  for (const el of nieuw) if (el === hier) hier = hier.nextSibling; else raster.insertBefore(el, hier);
  if (anker) scherm.scrollTop += top(anker) - was;
  raster.anker = anker ? { el: anker, top: top(anker) } : null;
}
/** Een bewerkte foto heeft een andere vorm dan het origineel: bij hele foto's nemen we die over zodra hij er is. */
export function volgVorm(raster) {
  raster.addEventListener("load", (e) => {
    const el = e.target.closest?.(".ph"), w = e.target.naturalWidth / e.target.naturalHeight; if (!el || !w) return;
    if (Math.abs(w - Number(el.style.getPropertyValue("--vorm"))) > 0.03 && w > 0.4 && w < 3) el.style.setProperty("--vorm", w.toFixed(3));
  }, true);
}
