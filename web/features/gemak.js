import { icoon } from "/shared/iconen.js";
import { tijd } from "/shared/weergave.js";
import { foldSections } from "./fold.js";
import { eigenRegels, startEigenRegels } from "./ondertekening.js";

const DAY = 864e5;
const dag = (ms, opts = {}) => new Date(ms).toLocaleDateString("nl-NL", { weekday: "short", day: "numeric", month: "long", ...(new Date(ms).getFullYear() === new Date().getFullYear() ? {} : { year: "numeric" }), ...opts });
const dateInput = (ms) => { const d = new Date(ms); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
/** Middernacht aan het begin van een gekozen dag (plus een aantal dagen), in de tijd van dit toestel. */
const midnight = (value, plus = 0) => { const [y, m, d] = value.split("-").map(Number); return new Date(y, m - 1, d + plus).getTime(); };
const at = (days, tijd, later = 0) => { const [uur, min] = tijd.split(":").map(Number), d = new Date(); d.setDate(d.getDate() + days); d.setHours(uur + later, min, 0, 0); return d.getTime(); };

/** De momenten om uit te kiezen; wat vandaag al voorbij is of dubbelop valt, staat er niet bij. */
export function snoozeTimes({ ochtend, avond }, now = new Date()) {
  const day = now.getDay(), week = ((1 - day + 7) % 7) || 7, weekend = (6 - day + 7) % 7;
  return [
    ...(at(0, avond) - now > 36e5 ? [["Vanavond", at(0, avond)]] : []),
    ["Morgen", at(1, ochtend)],
    ...(weekend > 1 ? [["In het weekend", at(weekend, ochtend, 1)]] : []),
    ...(week > 1 ? [["Volgende week", at(week, ochtend)]] : []),
  ];
}

/** Gemak in mail: handtekening, afwezigheidsbericht, later terugzien en uitnodigingen beantwoorden. */
export function createGemak({ api, esc, section, postvakken, gedrag }) {
  const root = section("mailgemak", "Handtekening en afwezigheid"), fold = { open: "Handtekening" };
  let prefs = null, loading = null, vak = null; // vak: over welk postvak dit scherm gaat
  const load = () => (loading ??= api("/api/mail/prefs").then((p) => { prefs = p; banner(); return p; }).finally(() => { loading = null; }));
  const voorkeur = async (postvak) => (postvak === postvakken.eigen() ? prefs ?? await load().catch(() => null) : await api(postvakken.metPostvak("/api/mail/prefs", postvak)).catch(() => null));
  /** De ondertekening van het bedrijf voor dit adres, of null. */
  const bedrijf = async (postvak) => (await voorkeur(postvak))?.bedrijf ?? null;
  /** De handtekening voor een nieuw bericht; zonder verbinding gewoon geen. Komt de ondertekening van het bedrijf eronder, dan ook geen. */
  async function signature(postvak) {
    const p = await voorkeur(postvak);
    return p?.signature && !p.bedrijf?.aan ? `\n\n-- \n${p.signature}` : "";
  }

  function banner() {
    const el = document.querySelector("#awayBanner"), a = prefs?.away;
    el.hidden = !a?.active;
    if (a?.active) el.innerHTML = `Je afwezigheidsbericht staat aan tot en met ${esc(dag(a.until - 1))}. <a href="#instellingen/mailgemak">Wijzigen</a>`;
  }

  const standard = (until) => `Hallo,\n\nIk ben er tot en met ${dag(midnight(until), { weekday: "long" })} niet. Daarna lees ik je bericht.`;
  async function render(message = "", part = null) {
    // Elk adres heeft een eigen handtekening en afwezigheidsbericht. Eerst dat van de open omgeving.
    const vakken = postvakken.afzenders(), eigen = postvakken.eigen(), id = [vak, postvakken.doel()].find((v) => vakken.some((b) => b.id === v)) ?? eigen, pad = id === eigen ? "/api/mail/prefs" : postvakken.metPostvak("/api/mail/prefs", id);
    let hier; try { hier = id === eigen ? await load() : await api(pad); } catch (e) { root.textContent = e.message; return; }
    const a = hier.away, from = dateInput(a.on ? a.from : Date.now()), until = dateInput(a.on ? a.until - 1 : Date.now() + 7 * DAY);
    if (part) fold.open = part;
    root.innerHTML = `<h2>Handtekening en afwezigheid</h2><p class="form-msg ok" role="status">${esc(message)}</p>
      ${vakken.length > 1 ? `<label>Voor welk adres<select id="gemakVak">${vakken.map((b) => `<option value="${b.id}" ${b.id === id ? "selected" : ""}>${esc(b.address)}</option>`).join("")}</select></label>` : ""}
      ${hier.bedrijf ? `<h3 data-state="${hier.bedrijf.aan ? "Aan" : "Uit"}">Ondertekening van het bedrijf</h3>${eigenRegels(esc, hier.bedrijf)}` : ""}
      <h3 data-state="${hier.signature ? "Aan" : "Uit"}">Handtekening</h3>
      <form id="signatureForm" class="form narrow-form"><label>Staat onder elk nieuw bericht<textarea name="signature" rows="4" maxlength="2000" placeholder="Bijvoorbeeld:&#10;Groeten,&#10;je naam">${esc(hier.signature)}</textarea><small>Leeg is geen handtekening. Je kunt hem per bericht nog aanpassen.</small></label><button class="primary">Handtekening opslaan</button></form>
      <h3 data-state="${a.on ? "Aan" : "Uit"}">Afwezigheidsbericht</h3>
      <form id="awayForm" class="form narrow-form">
        <div class="row"><label>Vanaf<input type="date" name="from" value="${from}" required></label><label>Tot en met<input type="date" name="until" value="${until}" required></label></div>
        <label>Bericht<textarea name="text" rows="5" maxlength="5000" required>${esc(a.on && a.text ? a.text : standard(until))}</textarea></label>
        <small>${hier.mailOutOpen ? "Iedereen krijgt dit hooguit één keer per week. Nieuwsbrieven en afzenders die niet zeker echt zijn krijgen niets." : "Mail naar buiten staat uit. Alleen mensen binnen je cloud krijgen dit bericht."}</small>
        <p class="error" role="alert"></p>
        <div class="row-actions"><button class="primary">${a.on ? "Opslaan" : "Aanzetten"}</button>${a.on ? '<button type="button" class="ghost" id="awayOff">Uitzetten</button>' : ""}</div></form>`;
    foldSections(root, fold);
    const signatureForm = root.querySelector("#signatureForm"), form = root.querySelector("#awayForm"), f = form.elements, say = (e) => { form.querySelector(".error").textContent = e.message; };
    if (vakken.length > 1) root.querySelector("#gemakVak").onchange = (e) => { vak = Number(e.target.value); void render(); };
    const save = async (body, text, open) => { const nieuw = await api(pad, { method: "PUT", body }); if (id === eigen) prefs = nieuw; vak = id; banner(); await render(text, open); };
    if (hier.bedrijf) startEigenRegels(root.querySelector("#bedrijfForm"), hier.bedrijf, (body) => save(body, "Ondertekening opgeslagen.", "Ondertekening van het bedrijf"));
    signatureForm.onsubmit = (e) => { e.preventDefault(); save({ signature: signatureForm.elements.signature.value }, "Handtekening opgeslagen.", "Handtekening").catch((err) => { root.querySelector("[role=status]").textContent = err.message; }); };
    // Zolang je de tekst niet zelf hebt aangepast, loopt de datum erin mee.
    let shown = until;
    f.until.onchange = () => { if (f.until.value && f.text.value === standard(shown)) { f.text.value = standard(f.until.value); shown = f.until.value; } };
    form.onsubmit = (e) => { e.preventDefault();
      save({ away: { on: true, from: midnight(f.from.value), until: midnight(f.until.value, 1), text: f.text.value } }, "Je afwezigheidsbericht is opgeslagen en stopt vanzelf.", "Afwezigheidsbericht").catch(say); };
    if (a.on) root.querySelector("#awayOff").onclick = () => save({ away: { on: false } }, "Je afwezigheidsbericht staat uit.", "Afwezigheidsbericht").catch(say);
  }

  // ───────── Later terugzien ─────────
  const dialog = document.createElement("dialog"); dialog.className = "dlg"; dialog.id = "snoozeDlg"; document.body.append(dialog);
  /** Vraagt wanneer de mail terug moet komen en zet dat klaar. Geeft terug of het gelukt is. */
  const snooze = (id) => pickTime("Later terugzien", "De mail verdwijnt uit je inbox en komt dan bovenaan terug.", (until) => api(`/api/mail/messages/${id}/snooze`, { method: "POST", body: { until } }));
  /** Laat een moment kiezen en doet er iets mee. Geeft terug of dat gelukt is. */
  function pickTime(title, about, run) {
    return new Promise((resolve) => {
      let done = false;
      const min = dateInput(Date.now()) + "T" + new Date().toTimeString().slice(0, 5);
      dialog.innerHTML = `<form method="dialog"><h3>${title}</h3><p class="muted">${about}</p>
        <div class="keuzes">${snoozeTimes(gedrag().alles()).map(([label, ms]) => `<button type="button" class="ghost" data-at="${ms}"><span class="grow">${label}</span><small>${esc(dag(ms, { month: "short" }))} ${tijd(ms)}</small></button>`).join("")}</div>
        <label>Zelf kiezen<input type="datetime-local" name="at" min="${min}"></label><p class="error" role="alert"></p>
        <div class="row"><span class="grow"></span><button type="button" class="ghost" data-close>Annuleren</button><button class="primary">Kiezen</button></div></form>`;
      const form = dialog.querySelector("form"), error = form.querySelector(".error");
      const choose = async (until) => {
        try { await run(until); done = true; dialog.close(); } catch (e) { error.textContent = e.message; }
      };
      form.onsubmit = (e) => { e.preventDefault(); const v = form.elements.at.value; if (v) choose(new Date(v).getTime()); else error.textContent = "Kies hierboven een moment, of vul er zelf een in."; };
      form.onclick = (e) => { const b = e.target.closest("button"); if (b?.dataset.at) choose(Number(b.dataset.at)); if (b && "close" in b.dataset) dialog.close(); };
      dialog.onclose = () => resolve(done);
      dialog.showModal();
    });
  }
  const comesBack = (ms) => `${dag(ms, { month: "short" })} ${tijd(ms)}`;

  // ───────── Uitnodigingen ─────────
  const ANSWERS = { yes: "Ja", maybe: "Misschien", no: "Nee" };
  function when(i) {
    // Hele dagen staan als datum in UTC, met het einde op de dag erna.
    if (i.all_day) { const day = (ms) => dag(new Date(new Date(ms).getUTCFullYear(), new Date(ms).getUTCMonth(), new Date(ms).getUTCDate()).getTime()); return i.end - i.start > DAY ? `${day(i.start)} tot en met ${day(i.end - DAY)}` : `${day(i.start)}, hele dag`; }
    return new Date(i.start).toDateString() === new Date(i.end).toDateString() ? `${dag(i.start)}, ${tijd(i.start)} tot ${tijd(i.end)}` : `${dag(i.start)} ${tijd(i.start)} tot ${dag(i.end)} ${tijd(i.end)}`;
  }
  /** Het blok boven een bericht met een uitnodiging. */
  function card(i, note = "") {
    if (!i) return "";
    const who = i.organizer.name || i.organizer.address;
    const stand = note || (i.answer ? (i.answer === "no" ? "Je komt niet." : `${i.answer === "maybe" ? "Je komt misschien." : "Je komt."} De afspraak staat in je agenda.`) + (i.sent ? "" : " Je antwoord is niet verstuurd.") : i.changed ? "De afspraak is gewijzigd. Kom je nog?" : "");
    return `<section class="uitnodiging" aria-label="Uitnodiging">${icoon("agenda")}<div>
      <b>${i.cancelled ? "Afgezegd: " : ""}${esc(i.title)}</b>
      <p>${esc(when(i))}${i.recurring ? `, ${icoon("herhaal", "klein")}herhaalt` : ""}${i.location ? `<br>${esc(i.location)}` : ""}${who ? `<br>Van ${esc(who)}${i.organizer.name && i.organizer.address ? ` <small>${esc(i.organizer.address)}</small>` : ""}` : ""}</p>
      ${i.clashes.length ? `<p class="warn-text">Je hebt dan al: ${i.clashes.map(esc).join(", ")}</p>` : ""}
      ${stand ? `<p role="status">${esc(stand)}</p>` : ""}
      ${i.refusal ? `<p class="muted">${esc(i.refusal)}</p>` : i.cancelled ? (i.inCalendar ? '<div class="row-actions"><button class="ghost" data-invite="remove">Uit mijn agenda halen</button></div>' : '<p class="muted">Staat niet in je agenda.</p>')
        : `<div class="row-actions">${Object.entries(ANSWERS).map(([k, label]) => `<button class="${i.answer === k ? "primary" : "ghost"}" data-invite="${k}" aria-pressed="${i.answer === k}">${label}</button>`).join("")}</div>`}
      <p class="error" role="alert"></p></div></section>`;
  }
  /** Verstuurt het antwoord en vertelt wat er gebeurde. */
  async function answer(id, value) {
    const r = await api(`/api/mail/messages/${id}/invite`, { method: "POST", body: { answer: value } });
    if (value === "remove") return "De afspraak is uit je agenda.";
    const agenda = value === "no" ? "Je komt niet; de afspraak staat niet in je agenda." : value === "maybe" ? "Staat als misschien in je agenda." : "Staat in je agenda.";
    return `${agenda} ${r.sent ? "De organisator krijgt je antwoord." : r.reason === "mail-uit" ? "De organisator hoort niets, want mail naar buiten staat uit." : r.reason === "mislukt" ? `Je antwoord ging niet weg: ${r.error}` : ""}`.trim();
  }

  return { signature, bedrijf, snooze, pickTime, comesBack, card, answer, start: () => load().catch(() => {}), show: (name) => { if (name === "mailgemak") { prefs = null; return render(); } } };
}

/** Hoe dit onderdeel in de app komt: zie index.js. */
export const onderdeel = { maak: (c, delen) => createGemak({ ...c, postvakken: delen.postvakken, gedrag: () => delen.mailgedrag }), instellingen: (d, naam) => d.show(naam) };
