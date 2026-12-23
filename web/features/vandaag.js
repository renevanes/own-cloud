import { icoon } from "/shared/iconen.js";
import { tijd } from "/shared/weergave.js";
import { phoneScreen } from "./fold.js";
import { melding } from "./melding.js";
import { planVan } from "./snel.js";
import { dagTekst, dagVan, HERHAAL, taakRegel } from "./taken.js";
import { veegbaar } from "./vegen.js";

/** Hele dagen staan in UTC: hier het begin en einde in de tijd van dit toestel, zodat ze niet over de dagrand schuiven. */
export function dagGrens(e) {
  if (!e.all_day) return [e.occurrence_start, e.occurrence_end];
  const lokaal = (ms) => { const d = new Date(ms); return new Date(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()).getTime(); };
  return [lokaal(e.occurrence_start), lokaal(e.occurrence_end)];
}
const RRULE = { "": null, dag: "FREQ=DAILY", werkdag: "FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR", week: "FREQ=WEEKLY", maand: "FREQ=MONTHLY", jaar: "FREQ=YEARLY" };

/** In gewone woorden wanneer iets is dat uit een zin is gelezen (snel.js). */
export const wanneer = (p) => {
  const uren = p.soort === "afspraak" ? (p.start !== null ? `${tijd(p.start)} tot ${tijd(p.eind)}` : "hele dag") : p.herinnering ? `herinnering om ${tijd(p.herinnering)}` : "";
  return [p.datum ? dagTekst(p.datum) : "", uren, p.herhaal ? HERHAAL[p.herhaal].toLowerCase() : ""].filter(Boolean).join(", ");
};
const alsTaak = (p) => ({ titel: p.titel, datum: p.datum, herhaal: p.herhaal, herinnering: p.herinnering });
function alsAfspraak(p) {
  const [j, m, d] = p.datum.split("-").map(Number), hele = p.start === null, dag = Date.UTC(j, m - 1, d);
  return { title: p.titel, start: hele ? dag : p.start, end: hele ? dag + 864e5 : p.eind, all_day: hele, rrule: RRULE[p.herhaal] };
}
/**
 * Vandaag, het beginscherm: wat er nog komt, wat je moet doen en je nieuwe mail, samen op één telefoonscherm.
 * Bovenaan een regel om snel iets toe te voegen (snel.js). Alles komt uit de gewone onderdelen; er is geen eigen opslag.
 */
