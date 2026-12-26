import { icoon } from "/shared/iconen.js";

const VRAAG = { wijzig: "Wat wil je wijzigen?", weg: "Wat wil je verwijderen?" };
const dagVan = (ms) => { const d = new Date(ms); return new Date(d.getTime() - d.getTimezoneOffset() * 60e3).toISOString().slice(0, 10); };
/**
 * Afspraken die zich herhalen (src/calendar/reeks.ts): tot wanneer, en bij wijzigen of verwijderen de vraag of het om deze ene keer gaat,
 * om deze en alle volgende, of om de hele reeks.
 */
function createReeks({ api }, gedrag) {
  const form = document.querySelector("#eventForm"), f = form.elements, dialog = document.createElement("dialog"); dialog.className = "dlg"; dialog.id = "reeksDlg"; document.body.append(dialog);
  const tot = document.createElement("label"); tot.innerHTML = `Herhalen tot en met<input type="date" name="tot">`; tot.hidden = true; f.rrule.closest(".row").after(tot);
  const toon = () => { tot.hidden = !f.rrule.value; };
  f.rrule.addEventListener("change", toon);
  const kies = (select, waarde, tekst) => { select.value = waarde; if (select.value !== waarde) { select.add(new Option(tekst, waarde)); select.value = waarde; } };
  let was = null, nieuw = false;
  // Een hele dag krijgt de vaste herinnering niet: die telt vanaf middernacht. Wat je zelf koos, blijft staan.
  f.all_day.addEventListener("change", () => {
    const vast = String(gedrag().herinnering(false) ?? ""), hele = f.all_day.checked;
    if (nieuw && f.reminder_min.value === (hele ? vast : "")) f.reminder_min.value = hele ? "" : vast;
  });
  return {
    /** Vult herhaling en herinnering. Een keuze die niet in de lijst staat, komt erbij: opslaan verandert hem dan niet. */
    vul(ev, alleenLezen) {
      const rrule = ev?.rrule ?? "", einde = /(?:^|;)UNTIL=(\d{4})(\d\d)(\d\d)(?:T(\d\d)(\d\d)(\d\d)Z?)?/.exec(rrule), basis = einde ? rrule.split(";").filter((d) => !d.startsWith("UNTIL=")).join(";") : rrule;
      f.tot.value = !einde ? "" : einde[4] && !ev.all_day ? dagVan(Date.UTC(einde[1], einde[2] - 1, einde[3], einde[4], einde[5], einde[6])) : `${einde[1]}-${einde[2]}-${einde[3]}`;
      kies(f.rrule, basis, "Aangepast"); toon();
      // Een losse keer uit een reeks herhaalt zelf niet.
      f.rrule.disabled = alleenLezen || !!ev?.uid?.includes("#");
      nieuw = !ev?.id; const m = ev?.reminder_min ?? (nieuw ? gedrag().herinnering(ev?.all_day) : null); kies(f.reminder_min, m == null ? "" : String(m), m % 1440 === 0 ? `${m / 1440} dagen vooraf` : m % 60 === 0 ? `${m / 60} uur vooraf` : `${m} min vooraf`);
      was = ev?.rrule ? { rrule, basis, tot: f.tot.value } : null;
    },
    rrule() {
      if (!f.rrule.value) return null;
      if (was && f.rrule.value === was.basis && f.tot.value === was.tot) return was.rrule;
      if (!f.tot.value) return f.rrule.value;
      if (f.tot.value < f.start.value.slice(0, 10)) throw new Error("De herhaling stopt voordat de afspraak begint. Kies een latere dag.");
      const einde = f.all_day.checked ? f.tot.value.replace(/-/g, "") : new Date(`${f.tot.value}T23:59:59`).toISOString().replace(/[-:]|\.\d+/g, "");
      return `${f.rrule.value.split(";").filter((d) => !d.startsWith("COUNT=")).join(";")};UNTIL=${einde}`;
    },
    /** "een", "volgend" of "alles"; null als je toch niets wilt. Een andere herhaling kan niet voor één keer gelden. */
    vraag(soort, een = soort === "weg" || this.rrule() === was?.rrule) {
      dialog.innerHTML = `<h3>${VRAAG[soort]}</h3><ul class="files-acts">
        ${een ? `<li><button type="button" class="meer-row" data-deel="een">${icoon("agenda")}<span class="grow">Alleen deze keer</span></button></li>` : ""}
        <li><button type="button" class="meer-row" data-deel="volgend">${icoon("verder")}<span class="grow">Deze en alle volgende</span></button></li>
        <li><button type="button" class="meer-row" data-deel="alles">${icoon("herhaal")}<span class="grow">De hele reeks</span></button></li></ul>
        <div class="row"><span class="grow"></span><button type="button" class="ghost" data-deel="">Annuleren</button></div>`;
      dialog.returnValue = ""; dialog.onclick = (e) => { const b = e.target.closest("[data-deel]"); if (b) dialog.close(b.dataset.deel); };
      return new Promise((klaar) => { dialog.onclose = () => klaar(dialog.returnValue || null); dialog.showModal(); });
    },
    terug: (r) => api("/api/events/terug", { method: "POST", body: { was: r.was } }),
  };
}

/** Hoe dit onderdeel in de app komt: zie index.js. */
export const onderdeel = { maak: (c, delen) => createReeks(c, () => delen.agendagedrag) };
