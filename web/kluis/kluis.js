/**
 * De kluis: bestanden en notities die alleen op je eigen apparaten opengaan. Een eigen pagina, los van de rest van je cloud:
 * mail en andere inhoud van buiten komen hier nooit in de buurt van de sleutel. Het versleutelen staat in geheim.js.
 * De open kluis bestaat alleen in het geheugen van deze pagina; na een poos niets doen gaat hij vanzelf op slot.
 */
import "/shared/weergave.js";
import { icoon } from "/shared/iconen.js";
import { volgKnoppen } from "/shared/knopiconen.js";
import { vergrootFoto } from "/shared/vergroten.js";
import { bytes, datumTijd } from "/shared/weergave.js";
import { api as netApi, bewaar, inApp, kopieer, oudeApp, vinger, weg, wekkers } from "./brug.js";
import * as delen from "./delen.js";
import { aantalDelen, alleenFysiek, bestandSleutel, DEEL, fysiekErbij, fysiekWeg, hoofdsleutel, inhoud, maakKluis, maakWachtwoord, metFysiek, nieuwWachtwoord, nieuweCode, openKluis, teZwak } from "./geheim.js";
import { alles, api, stand as voorraad, vanCloud, verstuur, vulAan } from "./voorraad.js";
import { voegSamen } from "./samenvoegen.js";
import { maakRest } from "./rest.js";
import { bezwaar, doelen, inhoudVan, isMap, mapVan, pad, zetOpSlot } from "./mappen.js";
import { watGaat, zetTerug } from "./terug.js";
import { kanFysiek, nieuweSleutel, vraagSleutel } from "./fysiek.js";
import { schermHoogte } from "/shared/schermhoogte.js";

volgKnoppen();
const SLOT_NA = 5 * 60_000, WEG_NA = 60_000, MAX_BESTAND = 250e6, MAX_TEKST = 20_000;
const main = document.querySelector("#kluis"), $ = (s, el = main) => el.querySelector(s);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const knop = (id, icon, label, cls = "kaal") => `<button type="button" id="${id}" class="${cls} icoonknop" aria-label="${label}">${icoon(icon)}</button>`;

/** slot = wat de server van de kluis weet; kluis = de open kluis (null = op slot); items = alles wat erin zit, geopend. */
let slot = null, kluis = null, items = new Map(), bewaarDagen = 30;
let zoek = "", blad = 0, laatst = Date.now(), wegSinds = 0, uploadt = null, bericht = "", kiest = false, hier = null; // hier = de map waar je in staat

// ───────── Op slot ─────────

const dialoog = document.createElement("dialog"), kijker = document.createElement("dialog"); kijker.className = "kijker"; document.body.append(dialoog, kijker);
const nogSturen = [];
let opruimen = null; // wat er van het bekeken bestand nog in het geheugen staat
kijker.onclose = () => { opruimen?.(); opruimen = null; kijker.innerHTML = ""; };

let sluitend = false;
async function opSlot() {
  if (!kluis || sluitend) return;
  sluitend = true;
  try { await sluit(); } finally { sluitend = false; }
}
async function sluit() {
  const open = kluis, n = notitie;
  // Op slot gaan mag niet op een trage verbinding wachten.
  try { if (n) await Promise.race([n.bewaar(), new Promise((_, nee) => setTimeout(() => nee(new Error("duurt te lang")), 3000))]); }
  catch { // Geen verbinding: de tekst versleuteld vasthouden en bij het openen alsnog als eigen notitie bewaren.
    const id = crypto.randomUUID(); nogSturen.push([id, { kop: await open.kop(id, 1, n.concept()), versie: 1, delen: 0 }]);
  }
  for (const d of gemaakt.values()) d.dicht?.(); gemaakt.clear(); deelNu = null;
  kluis = null; items = new Map(); zoek = ""; bericht = ""; notitie = null; hier = null; if (uploadt) uploadt.stop = true;
  if (dialoog.open) dialoog.close(); if (kijker.open) kijker.close();
  dialoog.innerHTML = ""; slotScherm(false);
}
for (const e of ["pointerdown", "keydown", "input", "scroll"]) addEventListener(e, () => { laatst = Date.now(); }, { capture: true, passive: true });
const teLang = () => kluis && !uploadt && !kiest && (Date.now() - laatst > SLOT_NA || (inApp && wegSinds && Date.now() - wegSinds > WEG_NA));
setInterval(() => { if (teLang()) opSlot(); }, 5000);
document.addEventListener("visibilitychange", () => {
  if (document.hidden) { wegSinds = Date.now(); notitie?.bewaar().catch(() => {}); return; }
  if (teLang()) opSlot();
  wegSinds = 0; kiest = false;
});
// Niets van een open kluis in de geschiedenis van de browser laten staan.
addEventListener("pageshow", (e) => { if (e.persisted) location.reload(); });

// ───────── Opzetten en openen ─────────

const kaart = (icon, titel, html) => { main.innerHTML = `<div class="kaart"><span class="tegel">${icoon(icon)}</span><h1>${titel}</h1>${html}</div>`; };
const terugKnop = `<button type="button" class="link" data-weg>Terug naar je cloud</button>`;
main.addEventListener("click", (e) => { if (e.target.closest("[data-weg]")) weg(); });
/** Een formulier dat bezig kan zijn en een fout onder het veld zet. */
function formulier(f, doe) {
  f.onsubmit = async (e) => {
    e.preventDefault(); const b = f.querySelector("button:not([type])"), fout = f.querySelector(".fout"); fout.textContent = ""; b.disabled = true;
    try { await doe(f.elements); } catch (err) { fout.textContent = err.message; if (err.status === 401) begin(); } finally { b.disabled = false; }
  };
}

async function begin() {
  if (oudeApp) return kaart("slot", "Werk eerst de app bij", `<p class="muted">De kluis zit in de nieuwste versie van de app. Bij Meer, Instellingen, Telefoon vind je Meldingen en updates; daar kun je meteen bijwerken.</p>${terugKnop}`);
  try { slot = await api("GET", "/api/kluis"); }
  catch (err) {
    if (err.status === 401) return kaart("slot", "Log eerst in", `<p class="muted">Je kluis hoort bij je account in je cloud.</p>${terugKnop}`);
    kaart("offline", "Je kluis is nu niet bereikbaar", `<p class="muted">${esc(err.message)}</p><button type="button" class="primary" id="opnieuw">Opnieuw proberen</button>${terugKnop}`);
    $("#opnieuw").onclick = begin; return;
  }
  if (slot.bestaat) slotScherm(true); else welkom();
}

function welkom() {
  kaart("slot", "Kluis voor gevoelige dingen", `<p>Wat je hierin zet, wordt op dit apparaat versleuteld. Je server kan het niet lezen, en de zoekbalk en assistent van je cloud dus ook niet.</p>
    <form><label>Wachtwoord van je kluis<input name="w" class="geheim" required maxlength="200" autocomplete="off" autocapitalize="none" spellcheck="false" value="${maakWachtwoord()}"></label>
    <p class="muted">Dit sterke wachtwoord is voor je gemaakt. Je mag ook zelf iets kiezen, van minstens 14 tekens.</p><p class="fout" role="alert"></p><button class="primary">Verder</button></form>${terugKnop}`);
  formulier($("form"), async ({ w }) => {
    const zwak = teZwak(w.value); if (zwak) throw new Error(zwak);
    const wachtwoord = w.value.trim(), nieuw = await maakKluis(wachtwoord);
    bewaarCode(nieuw.code, wachtwoord, async () => { await api("POST", "/api/kluis", nieuw.verzoek); slot = await api("GET", "/api/kluis"); await ga(nieuw.hoofd); vraagVinger(nieuw.hoofd); });
  });
}