export function createVandaag({ api, esc, taken, agenda, post, metTerugknop, postvakken }) {
  const $ = (s, el = document) => el.querySelector(s), tab = $("#tab-vandaag"), form = $("#snelForm"), veld = form.elements.zin, uitleg = $("#snelUitleg");
  const st = { agenda: { items: [] }, taken: { items: [], totaal: 0 }, mail: { items: [] }, kleur: new Map(), geladen: false };
  const lijst = { agenda: $("#dagAgenda"), taken: $("#dagTaken"), mail: $("#dagMail") };
  let beurt = 0, andere = null; // andere = zelf gekozen: "taak" of "afspraak"

  // ───────── De drie lijstjes ─────────
  async function refresh() {
    if (tab.hidden || $("#app").hidden) return;
    const mijn = ++beurt, nu = new Date(), begin = new Date(nu.getFullYear(), nu.getMonth(), nu.getDate()), overmorgen = new Date(begin); overmorgen.setDate(begin.getDate() + 2);
    const [ev, ag, ta, ma] = await Promise.allSettled([api(`/api/events?from=${begin.getTime()}&to=${overmorgen.getTime()}`), api("/api/calendars"), api(`/api/taken?tot=${dagVan(nu)}&aantal=20`), api(`/api/mail/messages?folder=inbox&limit=50${postvakken.meer() ? "&postvak=alle" : ""}`)]);
    if (mijn !== beurt || lijst.taken.querySelector(".veegt") || lijst.mail.querySelector(".veegt")) return; // niet onder je vinger vandaan
    const deel = (r, maak) => (r.status === "fulfilled" ? maak(r.value) : { items: [], fout: r.reason.message });
    if (ag.status === "fulfilled") st.kleur = new Map(ag.value.map((c) => [c.id, c.color]));
    st.agenda = deel(ev, (rijen) => ({ items: rijen.filter((e) => !agenda.verborgen(e.calendar_id) && dagGrens(e)[1] > Date.now() && dagGrens(e)[0] < overmorgen).sort((a, b) => dagGrens(a)[0] - dagGrens(b)[0]) }));
    st.taken = deel(ta, (r) => r);
    st.mail = deel(ma, (rijen) => ({ items: rijen.filter((m) => !m.is_read) }));
    st.geladen = true; teken();
  }

  /** Hoeveel regels elk lijstje krijgt: samen één scherm, eerlijk verdeeld. */
  function verdeel() {
    const tellen = [st.agenda, st.taken, st.mail].map((d) => d.items.length);
    if (!phoneScreen()) return tellen.map((n) => Math.min(n, 6));
    const uit = [0, 0, 0], zoom = Number(getComputedStyle(document.body).zoom) || 1;
    let over = Math.max(3, Math.floor((innerHeight / zoom - 392) / 58));
    for (const n of tellen) if (!n) over--; // "Geen …" neemt ook een regel
    for (let gaf = true; gaf && over > 0;) { gaf = false; for (let i = 0; i < 3 && over > 0; i++) if (uit[i] < tellen[i]) { uit[i]++; over--; gaf = true; } }
    return uit.map((n, i) => Math.max(n, Math.min(1, tellen[i])));
  }

  function teken() {
    $("#dagTitel").textContent = new Date().toLocaleDateString("nl-NL", { weekday: "long", day: "numeric", month: "long" });
    if (!st.geladen) return;
    const [na, nt, nm] = verdeel(), morgen = new Date(); morgen.setHours(24, 0, 0, 0);
    const leeg = (d, tekst) => `<li class="dag-leeg">${esc(d.fout ?? tekst)}</li>`;
    const meer = (naam, over) => { const a = $(`[data-meer="${naam}"]`); a.textContent = over > 0 ? `Nog ${over}` : "Alles"; };
    const vandaag = st.agenda.items.filter((e) => dagGrens(e)[0] < morgen).length;
    lijst.agenda.innerHTML = (vandaag || !st.agenda.items.length ? "" : leeg({}, "Vandaag niets meer.")) + st.agenda.items.slice(0, na).map((e, i) => {
      const [van, tot] = dagGrens(e), wanneer = e.all_day ? "Hele dag" : van <= Date.now() ? `Nu, tot ${tijd(tot)}` : `${tijd(van)} tot ${tijd(tot)}`;
      return `<li><button type="button" class="file-row" data-afspraak="${i}"><i class="dag-kleur" style="background:${esc(st.kleur.get(e.calendar_id) ?? "var(--accent)")}"></i><span class="grow"><b>${esc(e.title)}</b><small>${van >= morgen ? "Morgen, " : ""}${van >= morgen ? wanneer.toLowerCase() : wanneer}${e.location ? ` · ${esc(e.location)}` : ""}</small></span></button></li>`;
    }).join("") || leeg(st.agenda, "Geen afspraken, vandaag en morgen.");
    lijst.taken.innerHTML = st.taken.items.slice(0, nt).map((t, i) => taakRegel(t, i, esc)).join("") || leeg(st.taken, "Niets te doen voor vandaag.");
    lijst.mail.innerHTML = st.mail.items.slice(0, nm).map((m, i) => `<li><button type="button" class="file-row" data-mail="${i}">${post.rondje(m)}<span class="grow"><b>${esc(m.from_name || m.from_addr)}</b><small>${esc(m.subject || "(geen onderwerp)")}</small></span></button></li>`).join("") || leeg(st.mail, "Geen nieuwe mail.");
    meer("agenda", vandaag - na); meer("taken", (st.taken.totaal ?? 0) - nt); meer("mail", st.mail.items.length - nm);
  }

  lijst.agenda.onclick = async (e) => {
    const b = e.target.closest("[data-afspraak]"); if (!b) return;
    try { await agenda.open(st.agenda.items[b.dataset.afspraak]); } catch (err) { melding(err.message); }
  };
  lijst.taken.onclick = async (e) => {
    const c = e.target.closest("[data-check]"), o = e.target.closest("[data-open]");
    if (c) { c.disabled = true; c.setAttribute("aria-checked", "true"); return taken.check(st.taken.items[c.dataset.check]); }
    if (o) metTerugknop(await taken.open(st.taken.items[o.dataset.open]));
  };
  lijst.mail.onclick = (e) => { const b = e.target.closest("[data-mail]"); if (b) post.open(st.mail.items[b.dataset.mail]); };
  const veeg = (naam, haal, acties) => veegbaar(lijst[naam], "li:has(.file-row)", (li) => { const x = st[naam].items[li.querySelector(".file-row").dataset[haal]]; return x && acties(x); });
  veeg("taken", "open", taken.vegen); veeg("mail", "mail", post.vegen);

  // ───────── Snel toevoegen ─────────
  /** Wat er van de zin gemaakt wordt, met de eigen keuze voor taak of afspraak erin. */
  const plan = () => planVan(veld.value, andere);
  function toonPlan() {
    uitleg.hidden = !veld.value.trim(); if (uitleg.hidden) { andere = null; return; }
    const p = plan(), w = wanneer(p);
    uitleg.innerHTML = `${icoon(p.soort === "taak" ? "taken" : "agenda")}<span class="grow"><b>${p.soort === "taak" ? "Taak" : "Afspraak"}${w ? `: ${esc(w)}` : ""}</b><small>${esc(p.titel || "Schrijf er nog bij wat je gaat doen")}</small></span>
      <button type="button" class="ghost" data-wissel aria-label="${p.soort === "taak" ? "Maak er een afspraak van" : "Maak er een taak van"}">${p.soort === "taak" ? "Afspraak" : "Taak"}</button><button type="button" class="ghost icoonknop" data-aanpassen aria-label="Eerst aanpassen">${icoon("schrijf")}</button>`;
  }
  const leegmaken = () => { form.reset(); toonPlan(); };
  veld.oninput = toonPlan;
  uitleg.onclick = async (e) => {
    const p = plan();
    if (e.target.closest("[data-wissel]")) { andere = p.soort === "taak" ? "afspraak" : "taak"; toonPlan(); veld.focus(); }
    if (e.target.closest("[data-aanpassen]")) aanpassen(p, leegmaken);
  };
  async function aanpassen(p, bewaard) {
    try { if (p.soort === "taak") metTerugknop(await taken.open(alsTaak(p), bewaard)); else await agenda.nieuw(alsAfspraak(p), bewaard); } catch (err) { melding(err.message); }
  }
  /** Meteen in je taken of agenda zetten, met een weg terug. */
  async function voegToe(p) {
    const w = wanneer(p);
    if (p.soort === "taak") { const t = await taken.maak(alsTaak(p)); melding(`Taak erbij${w ? `: ${w}` : ""}.`, () => taken.weg(t, false)); return; }
    const r = await api("/api/events", { method: "POST", body: { ...alsAfspraak(p), tz: Intl.DateTimeFormat().resolvedOptions().timeZone } });
    melding(`Afspraak erbij: ${w}.`, r.id ? async () => { await api(`/api/events/${r.id}`, { method: "DELETE" }); agenda.gewijzigd(); } : undefined); // zonder verbinding wacht hij nog en heeft hij geen nummer
    agenda.gewijzigd();
  }
  let bezig = false;
  form.onsubmit = async (e) => {
    e.preventDefault(); const p = plan();
    if (!p.titel || bezig) { veld.focus(); return; }
    bezig = true;
    try {
      await voegToe(p);
      leegmaken();
    } catch (err) { melding(err.message); } finally { bezig = false; }
  };

  setInterval(refresh, 60_000);
  document.addEventListener("visibilitychange", () => { if (!document.hidden) refresh(); });
  addEventListener("resize", () => { if (!tab.hidden) teken(); });
  return { refresh, ververs: refresh, voegToe, aanpassen, show() { teken(); return refresh(); } };
}

/** Hoe dit onderdeel in de app komt: zie index.js. */
export const onderdeel = { maak: (c, delen) => createVandaag({ ...c, taken: delen.taken, postvakken: delen.postvakken, agenda: { ...c.agenda, verborgen: delen.gezin.hidden } }) };
