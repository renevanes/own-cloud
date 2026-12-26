/** De keuzevensters bij het bewerken van een document (web/features/bewerken.js). Elk geeft de keuze terug, of null. */
function venster(naam, html, klaar) {
  return new Promise((ok) => {
    const d = document.createElement("dialog"); d.className = "dlg bewerk-vraag"; d.setAttribute("aria-label", naam); d.innerHTML = html; document.body.append(d); d.showModal();
    d.addEventListener("click", (e) => { if (e.target === d || e.target.closest("[data-dicht]")) return d.close(); const b = e.target.closest("[data-v]"); if (!b) return; ok(klaar ? klaar(b.dataset.v, d) : b.dataset.v); d.close(); });
    d.addEventListener("close", () => { d.remove(); ok(null); });
  });
}
const kop = (tekst, icoon) => `<div class="row"><h3 class="grow">${tekst}</h3><button type="button" class="ghost icoonknop" data-dicht aria-label="Sluiten">${icoon("sluit")}</button></div>`;
const regel = (v, ic, tekst, icoon, klas = "") => `<li><button type="button" class="meer-row ${klas}" data-geen-icoon data-v="${v}">${icoon(ic)}<span class="grow">${tekst}</span></button></li>`;
const getal = (d, naam, max) => Math.max(1, Math.min(max, Math.trunc(Number(d.querySelector(`[name=${naam}]`).value)) || 1));

/** Rijen en kolommen in een rekenblad; geeft [wat, hoeveel]. */
export function bladVraag({ icoon, kolomNaam, r, k }) {
  const belofte = venster("Rijen en kolommen", `${kop("Rijen en kolommen", icoon)}<label class="bewerk-aantal">Hoeveel tegelijk<input name="n" type="number" inputmode="numeric" min="1" max="500" value="1"></label>
    <ul class="files-acts">${regel("rij-weg", "prullenbak", "", icoon, "danger")}${regel("kolom-weg", "prullenbak", "", icoon, "danger")}${regel("boven", "plus", "Rij erboven invoegen", icoon)}${regel("onder", "plus", "Rij eronder invoegen", icoon)}${regel("links", "plus", "Kolom links invoegen", icoon)}${regel("rechts", "plus", "Kolom rechts invoegen", icoon)}</ul>`, (v, d) => [v, getal(d, "n", 500)]);
  const d = [...document.querySelectorAll("dialog.bewerk-vraag")].at(-1), zet = (v, t) => { d.querySelector(`[data-v="${v}"] span`).textContent = t; };
  const namen = () => { const n = getal(d, "n", 500), a = kolomNaam(k), b = kolomNaam(k + n - 1); zet("rij-weg", n > 1 ? `Rij ${r + 1} tot en met ${r + n} verwijderen` : `Rij ${r + 1} verwijderen`); zet("kolom-weg", n > 1 ? `Kolom ${a} tot en met ${b} verwijderen` : `Kolom ${a} verwijderen`); };
  d.querySelector("input").oninput = namen; namen(); return belofte;
}
/** Wat wil je in het document zetten: "foto" of [rijen, kolommen]. */
export const invoegVraag = ({ icoon }) => venster("Invoegen", `${kop("Invoegen", icoon)}<ul class="files-acts">${regel("foto", "foto", "Foto of plaatje", icoon)}</ul>
  <fieldset class="bewerk-tabel"><legend>Tabel</legend><label>Rijen<input name="r" type="number" inputmode="numeric" min="1" max="50" value="3"></label><label>Kolommen<input name="k" type="number" inputmode="numeric" min="1" max="10" value="3"></label><button type="button" class="primary" data-v="tabel">Tabel invoegen</button></fieldset>`, (v, d) => (v === "foto" ? v : [getal(d, "r", 50), getal(d, "k", 10)]));
/** De tabel in een document waar de cursor in staat. */
export const tabelVraag = ({ icoon }) => venster("Tabel", `${kop("Tabel", icoon)}<ul class="files-acts">${regel("boven", "plus", "Rij erboven invoegen", icoon)}${regel("onder", "plus", "Rij eronder invoegen", icoon)}${regel("links", "plus", "Kolom links invoegen", icoon)}${regel("rechts", "plus", "Kolom rechts invoegen", icoon)}${regel("rij-weg", "prullenbak", "Rij verwijderen", icoon, "danger")}${regel("kolom-weg", "prullenbak", "Kolom verwijderen", icoon, "danger")}${regel("weg", "prullenbak", "Hele tabel verwijderen", icoon, "danger")}</ul>`);
/** Een plaatje in een document: hoe breed, of weg. */
export const beeldVraag = ({ icoon }) => venster("Plaatje", `${kop("Plaatje", icoon)}<div class="files-soort"><button type="button" class="ghost" data-geen-icoon data-v="0.25">Klein</button><button type="button" class="ghost" data-geen-icoon data-v="0.5">Half</button><button type="button" class="ghost" data-geen-icoon data-v="1">Hele breedte</button></div><ul class="files-acts">${regel("weg", "prullenbak", "Plaatje verwijderen", icoon, "danger")}</ul>`);
