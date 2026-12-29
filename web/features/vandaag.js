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
/** De blokken met regels; samen krijgen ze de hoogte van één scherm. */
const LIJSTJES = ["agenda", "taken", "mail", "thuis", "notities"];
const RRULE = { "": null, dag: "FREQ=DAILY", werkdag: "FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR", week: "FREQ=WEEKLY", maand: "FREQ=MONTHLY", jaar: "FREQ=YEARLY" };

/** In gewone woorden wanneer iets is dat uit een zin is gelezen (snel.js). */
export const wanneer = (p) => {
  const uren = p.soort === "afspraak" ? (p.start !== null ? `${tijd(p.start)} tot ${tijd(p.eind)}` : "hele dag") : p.herinnering ? `herinnering om ${tijd(p.herinnering)}` : "";
  return [p.datum ? dagTekst(p.datum) : "", uren, p.herhaal ? HERHAAL[p.herhaal].toLowerCase() : ""].filter(Boolean).join(", ");
};
const alsTaak = (p) => ({ titel: p.titel, datum: p.datum, herhaal: p.herhaal, herinnering: p.herinnering, ...(p.notitie ? { notitie: p.notitie } : {}) });
function alsAfspraak(p) {
  const [j, m, d] = p.datum.split("-").map(Number), hele = p.start === null, dag = Date.UTC(j, m - 1, d);
  return { title: p.titel, start: hele ? dag : p.start, end: hele ? dag + 864e5 : p.eind, all_day: hele, rrule: RRULE[p.herhaal], ...(p.notitie ? { description: p.notitie } : {}) };
}
/**
 * Vandaag, het beginscherm: wat er nog komt, wat je moet doen en je nieuwe mail, samen op één telefoonscherm.
 * Welke blokken er staan en in welke volgorde, kiest iedereen zelf (indeling.js).
 * Bovenaan een regel om snel iets toe te voegen (snel.js). Alles komt uit de gewone onderdelen; er is geen eigen opslag.
 */
