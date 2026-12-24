import { icoon } from "/shared/iconen.js";

/** De filters in de zoekbalk van Mail (src/mail/zoekfilter.ts): "van:jan heeft:bijlage". Dit venster schrijft ze voor je. */
const STUK = /(^|\s)(van|aan|onderwerp|heeft|is|na|voor):("[^"]*"|\S+)/gi;
const dag = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const terug = (dagen) => { const d = new Date(); d.setDate(d.getDate() - dagen); return dag(d); };
function createMailfilter({ esc }) {
  const q = document.querySelector("#mailQ"), zoek = q.form, dialog = document.createElement("dialog"); dialog.className = "dlg"; dialog.id = "filterDlg"; document.body.append(dialog);
  const knop = document.createElement("button"); knop.type = "button"; knop.className = "ghost icoonknop"; knop.id = "mailFilter"; knop.title = "Zoeken met filters"; knop.setAttribute("aria-label", "Zoeken met filters"); knop.innerHTML = icoon("regels"); q.after(knop);
  function open() {
    const nu = {}, woorden = q.value.replace(STUK, (_a, _b, k, w) => { k = k.toLowerCase(); (nu[k] ??= []).push(w.replace(/"/g, "")); return " "; }).replace(/\s+/g, " ").trim();
    const een = (k) => esc(nu[k]?.[0] ?? ""), vink = (naam, k, w, tekst) => `<label class="check"><input type="checkbox" name="${naam}" ${nu[k]?.includes(w) ? "checked" : ""}> ${tekst}</label>`;
    dialog.innerHTML = `<form method="dialog"><div class="row"><h3 class="grow">Zoeken met filters</h3><button type="button" class="link" data-wis>Wissen</button></div>
      <label>Woorden<input name="woorden" value="${esc(woorden)}" maxlength="300"></label>
      <div class="row"><label>Van<input name="van" value="${een("van")}" maxlength="200" placeholder="Naam of adres"></label><label>Aan<input name="aan" value="${een("aan")}" maxlength="200" placeholder="Naam of adres"></label></div>
      <div class="row"><label>Vanaf<input type="date" name="na" value="${een("na")}"></label><label>Tot en met<input type="date" name="voor" value="${een("voor")}"></label></div>
      <div class="chips">${[["7", "Laatste week"], ["31", "Laatste maand"], ["365", "Laatste jaar"]].map(([d, t]) => `<button type="button" data-dagen="${d}">${t}</button>`).join("")}</div>
      ${vink("bijlage", "heeft", "bijlage", "Met bijlage")}${vink("ongelezen", "is", "ongelezen", "Ongelezen")}${vink("ster", "is", "ster", "Met ster")}
      <div class="row"><span class="grow"></span><button type="button" class="ghost" data-dicht>Annuleren</button><button class="primary">Zoeken</button></div></form>`;
    dialog.showModal();
  }
  const zoekNu = (tekst) => { dialog.close(); q.value = tekst; zoek.requestSubmit(); };
  dialog.onclick = (e) => {
    const b = e.target.closest("button"); if (!b) return; const f = dialog.querySelector("form").elements;
    if (b.dataset.dagen) { f.na.value = terug(Number(b.dataset.dagen)); f.voor.value = ""; }
    if ("dicht" in b.dataset) dialog.close();
    if ("wis" in b.dataset) zoekNu("");
  };
  dialog.addEventListener("submit", (e) => {
    e.preventDefault(); const f = dialog.querySelector("form").elements;
    const met = (k) => { const w = f[k].value.replace(/"/g, "").trim(); return w && `${k}:${/\s/.test(w) ? `"${w}"` : w}`; };
    zoekNu([f.woorden.value.trim(), met("van"), met("aan"), met("na"), met("voor"), f.bijlage.checked && "heeft:bijlage", f.ongelezen.checked && "is:ongelezen", f.ster.checked && "is:ster"].filter(Boolean).join(" "));
  });
  knop.onclick = open;
  return { open };
}

/** Hoe dit onderdeel in de app komt: zie index.js. */
export const onderdeel = { maak: createMailfilter };
