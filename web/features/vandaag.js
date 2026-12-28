import { icoon } from "/shared/iconen.js";
import { tijd } from "/shared/weergave.js";
import { phoneScreen } from "./fold.js";
import { melding } from "./melding.js";
import { planVan } from "./snel.js";
import { dagTekst, dagVan, HERHAAL, taakRegel } from "./taken.js";
import { veegbaar } from "./vegen.js";
import { schermHoogte } from "/shared/schermhoogte.js";
import { metsel, naastElkaar } from "/shared/naastelkaar.js";

/** Hele dagen staan in UTC: hier het begin en einde in de tijd van dit toestel, zodat ze niet over de dagrand schuiven. */
export function dagGrens(e) {
  if (!e.all_day) return [e.occurrence_start, e.occurrence_end];
  const lokaal = (ms) => { const d = new Date(ms); return new Date(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()).getTime(); };
  return [lokaal(e.occurrence_start), lokaal(e.occurrence_end)];
}
/** De blokken met regels; past het niet op één scherm, dan worden die korter. */
const LIJSTJES = ["agenda", "taken", "mail", "thuis", "papieren", "notities"];
/** Zoveel regels per blok: op de telefoon staan twee tegels naast elkaar, op de computer is er meer plek. */
const REGELS = { telefoon: { agenda: 4, taken: 3, mail: 2, thuis: 3, notities: 2 }, onder: 6, naast: 8 };
const RRULE = { "": null, dag: "FREQ=DAILY", werkdag: "FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR", week: "FREQ=WEEKLY", maand: "FREQ=MONTHLY", jaar: "FREQ=YEARLY" };

/** In gewone woorden wanneer iets is dat uit een zin is gelezen (snel.js). */
export const wanneer = (p) => {
  const uren = p.soort === "afspraak" ? (p.start !== null ? `${tijd(p.start)} tot ${tijd(p.eind)}` : "hele dag") : p.herinnering ? `herinnering om ${tijd(p.herinnering)}` : "";
  return [p.datum ? dagTekst(p.datum) : "", uren, p.herhaal ? HERHAAL[p.herhaal].toLowerCase() : ""].filter(Boolean).join(", ");
};
/** "over 20 minuten", "over 2 uur". */
const overHoelang = (ms) => { const min = Math.max(1, Math.round(ms / 6e4)); return new Intl.RelativeTimeFormat("nl-NL").format(...(min < 60 ? [min, "minute"] : [Math.round(min / 60), "hour"])); };
const alsTaak = (p) => ({ titel: p.titel, datum: p.datum, herhaal: p.herhaal, herinnering: p.herinnering, ...(p.notitie ? { notitie: p.notitie } : {}) });
function alsAfspraak(p) {
  const [j, m, d] = p.datum.split("-").map(Number), hele = p.start === null, dag = Date.UTC(j, m - 1, d);
  return { title: p.titel, start: hele ? dag : p.start, end: hele ? dag + 864e5 : p.eind, all_day: hele, rrule: RRULE[p.herhaal], ...(p.notitie ? { description: p.notitie } : {}) };
}
/**
 * Vandaag, het beginscherm: tegels met wat er nog komt, wat je moet doen en je nieuwe mail, samen op één telefoonscherm (shared/dagtegels.css).
 * Welke blokken er staan en in welke volgorde, kiest iedereen zelf (indeling.js).
 * Bovenaan een regel om snel iets toe te voegen (snel.js). Alles komt uit de gewone onderdelen; er is geen eigen opslag.
 */