/** De herstelcode is er maar één keer. Pas als je hem echt hebt bewaard (de laatste vier tekens), gaat het verder. */
function bewaarCode(code, wachtwoord, klaar) {
  const blad = `Eigen Cloud, je kluis\n\n${wachtwoord ? `Wachtwoord:   ${wachtwoord}\n` : ""}Herstelcode:  ${code}\n\nMet één van deze twee gaat je kluis open. Ben je ze allebei kwijt, dan kan niemand de inhoud terughalen.\nBewaar dit blad buiten je cloud, bijvoorbeeld op papier of in een wachtwoordbeheerder.\n`;
  kaart("sleutel", "Bewaar dit buiten je cloud", `${wachtwoord ? `<label>Wachtwoord<span class="geheim">${esc(wachtwoord)}</span></label>` : ""}<label>Herstelcode<span class="geheim" id="code">${code}</span></label>
    <p>Ben je beide kwijt, dan is de inhoud van je kluis voorgoed weg. Ook wij kunnen er dan niet bij.</p>
    <div class="rij"><button type="button" class="grow" id="kopie">${icoon("tekst")}Kopiëren</button><button type="button" class="grow" id="blad">${icoon("download")}Bewaren</button></div>
    <form><label>Typ de laatste 4 tekens van de herstelcode<input name="c" required maxlength="8" autocomplete="off" autocapitalize="characters" spellcheck="false"></label><p class="fout" role="alert"></p><button class="primary">Ik heb het bewaard</button></form>`);
  $("#kopie").onclick = async () => { try { await kopieer(blad); $("#kopie").textContent = "Gekopieerd"; } catch { $(".fout").textContent = "Kopiëren lukte niet. Schrijf het over."; } };
  $("#blad").onclick = async () => { kiest = true; try { await bewaar("kluis-herstelblad.txt", new Blob([blad], { type: "text/plain" })); } catch (err) { $(".fout").textContent = err.message; } finally { kiest = false; } };
  formulier($("form"), async ({ c }) => { if (c.value.trim().toUpperCase().replace(/O/g, "0") !== code.slice(-4)) throw new Error("Dat zijn niet de laatste 4 tekens van de herstelcode"); await klaar(); });
}

function slotScherm(meteen) {
  const v = vinger.stand(slot.id), { fysiek = [], alleen } = slot.sleutels, f1 = fysiek.length && kanFysiek(), eerst = (ja) => (ja ? "primary" : "");
  kaart("slot", "Je kluis is op slot", `${v.aan ? `<button type="button" class="primary" id="vinger">Openen met vingerafdruk</button>` : ""}
    ${f1 ? `<button type="button" class="${eerst(!v.aan)}" id="fysiek">${icoon("sleutel")}Openen met je sleutel</button>` : ""}
    ${alleen ? `${f1 || v.aan ? "" : `<p>${inApp ? "Deze kluis gaat open met je fysieke sleutel. Dat kan alleen in een browser op je computer of telefoon. Hier kan het met je herstelcode; zet daarna je vingerafdruk aan." : "Deze kluis gaat open met je fysieke sleutel, en deze browser kan dat niet."}</p>`}<p class="fout" role="alert"></p>`
    : `<form><label>Wachtwoord van je kluis<input name="w" type="password" required maxlength="200" autocomplete="off"></label><p class="fout" role="alert"></p><button class="${eerst(!v.aan && !f1)}">Openen</button></form>`}
    <button type="button" class="link" id="kwijt">${alleen ? "Openen met je herstelcode" : "Wachtwoord vergeten"}</button>${terugKnop}`);
  const f = $("form");
  if (f) formulier(f, async ({ w }) => { await ververs(); const hoofd = await hoofdsleutel(slot, { wachtwoord: w.value }); await ga(hoofd); if (!v.aan) vraagVinger(hoofd); });
  $("#kwijt").onclick = kwijt;
  if (f1) $("#fysiek").onclick = async (e) => {
    const b = e.currentTarget; $(".fout").textContent = ""; b.disabled = true;
    try { await ververs(); await ga(await metSleutel()); } catch (err) { if (b.isConnected) { $(".fout").textContent = err.message; b.disabled = false; } }
  };
  if (v.aan) {
    const met = async () => { $(".fout").textContent = ""; try { await ga(await vinger.open()); } catch (err) { if ($("#vinger")) $(".fout").textContent = err.message; if (!vinger.stand(slot.id).aan) $("#vinger")?.remove(); } };
    $("#vinger").onclick = met; if (meteen) met();
  } else if (!inApp && f && !f1) f.elements.w.focus();
}
/** De hoofdsleutel, geopend met een van de fysieke sleutels van deze kluis. */
async function metSleutel() { const { nummer, uitkomst } = await vraagSleutel(slot.id, slot.sleutels.fysiek.map((f) => f.id)); return metFysiek(slot, nummer, uitkomst); }
/** Het slot kan op een ander apparaat vervangen zijn. */
async function ververs() { const nu = await api("GET", "/api/kluis"); if (!nu.bestaat) { slot = nu; welkom(); throw new Error("Deze kluis bestaat niet meer"); } slot = nu; }

function kwijt() {
  kaart("sleutel", "Openen met je herstelcode", `<form><label>Herstelcode<input name="c" class="geheim" required maxlength="60" autocomplete="off" autocapitalize="characters" spellcheck="false"></label>
    <label>Nieuw wachtwoord<input name="w" class="geheim" required maxlength="200" autocomplete="off" autocapitalize="none" spellcheck="false" value="${maakWachtwoord()}"></label>
    <p class="muted">Bewaar het nieuwe wachtwoord voordat je verdergaat.</p><p class="fout" role="alert"></p><button class="primary">Openen</button></form>
    <button type="button" class="link" id="terug">Terug</button><button type="button" class="link danger" id="weg">Ook de herstelcode kwijt</button>`);
  $("#terug").onclick = () => slotScherm(false); $("#weg").onclick = wissen;
  formulier($("form"), async ({ c, w }) => {
    const zwak = teZwak(w.value); if (zwak) throw new Error(zwak);
    await ververs(); const hoofd = await hoofdsleutel(slot, { code: c.value });
    await api("PUT", "/api/kluis/sleutels", await nieuwWachtwoord(slot, hoofd, w.value.trim())); await ververs(); await ga(hoofd); vraagVinger(hoofd);
  });
}

function wissen() {
  kaart("prullenbak", "Kluis verwijderen", `<p>Alles in je kluis gaat definitief weg. Daarna kun je een nieuwe, lege kluis maken.</p>
    <form><label>Wachtwoord van je cloud<input name="w" type="password" required maxlength="1000" autocomplete="off"></label><label>Tweede inlogcode, als je die gebruikt<input name="c" maxlength="100" autocomplete="off"></label>
    <p class="fout" role="alert"></p><button class="primary">Alles verwijderen</button></form><button type="button" class="link" id="terug">Terug</button>`);
  $("#terug").onclick = () => (kluis ? instellingen() : slotScherm(false));
  formulier($("form"), async ({ w, c }) => {
    await api("POST", "/api/kluis/verwijderen", { wachtwoord: w.value, ...(c.value.trim() ? { code: c.value.trim() } : {}) });
    vinger.uit(); nogSturen.length = 0; kluis = null; items = new Map(); slot = { bestaat: false }; history.replaceState(null, "", location.pathname); welkom();
  });
}

/** De kluis openen: alle koppen ophalen en lezen. */
async function ga(hoofd) {
  const open = await openKluis(slot.id, hoofd);
  main.innerHTML = `<p class="muted">Openen…</p>`;
  let alles;
  try { alles = await laad(open); } catch (err) { slotScherm(false); $(".fout").textContent = err.message; return; }
  items = alles; kluis = open; laatst = Date.now(); toon(); for (const d of DELEN) if (deelAan(d)) d.open?.(k);
  vulAan([...items.values()], () => kluis === open && !uploadt).catch(() => {});
}
async function laad(open = kluis) {
  const nieuw = new Map();
  while (nogSturen.length) { await api("PUT", `/api/kluis/items/${nogSturen[0][0]}`, nogSturen[0][1]); nogSturen.shift(); history.replaceState(null, "", location.pathname); bericht = "Wat nog niet was opgeslagen toen de kluis op slot ging, staat nu als aparte notitie in je kluis."; }
  const r = await alles((v) => losOp(open, v)); bewaarDagen = r.bewaarDagen;
  for (const i of r.items) nieuw.set(i.id, await lees(open, i));
  return nieuw;
}
/** Een kop die niet klopt (beschadigd, of door een ander gemaakt) tonen we als zodanig; de rest blijft gewoon werken. */
async function lees(open, i) {
  try { return { ...await open.lees(i.id, i.versie, i.kop), id: i.id, versie: i.versie, delen: i.delen, weg: i.weg }; }
  catch { return { id: i.id, versie: i.versie, delen: i.delen, weg: i.weg, soort: "kapot", naam: "Niet te openen", gewijzigd: 0 }; }
}

