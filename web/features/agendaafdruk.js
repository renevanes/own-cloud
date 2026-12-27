import { icoon } from "/shared/iconen.js";
import { tijd, weekStart } from "/shared/weergave.js";
import { agendaBlad, periode, titelVan } from "/shared/agendablad.js";
import { DAGEN, weeknummer } from "./agendalijst.js";
import { dagGrens } from "./vandaag.js";
import { dagVan } from "./taken.js";

/** De agenda afdrukken: wat je nu bekijkt, als week, maand of lijst. Verborgen agenda's blijven weg. */
function createAgendaafdruk({ api, esc, agenda }, delen) {
  const dialog = document.createElement("dialog"); dialog.className = "dlg"; dialog.id = "agendaAfdrukDlg"; document.body.append(dialog);
  const knop = document.createElement("button"); knop.type = "button"; knop.id = "calPrint"; knop.className = "ghost icoonknop"; knop.title = "Afdrukken"; knop.setAttribute("aria-label", "Agenda afdrukken"); knop.innerHTML = icoon("print");
  document.querySelector("#calList").before(knop); knop.onclick = () => kies();
  const dagBij = (soort) => { const c = agenda.stand(); return soort === "maand" && ["maand", "jaar"].includes(c.weergave) ? c.month : c.selected; };
  const bereik = (soort) => { const dag = dagBij(soort); return { dag, weeknummer, ...periode(soort, { dag, week: weekStart(), lijstDagen: DAGEN }) }; };

  function kies() {
    const { weergave } = agenda.stand(), nu = weergave === "jaar" ? "maand" : ["maand", "lijst"].includes(weergave) ? weergave : "week", NAAM = { week: "Week", maand: "Maand", lijst: "Lijst" };
    // Wat je bekijkt staat bovenaan.
    const soorten = [nu, ...["week", "maand", "lijst"].filter((s) => s !== nu)];
    dialog.innerHTML = `<h3>Agenda afdrukken</h3><ul class="files-acts">${soorten.map((s) => `<li><button type="button" class="meer-row" data-soort="${s}">${icoon("print")}<span class="grow"><b>${NAAM[s]}</b><small>${esc(titelVan(s, bereik(s)))}</small></span></button></li>`).join("")}</ul>
      <p class="error" role="alert"></p><div class="row"><span class="grow"></span><button type="button" class="ghost" data-dicht>Annuleren</button></div>`;
    dialog.onclick = async (e) => {
      if (e.target === dialog || e.target.closest("[data-dicht]")) return dialog.close();
      const b = e.target.closest("[data-soort]"); if (!b || b.disabled) return;
      b.disabled = true;
      try { const vel = await maak(b.dataset.soort); dialog.close(); delen.afdrukken.print(vel.titel, vel.html, vel.stijl); }
      catch (err) { dialog.querySelector(".error").textContent = err.message; } finally { b.disabled = false; }
    };
    dialog.showModal();
  }
  async function maak(soort) {
    const p = bereik(soort), eind = new Date(p.van); eind.setDate(eind.getDate() + p.dagen);
    const [afspraken, taken, agendas] = await Promise.all([api(`/api/events?from=${p.van.getTime()}&to=${eind.getTime()}`), api(`/api/taken?van=${dagVan(p.van)}&tot=${dagVan(new Date(eind.getTime() - 432e5))}&aantal=200`).catch(() => null), api("/api/calendars")]);
    return agendaBlad(soort, { ...p, afspraken: afspraken.filter((e) => !delen.gezin.hidden(e.calendar_id)), taken: taken?.items ?? [], agendas, grens: dagGrens, datum: dagVan, tijd, esc, weeknummers: !delen.agendagedrag.is("weeknummers", "nee") });
  }
  return { kies };
}

/** Hoe dit onderdeel in de app komt: zie index.js. */
export const onderdeel = { maak: createAgendaafdruk };