export function createVandaag({ api, esc, taken, agenda, post, metTerugknop, postvakken, openers, indeling, openstaand, herinneringen, ochtend, papieren, omgevingen, gedrag }) {
  const $ = (s, el = document) => el.querySelector(s), tab = $("#tab-vandaag"), form = $("#snelForm"), veld = form.elements.zin, uitleg = $("#snelUitleg");
  const st = { agenda: { items: [] }, taken: { items: [], totaal: 0 }, mail: { items: [] }, thuis: { items: [] }, notities: { items: [] }, fotos: { items: [] }, kleur: new Map(), geladen: false };
  const lijst = { agenda: $("#dagAgenda"), taken: $("#dagTaken"), mail: $("#dagMail"), thuis: $("#dagThuis"), notities: $("#dagNotities"), papieren: $("#dagPapieren"), fotos: $("#dagFotos") };
  const beeld = naastElkaar({ id: "dag", knop: $("#dagWeergave"), vak: tab, meer: { href: "#instellingen/indeling", tekst: "Indeling" }, klaar: () => teken() });
  metsel(tab.querySelectorAll("[data-blok]"));
  const ochtendBlok = tab.querySelector('[data-blok="ochtend"]'); ochtendBlok.onclick = (e) => ochtend().tik(e);
  let beurt = 0, andere = null; // andere = zelf gekozen: "taak" of "afspraak"

  // ───────── De drie lijstjes ─────────
  async function refresh() {
    if (tab.hidden || $("#app").hidden) return;
    const mijn = ++beurt, nu = new Date(), begin = new Date(nu.getFullYear(), nu.getMonth(), nu.getDate()), overmorgen = new Date(begin); overmorgen.setDate(begin.getDate() + 2);
    const als = (blok, haal, leeg = { items: [] }) => (indeling().blokken().includes(blok) ? haal() : leeg);
    const overzicht = Promise.resolve(als("ochtend", () => ochtend().haal(), null)).catch(() => {});
    const [ev, ag, ta, ma, no, fo, th, he] = await Promise.allSettled([als("agenda", () => api(`/api/events?from=${begin.getTime()}&to=${overmorgen.getTime()}`), []), als("agenda", () => api("/api/calendars"), []), als("taken", () => api(`/api/taken?tot=${dagVan(nu)}&aantal=20`)), als("mail", () => api(`/api/mail/messages?folder=inbox&limit=50${postvakken.meer() ? "&postvak=alle" : ""}`), []),
      als("notities", () => api("/api/notities?aantal=6")), als("fotos", () => api("/api/photos?limit=6"), []), als("thuis", () => api("/api/gezin/vandaag")), als("herinnering", () => herinneringen().haal()), als("papieren", () => papieren().haal())]);
    const veegt = () => lijst.taken.querySelector(".veegt") || lijst.mail.querySelector(".veegt"); // niet onder je vinger vandaan
    // Stond Vandaag er al, dan komt het overzicht erboven liefst in dezelfde keer mee: anders verspringt alles eronder net als je iets wilt aanraken. Lang wachten we er niet op.
    let mee = false; const er = overzicht.then(() => { mee = true; }); if (st.geladen) await Promise.race([er, new Promise((r) => setTimeout(r, 300))]);
    if (!mee) void er.then(() => { if (mijn === beurt && !veegt()) teken(); });
    if (mijn !== beurt || veegt()) return;
    const deel = (r, maak) => (r.status === "fulfilled" ? maak(r.value) : { items: [], fout: r.reason.message });
    if (ag.status === "fulfilled") { st.kleur = new Map(ag.value.map((c) => [c.id, c.color])); st.agendas = ag.value; }
    st.agenda = deel(ev, (rijen) => ({ items: rijen.filter((e) => !agenda.verborgen(e.calendar_id) && dagGrens(e)[1] > Date.now() && dagGrens(e)[0] < overmorgen).sort((a, b) => dagGrens(a)[0] - dagGrens(b)[0]) }));
    st.taken = deel(ta, (r) => r);
    st.mail = deel(ma, (rijen) => ({ items: rijen.filter((m) => !m.is_read) }));
    st.notities = deel(no, (r) => r); st.fotos = deel(fo, (rijen) => ({ items: rijen }));
    st.thuis = th.status === "fulfilled" && th.value.gezin ? { items: thuisRegels(th.value), dag: th.value.dag } : { items: [] };
    st.herinnering = he.status === "fulfilled" ? he.value : null;
    st.geladen = true; teken();
  }

  /** Wat er vandaag thuis is: eerst wat op een ouder wacht, dan het eten en de klusjes. */
  const thuisRegels = (g) => [...(g.vragen ? [{ naar: "leden", icoon: "vraag", tekst: g.vragen === 1 ? "Een vraag van je kind" : `${g.vragen} vragen van je kinderen` }] : []), ...(g.wacht ? [{ naar: "klusjes", icoon: "vink", tekst: g.wacht === 1 ? "Eén klusje goedkeuren" : `${g.wacht} klusjes goedkeuren` }] : []),
    ...(g.eten ? [{ naar: "eten", icoon: "huis", tekst: g.eten, sub: "Op het menu" }] : []), ...g.klusjes.map((k) => ({ klus: k.id, tekst: k.naam }))];

  /**
   * Op de telefoon past Vandaag op één scherm: te veel regels gaan er weer af, telkens bij het langste lijstje, en daarna wordt het overzicht korter.
   * Dat meten we, zodat het ook klopt met een blok erbij, een grotere letter of een balk bovenaan. Een open toetsenbord telt niet mee.
   */
  function pas() {
    if (!phoneScreen()) return;
    const toetsenbord = () => Math.max(0, schermHoogte() - innerHeight), over = () => tab.scrollHeight - tab.clientHeight - toetsenbord() > 1;
    const lijsten = LIJSTJES.map((n) => lijst[n]).filter((l) => !l.parentElement.hidden);
    while (over()) { const langste = lijsten.filter((l) => l.children.length > 1).sort((a, b) => b.offsetHeight - a.offsetHeight)[0]; if (!langste) break; langste.lastElementChild.remove(); }
    for (let n = 5; n > 1 && !ochtendBlok.hidden && over(); n--) ochtendBlok.style.setProperty("--regels", n);
  }

  /** De blokken in je eigen volgorde. Alleen als er iets anders is: verplaatsen haalt je anders uit het veld waar je typt. */
  let staat = "";
  function schik() {
    const blokken = indeling().blokken(); if (staat === (staat = blokken.join())) return;
    for (const el of tab.querySelectorAll("[data-blok]")) el.hidden = !blokken.includes(el.dataset.blok);
    for (const naam of blokken) tab.append(tab.querySelector(`[data-blok="${naam}"]`));
  }

  function teken() {
    schik();
    $("#dagTitel").textContent = new Date().toLocaleDateString("nl-NL", { weekday: "long", day: "numeric", month: "long" });
    if (!st.geladen) return;
    const blok = (n) => tab.querySelector(`[data-blok="${n}"]`), gekozen = indeling().blokken(), zien = (n, iets) => { blok(n).hidden = !gekozen.includes(n) || !iets; };
    zien("thuis", st.thuis.items.length); zien("herinnering", gekozen.includes("herinnering") && herinneringen().regel($("#dagHerinnering"), st.herinnering)); // niets te laten zien: geen leeg blok
    ochtendBlok.style.removeProperty("--regels"); ochtendBlok.hidden = !gekozen.includes("ochtend") || !ochtend().teken();
    zien("papieren", gekozen.includes("papieren") && papieren().regels(lijst.papieren));
    // Notities en foto's staan er standaard bij, maar pas als je ze hebt. Zette je het blok er zelf neer, dan staat er altijd iets.
    const zelf = indeling().zelf("vandaag"); zien("notities", zelf || st.notities.items.length || st.notities.fout); zien("fotos", zelf || st.fotos.items.length || st.fotos.fout);
    const telefoon = phoneScreen(), max = (n) => (telefoon ? REGELS.telefoon[n] : beeld.staat() ? REGELS.naast : REGELS.onder);
    const leeg = (d, tekst) => `<li class="dag-leeg">${esc(d.fout ?? tekst)}</li>`, tel = (n, aantal) => { blok(n).querySelector(".tel").textContent = aantal || ""; };
    tekenAgenda(max("agenda"), leeg);
    lijst.taken.innerHTML = st.taken.items.slice(0, max("taken")).map((t, i) => taakRegel({ ...t, kop: t.datum === dagVan(new Date()) }, i, esc, "", omgevingen().stip("takenlijst", t.lijst))).join("") || leeg(st.taken, "Niets te doen voor vandaag.");
    lijst.mail.previousElementSibling.innerHTML = [...new Map(st.mail.items.map((m) => [m.from_addr, m])).values()].slice(0, 4).map((m) => post.rondje(m)).join("");
    lijst.mail.innerHTML = st.mail.items.slice(0, max("mail")).map((m, i) => `<li><button type="button" class="file-row" data-mail="${i}">${post.rondje(m)}<span class="grow"><b>${omgevingen().stip("postvak", m.postvak)}${esc(m.from_name || m.from_addr)}</b><small>${esc(m.subject || "(geen onderwerp)")}</small></span></button></li>`).join("") || leeg(st.mail, "Geen nieuwe mail.");
    lijst.thuis.innerHTML = st.thuis.items.slice(0, max("thuis")).map((x, i) => (x.klus ? `<li><button type="button" class="vinkje" role="checkbox" aria-checked="false" aria-label="${esc(x.tekst)}" data-klus="${i}">${icoon("vink")}</button><button type="button" class="file-row" data-naar="klusjes"><span class="grow"><b>${esc(x.tekst)}</b><small>Klusje voor vandaag</small></span></button></li>` : `<li><button type="button" class="file-row" data-naar="${x.naar}"><span class="tegel">${icoon(x.icoon)}</span><span class="grow"><b>${esc(x.tekst)}</b>${x.sub ? `<small>${x.sub}</small>` : ""}</span></button></li>`)).join("");
    lijst.notities.innerHTML = st.notities.items.slice(0, max("notities")).map((n, i) => `<li><button type="button" class="file-row" data-notitie="${i}"><span class="grow"><b>${esc(n.titel || n.begin || "Notitie")}</b>${n.titel && n.begin ? `<small>${esc(n.begin)}</small>` : ""}</span></button></li>`).join("") || leeg(st.notities, "Nog geen notities.");
    lijst.fotos.innerHTML = st.fotos.items.slice(0, telefoon ? 4 : 6).map((p, i) => `<li><button type="button" data-foto="${i}" aria-label="Foto openen"><img src="/api/photos/${Number(p.id)}/thumb" alt="" loading="lazy"></button></li>`).join("") || leeg(st.fotos, "Nog geen foto's.");
    tel("taken", st.taken.totaal ?? st.taken.items.length); tel("mail", st.mail.items.length === 50 ? "50+" : st.mail.items.length); tel("thuis", st.thuis.items.length);
    // Een tegel die alleen op zijn rij staat, wordt breed.
    const half = [...tab.querySelectorAll(".dag-tegel:not([hidden], [data-blok=agenda])")]; half.forEach((el, i) => el.classList.toggle("breed", half.length % 2 === 1 && i === half.length - 1));
    pas();
  }

  /** De agenda: wat eerst komt groot, met de tijd, en de rest ernaast. Een hele dag komt na wat een tijd heeft. */
  function tekenAgenda(max, leeg) {
    const nu = Date.now(), morgen = new Date(nu).setHours(24, 0, 0, 0), dag = (e) => Number(dagGrens(e)[0] >= morgen), rij = st.agenda.items.map((e, i) => ({ e, i })).sort((a, b) => dag(a.e) - dag(b.e) || Number(!!a.e.all_day) - Number(!!b.e.all_day)), eerste = rij[0]?.e;
    const kopje = lijst.agenda.previousElementSibling, loopt = (e) => !!e && !e.all_day && dagGrens(e)[0] <= nu, straks = !!eerste && !dag(eerste) && !eerste.all_day && !loopt(eerste);
    kopje.querySelector("h3").textContent = !eerste ? "Agenda" : dag(eerste) ? "Morgen" : loopt(eerste) ? "Nu, tot" : straks ? "Straks" : "Vandaag";
    kopje.querySelector(".tel").textContent = straks ? overHoelang(dagGrens(eerste)[0] - nu) : "";
    lijst.agenda.innerHTML = rij.slice(0, max).map(({ e, i }, n) => {
      const [van, tot] = dagGrens(e), uur = e.all_day ? "Hele dag" : tijd(!n && loopt(e) ? tot : van);
      const sub = n ? (dag(e) && !dag(eerste) ? "Morgen" : "") : [e.all_day || loopt(e) ? "" : `Tot ${tijd(tot)}`, esc(e.location ?? "")].filter(Boolean).join(" · ");
      return `<li><button type="button" class="file-row" data-afspraak="${i}" style="--agenda:${esc(st.kleur.get(e.calendar_id) ?? "var(--accent)")}"><span class="uur${e.all_day ? " woord" : ""}">${uur}</span><span class="grow"><b>${omgevingen().stip("agenda", e.calendar_id)}${esc(e.title)}</b>${sub ? `<small>${sub}</small>` : ""}</span></button></li>`;
    }).join("") || leeg(st.agenda, "Geen afspraken, vandaag en morgen.");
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
  lijst.thuis.onclick = async (e) => {
    const naar = e.target.closest("[data-naar]"); if (naar) { location.hash = `thuis/${naar.dataset.naar}`; return; }
    const b = e.target.closest("[data-klus]"); if (!b) return; const k = st.thuis.items[b.dataset.klus]; b.disabled = true; b.setAttribute("aria-checked", "true");
    const zet = (klaar) => api(`/api/gezin/klusjes/${k.klus}/klaar`, { method: "POST", body: { dag: st.thuis.dag, klaar } });
    try { await zet(true); melding(`Klaar: ${k.tekst}.`, async () => { await zet(false); await refresh(); }); } catch (err) { melding(err.message); } await refresh();
  };
  lijst.notities.onclick = (e) => { const b = e.target.closest("[data-notitie]"); if (b) location.hash = `notities/${st.notities.items[b.dataset.notitie].id}`; };
  lijst.fotos.onclick = (e) => { const b = e.target.closest("[data-foto]"); if (b) openers.fotos(st.fotos.items[b.dataset.foto], st.fotos.items); };
  $("#dagAanpassen").onclick = () => indeling().vanVandaag();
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
    if (e.target.closest("[data-aanpassen]")) void aanpassen(p, leegmaken);
  };
  async function aanpassen(p, bewaard) {
    try { if (p.soort === "taak") metTerugknop(await taken.open(alsTaak(p), bewaard)); else await agenda.nieuw(alsAfspraak(p), bewaard); } catch (err) { melding(err.message); }
  }
  /** Meteen in je taken of agenda zetten, met een weg terug. */
  async function voegToe(p) {
    const w = wanneer(p);
    if (p.soort === "taak") { const t = await taken.maak(alsTaak(p)); melding(`Taak erbij${w ? `: ${w}` : ""}.`, () => taken.weg(t, false)); return; }
    const r = await api("/api/events", { method: "POST", body: { ...alsAfspraak(p), reminder_min: gedrag().herinnering(p.start === null), ...(await agenda.erin()), tz: Intl.DateTimeFormat().resolvedOptions().timeZone } });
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
      leegmaken(); form.dispatchEvent(new Event("toegevoegd")); // het vel van de plusknop gaat dan dicht (plus.js)
    } catch (err) { melding(err.message); } finally { bezig = false; }
  };

  setInterval(refresh, 60_000);
  document.addEventListener("visibilitychange", () => { if (!document.hidden) refresh(); });
  addEventListener("resize", () => { if (!tab.hidden) teken(); });
  return { refresh, ververs: refresh, teken, voegToe, aanpassen, /** Wat er in het veld staat eerst aanpassen. */ pasAan: () => aanpassen(plan(), leegmaken), show() { teken(); void openstaand().bij().then(teken); return refresh(); } };
}

/** Hoe dit onderdeel in de app komt: zie index.js. */
export const onderdeel = { maak: (c, delen) => createVandaag({ ...c, omgevingen: () => delen.omgevingen, gedrag: () => delen.agendagedrag, indeling: () => delen.indeling, openstaand: () => delen.doen, herinneringen: () => delen.herinneringen, ochtend: () => delen.ochtend, papieren: () => delen.papieren, taken: delen.taken, postvakken: delen.postvakken, agenda: { ...c.agenda, verborgen: delen.gezin.hidden, erin: async () => { const id = await delen.omgevingen.thuis("agenda"); return id ? { calendar_id: id } : {}; } } }) };
