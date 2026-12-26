import { opKwartier, verschuif } from "./week.js";
import { dagGrens } from "./vandaag.js";
import { tijd } from "/shared/weergave.js";

const VAST = 400; // zo lang houd je een afspraak vast voordat hij aan je vinger hangt; korter is scrollen of vegen
const RAND = 8; // onderrand waaraan je met de muis de duur verandert
const minutenVan = (ms) => { const d = new Date(ms); return d.getHours() * 60 + d.getMinutes(); };

/**
 * Een afspraak in de weekweergave verslepen naar een andere dag of tijd. Met de muis meteen, met je vinger na even vasthouden. Alles kan
 * ook gewoon in het venster van de afspraak. Luistert op het vlak zelf: dat blijft staan als de week intussen opnieuw getekend wordt.
 */
function createSlepen({ api, agenda, melding }, delen) {
  const vlak = document.querySelector("#calWeek"); let s = null, geweest = false;
  const kolommen = () => [...vlak.querySelectorAll(".week-kolom")];
  const kolomBij = (x) => { const k = kolommen(); let i = k.findIndex((el) => x < el.getBoundingClientRect().right); if (i < 0) i = k.length - 1; return i; };
  const minuutBij = (y) => { const r = kolommen()[0].getBoundingClientRect(); return (y - r.top) / r.height * 1440; };
  const magWijzigen = (e) => (agenda.stand().calendars.find((c) => c.id === e.calendar_id)?.role ?? "read") !== "read";

  function begin() {
    clearTimeout(s.wacht); s.bezig = true; vlak.setPointerCapture(s.id); vlak.classList.add("sleept"); s.el.classList.add("weg");
    s.schim = s.el.cloneNode(true); s.schim.classList.remove("weg"); s.schim.classList.add("schim"); s.schim.setAttribute("aria-hidden", "true");
    if (s.vinger) navigator.vibrate?.(15);
    s.schuif = setInterval(rand, 30); beweeg();
  }
  /** Bij de boven- of onderkant schuift de dag vanzelf mee. */
  function rand() {
    const uren = vlak.querySelector(".week-uren"), r = uren?.getBoundingClientRect(); if (!r || s.dag) return;
    const kant = s.y < r.top + 30 ? -1 : s.y > r.bottom - 30 ? 1 : 0; if (kant) { uren.scrollTop += kant * 8; beweeg(); }
  }
  function beweeg() {
    const dagen = s.rand ? 0 : kolomBij(s.x) - s.kolom, verschil = s.dag ? 0 : minuutBij(s.y) - s.minuut;
    const min = s.dag ? 0 : s.rand ? opKwartier(s.tot, verschil, s.van + 15, 1440) : opKwartier(s.van, verschil);
    Object.assign(s, { dagen, min });
    if (s.dag) { vlak.querySelectorAll(".week-dag > div")[s.kolom + dagen]?.append(s.schim); return; }
    const van = s.van + (s.rand ? 0 : min), tot = s.tot + min, st = s.schim.style;
    st.top = `${van / 14.4}%`; st.height = `${Math.min(tot, 1440) / 14.4 - van / 14.4}%`; st.left = "0"; st.width = "100%";
    s.schim.innerHTML = `<b></b><small></small>`; s.schim.firstChild.textContent = s.e.title;
    s.schim.lastChild.textContent = s.rand ? tijd(verschuif(s.e.occurrence_end, 0, min)) : tijd(verschuif(s.e.occurrence_start, dagen, min));
    kolommen()[s.kolom + dagen]?.append(s.schim);
  }
  function los() { clearTimeout(s?.wacht); clearInterval(s?.schuif); vlak.classList.remove("sleept"); const was = s; s = null; return was; }
  const terug = (was) => { was.schim?.remove(); was.el.classList.remove("weg"); };
  function stop() { const was = los(); if (was?.bezig) { terug(was); nietTikken(); } }
  /** Loslaten is geen tik op de afspraak of het uur eronder. */
  const nietTikken = () => { geweest = true; setTimeout(() => { geweest = false; }, 60); };

  vlak.addEventListener("pointerdown", (ev) => {
    if (s || ev.button || !ev.isPrimary) return;
    const el = ev.target.closest(".week-ev"), e = el && agenda.stand().events[Number(el.dataset.i)]; if (!e || !magWijzigen(e)) return;
    const vinger = ev.pointerType !== "mouse", r = el.getBoundingClientRect(), dag = !!e.all_day, kolom = kolomBij(ev.clientX), begin0 = Number(kolommen()[kolom].dataset.ms), eind0 = verschuif(begin0, 1), [a, b] = dagGrens(e);
    s = { e, el, id: ev.pointerId, vinger, dag, x: ev.clientX, y: ev.clientY, x0: ev.clientX, y0: ev.clientY, kolom, minuut: minuutBij(ev.clientY), dagen: 0, min: 0,
      van: a <= begin0 ? 0 : minutenVan(a), tot: b >= eind0 ? 1440 : minutenVan(b), rand: !vinger && !dag && b <= eind0 && r.height > 2.5 * RAND && ev.clientY > r.bottom - RAND };
    if (vinger) s.wacht = setTimeout(begin, VAST);
  });
  vlak.addEventListener("pointermove", (ev) => {
    if (!s || ev.pointerId !== s.id) return;
    s.x = ev.clientX; s.y = ev.clientY; const ver = Math.hypot(s.x - s.x0, s.y - s.y0);
    if (s.bezig) return beweeg();
    if (s.vinger ? ver > 10 : ver > 5) { if (s.vinger) los(); else begin(); }
  });
  vlak.addEventListener("pointerup", (ev) => {
    if (!s || ev.pointerId !== s.id) return;
    if (!s.bezig || !s.dagen && !s.min) return stop();
    const was = los(); nietTikken();
    bewaar(was).then((gelukt) => { if (!gelukt) terug(was); }, (err) => { terug(was); melding(err.message); agenda.gewijzigd(); });
  });
  vlak.addEventListener("pointercancel", stop);
  document.addEventListener("keydown", (ev) => { if (ev.key === "Escape" && s?.bezig) { ev.stopPropagation(); stop(); } }, true);
  // Hangt hij aan je vinger, dan scrolt de dag niet en bladert de week niet (gebaren.js luistert op ditzelfde vlak).
  vlak.addEventListener("touchmove", (ev) => { if (s?.bezig) { ev.preventDefault(); ev.stopPropagation(); } }, { passive: false, capture: true });
  vlak.addEventListener("touchend", (ev) => { if (s?.bezig || geweest) ev.stopPropagation(); }, { capture: true });
  vlak.addEventListener("contextmenu", (ev) => { if (s?.vinger) ev.preventDefault(); });
  vlak.addEventListener("click", (ev) => { if (geweest) { ev.preventDefault(); ev.stopPropagation(); } }, true);

  /** Geeft false als er niets veranderde (je koos Annuleren). */
  async function bewaar({ e, rand: langer, dag, dagen, min }) {
    const oud = { start: e.occurrence_start, end: e.occurrence_end }, start = dag ? oud.start + dagen * 864e5 : langer ? oud.start : verschuif(oud.start, dagen, min);
    const nieuw = { start, end: langer ? verschuif(oud.end, 0, min) : start + oud.end - oud.start }, pad = `/api/events/${e.id}`, versie = (v) => ({ "If-Match": `"event-${e.id}-${v}"` });
    const [vol, g] = await Promise.all([api(pad), api(`${pad}/guests`).catch(() => null)]), gasten = (g?.guests ?? []).map((x) => (x.name ? `${x.name.replace(/[,<>]/g, " ")} <${x.address}>` : x.address));
    const deel = e.recurring ? await delen.reeks.vraag("wijzig", true) : ""; if (deel === null) return false;
    if (g?.guests.some((x) => x.sent) && !confirm("De gasten krijgen hiervan bericht. Verplaatsen?")) return false;
    const r = deel
      ? await api(`${pad}/reeks`, { method: "POST", headers: versie(vol.updated ?? 0), body: { calendar_id: vol.calendar_id, title: vol.title, description: vol.description, location: vol.location, all_day: !!vol.all_day, tz: vol.tz, rrule: vol.rrule, reminder_min: vol.reminder_min, ...nieuw, occurrence: oud.start, deel } })
      : await api(pad, { method: "PATCH", headers: versie(vol.updated ?? 0), body: nieuw });
    const wanneer = new Date(dag ? dagGrens({ ...e, occurrence_start: nieuw.start })[0] : nieuw.start).toLocaleDateString("nl-NL", { weekday: "long", day: "numeric", month: "long" });
    const tekst = langer ? `${e.title} duurt nu tot ${tijd(nieuw.end)}.` : dag ? `${e.title} staat nu op ${wanneer}.` : `${e.title} staat nu op ${wanneer} om ${tijd(nieuw.start)}.`;
    // Eén keer uit een reeks, en een afspraak waarover al mail weg is, zet je zelf terug; de rest kan met één tik.
    melding(tekst, !deel && !gasten.length && r.updated ? async () => { await api(pad, { method: "PATCH", headers: versie(r.updated), body: oud }); agenda.gewijzigd(); } : null);
    if (gasten.length) for (const id of new Set([e.id, r.id ?? e.id])) await api(`/api/events/${id}/guests`, { method: "PUT", body: { guests: gasten } }).catch((err) => melding(`De afspraak is verplaatst. ${err.message}`));
    agenda.gewijzigd(); return true;
  }
  return {};
}

/** Hoe dit onderdeel in de app komt: zie index.js. */
export const onderdeel = { maak: createSlepen };
