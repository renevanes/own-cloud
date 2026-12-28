import { icoon } from "/shared/iconen.js";
import { tijd } from "/shared/weergave.js";

const PER_KEER = 5;
const dag = (ms) => new Date(ms).toLocaleDateString("nl-NL", { dateStyle: "medium" });
/** Wie er daarna iets aan veranderde; null = jijzelf. */
function wie(namen) {
  const anderen = namen.filter(Boolean), jij = namen.length > anderen.length;
  if (!anderen.length) return "Daarna gewijzigd door jou";
  if (anderen.length === 1 && !jij) return `Daarna gewijzigd door ${anderen[0]}`;
  if (anderen.length === 1) return `Daarna gewijzigd door jou en ${anderen[0]}`;
  return `Daarna gewijzigd door ${namen.length} mensen`;
}

/** Het venster "Eerdere versies" bij een notitie (src/taken/versies.ts). Terugzetten is een gewone wijziging: wat er nu staat wordt dan zelf een eerdere versie. */
export function createNotitieversies({ api, esc }) {
  const dialog = document.createElement("dialog"); dialog.className = "dlg groep-dlg"; dialog.id = "noteVersies"; dialog.setAttribute("aria-label", "Eerdere versies"); document.body.append(dialog);
  const kop = (titel, terug) => `<div class="row">${terug ? `<button type="button" class="ghost icoonknop" data-lijst aria-label="Terug">${icoon("links")}</button>` : ""}<h3 class="grow">${titel}</h3><button type="button" class="ghost icoonknop" data-dicht aria-label="Sluiten">${icoon("sluit")}</button></div>`;
  let nu = null;

  function lijst() {
    const { r, toon } = nu, rijen = r.items.slice(0, toon).map((v) => `<li><button type="button" class="meer-row" data-versie="${v.id}">${icoon("klok")}<span class="grow">${dag(v.van)}, ${tijd(v.van)}<small>${esc(wie(v.gewijzigdDoor))}</small></span></button></li>`).join("");
    dialog.innerHTML = `${kop("Eerdere versies")}<ul class="files-acts">${rijen || `<li class="files-empty">${icoon("klok")}Er zijn nog geen eerdere versies.</li>`}</ul>${r.items.length > toon ? '<button type="button" class="ghost" data-meer>Meer laten zien</button>' : ""}
      <p class="muted">Schrijf je verder in deze notitie, dan blijft hoe hij was ${r.dagen} dagen bewaard.</p><p class="error" role="alert"></p>`;
  }
  function versie(v) {
    nu.versie = v; dialog.innerHTML = `${kop(`${dag(v.van)}, ${tijd(v.van)}`, true)}<div class="nv-tekst" tabindex="0">${v.titel ? `<b>${esc(v.titel)}</b>` : ""}${esc(v.tekst)}</div>
      <p class="error" role="alert"></p><div class="row"><span class="grow"></span>${nu.zet ? '<button type="button" class="primary" data-terug>Deze terugzetten</button>' : ""}</div>`;
  }
  dialog.addEventListener("click", async (e) => {
    const doel = e.target.closest("button"); if (e.target === dialog || doel?.matches("[data-dicht]")) return dialog.close(); if (!doel) return;
    try {
      if (doel.dataset.versie) versie(await api(`/api/notities/${nu.id}/versies/${doel.dataset.versie}`));
      else if (doel.matches("[data-lijst]")) lijst();
      else if (doel.matches("[data-meer]")) { nu.toon += 10; lijst(); }
      else if (doel.matches("[data-terug]")) { dialog.close(); nu.zet(nu.versie); }
    } catch (err) { dialog.querySelector(".error").textContent = err.message; }
  });
  /** `zet({ titel, tekst })` zet een versie terug; zonder kun je alleen kijken. */
  return async (id, zet) => { nu = { id, zet, toon: PER_KEER, r: await api(`/api/notities/${id}/versies`) }; lijst(); dialog.showModal(); };
}
