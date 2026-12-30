import { FOTOS } from "/shared/achterfotos.js";
import { diep, EIS, inKleur, licht, nodig, WIT } from "/shared/fotokleur.js";
import { GROEN, lees } from "/shared/stijl.js";
import { deelVan, groet, tinten, voorkant } from "/shared/voorkant.js";

const INKT = [11, 22, 34], LICHTJES = 0.16;

/**
 * Het scherm waar je inlogt of een uitnodiging aanneemt: een landschap met een groet, en daarop een vel met de velden. De stijl en het thema zijn die van de laatste keer op dit
 * apparaat (begin.js), en ook welke foto erbij hoort staat daar klaar (thema.js). Er staat niets op van wie er inlogt. Zonder foto (geen verbinding, of zo gekozen) blijft de kleur over.
 */
function maak() {
  const plekken = ["#login", "#invite"].map((s) => document.querySelector(s)), smal = matchMedia("(max-width: 900px)"); let straks = 0;
  for (const el of plekken) el.insertAdjacentHTML("afterbegin", `<div class="vk-beeld" aria-hidden="true"><img alt=""><i class="vk-licht"></i><i class="vk-diep"></i></div><div class="vk-groet"><p></p><small></small></div>`);
  const keuze = () => { try { return JSON.parse(localStorage.getItem("eigen-stijl"))?.voor ?? voorkant(); } catch { return voorkant(); } };
  const open = () => plekken.find((el) => !el.hidden && el.checkVisibility());

  /** De twee kleuren van een foto in één kleur: die van je thema, of van de huisstijl van de cloud. */
  const tint = () => { const css = getComputedStyle(document.documentElement); return tinten(["--merk", "--huis-kleur"].map((t) => css.getPropertyValue(t).trim()).find((k) => /^#[0-9a-f]{6}$/.test(k)) ?? GROEN); };
  /** Achter de groet net genoeg schaduw om hem op elke foto te lezen: naar de plek waar hij het slechtst te lezen is. */
  function leg(el) {
    const img = el.querySelector("img"), vak = el.querySelector(".vk-beeld").getBoundingClientRect(), r = el.querySelector(".vk-groet").getBoundingClientRect(); if (!img.naturalWidth || !r.height || !vak.width) return;
    const DEEL = 4, breed = Math.ceil(vak.width / DEEL), hoog = Math.ceil(vak.height / DEEL), doek = Object.assign(document.createElement("canvas"), { width: breed, height: hoog }), t = doek.getContext("2d", { willReadFrequently: true });
    const maat = Math.max(breed / img.naturalWidth, hoog / img.naturalHeight), b = img.naturalWidth * maat, h = img.naturalHeight * maat; t.imageSmoothingQuality = "high"; t.drawImage(img, (breed - b) / 2, (hoog - h) / 2, b, h);
    const x0 = Math.max(0, Math.floor((r.x - vak.x) / DEEL)), y0 = Math.max(0, Math.floor((r.y - vak.y) / DEEL)), w = Math.min(breed - x0, Math.ceil(r.width / DEEL)), l = Math.min(hoog - y0, Math.ceil(r.height / DEEL)); if (w < 1 || l < 1) return;
    const { data } = t.getImageData(x0, y0, w, l), css = getComputedStyle(el), dim = Number(css.getPropertyValue("--vk-dim")) || 1, lagen = el.dataset.hoe === "kleur" ? tint().map(lees) : null;
    const kleuren = []; for (let i = 0; i < data.length; i += 4) { const k = [data[i] * dim, data[i + 1] * dim, data[i + 2] * dim]; kleuren.push(lagen ? inKleur(k, ...lagen) : k); }
    // Inkt als dat hier zo goed als vanzelf te lezen is, en anders witte letters: donkere schaduw valt op een foto niet op, een wit waas wel.
    const met = (wit) => { const ergst = kleuren.reduce((a, k) => ((licht(k) > licht(a)) === wit ? k : a)), schaduw = wit ? diep(kleuren) : WIT; return { letters: wit ? "wit" : "inkt", schaduw, dicht: nodig(ergst, [wit ? WIT : INKT, 1], schaduw, EIS) }; };
    const wit = met(true), inkt = met(false), beste = inkt.dicht <= LICHTJES && inkt.dicht < wit.dicht ? inkt : wit; el.dataset.letters = beste.letters; el.style.setProperty("--vk-waas", `rgb(${beste.schaduw.join(" ")} / ${beste.dicht.toFixed(2)})`);
  }
  function bij() {
    const el = open(); if (!el) return; const nu = new Date(), uur = nu.getHours(), { hoe, fotos } = keuze(), f = FOTOS.find((x) => x.id === fotos?.[deelVan(uur)]) ?? FOTOS[0], tel = smal.matches;
    const [groot, datum] = el.querySelector(".vk-groet").children, dag = nu.toLocaleDateString("nl-NL", { weekday: "long", day: "numeric", month: "long" }); groot.textContent = groet(uur); datum.textContent = dag[0].toUpperCase() + dag.slice(1);
    el.dataset.hoe = hoe; if (hoe === "geen") { delete el.dataset.letters; return; } el.dataset.letters ??= "wit"; tint().forEach((k, i) => el.style.setProperty(["--vk-licht", "--vk-diep"][i], k)); el.style.setProperty("--vk-klein", `url("data:image/webp;base64,${tel ? f.tel : f.pc}")`);
    const img = el.querySelector("img"), adres = `/beelden/achterfotos/${f.id}${tel ? "-tel" : ""}.webp`; if (img.getAttribute("src") === adres) return leg(el);
    img.classList.remove("klaar"); img.onload = () => { img.classList.add("klaar"); leg(el); }; img.src = adres;
  }
  const later = () => { cancelAnimationFrame(straks); straks = requestAnimationFrame(bij); };
  for (const wat of ["resize", "nacht", "stijl", "huisstijl"]) window.addEventListener(wat, later); document.fonts.ready.then(later);
  setInterval(() => { if (!document.hidden && open()) bij(); }, 60_000); // blijft hij open staan, dan lopen de groet en de foto mee met de dag
  return { toon: bij };
}
export const onderdeel = { maak };
