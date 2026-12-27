import { icoon } from "./iconen.js";
import { schermHoogte } from "/shared/schermhoogte.js";

/**
 * Het geraamte van een uitbreiding met meer schermen: bovenaan de delen (of een knop terug), daaronder één vak, en bladeren in plaats van
 * lang scrollen. Gebruikt door E-reader, Later lezen en Spotify (web/uitbreidingen).
 */
export const smal = () => matchMedia("(max-width: 900px)").matches;
export const keus = (naam, label, opties, nu) => `<label>${label}<select name="${naam}">${opties.map(([w, t]) => `<option value="${w}" ${String(w) === String(nu) ? "selected" : ""}>${t}</option>`).join("")}</select></label>`;
export const vink = (naam, label, aan) => `<label class="check"><input type="checkbox" name="${naam}" ${aan ? "checked" : ""}> ${label}</label>`;
export const leeg = (ic, tekst, knop = "") => `<div class="files-empty ds-leeg">${icoon(ic)}<span>${tekst}</span>${knop}</div>`;
export const chips = (soort, lijst, nu) => `<div class="ds-chips" data-geen-icoon>${lijst.map(([w, naam]) => `<button type="button" data-${soort}="${w}" aria-pressed="${w === nu}">${naam}</button>`).join("")}</div>`;
/** Een plaatje, met een icoon eronder voor als het er niet is. */
export const beeldVak = (url, naam, klas = "") => `<span class="hoes ${klas}">${icoon(naam)}${url ? `<img src="${url.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`)}" alt="" loading="lazy" referrerpolicy="no-referrer">` : ""}</span>`;
// Een plaatje dat er niet is: dan zie je het icoon eronder.
document.addEventListener("error", (e) => { if (e.target.tagName === "IMG" && e.target.closest(".hoes")) e.target.remove(); }, true);

let stijl;
/** delen: [["", "Luisteren"], …]; tandwiel: wat de instellingenknop doet; terug: waar de knop Terug heen gaat zonder geschiedenis. */
export function deelScherm({ root }, { id, titel, delen, tandwiel }) {
  if (!stijl) { stijl = document.createElement("link"); stijl.rel = "stylesheet"; stijl.href = "/shared/deelscherm.css"; document.head.append(stijl); }
  root.classList.add("ds");
  root.innerHTML = `<div class="ds-kop"><button type="button" class="ghost ds-terug" hidden>${icoon("links")}Terug</button><h2></h2>
    <nav class="ds-delen" aria-label="${titel}">${delen.map(([d, naam]) => `<a href="#deel/${id}/${d}" data-deel="${d}">${naam}</a>`).join("")}</nav>${tandwiel ? `<button type="button" class="ghost icoonknop ds-tandwiel" aria-label="Instellingen">${icoon("instellingen")}</button>` : ""}</div><div class="ds-vak"></div>`;
  const $ = (s, el = root) => el.querySelector(s), vak = $(".ds-vak"), dlg = document.createElement("dialog"); dlg.className = "dlg"; dlg.id = `${id}Dlg`; document.body.append(dlg);
  const ga = (sub = "") => { location.hash = `#deel/${id}/${sub}`; };
  $(".ds-terug").onclick = () => (history.length > 1 ? history.back() : ga());
  if (tandwiel) $(".ds-tandwiel").onclick = tandwiel;
  dlg.addEventListener("click", (e) => { if (e.target === dlg || e.target.closest("[data-close]")) dlg.close(); });
  return {
    $, vak, dlg, ga, blad: 0,
    /** diep = één ding open (een aflevering, een artikel): dan een knop Terug in plaats van de delen. */
    kop(sub, naam = titel, diep = false) {
      for (const a of root.querySelectorAll("[data-deel]")) a.setAttribute("aria-current", a.dataset.deel === sub ? "page" : "false");
      $("h2").textContent = naam; $(".ds-terug").hidden = !diep; $(".ds-delen").hidden = diep || delen.length < 2; if (tandwiel) $(".ds-tandwiel").hidden = diep;
    },
    /** Hoeveel regels er op de telefoon op één scherm passen; op een groot scherm altijd een ruime lijst. */
    past: (hoog, rest = 270, groot = 25) => (smal() ? Math.min(14, Math.max(3, Math.floor((schermHoogte() - rest - (document.body.classList.contains("speelt") ? 62 : 0)) / hoog))) : groot),
    bladen(items, n, totaal = items.length) {
      const max = Math.max(1, Math.ceil(totaal / n)); this.blad = Math.min(this.blad, max - 1);
      return { deze: items.slice(this.blad * n, (this.blad + 1) * n), knoppen: max < 2 ? "" : `<div class="files-pager"><button type="button" class="ghost" data-blad="-1" ${this.blad ? "" : "disabled"}>Vorige</button><span class="muted">${this.blad + 1} van ${max}</span><button type="button" class="ghost" data-blad="1" ${this.blad < max - 1 ? "" : "disabled"}>Volgende</button></div>` };
    },
    /** Een venster. `bewaar` krijgt de velden; gooit het een fout, dan blijft het venster open met die tekst. */
    venster(html, bewaar, { daarna, knop = "Opslaan" } = {}) {
      dlg.innerHTML = `<form>${html}<p class="error" role="alert"></p><div class="row"><span class="grow"></span><button type="button" class="ghost" data-close>${bewaar ? "Annuleren" : "Sluiten"}</button>${bewaar ? `<button class="primary">${knop}</button>` : ""}</div></form>`;
      const form = dlg.firstChild;
      form.onsubmit = async (e) => { e.preventDefault(); try { if (await bewaar?.(form.elements) === false) return; dlg.close(); await daarna?.(); } catch (err) { $(".error", dlg).textContent = err.message; } };
      if (!dlg.open) dlg.showModal();
      return form;
    },
    /** Een bestand van dit toestel kiezen. */
    kiesBestand: (soorten) => new Promise((klaar) => { const i = document.createElement("input"); i.type = "file"; i.accept = soorten; i.onchange = () => klaar(i.files[0]); i.click(); }),
  };
}