/**
 * Zonder internet gewijzigd, en intussen ook ergens anders. Van een notitie blijven beide versies staan. Van gegevens in velden
 * (stamgegevens) blijft per veld wat hier is gewijzigd, en de rest zoals het op de andere plek staat.
 */
async function losOp(open, { id, was, nu }) {
  if (!nu || nu.weg) return;
  const mijn = await open.lees(id, nu.versie, nu.kop), daar = (await vanCloud()).items.find((i) => i.id === id);
  const zet = async (nr, versie, inhoud, delen = 0) => netApi("PUT", `/api/kluis/items/${nr}`, { kop: await open.kop(nr, versie, inhoud), versie, delen });
  if (!daar) { if (!nu.delen) await zet(id, 1, mijn); return; }
  if (daar.weg) await netApi("POST", `/api/kluis/items/${id}/terugzetten`);
  const ander = await open.lees(id, daar.versie, daar.kop), zelfde = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  if (zelfde(mijn, ander)) return;
  if (mijn.soort === "notitie") { if (mijn.tekst !== ander.tekst || mijn.naam !== ander.naam) await zet(crypto.randomUUID(), 1, { ...mijn, naam: `${mijn.naam || "Notitie"} (kopie)` }); return; }
  const oud = was ? await open.lees(id, was.versie, was.kop) : {};
  await zet(id, daar.versie + 1, voegSamen(oud, mijn, ander), daar.delen);
}

/** Zijn er wijzigingen die nog weg moeten, of was er geen verbinding: opnieuw proberen en het scherm bijwerken. */
let bijwerkend = false;
async function bijwerken() {
  if (!kluis || bijwerkend || uploadt || !(voorraad.aantal || voorraad.los)) return;
  bijwerkend = true; const mijn = kluis;
  try {
    if (!await verstuur((v) => losOp(mijn, v))) return;
    const nieuw = await laad(mijn); if (kluis !== mijn) return;
    items = nieuw; if (opLijst() && !dialoog.open && !kijker.open && document.activeElement?.id !== "zoek") toon();
  } catch { /* straks weer */ } finally { bijwerkend = false; }
}
if (inApp) { addEventListener("online", bijwerken); setInterval(bijwerken, 20_000); }

function vraagVinger(hoofd) {
  const v = vinger.stand(slot.id); if (!kluis || !v.kan || v.aan) return;
  venster(`<h2>Voortaan met je vingerafdruk?</h2><p class="muted">Dan hoef je op deze telefoon het wachtwoord niet meer te typen.</p><p class="fout" role="alert"></p><div class="rij"><button type="button" class="grow" data-dicht>Niet nu</button><button type="button" class="primary grow" id="ja">Aanzetten</button></div>`);
  $("#ja", dialoog).onclick = async () => { try { await vinger.aan(slot.id, hoofd); dialoog.close(); } catch (err) { $(".fout", dialoog).textContent = err.message; } };
}

// ───────── Delen: schermen met een eigen soort gegevens (delen.js) ─────────

/** De eigenaar van de cloud kan een deel uitzetten; het wordt dan niet getoond, de gegevens blijven staan. */
const deelAan = (d) => !d.onderdeel || !slot?.onderdelen || slot.onderdelen.includes(d.onderdeel);
const DELEN = Object.values(delen), eigenSoort = new Set(DELEN.flatMap((d) => d.soorten ?? []));
/** Hoort dit bij een deel (of bij een item daarvan, zoals een foto), dan staat het niet in de gewone lijst. */
const vanDeel = (i) => eigenSoort.has(i.soort) || !!i.bij || rest.is(i);
let deelNu = null; const gemaakt = new Map();
/** Wat een deel van de kluis kan gebruiken. Alles werkt ook zonder internet en wordt versleuteld voor het de pagina verlaat. */
const k = {
  main, $, esc, knop, icoon, venster, dag: (ms) => dag(ms), formulier, inApp,
  sluitVenster: () => { if (dialoog.open) dialoog.close(); }, dialoog,
  naar: (h) => naar(h), items: () => [...items.values()].filter((i) => !i.weg), item: (id) => { const i = items.get(id); return i && !i.weg ? i : null; }, inPrullenbak: () => new Set([...items.values()].filter((i) => i.weg).map((i) => i.id)), titel: (i) => titel(i),
  /** Nieuw (oud = null) of gewijzigd. `inhoud` heeft altijd soort, naam en gewijzigd. */
  async schrijf(oud, inhoud, id) {
    const mijn = kluis; let i; inhoud = { ...inhoud, gewijzigd: Date.now() };
    try { i = await schrijf(oud, inhoud, id); }
    catch (err) { // intussen op een ander apparaat gewijzigd: per veld samenvoegen
      if (!oud || err.status !== 409) throw err;
      const nieuw = await laad(mijn); if (kluis !== mijn) throw err; items = nieuw;
      const nu = nieuw.get(oud.id); if (!nu || nu.weg || nu.soort !== oud.soort) throw err; i = await schrijf(nu, voegSamen(kopVan(oud), inhoud, kopVan(nu)));
    }
    if (kluis === mijn) items.set(i.id, i); return i;
  },
  async wis(i) { await api("DELETE", `/api/kluis/items/${i.id}`); items.set(i.id, { ...i, weg: Date.now() }); },
  haal: (i, voortgang) => haal(i, voortgang), bekijk: (i) => bekijk(i),
  /** Een blob als bestand in de kluis; `extra` komt mee in de kop, bijvoorbeeld { bij: <id> }. */
  bewaarBestand: (blob, naam, extra = {}, voortgang) => zetErin(blob, naam, extra, voortgang),
  async bewaarBuiten(naam, blob) { kiest = true; try { return await bewaar(naam, blob); } finally { kiest = false; } },
  /** Een bestand van dit apparaat; [] als je niets kiest. */
  kiesBestand: ({ soorten = "", meer = false, camera = false } = {}) => new Promise((klaar) => {
    const f = document.createElement("input"); f.type = "file"; f.accept = soorten; f.multiple = meer; f.hidden = true; f.id = "kies"; if (camera) f.capture = "environment";
    const uit = (x) => { kiest = false; laatst = Date.now(); f.remove(); klaar(x); }; f.onchange = () => uit([...f.files]); f.oncancel = () => uit([]); kiest = true; document.body.append(f); f.click();
  }),
  /** Seintjes van de telefoon op een paar tijdstippen; er gaat geen enkel gegeven mee. */
  wekkers: (tijden) => wekkers(tijden),
  kopieer: (tekst) => kopieer(tekst),
  /** Lang rekenwerk telt als bezig zijn: de kluis gaat dan niet op slot. */
  actief: () => { laatst = Date.now(); }, isOpen: () => !!kluis,
};
const rest = maakRest(k, () => items, (soort) => eigenSoort.has(soort));
function opendeel(h) {
  const [id, ...pad] = h.split("/"), d = DELEN.find((x) => x.id === id && deelAan(x)); if (!d) return false;
  if (!gemaakt.has(id)) gemaakt.set(id, d.maak(k));
  deelNu = gemaakt.get(id); Promise.resolve(deelNu.toon(pad)).catch((err) => { main.innerHTML = `<div class="kop">${knop("terug", "links", "Terug")}<h1>${d.naam}</h1></div><p class="fout"></p>`; $(".fout").textContent = err.message; $("#terug").onclick = () => naar(""); });
  return true;
}
const tegels = () => { const l = DELEN.filter(deelAan); return l.length ? `<nav class="delen" aria-label="Onderdelen van je kluis">${l.map((d) => `<a href="#${d.id}"><span class="tegel">${icoon(d.icoon)}</span>${d.naam}</a>`).join("")}</nav>` : ""; };

