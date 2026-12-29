/** Agenda: de weergaven (dag, week, maand, jaar, lijst …) en het venster van een afspraak. */
import { PER_UUR, WEERGAVEN, periodeVan, titelVan, verder, weekBegin, wissel } from "/shared/agendaweergave.js";
import { icoon } from "/shared/iconen.js";
import { metToetsen } from "/shared/lijsttoetsen.js";
import { dagNamen, weekStart } from "/shared/weergave.js";
import { dagenMetIets, jaarHtml } from "../features/agendajaar.js";
import { lijstHtml, weekVan } from "../features/agendalijst.js";
import { phoneScreen } from "../features/fold.js";
import { veegVlak } from "../features/gebaren.js";
import { suggestAddresses } from "../features/mail.js";
import { melding } from "../features/melding.js";
import { zonderToetsenbord } from "../features/ruimte.js";
import { dagVan } from "../features/taken.js";
import { dagGrens } from "../features/vandaag.js";
import { drawWeek, timeAt } from "../features/week.js";
import { $, $$, api, esc, fmtTime } from "./basis.js";
import { features } from "./onderdelen.js";
import { afspraakGewijzigd } from "./openen.js";

export const cal = { month: new Date(new Date().getFullYear(), new Date().getMonth(), 1), selected: new Date(), events: [], calendars: [], tasks: [], weergave: (() => { try { const w = localStorage.getItem("agenda-weergave"); return Object.hasOwn(WEERGAVEN, w ?? "") ? w : "maand"; } catch { return "maand"; } })() };
const dayKey = (d) => `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;

/** Wat een schermlezer bij een dag van de maand zegt; welke afspraken het zijn staat eronder zodra je de dag kiest. */
function dagNaam(d, aantal) {
  const dag = d.toLocaleDateString("nl-NL", { weekday: "long", day: "numeric", month: "long" });
  return aantal === 0 ? `${dag}, geen afspraken` : aantal === 1 ? `${dag}, 1 afspraak` : `${dag}, ${aantal} afspraken`;
}
let calBeurt = 0;
/** Een heel jaar per kwartaal: dat scheelt wachten op één groot antwoord, en zo kan het ook zonder verbinding (web/sw-voorraad.js). */
const haalAfspraken = async (start, end) => {
  if (cal.weergave !== "jaar") return api(`/api/events?from=${start.getTime()}&to=${end.getTime()}`);
  const grens = [0, 3, 6, 9, 12].map((m) => new Date(start.getFullYear(), m, 1).getTime());
  return (await Promise.all([0, 1, 2, 3].map((k) => api(`/api/events?from=${grens[k]}&to=${grens[k + 1]}`)))).flat();
};
export async function loadCalendar() {
  const beurt = ++calBeurt, soort = cal.weergave, { start, dagen } = periodeVan(soort, cal, weekStart()); // maandag of zondag (Weergave en regio)
  const end = new Date(start); end.setDate(start.getDate() + dagen);
  // Open taken met een datum staan er ook bij (zonder verbinding of tijdens een update gewoon niet).
  const [events, taken] = await Promise.all([haalAfspraken(start, end), soort === "jaar" || features.agendagedrag.is("taken", "nee") ? null : api(`/api/taken?van=${dagVan(start)}&tot=${dagVan(new Date(end.getTime() - 432e5))}&aantal=200`).catch(() => null)]);
  if (beurt !== calBeurt) return; // intussen opnieuw gevraagd: een ouder antwoord mag het nieuwere niet overschrijven
  cal.events = events.filter((e) => !features.gezin.hidden(e.calendar_id)); cal.tasks = taken?.items ?? [];
  const color = (id) => cal.calendars.find((c) => c.id === id)?.color || "#3f6f4a", perUur = PER_UUR.includes(soort), weeknummers = !features.agendagedrag.is("weeknummers", "nee");

  $("#calGrid").hidden = soort !== "maand"; $("#calWeek").hidden = !perUur; $("#calYear").hidden = soort !== "jaar"; $("#dayList").hidden = perUur || soort === "jaar";
  $("#dayList").classList.toggle("lijst", soort === "lijst"); $("#tab-agenda").dataset.weergave = soort; features.agendakiezer.toon(soort);
  for (const [k, l] of [["#calPrev", "vorige"], ["#calNext", "volgende"]]) $(k).setAttribute("aria-label", WEERGAVEN[soort][l]);
  $("#calTitle").textContent = titelVan(soort, { start, dagen, month: cal.month }, phoneScreen());
  const dagenIn = Array.from({ length: soort === "jaar" ? 0 : dagen }, (_, i) => { const d = new Date(start); d.setDate(start.getDate() + i); return d; });
  if (soort === "lijst") { $("#dayList").innerHTML = lijstHtml({ start, events: cal.events, bounds: dagGrens, tasks: cal.tasks, dag: dagVan, afspraak: afspraakRij, taak: taakRij, week: weeknummers ? weekStart() : null }); return; }
  if (soort === "jaar") { $("#calYear").innerHTML = jaarHtml({ jaar: start.getFullYear(), week: weekStart(), iets: dagenMetIets(cal.events, dagGrens, start.getFullYear()), namen: dagNamen(), weeknummers }); return; }
  if (perUur) {
    // Bij één dag staat de hele week erboven, zodat je zo naar een andere dag gaat.
    const eerste = weekBegin(start, weekStart()), strook = soort === "dag" ? Array.from({ length: 7 }, (_, i) => new Date(eerste.getFullYear(), eerste.getMonth(), eerste.getDate() + i)) : null;
    return drawWeek($("#calWeek"), { days: dagenIn, strook, events: cal.events, bounds: dagGrens, tasksOn: (d) => cal.tasks.filter((t) => t.datum === dagVan(d)).length, color, esc, tijd: fmtTime, weken: weeknummers ? [...new Set(dagenIn.map((d) => weekVan(d, weekStart())))] : [], begin: features.agendagedrag.begin() });
  }
  // Op een groot scherm is de maand zo hoog als het scherm: dan passen er meer afspraken op een dag dan drie.
  const passen = matchMedia("(min-width: 1500px)").matches ? Math.max(3, Math.floor((($("#tab-agenda").clientHeight - 130) / (dagen / 7) - 62) / 25)) : 3;
  const today = dayKey(new Date()), dezeWeek = dayKey(weekBegin(new Date(), weekStart()));
  let html = (weeknummers ? `<div class="dow wk" title="Weeknummer">wk</div>` : "") + dagNamen().map((d) => `<div class="dow">${d}</div>`).join("");
  for (const [i, d] of dagenIn.entries()) {
    const ds = d.getTime(), de = new Date(d).setDate(d.getDate() + 1);
    const evs = cal.events.filter((e) => dagGrens(e)[0] < de && dagGrens(e)[1] > ds);
    if (weeknummers && i % 7 === 0) { const nr = weekVan(d, weekStart()); html += `<button type="button" class="weeknr${dayKey(d) === dezeWeek ? " nu" : ""}" data-geen-icoon data-week="${ds}" aria-label="Week ${nr} openen">${nr}</button>`; }
    html += `<div class="day ${d.getMonth() !== cal.month.getMonth() ? "other" : ""} ${dayKey(d) === today ? "today" : ""} ${dayKey(d) === dayKey(cal.selected) ? "sel" : ""}" data-ms="${ds}" role="button" aria-label="${dagNaam(d, evs.length)}" ${dayKey(d) === today ? 'aria-current="date"' : ""} aria-pressed="${dayKey(d) === dayKey(cal.selected)}">
      <span class="num">${d.getDate()}</span>
      ${evs.slice(0, passen).map((e) => `<div class="ev" style="background:${color(e.calendar_id)}">${e.all_day ? "" : `<span class="om">${fmtTime(e.occurrence_start)}</span> `}${esc(e.title)}</div>`).join("")}
      ${cal.tasks.some((t) => t.datum === dagVan(d)) ? `<div class="ev taak">${icoon("taken", "klein")}${cal.tasks.filter((t) => t.datum === dagVan(d)).length}</div>` : ""}
      ${evs.length > passen ? `<div class="muted" style="font-size:11px">+${evs.length - passen}</div>` : ""}
    </div>`;
  }
  $("#calGrid").classList.toggle("met-wk", weeknummers); $("#calGrid").classList.toggle("namen", features.agendagedrag.is("maand", "namen"));
  $("#calGrid").innerHTML = html;
  renderDayList();
}

export async function verversAgenda() { await features.gezin.refresh(); cal.calendars = await api("/api/calendars"); await loadCalendar(); }

function renderDayList() {
  const ds = new Date(cal.selected); ds.setHours(0, 0, 0, 0);
  const de = new Date(ds); de.setDate(ds.getDate() + 1);
  const evs = cal.events.filter((e) => dagGrens(e)[0] < de.getTime() && dagGrens(e)[1] > ds.getTime());
  $("#dayList").innerHTML = `<div class="day-head"><h3>${ds.toLocaleDateString("nl-NL", { weekday: "long", day: "numeric", month: "long" })}</h3><button type="button" class="ghost" data-agendas>${icoon("agenda")}Agenda's</button></div>` +
    (evs.map(afspraakRij).join("") || `<p class="muted">Geen afspraken</p>`) + cal.tasks.filter((t) => t.datum === dagVan(ds)).map(taakRij).join("");
}
/** Eén afspraak in de lijst van een dag. */
function afspraakRij(e) {
  const c = cal.calendars.find((x) => x.id === e.calendar_id), whose = c?.ownerName ? ` · ${esc(c.name)} van ${esc(c.ownerName)}` : "";
  return `<div class="item" data-i="${cal.events.indexOf(e)}" style="--k:${c?.color || "#3f6f4a"};border-left-color:var(--k)">
      ${features.omgevingen.stip("agenda", e.calendar_id)}<b>${esc(e.title)}</b> ${e.recurring ? icoon("herhaal", "klein") : ""}<br><small>${e.all_day ? "Hele dag" : fmtTime(e.occurrence_start) + " – " + fmtTime(e.occurrence_end)}${e.location ? " · " + esc(e.location) : ""}${whose}</small>
    </div>`;
}
const taakRij = (t) => `<a class="item taak" href="#taken/${t.id}">${icoon("taken", "klein")}${features.omgevingen.stip("takenlijst", t.lijst)}<b>${esc(t.titel)}</b></a>`;