export function createVandaag({ api, esc, taken, agenda, post, metTerugknop, postvakken, openers, indeling, openstaand, herinneringen, ochtend, papieren, omgevingen, gedrag, bouwstenen, opbouw }) {
  const $ = (s, el = document) => el.querySelector(s), tab = $("#tab-vandaag"), form = $("#snelForm"), veld = form.elements.zin, uitleg = $("#snelUitleg");
  const st = { agenda: { items: [] }, taken: { items: [], totaal: 0 }, mail: { items: [] }, thuis: { items: [] }, notities: { items: [] }, fotos: { items: [] }, week: [], post: [], kleur: new Map(), geladen: false };
  const lijst = { agenda: $("#dagAgenda"), taken: $("#dagTaken"), mail: $("#dagMail"), thuis: $("#dagThuis"), notities: $("#dagNotities"), fotos: $("#dagFotos") };
  const beeld = naastElkaar({ id: "dag", knop: $("#dagWeergave"), vak: tab, meer: { href: "#instellingen/indeling", tekst: "Indeling" }, klaar: () => teken() });
  metsel(tab.children); const vakken = new Map([...tab.querySelectorAll("[data-blok]")].map((el) => [el.dataset.blok, el]));
  const ochtendBlok = tab.querySelector('[data-blok="ochtend"]'); ochtendBlok.onclick = (e) => ochtend().tik(e);
  let beurt = 0, andere = null; // andere = zelf gekozen: "taak" of "afspraak"

  // ───────── De drie lijstjes ─────────
  async function refresh() {
    if (tab.hidden || $("#app").hidden) return;
    const mijn = ++beurt, nu = new Date(), begin = new Date(nu.getFullYear(), nu.getMonth(), nu.getDate()), overmorgen = new Date(begin); overmorgen.setDate(begin.getDate() + 2); const week = new Date(begin); week.setDate(begin.getDate() + 7);
    const als = (blok, haal, leeg = { items: [] }) => (indeling().blokken().includes(blok) ? haal() : leeg);
    const overzicht = Promise.resolve(als("ochtend", () => ochtend().haal(), null)).catch(() => {});
    const [ev, ag, ta, ma, no, fo, th, he] = await Promise.allSettled([als("agenda", () => api(`/api/events?from=${begin.getTime()}&to=${week.getTime()}`), []), als("agenda", () => api("/api/calendars"), []), als("taken", () => api(`/api/taken?tot=${dagVan(nu)}&aantal=20`)), als("mail", () => api(`/api/mail/messages?folder=inbox&limit=50${postvakken.meer() ? "&postvak=alle" : ""}`), []),
      als("notities", () => api("/api/notities?aantal=6")), als("fotos", () => api("/api/photos?limit=6"), []), als("thuis", () => api("/api/gezin/vandaag")), als("herinnering", () => herinneringen().haal()), als("papieren", () => papieren().haal())]);
    const veegt = () => lijst.taken.querySelector(".veegt") || lijst.mail.querySelector(".veegt"); // niet onder je vinger vandaan
    // Stond Vandaag er al, dan komt het overzicht erboven liefst in dezelfde keer mee: anders verspringt alles eronder net als je iets wilt aanraken. Lang wachten we er niet op.
    let mee = false; const er = overzicht.then(() => { mee = true; }); if (st.geladen) await Promise.race([er, new Promise((r) => setTimeout(r, 300))]);
    if (!mee) void er.then(() => { if (mijn === beurt && !veegt()) teken(); });
    if (mijn !== beurt || veegt()) return;
    const deel = (r, maak) => (r.status === "fulfilled" ? maak(r.value) : { items: [], fout: r.reason.message });
    if (ag.status === "fulfilled") { st.kleur = new Map(ag.value.map((c) => [c.id, c.color])); st.agendas = ag.value; }
    st.week = ev.status === "fulfilled" ? opVolgorde(ev.value) : [];
    st.agenda = deel(ev, () => ({ items: st.week.filter((e) => dagGrens(e)[1] > Date.now() && dagGrens(e)[0] < overmorgen) }));
    st.taken = deel(ta, (r) => r);
    st.post = ma.status === "fulfilled" ? ma.value : []; st.mail = deel(ma, (rijen) => ({ items: rijen.filter((m) => !m.is_read) }));
    st.notities = deel(no, (r) => r); st.fotos = deel(fo, (rijen) => ({ items: rijen }));
    st.thuis = th.status === "fulfilled" && th.value.gezin ? { items: thuisRegels(th.value), dag: th.value.dag } : { items: [] };
    st.herinnering = he.status === "fulfilled" ? he.value : null;
    st.geladen = true; teken();
  }

  /** Alleen agenda's die je op dit toestel ziet. */
  const opVolgorde = (rijen) => rijen.filter((e) => !agenda.verborgen(e.calendar_id)).sort((a, b) => dagGrens(a)[0] - dagGrens(b)[0]);
  /** Wat er vandaag thuis is: eerst wat op een ouder wacht, dan het eten en de klusjes. */
  const thuisRegels = (g) => [...(g.vragen ? [{ naar: "leden", icoon: "vraag", tekst: g.vragen === 1 ? "Een vraag van je kind" : `${g.vragen} vragen van je kinderen` }] : []), ...(g.wacht ? [{ naar: "klusjes", icoon: "vink", tekst: g.wacht === 1 ? "Eén klusje goedkeuren" : `${g.wacht} klusjes goedkeuren` }] : []),
    ...(g.eten ? [{ naar: "eten", icoon: "huis", tekst: g.eten, sub: "Op het menu" }] : []), ...g.klusjes.map((k) => ({ klus: k.id, tekst: k.naam }))];

  /** Hoeveel regels elk lijstje krijgt: samen één scherm, eerlijk verdeeld. */
  function verdeel(metDag) {
    const blokken = blokkenNu(), namen = LIJSTJES.filter((n) => blokken.includes(n) && !(metDag && n === "agenda") && (n !== "thuis" || st.thuis.items.length)), tellen = namen.map((n) => st[n].items.length);
    const geef = (aantal) => Object.fromEntries(LIJSTJES.map((n) => [n, aantal[namen.indexOf(n)] ?? 0]));
    if (!phoneScreen() || bouw) return geef(tellen.map((n) => Math.min(n, beeld.staat() ? 8 : 6)));
    const uit = tellen.map(() => 0), zoom = Number(getComputedStyle(document.body).zoom) || 1;
    let over = Math.max(namen.length, Math.floor((schermHoogte() / zoom - 266 - 42 * namen.length - ($("#dagInrichten").hidden ? 0 : $("#dagInrichten").offsetHeight / zoom + 8) - (blokken.includes("fotos") ? 130 : 0) - (st.herinnering?.items.length ? 76 : 0) - (blokken.includes("papieren") ? papieren().hoogte() : 0) - (ochtendBlok.hidden ? 0 : ochtendBlok.offsetHeight / zoom + 12) - bouwstenen().hoogte() / zoom) / 58));
    for (const n of tellen) if (!n) over--; // "Geen …" neemt ook een regel
    for (let gaf = true; gaf && over > 0;) { gaf = false; for (let i = 0; i < namen.length && over > 0; i++) if (uit[i] < tellen[i]) { uit[i]++; over--; gaf = true; } }
    return geef(uit.map((n, i) => Math.max(n, Math.min(1, tellen[i]))));
  }

  /** De blokken in je eigen volgorde. Alleen als er iets anders is: verplaatsen haalt je anders uit het veld waar je typt. */
  let staat = "", bouw = null;
  /** Je eigen blokken, zonder wat al in een stuk van de opbouw zit. */
  const blokkenNu = () => indeling().blokken().filter((naam) => !bouw?.dekt.has(naam));
  function schik() {
    bouw = opbouw().dag(); const blokken = blokkenNu(); if (staat === (staat = `${bouw?.sleutel ?? ""} ${blokken}`)) return;
    for (const [naam, el] of vakken) if (!el.closest("dialog")) el.hidden = !blokken.includes(naam);
    for (const naam of blokken) (bouw?.rest ?? tab).append(vakken.get(naam));
  }

  function teken() {
    schik(); const erop = (blok) => blokkenNu().includes(blok);
    $("#dagTitel").textContent = new Date().toLocaleDateString("nl-NL", { weekday: "long", day: "numeric", month: "long" });
    if (!st.geladen) return;
    vakken.get("thuis").hidden = !st.thuis.items.length || !erop("thuis"); // niets thuis te doen: geen leeg blok
    vakken.get("herinnering").hidden = !erop("herinnering") || !herinneringen().regel($("#dagHerinnering"), st.herinnering);
    ochtendBlok.style.removeProperty("--regels"); ochtendBlok.hidden = !erop("ochtend") || !ochtend().teken();
    vakken.get("papieren").hidden = !erop("papieren") || !papieren().regels($("#dagPapieren"));
    // Een stijl kan je dag en je cijfers als tekening bovenaan zetten (bouwstenen.js); dan is de lijst met afspraken niet ook nog nodig.
    const mag = (blok) => indeling().blokken().includes(blok), begin = new Date().setHours(0, 0, 0, 0), metDag = !bouw && mag("agenda") && bouwstenen().dag({ items: st.agenda.items, fout: st.agenda.fout, heel: st.week.filter((e) => dagGrens(e)[0] < new Date().setHours(24, 0, 0, 0) && dagGrens(e)[1] > begin), grens: dagGrens });
    if (bouw || !mag("agenda")) $("#dagHeld").hidden = true; if (bouw) $("#dagCijfers").hidden = true;
    vakken.get("agenda").hidden = metDag || !erop("agenda");
    if (!bouw) bouwstenen().vandaag({ post: mag("mail") && st.post, taken: mag("taken") && st.taken, week: mag("agenda") && st.week, grens: dagGrens });
    // Bouwt een stijl dit scherm zelf op (opbouw.js), dan tekenen zijn stukken je dag; hieronder alleen nog wat daar niet in zit.
    if (bouw) opbouw().teken({ week: st.week, post: st.post, taken: st.taken, thuis: st.thuis, fout: st.agenda.fout, kleuren: st.kleur, geladen: st.geladen, grens: dagGrens, mag });
    const { agenda: na, taken: nt, mail: nm, thuis: nh, notities: nn } = verdeel(metDag), morgen = new Date(); morgen.setHours(24, 0, 0, 0);
    const leeg = (d, tekst) => `<li class="dag-leeg">${esc(d.fout ?? tekst)}</li>`;
    const meer = (naam, over) => { const a = $(`[data-meer="${naam}"]`); a.textContent = over > 0 ? `Nog ${over}` : "Alles"; };
    const vandaag = st.agenda.items.filter((e) => dagGrens(e)[0] < morgen).length;
    lijst.agenda.innerHTML = (vandaag || !st.agenda.items.length ? "" : leeg({}, "Vandaag niets meer.")) + st.agenda.items.slice(0, na).map((e, i) => {
      const [van, tot] = dagGrens(e), wanneer = e.all_day ? "Hele dag" : van <= Date.now() ? `Nu, tot ${tijd(tot)}` : `${tijd(van)} tot ${tijd(tot)}`;
      return `<li><button type="button" class="file-row" data-afspraak="${i}"><i class="dag-kleur" style="background:${esc(st.kleur.get(e.calendar_id) ?? "var(--accent)")}"></i><span class="grow"><b>${omgevingen().stip("agenda", e.calendar_id)}${esc(e.title)}</b><small>${van >= morgen ? "Morgen, " : ""}${van >= morgen ? wanneer.toLowerCase() : wanneer}${e.location ? ` · ${esc(e.location)}` : ""}</small></span></button></li>`;
    }).join("") || leeg(st.agenda, "Geen afspraken, vandaag en morgen.");
    lijst.taken.innerHTML = st.taken.items.slice(0, nt).map((t, i) => taakRegel(t, i, esc, "", omgevingen().stip("takenlijst", t.lijst))).join("") || leeg(st.taken, "Niets te doen voor vandaag.");
    lijst.mail.innerHTML = st.mail.items.slice(0, nm).map((m, i) => `<li><button type="button" class="file-row" data-mail="${i}">${post.rondje(m)}<span class="grow"><b>${omgevingen().stip("postvak", m.postvak)}${esc(m.from_name || m.from_addr)}</b><small>${esc(m.subject || "(geen onderwerp)")}</small></span></button></li>`).join("") || leeg(st.mail, "Geen nieuwe mail.");
    lijst.thuis.innerHTML = st.thuis.items.slice(0, nh).map((x, i) => (x.klus ? `<li><button type="button" class="vinkje" role="checkbox" aria-checked="false" aria-label="${esc(x.tekst)}" data-klus="${i}">${icoon("vink")}</button><button type="button" class="file-row" data-naar="klusjes"><span class="grow"><b>${esc(x.tekst)}</b><small>Klusje voor vandaag</small></span></button></li>` : `<li><button type="button" class="file-row" data-naar="${x.naar}"><span class="tegel">${icoon(x.icoon)}</span><span class="grow"><b>${esc(x.tekst)}</b>${x.sub ? `<small>${x.sub}</small>` : ""}</span></button></li>`)).join("");
    lijst.notities.innerHTML = st.notities.items.slice(0, nn).map((n, i) => `<li><button type="button" class="file-row" data-notitie="${i}"><span class="grow"><b>${esc(n.titel || n.begin || "Notitie")}</b>${n.titel && n.begin ? `<small>${esc(n.begin)}</small>` : ""}</span></button></li>`).join("") || leeg(st.notities, "Nog geen notities.");
    lijst.fotos.innerHTML = st.fotos.items.slice(0, phoneScreen() ? 4 : 6).map((p, i) => `<li><button type="button" data-foto="${i}" aria-label="Foto openen"><img src="/api/photos/${Number(p.id)}/thumb" alt="" loading="lazy"></button></li>`).join("") || leeg(st.fotos, "Nog geen foto's.");
    meer("agenda", vandaag - na); meer("taken", (st.taken.totaal ?? 0) - nt); meer("mail", st.mail.items.length - nm); meer("thuis", st.thuis.items.length - nh);
    if (phoneScreen() && !bouw) for (let n = 5; n > 1 && !ochtendBlok.hidden && tab.scrollHeight > tab.clientHeight + 1; n--) ochtendBlok.style.setProperty("--regels", n); // past het nog niet, dan minder regels van het overzicht
  }

  $("#dagHeld").onclick = lijst.agenda.onclick = async (e) => {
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
    const b = e.target.closest("[data-klus]"); if (!b) return; const k = st.thuis.items[b.dataset.klus]; b.disabled = true; b.setAttribute("aria-checked", "true"); await klus(k);
  };
  async function klus(k) {
    const zet = (klaar) => api(`/api/gezin/klusjes/${k.klus}/klaar`, { method: "POST", body: { dag: st.thuis.dag, klaar } });
    try { await zet(true); melding(`Klaar: ${k.tekst}.`, async () => { await zet(false); await refresh(); }); } catch (err) { melding(err.message); } await refresh();
  }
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
  /** Staat dit in het venster van de knop Nieuw (opbouw.js), dan gaat dat eerst dicht. */
  const sluitVenster = () => form.closest("dialog")?.close();
  const leegmaken = () => { form.reset(); toonPlan(); };
  veld.oninput = toonPlan;
  uitleg.onclick = async (e) => {
    const p = plan();
    if (e.target.closest("[data-wissel]")) { andere = p.soort === "taak" ? "afspraak" : "taak"; toonPlan(); veld.focus(); }
    if (e.target.closest("[data-aanpassen]")) { sluitVenster(); aanpassen(p, leegmaken); }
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
      leegmaken(); sluitVenster();
    } catch (err) { melding(err.message); } finally { bezig = false; }
  };

  setInterval(refresh, 60_000);
  document.addEventListener("visibilitychange", () => { if (!document.hidden) refresh(); });
  addEventListener("resize", () => { if (!tab.hidden) teken(); });
  return { refresh, ververs: refresh, klus, opVolgorde, grens: dagGrens, teken, voegToe, aanpassen, show() { teken(); void openstaand().bij().then(teken); return refresh(); } };
}

/** Hoe dit onderdeel in de app komt: zie index.js. */
export const onderdeel = { maak: (c, delen) => createVandaag({ ...c, omgevingen: () => delen.omgevingen, gedrag: () => delen.agendagedrag, indeling: () => delen.indeling, openstaand: () => delen.doen, herinneringen: () => delen.herinneringen, ochtend: () => delen.ochtend, papieren: () => delen.papieren, bouwstenen: () => delen.bouwstenen, opbouw: () => delen.opbouw, taken: delen.taken, postvakken: delen.postvakken, agenda: { ...c.agenda, verborgen: delen.gezin.hidden, erin: async () => { const id = await delen.omgevingen.thuis("agenda"); return id ? { calendar_id: id } : {}; } } }) };