// ───────── Schrijven ─────────

/** Een kop maken of wijzigen. Geeft het nieuwe item; een 409 betekent dat het elders is gewijzigd. */
async function schrijf(oud, inhoud, id = oud?.id ?? crypto.randomUUID(), delen = oud?.delen ?? 0) {
  const versie = (oud?.versie ?? 0) + 1;
  await api("PUT", `/api/kluis/items/${id}`, { kop: await kluis.kop(id, versie, inhoud), versie, delen });
  return { ...inhoud, id, versie, delen, weg: null };
}
const kopVan = ({ id, versie, delen, weg, ...inhoud }) => inhoud;

/** Eén bestand versleutelen en wegzetten. Lukt het niet helemaal, dan blijft er niets half achter. */
async function zetErin(f, naam, extra = {}, voortgang, stop = () => false) {
  if (f.size > MAX_BESTAND) throw new Error("Groter dan 250 MB past niet in de kluis");
  const id = crypto.randomUUID(), delen = aantalDelen(f.size), mijn = kluis, sleutel = bestandSleutel(), doos = await inhoud(sleutel, id, delen);
  const item = await schrijf(null, { soort: "bestand", naam: naam.normalize("NFC").slice(0, 240) || "bestand", grootte: f.size, gewijzigd: Date.now(), ...extra, sleutel }, id, delen);
  try {
    for (let n = 0; n < delen; n++) {
      if (stop() || kluis !== mijn) throw new Error("Gestopt");
      const deel = new Uint8Array(await f.slice(n * DEEL, (n + 1) * DEEL).arrayBuffer());
      await api("PUT", `/api/kluis/items/${id}/delen/${n}`, await doos.dicht(n, deel)); laatst = Date.now();
      voortgang?.(Math.round(((n + 1) / delen) * 100));
    }
  } catch (err) { api("DELETE", `/api/kluis/items/${id}`).catch(() => {}); throw err; } // blijft anders na een dag vanzelf weg
  if (kluis === mijn) items.set(id, item);
  return item;
}

const zeg = (t) => { bericht = t; const b = $("#bezig"); if (b) { b.hidden = !t; b.textContent = t; } };
async function upload(files) {
  if (uploadt) return;
  const bezig = uploadt = { stop: false }, mijn = kluis, map = hier, fouten = []; let klaar = 0;
  for (const f of files) {
    try { zeg(`${f.name} versleutelen…`); await zetErin(f, f.name, map ? { in: map } : {}, (p) => zeg(`${f.name}: ${p}%`), () => bezig.stop); klaar++; }
    catch (err) { fouten.push(`${f.name}: ${err.message}`); }
  }
  uploadt = null; laatst = Date.now(); if (kluis !== mijn) return;
  zeg([klaar ? `${klaar} ${klaar === 1 ? "bestand staat" : "bestanden staan"} in je kluis. Het origineel staat er nog; verwijder dat zelf als je het nergens anders wilt.` : "", ...fouten.slice(0, 3)].filter(Boolean).join(" "));
  if (opLijst()) toon();
}

/** De inhoud ophalen en openen, deel voor deel. */
async function haal(i, voortgang) {
  const doos = await inhoud(i.sleutel, i.id, i.delen), uit = [];
  for (let n = 0; n < i.delen; n++) {
    const dicht = await api("GET", `/api/kluis/items/${i.id}/delen/${n}`);
    try { uit.push(new Blob([await doos.open(n, dicht)])); } catch { throw new Error("Dit bestand is beschadigd"); }
    voortgang?.(Math.round(((n + 1) / i.delen) * 100));
  }
  const alles = new Blob(uit, { type: soort(i.naam) ?? "application/octet-stream" });
  if (alles.size !== i.grootte) throw new Error("Dit bestand is niet compleet");
  return alles;
}

// ───────── Schermen ─────────

// Alleen soorten die geen eigen code kunnen uitvoeren (zelfde lijst als src/bestanden/store.ts); de rest kun je bewaren.
const SOORT = { jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png", gif: "image/gif", webp: "image/webp", avif: "image/avif", bmp: "image/bmp", mp4: "video/mp4", m4v: "video/mp4", webm: "video/webm", mov: "video/quicktime",
  mp3: "audio/mpeg", m4a: "audio/mp4", ogg: "audio/ogg", wav: "audio/wav", flac: "audio/flac", opus: "audio/ogg", pdf: "application/pdf", txt: "text/plain", md: "text/plain", csv: "text/plain", log: "text/plain", json: "text/plain" };
const soort = (naam) => { const e = /\.([a-z0-9]+)$/i.exec(naam)?.[1].toLowerCase(); return Object.hasOwn(SOORT, e ?? "") ? SOORT[e] : null; };
const plaatje = (i) => (isMap(i) ? "map" : vanDeelMet(i) ? vanDeelMet(i).icoon : i.soort === "notitie" ? "notitie" : i.soort === "kapot" ? "let-op" : { image: "foto", video: "film", audio: "geluid", text: "tekst", application: "tekst" }[soort(i.naam)?.split("/")[0]] ?? "bestand");
const vanDeelMet = (i) => DELEN.find((d) => d.soorten?.includes(i.soort));
const titel = (i) => (rest.is(i) ? "Oude gegevens" : "") || vanDeelMet(i)?.titel?.(i) || i.naam || (i.tekst ?? "").replace(/\s+/g, " ").trim().slice(0, 80) || "Lege notitie";
const dag = (ms) => new Date(ms).toLocaleDateString("nl-NL", { day: "numeric", month: "short", year: "numeric" });
const smal = () => matchMedia("(max-width: 900px)").matches;
const perBlad = () => (smal() ? Math.min(12, Math.max(4, Math.floor((schermHoogte() - (DELEN.some(deelAan) ? 350 : 260)) / 58))) : 50);
const plat = (s) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