const toLocalInput = (ms, dateOnly) => {
  const d = new Date(ms - new Date(ms).getTimezoneOffset() * 60000).toISOString();
  return dateOnly ? d.slice(0, 10) : d.slice(0, 16);
};

let afspraakBewaard = null; // wie het venster opende wil weten dat er is opgeslagen (snel toevoegen)
export function openEvent(ev, bewaard = null) {
  afspraakBewaard = bewaard;
  const f = $("#eventForm");
  f.reset(); f.dataset.revision = ev?.updated ?? ""; $("#eventError").textContent = "";
  const writable = cal.calendars.filter((c) => c.role !== "read");
  $("#calSelect").innerHTML = (ev?.id ? "" : features.omgevingen.nieuwOptie("agenda")) + cal.calendars.filter((c) => c.role !== "read" || c.id === ev?.calendar_id).map((c) => `<option value="${c.id}">${esc(c.name)}</option>`).join("");
  const readOnly = !!ev && cal.calendars.find((c) => c.id === ev.calendar_id)?.role === "read";
  for (const el of f.elements) if (el.value !== "cancel" && el.type !== "hidden") el.disabled = readOnly;
  $("#eventDlgTitle").textContent = readOnly ? "Afspraak bekijken" : ev?.id ? "Afspraak bewerken" : "Nieuwe afspraak";
  $("#deleteEvent").hidden = !ev?.id || readOnly;
  const start = ev?.occurrence_start ?? ev?.start ?? (() => { const d = new Date(cal.selected); d.setHours(Math.min(23, new Date().getHours() + 1), 0, 0, 0); return d.getTime(); })();
  const end = ev?.end ? start + ev.end - ev.start : start + features.agendagedrag.duur();
  const allDay = !!ev?.all_day;
  f.elements.all_day.checked = allDay;
  setAllDayInputs(allDay);
  f.elements.start.value = toLocalInput(start, allDay);
  f.elements.end.value = toLocalInput(allDay ? end - 864e5 : end, allDay);
  for (const k of ["title", "location", "description", "id"]) f.elements[k].value = ev?.[k] ?? "";
  features.reeks.vul(ev, readOnly); features.samenplannen.vul(ev, readOnly); features.videogesprek.vul(readOnly); features.verplaatsen.afspraak(ev, readOnly);
  f.elements.calendar_id.value = ev?.calendar_id ?? features.omgevingen.eerste("agenda") ?? (writable.find((c) => c.role === "owner") ?? writable[0])?.id;
  f.elements.occurrence.value = ev?.occurrence_start ?? "";
  showGuests(ev?.id && !readOnly ? ev.id : null, readOnly);
  $("#eventDlg").showModal(); if (ev?.id) zonderToetsenbord($("#eventDlg"));
}
let gasten = { list: [], beurt: 0 };
const GAST = { yes: "komt", maybe: "komt misschien", no: "komt niet", pending: "nog geen antwoord" };
const splitGasten = (s) => s.split(",").map((x) => x.trim()).filter(Boolean);
async function showGuests(id, readOnly) {
  const f = $("#eventForm").elements.guests, state = $("#guestState"), beurt = gasten.beurt + 1;
  gasten = { list: [], beurt }; f.value = ""; f.hidden = readOnly; f.disabled = !!id || readOnly; state.hidden = true;
  if (!id) return;
  const r = await api(`/api/events/${id}/guests`).catch(() => null);
  if (gasten.beurt !== beurt) return;
  if (!r || r.refusal) { f.hidden = true; return; }
  gasten.list = r.guests; f.disabled = false; f.value = r.guests.map((g) => (g.name ? `${g.name.replace(/[,<>]/g, " ")} <${g.address}>` : g.address)).join(", ");
  state.hidden = !r.guests.length; state.textContent = r.guests.map((g) => `${g.name || g.address}: ${g.sent ? GAST[g.status] : "niet uitgenodigd"}`).join(" · ");
}
/** Na het opslaan: de gasten krijgen een uitnodiging of horen wat er veranderde. */
async function saveGuests(id, wanted) {
  if (!wanted.length && !gasten.list.length) return;
  if (!id) return melding("De afspraak wacht op verbinding. Open hem daarna om gasten uit te nodigen.");
  const r = await api(`/api/events/${id}/guests`, { method: "PUT", body: { guests: wanted } });
  const wie = (n) => (n === 1 ? "1 gast" : `${n} gasten`);
  const delen = [r.sent.length && `Bericht verstuurd naar ${wie(r.sent.length)}.`, r.closed.length && `Niet verstuurd naar ${r.closed.join(", ")}, want mail naar buiten staat uit.`, r.failed.length && `Niet gelukt voor ${r.failed.join(", ")}.`].filter(Boolean);
  if (delen.length) melding(delen.join(" "));
}
function setAllDayInputs(allDay) {
  const f = $("#eventForm");
  for (const n of ["start", "end"]) {
    const v = f.elements[n].value;
    f.elements[n].type = allDay ? "date" : "datetime-local";
    if (v) f.elements[n].value = allDay ? v.slice(0, 10) : v.length === 10 ? v + "T09:00" : v;
  }
}
async function eventAction(action) {
  const f = $("#eventForm"), id = f.elements.id.value, occ = f.elements.occurrence.value, versie = { "If-Match": `"event-${id}-${f.dataset.revision}"` };
  try {
  const wanted = splitGasten(f.elements.guests.value); let saved = id, ongedaan = null;
  if (action === "delete") {
    const deel = occ ? await features.reeks.vraag("weg") : "alles"; if (!deel) return;
    if (gasten.list.some((g) => g.sent) && !confirm("De gasten krijgen hiervan bericht. Verwijderen?")) return;
    const r = await api(`/api/events/${id}${deel === "alles" ? "" : `?occurrence=${occ}${deel === "volgend" ? "&deel=volgend" : ""}`}`, { method: "DELETE", headers: versie });
    if (gasten.list.length) { if (r.occurrenceRemoved) await saveGuests(id, wanted); } else if (r.was) ongedaan = async () => { await features.reeks.terug(r); afspraakGewijzigd(); };
  } else {
    const allDay = f.elements.all_day.checked;
    let start = new Date(allDay ? f.elements.start.value + "T00:00:00Z" : f.elements.start.value).getTime();
    let end = new Date(allDay ? f.elements.end.value + "T00:00:00Z" : f.elements.end.value).getTime() + (allDay ? 864e5 : 0);
    if (end <= start) end = start + (allDay ? 864e5 : features.agendagedrag.duur());
    const body = {
      title: f.elements.title.value, location: f.elements.location.value || null, description: f.elements.description.value || null,
      start, end, all_day: allDay, rrule: features.reeks.rrule(), calendar_id: f.elements.calendar_id.value === "nieuw" ? await features.omgevingen.thuis("agenda") : Number(f.elements.calendar_id.value),
      reminder_min: f.elements.reminder_min.value ? Number(f.elements.reminder_min.value) : null, tz: Intl.DateTimeFormat().resolvedOptions().timeZone,
    };
    const mis = wanted.find((g) => !/^[^<>]*<?[^\s@<>,;:"]+@[^\s@<>,;:"]+\.[^\s@<>,;:"]+>?$/.test(g));
    if (mis) throw new Error(`Dit is geen e-mailadres: ${mis}`);
    const deel = id && occ ? await features.reeks.vraag("wijzig") : ""; if (deel === null) return;
    const r = await api(!id ? "/api/events" : `/api/events/${id}${deel && "/reeks"}`, { method: id && !deel ? "PATCH" : "POST", body: deel ? { ...body, occurrence: Number(occ), deel } : body, headers: id ? versie : {} });
    if (deel && r.id !== Number(id)) { if (gasten.list.length && !r.queued) await saveGuests(id, gasten.list.map((g) => g.address)); saved = r.queued ? null : r.id; } else
    saved = r.queued ? null : id || r.id;
  }
  $("#eventDlg").close();
  if (action === "save") { afspraakBewaard?.(saved); await features.samenplannen.bewaar(saved); if (!cal.calendars.some((c) => c.id === Number(f.elements.calendar_id.value))) cal.calendars = await api("/api/calendars"); await saveGuests(saved, f.elements.guests.hidden ? [] : wanted).catch((err) => melding(`De afspraak staat in je agenda. ${err.message}`)); }
  afspraakGewijzigd(); if (ongedaan) melding("De afspraak is verwijderd.", ongedaan);
  } catch (err) { $("#eventError").textContent = err.message; }
}

/** De agenda als dag, week, maand, jaar of lijst tonen (met een sneltoets). */
export let toonAls = () => {};
export async function initAgenda() {
  cal.weergave = features.agendagedrag.weergave() ?? cal.weergave;
  // De knoppen werken meteen, ook als de agenda's bij een trage verbinding nog onderweg zijn.
  const agendas = api("/api/calendars").then((all) => { cal.calendars = all; });
  /** Naar een andere weergave, en die onthouden. Met een dag erbij opent hij daar. */
  const naar = async (soort, dag = null) => {
    const { month, selected, weergave } = cal; Object.assign(cal, dag ? { selected: dag, month: new Date(dag.getFullYear(), dag.getMonth(), 1) } : wissel(cal.weergave, soort, cal), { weergave: soort });
    try { await loadCalendar(); } catch (err) { if (cal.weergave === soort) Object.assign(cal, { month, selected, weergave }); throw err; } // lukt het niet, dan blijft wat je zag
    try { localStorage.setItem("agenda-weergave", soort); } catch { /* zonder opslag onthouden we het niet */ }
  };
  toonAls = (soort) => naar(soort);
  const dagUit = (el) => new Date(Number(el.dataset.dag ?? el.dataset.week ?? el.dataset.maand));
  $("#calGrid").onclick = (e) => { const w = e.target.closest("[data-week]"); if (w) return naar("week", dagUit(w)); const d = e.target.closest(".day"); if (!d) return; cal.selected = new Date(Number(d.dataset.ms)); $$(".day").forEach((x) => { x.classList.toggle("sel", x === d); x.setAttribute("aria-pressed", String(x === d)); }); renderDayList(); };
  metToetsen($("#calGrid"), ".day", { sleutel: (el) => el.dataset.ms }); metToetsen($("#dayList"), ".item[data-i]");
  $("#calGrid").ondblclick = (e) => { if (e.target.closest(".day")) openEvent(); };
  $("#calMode").onclick = () => features.agendakiezer.kies(cal.weergave, naar);
  // Met de muis open je ook een dag; op de telefoon zijn die te klein om te raken.
  $("#calYear").onclick = (e) => { const d = phoneScreen() ? null : e.target.closest("[data-dag]"), m = e.target.closest("[data-maand]"); if (d) naar("dag", dagUit(d)); else if (m) { const eerste = dagUit(m), nu = new Date(); naar("maand", eerste.getMonth() === nu.getMonth() && eerste.getFullYear() === nu.getFullYear() ? nu : eerste); } };
  $("#calWeek").onclick = async (e) => {
    if (e.target.closest(".week-ev")) return openItem(e.target.closest(".week-ev"));
    if (e.target.closest("[data-dag]")) return naar("dag", dagUit(e.target.closest("[data-dag]")));
    const kolom = e.target.closest(".week-kolom"); if (!kolom) return;
    await agendas.catch(() => {}); const start = timeAt(kolom, e.clientY); cal.selected = new Date(start); openEvent({ start, end: start + features.agendagedrag.duur() });
  };
  $("#dayList").onclick = (e) => {
    if (e.target.closest("[data-agendas]")) return features.gezin.calendars();
    const it = e.target.closest(".item[data-i]"); if (it) return openItem(it);
  };
  async function openItem(it) {
    const occ = cal.events[Number(it.dataset.i)];
    const full = await api("/api/events/" + occ.id);
    openEvent({ ...full, occurrence_start: occ.recurring ? occ.occurrence_start : undefined });
  }
  const blader = async (n) => {
    const was = { month: cal.month, selected: cal.selected };
    Object.assign(cal, verder(cal.weergave, cal, n));
    const { month, selected } = cal; try { await loadCalendar(); } catch (err) { if (cal.month === month && cal.selected === selected) Object.assign(cal, was); throw err; } // lukt het niet, dan sta je nog waar je was
  };
  $("#calPrev").onclick = () => blader(-1);
  $("#calNext").onclick = () => blader(1);
  for (const vlak of ["#calGrid", "#calWeek", "#calYear"]) veegVlak($(vlak), { links: () => blader(1), rechts: () => blader(-1) });
  $("#calToday").onclick = () => { const n = new Date(); cal.month = new Date(n.getFullYear(), n.getMonth(), 1); cal.selected = n; loadCalendar(); };
  $("#newEvent").onclick = async () => { await agendas.catch(() => {}); openEvent(); };
  $("#calList").onclick = features.gezin.calendars;
  await agendas;
  features.gezin.refresh();
  loadCalendar();
}

/** De knoppen op dit scherm; app.js roept dit één keer aan. */
export function startAgenda() {
  suggestAddresses($("#eventForm").elements.guests, { api });
  $("#eventForm").elements.all_day.onchange = (e) => setAllDayInputs(e.target.checked);

  $("#eventForm").addEventListener("submit", (e) => { e.preventDefault(); eventAction("save"); });
  $("#deleteEvent").onclick = () => eventAction("delete");
}