/** Het adres zegt waar je bent: leeg = de lijst, #prullenbak, #instellingen, #nieuw of #<nummer van een notitie>. */
let notitie = null;
const opLijst = () => !location.hash || location.hash.startsWith("#map/"), thuis = () => (hier && items.get(hier) && !items.get(hier).weg ? `map/${hier}` : "");
async function toon() {
  if (!kluis) return;
  // Lukt opslaan niet, dan blijft de notitie open staan: anders ben je je tekst kwijt.
  try { await notitie?.bewaar(); } catch { if (notitie) { history.replaceState(null, "", notitie.adres()); return; } }
  notitie = null; deelNu?.weg?.(); deelNu = null; if (kijker.open) kijker.close(); if (dialoog.open) dialoog.close();
  const h = location.hash.slice(1);
  if (h === "instellingen") return instellingen();
  if (/^opslot(\/\d+)?$/.test(h)) return kiesMap(Number(h.split("/")[1]) || null);
  if (h.startsWith("uit/")) return naarBestanden(h.slice(4));
  if (!h || h.startsWith("map/")) { const m = items.get(h.slice(4)); hier = isMap(m) && !m.weg ? m.id : null; return lijst(); }
  if (h === "nieuw") return schrijver(null);
  const i = items.get(h); if (i?.soort === "notitie" && !i.weg) return schrijver(i);
  if (opendeel(h)) return;
  lijst(h === "prullenbak");
}
addEventListener("hashchange", toon);
const naar = (h) => { if (location.hash.slice(1) === h) toon(); else location.hash = h; };
/** De terugknop van de telefoon. false = er is niets om naar terug te gaan. */
window.__kluisTerug = () => {
  if (kijker.open) { kijker.close(); return true; } if (dialoog.open) { dialoog.close(); return true; }
  if (kluis && location.hash.startsWith("#map/")) { hier = mapVan(items, items.get(hier) ?? {})?.id ?? null; naar(thuis()); return true; }
  if (kluis && hier && /^#(nieuw|[0-9a-f-]{36})$/.test(location.hash)) { naar(thuis()); return true; }
  if (kluis && location.hash) { if (!deelNu?.terug?.()) naar(location.hash.includes("/") ? location.hash.slice(1).split("/").slice(0, -1).join("/") : ""); return true; }
  return false;
};

/** Wat je moet weten als de telefoon geen verbinding heeft of nog iets moet versturen. */
function netStand() {
  const n = voorraad.aantal;
  if (voorraad.fout) return `Nog niet alles staat in je cloud: ${voorraad.fout}`;
  if (n === 1) return "Geen verbinding. Eén wijziging gaat naar je cloud zodra het kan.";
  if (n) return `Geen verbinding. ${n} wijzigingen gaan naar je cloud zodra het kan.`;
  return voorraad.los ? "Geen verbinding. Je ziet wat op deze telefoon staat." : "";
}

function lijst(prullenbak = false) {
  const kies = () => [...items.values()].filter((i) => !!i.weg === prullenbak && (prullenbak ? !mapVan(items, i) : !vanDeel(i) && (zoek || (mapVan(items, i)?.id ?? null) === hier)) && (!zoek || plat(`${i.naam} ${i.tekst ?? ""}`).includes(plat(zoek)))).sort((a, b) => (prullenbak ? b.weg - a.weg : isMap(b) - isMap(a) || (isMap(a) ? a.naam.localeCompare(b.naam, "nl", { numeric: true }) : b.gewijzigd - a.gewijzigd)));
  const map = prullenbak ? null : items.get(hier) ?? null;
  main.innerHTML = `<div class="kop">${prullenbak || map ? knop("terug", "links", "Terug") : knop("sluit", "links", "Terug naar je cloud")}<h1>${prullenbak ? "Prullenbak" : map ? esc(map.naam) : "Kluis"}</h1>${prullenbak ? "" : knop("bak", "prullenbak", "Prullenbak") + knop("inst", "sleutel", "Wachtwoord en herstel") + knop("slot", "slot", "Op slot doen")}</div>
    <input type="search" id="zoek" placeholder="Zoeken in je kluis" aria-label="Zoeken in je kluis" autocomplete="off" value="${esc(zoek)}" ${prullenbak ? "hidden" : ""}><p id="bezig" class="bezig" role="status" ${bericht && !prullenbak ? "" : "hidden"}>${esc(bericht)}</p>${prullenbak ? "" : `<p id="net" class="bezig" role="status" ${netStand() ? "" : "hidden"}>${esc(netStand())}</p>${map ? "" : tegels()}`}
    <ul class="lijst"></ul><div class="bladen"><button type="button" data-blad="-1">Vorige</button><span class="muted"></span><button type="button" data-blad="1">Volgende</button></div>
    ${prullenbak ? "" : `<div class="onder"><button type="button" id="mapbij">${icoon("map")}Map</button><button type="button" id="nieuw">${icoon("notitie")}Notitie</button><button type="button" class="primary" id="erbij">${icoon("upload")}Bestand</button><input type="file" id="files" multiple hidden></div>`}`;
  const teken = () => {
    const alle = kies(), per = perBlad(), bladen = Math.max(1, Math.ceil(alle.length / per)); blad = Math.min(blad, bladen - 1);
    $(".lijst").innerHTML = alle.slice(blad * per, (blad + 1) * per).map((i) => `<li><button type="button" class="regel" data-open="${i.id}"><span class="tegel">${icoon(plaatje(i))}</span><span><b>${esc(titel(i))}</b><small>${esc([prullenbak ? `weggegooid ${dag(i.weg)}` : i.gewijzigd ? dag(i.gewijzigd) : "", i.soort === "bestand" ? (i.grootte >= 1000 ? bytes(i.grootte) : `${i.grootte} byte${i.grootte === 1 ? "" : "s"}`) : i.soort === "notitie" ? "notitie" : ""].filter(Boolean).join(" · "))}</small></span></button>
      <button type="button" class="kaal icoonknop" data-meer="${i.id}" aria-label="Meer voor ${esc(titel(i))}">${icoon("puntjes")}</button></li>`).join("") || `<li class="leeg">${icoon(zoek ? "zoek" : prullenbak ? "prullenbak" : "slot")}${zoek ? "Niets gevonden." : prullenbak ? "De prullenbak is leeg." : map ? "Deze map is nog leeg." : "Je kluis is nog leeg. Zet er een bestand of notitie in."}</li>`;
    $(".bladen").hidden = bladen < 2; $(".bladen span").textContent = `${blad + 1} van ${bladen}`;
    $('[data-blad="-1"]').disabled = !blad; $('[data-blad="1"]').disabled = blad >= bladen - 1;
    if (!prullenbak && !map && !zoek && blad === bladen - 1) rest.regel($(".lijst"));
  };
  teken();
  $(".bladen").onclick = (e) => { const b = e.target.closest("[data-blad]"); if (b) { blad += Number(b.dataset.blad); teken(); } };
  $(".lijst").onclick = (e) => {
    const meer = e.target.closest("[data-meer]"), i = items.get(meer?.dataset.meer ?? e.target.closest("[data-open]")?.dataset.open); if (!i) return;
    if (meer || prullenbak || i.soort === "kapot") acties(i); else if (isMap(i)) { zoek = ""; blad = 0; naar(`map/${i.id}`); } else if (i.soort === "notitie") naar(i.id); else bekijk(i);
  };
  $("#zoek").oninput = (e) => { zoek = e.target.value.trim(); blad = 0; teken(); };
  if (prullenbak) { $("#terug").onclick = () => naar(""); return; }
  if (map) $("#terug").onclick = () => { blad = 0; hier = mapVan(items, map)?.id ?? null; naar(thuis()); }; else $("#sluit").onclick = async () => { await opSlot(); weg(); };
  $("#mapbij").onclick = mapErbij;
  $("#slot").onclick = opSlot; $("#bak").onclick = () => { zoek = ""; blad = 0; naar("prullenbak"); }; $("#inst").onclick = () => naar("instellingen");
  $("#nieuw").onclick = () => naar("nieuw");
  $("#erbij").onclick = () => { if (uploadt) return; kiest = true; $("#files").click(); };
  $("#files").oncancel = () => { kiest = false; };
  $("#files").onchange = (e) => { kiest = false; laatst = Date.now(); upload([...e.target.files]); e.target.value = ""; };
}
main.addEventListener("dragover", (e) => e.preventDefault());
main.addEventListener("drop", (e) => { e.preventDefault(); if (kluis && !uploadt && e.dataTransfer.files.length) upload([...e.dataTransfer.files]); });

function venster(html) {
  dialoog.innerHTML = html; if (!dialoog.open) dialoog.showModal();
  dialoog.onclick = (e) => { if (e.target === dialoog || e.target.closest("[data-dicht]")) dialoog.close(); };
}
function acties(i) {
  const actie = (id, icon, label, cls = "") => `<button type="button" class="keuze ${cls}" data-doe="${id}">${icoon(icon)}${label}</button>`;
  venster(`<h2>${esc(titel(i))}</h2>${i.weg ? `<p class="muted">Gaat na ${bewaarDagen} dagen vanzelf definitief weg.</p>` + actie("terug", "herhaal", "Terugzetten") + actie("weg", "prullenbak", "Definitief verwijderen", "danger")
    : (i.soort === "bestand" ? actie("bewaar", "download", "Buiten de kluis bewaren") : "") + (i.soort === "bestand" || isMap(i) ? actie("naam", "schrijf", "Naam wijzigen") : "") + (i.soort !== "kapot" && !vanDeel(i) && doelen(items, i).length + !!mapVan(items, i) ? actie("plek", "map", "Verplaatsen") : "") + (kanUit(i) ? actie("uit", "extern", "Terug naar Bestanden") : "") + actie("weg", "prullenbak", "Naar de prullenbak", "danger")}<p class="fout" role="status"></p><div class="rij"><span class="grow"></span><button type="button" data-dicht>Sluiten</button></div>`);
  const zeg = (t) => { $(".fout", dialoog).textContent = t; };
  dialoog.querySelectorAll("[data-doe]").forEach((b) => (b.onclick = async () => {
    const doe = b.dataset.doe; if (doe === "naam") return naam(i); if (doe === "plek") return verplaats(i); if (doe === "uit") { dialoog.close(); if (kijker.open) kijker.close(); return naar(`uit/${i.id}`); }
    b.disabled = true;
    try {
      if (doe === "bewaar") { kiest = true; const blob = await haal(i, (p) => zeg(`Ophalen: ${p}%`)); zeg(""); if (await bewaar(i.naam, blob)) zeg("Bewaard. Deze kopie is niet meer versleuteld."); kiest = false; b.disabled = false; return; }
      // Een map gaat met alles erin. Eerst de inhoud, de map als laatste: breekt het af, dan is te zien wat er nog staat.
      const alle = [...(isMap(i) ? inhoudVan(items, i.id, !!i.weg).reverse() : []), i]; if (doe === "terug") alle.reverse();
      for (const x of alle) {
        if (doe === "terug") { await api("POST", `/api/kluis/items/${x.id}/terugzetten`); x.weg = null; continue; }
        const r = await api("DELETE", `/api/kluis/items/${x.id}`); if (r.prullenbak && !x.weg) x.weg = Date.now(); else items.delete(x.id);
      }
      dialoog.close(); if (kijker.open) kijker.close(); toon();
    } catch (err) { kiest = false; b.disabled = false; zeg(err.message); }
  }));
}
function verplaats(i) {
  const plekken = [...(mapVan(items, i) ? [{ id: "", naam: "Bovenaan in je kluis" }] : []), ...doelen(items, i)];
  venster(`<form><h2>Verplaatsen</h2><label>Naar<select name="m">${plekken.map((m) => `<option value="${m.id}">${esc(m.naam)}</option>`).join("")}</select></label><p class="fout" role="alert"></p><div class="rij"><button type="button" class="grow" data-dicht>Annuleren</button><button class="primary grow">Verplaatsen</button></div></form>`);
  formulier($("form", dialoog), async ({ m }) => {
    const { in: _, ...inhoud } = kopVan(i);
    try { items.set(i.id, await schrijf(i, { ...inhoud, ...(m.value ? { in: m.value } : {}) })); } catch (err) { if (err.status === 409) items = await laad(); throw err; }
    dialoog.close(); toon();
  });
}
/** Een lege map, of een map uit Bestanden die je op slot wilt. */
function mapErbij() {
  venster(`<form><h2>Nieuwe map</h2><label>Naam<input name="n" required maxlength="240" autocomplete="off"></label><p class="fout" role="alert"></p><div class="rij"><button type="button" class="grow" data-dicht>Annuleren</button><button class="primary grow">Maken</button></div></form>${hier || uploadt ? "" : `<button type="button" class="keuze" data-uit>${icoon("slot")}Een map uit Bestanden op slot zetten</button>`}`);
  formulier($("form", dialoog), async ({ n }) => { const i = await schrijf(null, { soort: "map", naam: n.value.normalize("NFC").trim() || "Map", ...(hier ? { in: hier } : {}), gewijzigd: Date.now() }); items.set(i.id, i); dialoog.close(); toon(); });
  $("[data-uit]", dialoog)?.addEventListener("click", () => { dialoog.close(); naar("opslot"); });
}
/** Een map uit Bestanden kiezen, en daarna op slot zetten (mappen.js). */
async function kiesMap(id) {
  const mijn = kluis; main.innerHTML = `<div class="kop">${knop("terug", "links", "Terug")}<h1>Map op slot zetten</h1></div><p class="muted">Openen…</p>`; $("#terug").onclick = () => naar("");
  let b; try { b = await netApi("GET", `/api/kluis/bron${id ? `/${id}` : ""}`); } catch (err) { if (kluis === mijn) $(".muted").textContent = err.message; return; }
  if (kluis !== mijn || location.hash.slice(1) !== (id ? `opslot/${id}` : "opslot")) return;
  const n = b.items?.filter((f) => !f.isMap).length, tegen = id ? bezwaar(b, items) : "";
  main.innerHTML = `<div class="kop">${knop("terug", "links", "Terug")}<h1>${id ? esc(b.naam) : "Map op slot zetten"}</h1></div>
    ${id ? `<p>Alles in deze map (${n === 1 ? "1 bestand" : `${n} bestanden`}) gaat naar je kluis. Daarna kan alleen jij erbij.</p>
      <ul class="weet"><li>Zoeken, delen en de assistent werken er niet meer voor.</li><li>Ben je je wachtwoord en je herstelcode kwijt, dan is de inhoud voorgoed weg.</li><li>In oude back-ups staan de bestanden nog leesbaar tot die verlopen.</li>${b.gedeeld ? "<li>Deze map wordt gedeeld. Dat stopt.</li>" : ""}</ul>
      <label class="vink"><input type="checkbox" id="def">Origineel meteen definitief weg, niet eerst naar de prullenbak</label>
      <p class="fout" role="alert">${esc(tegen)}</p><p id="gang" class="bezig" role="status" hidden></p><button type="button" class="primary" id="zet" ${tegen ? "disabled" : ""}>${icoon("slot")}Op slot zetten</button>` : `<p class="muted">Kies een map uit Bestanden.</p>`}
    ${id && b.mappen.length ? `<p class="muted">Of kies een map hierin:</p>` : ""}<ul class="lijst ruim">${b.mappen.map((m) => `<li><a class="regel" href="#opslot/${m.id}"><span class="tegel">${icoon("map")}</span><span><b>${esc(m.naam)}</b></span></a></li>`).join("") || (id ? "" : `<li class="leeg">${icoon("map")}Je hebt nog geen mappen in Bestanden.</li>`)}</ul>`;
  $("#terug").onclick = () => naar(id ? (b.boven ? `opslot/${b.boven}` : "opslot") : "");
  if (id) $("#zet").onclick = async (e) => {
    if (uploadt) return; const knopje = e.currentTarget, definitief = $("#def").checked, fout = $(".fout"), gang = $("#gang"), bezig = uploadt = { stop: false };
    knopje.disabled = $("#def").disabled = true; fout.textContent = ""; gang.hidden = false; gang.textContent = "Bezig…"; $(".lijst").hidden = true;
    try {
      const vers = await netApi("GET", `/api/kluis/bron/${id}`), nee = bezwaar(vers, items); if (nee) throw new Error(nee);
      if (inApp && !await verstuur((v) => losOp(mijn, v))) throw new Error("Hiervoor heb je verbinding met je cloud nodig.");
      const r = await zetOpSlot({
        items: () => items, api: netApi, stop: () => { laatst = Date.now(); return bezig.stop || kluis !== mijn; },
        schrijf: async (inhoud) => { const i = await schrijf(null, inhoud); items.set(i.id, i); return i; },
        zet: (blob, naam, extra) => zetErin(blob, naam, extra, undefined, () => bezig.stop),
      }, vers, { definitief, voortgang: (naam, p) => { gang.textContent = `${p}% · ${naam}`; } });
      uploadt = null; laatst = Date.now(); if (kluis !== mijn) return;
const waar = definitief ? "Het origineel is weg." : "Het origineel ligt in de prullenbak van Bestanden.";
      bericht = `${r.aantal === 1 ? "1 bestand staat nu op slot." : `${r.aantal} bestanden staan nu op slot.`} ${waar}`;
      naar(`map/${r.map.id}`);
    } catch (err) {
      uploadt = null; if (kluis !== mijn || !fout.isConnected) return;
      fout.textContent = err.message; gang.hidden = true; $(".lijst").hidden = false; knopje.disabled = $("#def").disabled = false;
    }
  };
}
const kanUit = (i) => isMap(i) || (["bestand", "notitie"].includes(i.soort) && !vanDeel(i));
/** Een map (of één ding) uit de kluis terug naar Bestanden (terug.js). */
function naarBestanden(id) {
  const mijn = kluis, i = items.get(id); if (!i || i.weg || !kanUit(i)) return naar("");
  const ouder = mapVan(items, i)?.id, terug = ouder ? `map/${ouder}` : "", w = watGaat(items, i), b = w.bestanden.length, n = w.notities.length;
  const wat = [b === 1 ? "1 bestand" : b ? `${b} bestanden` : "", n === 1 ? "1 notitie" : n ? `${n} notities` : ""].filter(Boolean).join(", ");
  main.innerHTML = `<div class="kop">${knop("terug", "links", "Terug")}<h1>${esc(titel(i))}</h1></div>
    <p>${isMap(i) ? `Alles in deze map gaat terug naar Bestanden${wat ? ` (${wat})` : ""}.` : "Dit gaat terug naar Bestanden."}</p>
    <ul class="weet"><li>Je cloud kan het daarna weer lezen. Zoeken, delen en de assistent werken er weer voor.</li>${n ? "<li>Een notitie wordt een tekstbestand.</li>" : ""}<li>In je kluis gaat het naar de prullenbak. Daar blijft het nog ${bewaarDagen} dagen.</li>${w.blijft.length ? "<li>Wat niet te openen is, blijft in je kluis.</li>" : ""}</ul>
    <p class="fout" role="alert"></p><p id="gang" class="bezig" role="status" hidden></p><button type="button" class="primary" id="zet">${icoon("extern")}Terug naar Bestanden</button>`;
  $("#terug").onclick = () => naar(terug);
  $("#zet").onclick = async (e) => {
    if (uploadt) return; const knopje = e.currentTarget, fout = $(".fout"), gang = $("#gang"), bezig = uploadt = { stop: false };
    knopje.disabled = true; fout.textContent = ""; gang.hidden = false; gang.textContent = "Bezig…";
    try {
      if (inApp && !await verstuur((v) => losOp(mijn, v))) throw new Error("Hiervoor heb je verbinding met je cloud nodig.");
      const r = await zetTerug({
        items: () => items, api: netApi, haal: (p) => api("GET", p), titel, wis: k.wis, stop: () => { laatst = Date.now(); return bezig.stop || kluis !== mijn || !gang.isConnected; },
        schrijf: async (oud, erbij) => { const nieuw = await schrijf(oud, { ...kopVan(oud), ...erbij }); items.set(nieuw.id, nieuw); return nieuw; },
      }, i, { voortgang: (naam, p) => { gang.textContent = `${p}% · ${naam}`; } });
      uploadt = null; laatst = Date.now(); if (kluis !== mijn) return;
      bericht = `${isMap(i) ? `De map ${r.naam} staat weer in Bestanden.` : `${r.naam} staat weer in Bestanden.`}${r.mis.length ? ` Dit ging niet open en blijft in je kluis: ${r.mis.slice(0, 3).join(", ")}${r.mis.length > 3 ? "…" : ""}` : ""}`;
      naar(terug);
    } catch (err) {
      uploadt = null; if (kluis !== mijn) return; laatst = Date.now();
      if (!fout.isConnected) { bericht = err.message; if (opLijst()) toon(); return; }
      fout.textContent = err.message; gang.hidden = true; knopje.disabled = false;
    }
  };
}
function naam(i) {
  venster(`<form><h2>Naam wijzigen</h2><label>Nieuwe naam<input name="n" required maxlength="240" autocomplete="off" value="${esc(i.naam)}"></label><p class="fout" role="alert"></p><div class="rij"><button type="button" class="grow" data-dicht>Annuleren</button><button class="primary grow">Opslaan</button></div></form>`);
  formulier($("form", dialoog), async ({ n }) => {
    const nieuw = n.value.normalize("NFC").trim(); if (!nieuw) throw new Error("Geef een naam op");
    try { items.set(i.id, await schrijf(i, { ...kopVan(i), naam: nieuw })); } catch (err) { if (err.status === 409) items = await laad(); throw err; }
    dialoog.close(); toon();
  });
}

// ───────── Een notitie ─────────

function schrijver(i) {
  main.innerHTML = `<div class="kop">${knop("terug", "links", "Terug")}<h1 class="muted" id="stand" role="status" style="font-size:14px;font-weight:400"></h1>${knop("weg", "prullenbak", "Naar de prullenbak")}</div>
    <div class="notitie"><input id="n" maxlength="200" placeholder="Titel" aria-label="Titel" autocomplete="off" value="${esc(i?.naam ?? "")}"><textarea id="t" maxlength="${MAX_TEKST}" placeholder="Schrijf hier" aria-label="Notitie"></textarea></div>`;
  const n = $("#n"), t = $("#t"), stand = $("#stand"); t.value = i?.tekst ?? "";
  if (i) stand.textContent = `Gewijzigd ${datumTijd(i.gewijzigd)}`;
  // Hoort bij deze ene keer openen: is de kluis intussen op slot geweest, dan doet dit scherm niets meer.
  const mijn = kluis; let wacht, bezig = null;
  const plek = i ? i.in : hier;
  const concept = () => ({ soort: "notitie", ...(plek ? { in: plek } : {}), naam: n.value, tekst: t.value, gewijzigd: Date.now() });
  const anders = () => n.value !== (i?.naam ?? "") || t.value !== (i?.tekst ?? "");
  /** Bewaren wat er staat, steeds één tegelijk. Elders gewijzigd of weg? Dan komt jouw tekst er als kopie naast. */
  async function slaOp() {
    clearTimeout(wacht);
    if (bezig) { await bezig.catch(() => {}); return slaOp(); }
    if (kluis !== mijn || !anders() || (!i && !n.value.trim() && !t.value.trim())) return;
    const nu = concept(), adres = `#${i?.id ?? "nieuw"}`; stand.textContent = "Opslaan…";
    bezig = (async () => {
      let kopie = false;
      try {
        try { i = await schrijf(i, nu); }
        catch (err) { if (!i || ![404, 409].includes(err.status)) throw err; nu.naam = `${nu.naam || "Notitie"} (kopie)`; i = await schrijf(null, nu); kopie = true; const alles = await laad(mijn); if (kluis === mijn) items = alles; }
      } catch (err) { stand.textContent = `Nog niet opgeslagen. ${err.message}`; wacht = setTimeout(() => slaOp().catch(() => {}), 8000); throw err; }
      if (kluis !== mijn) return;
      items.set(i.id, i); if (kopie && n.isConnected) n.value = nu.naam;
      if (location.hash === adres && n.isConnected) history.replaceState(null, "", `#${i.id}`);
      stand.textContent = kopie ? "Ook elders gewijzigd. Jouw versie is als kopie bewaard." : "Opgeslagen en versleuteld";
    })();
    try { await bezig; } finally { bezig = null; }
    if (anders()) return slaOp();
  }
  const zelf = notitie = { bewaar: slaOp, concept, adres: () => `#${i?.id ?? "nieuw"}` };
  n.oninput = t.oninput = () => { stand.textContent = ""; clearTimeout(wacht); wacht = setTimeout(() => slaOp().catch(() => {}), 1000); };
  $("#terug").onclick = () => naar(thuis());
  $("#weg").onclick = async () => {
    clearTimeout(wacht); try { await bezig; } catch { /* hij gaat toch weg */ }
    notitie = null;
    try { if (i) { await api("DELETE", `/api/kluis/items/${i.id}`); i.weg = Date.now(); items.set(i.id, i); } naar(thuis()); } catch (err) { notitie = zelf; stand.textContent = err.message; }
  };
  if (!i) n.focus();
}

// ───────── Een bestand bekijken ─────────

async function bekijk(i) {
  kijker.innerHTML = `<div class="balk"><span class="grow">${esc(i.naam)}</span><button type="button" class="icoonknop" id="km" aria-label="Meer">${icoon("puntjes")}</button><button type="button" class="icoonknop" id="ks" aria-label="Sluiten">${icoon("sluit")}</button></div><div class="beeld"><p>Openen…</p></div>`;
  kijker.showModal(); $("#ks", kijker).onclick = () => kijker.close(); $("#km", kijker).onclick = () => acties(i);
  const beeld = $(".beeld", kijker), hier = () => beeld.isConnected && kijker.open, s = soort(i.naam), zeg = (t) => { if (hier()) beeld.innerHTML = `<p style="padding:24px;text-align:center">${esc(t)}</p>`; };
  if (!s) return zeg("Dit soort bestand kun je hier niet bekijken. Kies bij Meer voor buiten de kluis bewaren.");
  try {
    const blob = await haal(i, (p) => { if (hier() && p < 100) beeld.innerHTML = `<p>Openen: ${p}%</p>`; });
    if (!hier()) return;
    if (s === "application/pdf") return await pdf(blob, beeld, hier);
    if (s === "text/plain") { if (blob.size > 2e6) return zeg("Deze tekst is te lang om hier te tonen."); const pre = document.createElement("pre"); pre.textContent = await blob.text(); if (hier()) beeld.replaceChildren(pre); return; }
    const url = URL.createObjectURL(blob), el = document.createElement(s.startsWith("image") ? "img" : s.split("/")[0]);
    opruimen = () => URL.revokeObjectURL(url);
    if (el.tagName === "IMG") el.alt = i.naam; else { el.controls = true; el.playsInline = true; }
    el.onerror = () => zeg("Dit bestand kan hier niet worden getoond."); el.src = url; beeld.replaceChildren(el); if (el.tagName === "IMG") vergrootFoto(beeld);
    el.addEventListener("timeupdate", () => { laatst = Date.now(); }); // een film kijken is ook iets doen
  } catch (err) { zeg(err.message); }
}
/** Altijd met PDF.js: zo gaat een pdf nooit naar een los programma. Eén bladzijde tegelijk. */
async function pdf(blob, beeld, hier) {
  await import("/pdf/aanvulling.js"); const lib = await import("/pdf/pdf.min.mjs"); lib.GlobalWorkerOptions.workerSrc = "/pdf/worker.js";
  const doc = await lib.getDocument({ data: new Uint8Array(await blob.arrayBuffer()), useWasm: false, wasmUrl: "/pdf/" }).promise;
  if (!hier()) return doc.loadingTask.destroy();
  opruimen = () => doc.loadingTask.destroy();
  const balk = document.createElement("div"); balk.className = "balk"; balk.innerHTML = `<button type="button" data-p="-1">Vorige</button><span class="grow" style="text-align:center"></span><button type="button" data-z>Groter</button><button type="button" data-p="1">Volgende</button>`; beeld.after(balk);
  let n = 1, groot = false, beurt = 0;
  const teken = async () => {
    const mijn = ++beurt, page = await doc.getPage(n), basis = page.getViewport({ scale: 1 }), schaal = Math.min(beeld.clientWidth / basis.width, beeld.clientHeight / basis.height) * (groot ? 2.2 : 1), dpr = Math.min(devicePixelRatio || 1, 3);
    const c = document.createElement("canvas"), v = page.getViewport({ scale: schaal * dpr }); c.width = v.width; c.height = v.height; c.style.width = `${v.width / dpr}px`;
    await page.render({ canvas: c, viewport: v }).promise; if (mijn !== beurt || !hier()) return;
    beeld.replaceChildren(c); $("span", balk).textContent = `${n} van ${doc.numPages}`; $('[data-p="-1"]', balk).disabled = n === 1; $('[data-p="1"]', balk).disabled = n === doc.numPages; $("[data-z]", balk).textContent = groot ? "Passend" : "Groter";
  };
  balk.onclick = (e) => { const b = e.target.closest("button"); if (!b) return; if (b.dataset.p) n += Number(b.dataset.p); else groot = !groot; teken().catch(() => {}); };
  await teken();
}

// ───────── Wachtwoord en herstel ─────────

function instellingen() {
  const v = vinger.stand(slot.id), { fysiek = [], alleen } = slot.sleutels, kan = kanFysiek();
  main.innerHTML = `<div class="kop">${knop("terug", "links", "Terug")}<h1>Wachtwoord en herstel</h1></div>
    <form class="kaart" style="margin:0">${alleen ? `<p>Je wachtwoord staat uit. ${v.aan ? "Je kluis gaat open met je sleutel, je vingerafdruk of je herstelcode." : "Je kluis gaat open met je sleutel of je herstelcode."}</p>` : `<label>Huidig wachtwoord van je kluis<input name="w" type="password" required maxlength="200" autocomplete="off"></label>`}<p class="fout" role="alert"></p>
    <button class="primary" value="wachtwoord">${alleen ? "Wachtwoord weer aanzetten" : "Wachtwoord wijzigen"}</button><button value="code">Nieuwe herstelcode</button>
    ${v.kan && !v.aan ? `<button value="vinger">Vingerafdruk aanzetten</button>` : ""}${v.aan ? `<button type="button" id="uit">Vingerafdruk uitzetten</button>` : ""}
    <section class="sleutels"><h2>Fysieke sleutel</h2><p class="muted">${fysiek.length ? "Hiermee gaat je kluis open in een browser." : "Open je kluis met een sleutel die je in je computer steekt of tegen je telefoon houdt, zoals een YubiKey. Een passkey kan vaak ook."}</p>
    ${fysiek.map((f, n) => `<div class="rij"><span class="grow">Sleutel ${n + 1}, toegevoegd ${dag(f.sinds)}</span><button class="kaal danger" value="weg:${esc(f.id)}">Weghalen</button></div>`).join("")}
    ${kan ? (fysiek.length < 5 ? `<button value="sleutel">${fysiek.length ? "Nog een sleutel toevoegen" : "Sleutel toevoegen"}</button>` : "") : `<p class="muted">Een sleutel toevoegen kan in een browser, op het gewone adres van je cloud.</p>`}
    ${fysiek.length && !alleen ? `<button value="alleen">Wachtwoord uitzetten</button><p class="muted">Dan gaat je kluis alleen nog open met een sleutel, je vingerafdruk in de app of je herstelcode. Neem liefst twee sleutels.</p>` : ""}</section>
    <button type="button" class="link danger" id="wis">Kluis verwijderen</button></form>`;
  $("#terug").onclick = () => naar(""); $("#wis").onclick = wissen; if (v.aan) $("#uit").onclick = () => { vinger.uit(); instellingen(); };
  $("form").onsubmit = async (e) => {
    e.preventDefault(); const doe = e.submitter?.value ?? "wachtwoord", b = e.submitter, fout = $(".fout"), ww = e.target.elements.w?.value; fout.textContent = ""; b.disabled = true;
    const bewaarSleutels = async (verzoek) => { await api("PUT", "/api/kluis/sleutels", verzoek); await ververs(); instellingen(); };
    try {
      await ververs(); const hoofd = !slot.sleutels.alleen ? await hoofdsleutel(slot, { wachtwoord: ww }) : v.aan ? await vinger.open() : kan ? await metSleutel() : null;
      if (!hoofd) throw new Error("Dit kan in een browser, met je sleutel. Of kies op het slotscherm voor je herstelcode.");
      if (doe === "vinger") { await vinger.aan(slot.id, hoofd); instellingen(); }
      else if (doe === "code") { const { code, verzoek } = await nieuweCode(slot, hoofd); bewaarCode(code, null, async () => { await api("PUT", "/api/kluis/sleutels", verzoek); await ververs(); naar(""); }); }
      else if (doe === "sleutel") { const { nummer, uitkomst } = await nieuweSleutel(slot.id, (slot.sleutels.fysiek ?? []).map((f) => f.id)); await bewaarSleutels(await fysiekErbij(slot, hoofd, nummer, uitkomst)); }
      else if (doe.startsWith("weg:")) await bewaarSleutels(await fysiekWeg(slot, hoofd, doe.slice(4)));
      else if (doe === "alleen") await bewaarSleutels(await alleenFysiek(slot, hoofd));
      else anderWachtwoord(hoofd);
    } catch (err) { if (fout.isConnected) { fout.textContent = err.message; b.disabled = false; } }
  };
}
function anderWachtwoord(hoofd) {
  kaart("sleutel", "Nieuw wachtwoord", `<form><label>Nieuw wachtwoord van je kluis<input name="w" class="geheim" required maxlength="200" autocomplete="off" autocapitalize="none" spellcheck="false" value="${maakWachtwoord()}"></label>
    <p class="muted">Bewaar het voordat je verdergaat. Je herstelcode blijft hetzelfde.</p><p class="fout" role="alert"></p><button class="primary">Wijzigen</button></form><button type="button" class="link" id="terug">Annuleren</button>`);
  $("#terug").onclick = instellingen;
  formulier($("form"), async ({ w }) => { const zwak = teZwak(w.value); if (zwak) throw new Error(zwak); await api("PUT", "/api/kluis/sleutels", await nieuwWachtwoord(slot, hoofd, w.value.trim())); await ververs(); naar(""); });
}

begin();
