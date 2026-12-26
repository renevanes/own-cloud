// Eigen Cloud — webclient (geen build-stap nodig)
import { europeMap, MAP_CSS } from "/shared/europe.js";
import { createFeatures } from "./features/index.js";
import { tekenGezondheid } from "./features/gezondheid.js";
import { foldSections, foldFieldsets, oneOpen, phoneScreen } from "./features/fold.js";
import { periodOptions, mapNaam } from "./features/kopie.js";
import { vangSchermfouten } from "./features/fouten.js";
import { dagVan } from "./features/taken.js";
import { dagGrens } from "./features/vandaag.js";
import { melding } from "./features/melding.js";
import { suggestAddresses } from "./features/mail.js";
import { drawWeek, timeAt } from "./features/week.js";
import { DAGEN, lijstHtml, weeknummer } from "./features/agendalijst.js";
import { veegbaar } from "./features/vegen.js";
import { veegVlak } from "./features/gebaren.js";
import { zonderToetsenbord } from "./features/ruimte.js";
import { tekenRaster } from "./features/fotoraster.js";
import { passkeySupported, loginWithPasskey } from "./features/passkey.js";
import { taalVanAccount } from "./features/taal.js";
import { loginMetTelefoon, telefoonWeg } from "./features/telefoon.js";
import { icoon, vulIconen } from "/shared/iconen.js";
import { volgKnoppen } from "/shared/knopiconen.js";
import { tijd, datumTijd, weekStart, dagNamen, bytes, formulier as weergaveFormulier, koppel as weergaveKoppel } from "/shared/weergave.js";
document.head.insertAdjacentHTML("beforeend", `<style>${MAP_CSS}</style>`);
vulIconen(); volgKnoppen(); // vóór de onderdelen hieronder knoppen gaan toevoegen
vangSchermfouten(); // vóór al het andere: ook een fout bij het starten komt in het foutlogboek
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

// Annuleren en Sluiten zijn gewone knoppen: Enter in een veld kiest dan altijd de hoofdknop, nooit annuleren of verwijderen.
$$('dialog button[value="cancel"]').forEach((b) => (b.onclick = () => b.closest("dialog").close("cancel")));

const pendingRequests = new Map();
async function api(path, opts = {}) {
  const headers = new Headers(opts.headers ?? {}), method = opts.method ?? "GET";
  const body = opts.body && !(opts.body instanceof FormData) && typeof opts.body !== "string" ? JSON.stringify(opts.body) : opts.body;
  const mutation = !["GET", "HEAD"].includes(method) && !(opts.body instanceof FormData);
  if (body && !(opts.body instanceof FormData) && !headers.has("Content-Type")) headers.set("Content-Type", "application/json");
  let fingerprint;
  if (mutation && !/^\/api\/(login|logout|invite|security|settings\/password)(?:\/|$)/.test(path)) {
    const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(JSON.stringify([method, path, body, headers.get("If-Match"), headers.get("If-None-Match")])));
    fingerprint = [...new Uint8Array(digest)].map((n) => n.toString(16).padStart(2, "0")).join("");
    if (pendingRequests.size >= 100 && !pendingRequests.has(fingerprint)) throw new Error("Controleer eerst je nog niet bevestigde wijzigingen.");
    headers.set("Idempotency-Key", pendingRequests.get(fingerprint) ?? headers.get("Idempotency-Key") ?? crypto.randomUUID());
    pendingRequests.set(fingerprint, headers.get("Idempotency-Key"));
  }
  if (method !== "GET") headers.set("X-Omgeving", features.omgevingen.open()?.id ?? 0); // iets nieuws hoort in wat er open staat, ook als het pas later aankomt
  const res = await fetch(features.omgevingen.pad(features.postvakken.pad(path), method), { ...opts, headers, body });
  if (res.status === 401 && !path.startsWith("/api/login")) { pendingRequests.clear(); showLogin(); throw Object.assign(new Error("Niet ingelogd"), { status: 401 }); }
  const data = res.headers.get("content-type")?.includes("json") ? await res.json() : await res.text();
  if (fingerprint && (res.ok || res.status < 500 && !data?.uncertain)) pendingRequests.delete(fingerprint);
  if (data?.tweedeStap && res.status === 403 && booted) location.reload(); // het uitstel is voorbij terwijl de app openstond
  if (!res.ok) throw Object.assign(new Error(data?.error || res.statusText), { status: res.status, ...data });
  return data;
}

const fmtDate = (ms) => {
  const d = new Date(ms), now = new Date();
  if (d.toDateString() === now.toDateString()) return tijd(ms);
  if (d.getFullYear() === now.getFullYear()) return d.toLocaleDateString("nl-NL", { day: "numeric", month: "short" });
  return d.toLocaleDateString("nl-NL", { day: "numeric", month: "short", year: "numeric" });
};
// Tijden en opslag volgens Weergave en regio (web/shared/weergave.js): 24- of 12-uursklok, GB of GiB.
const fmtFull = (ms) => datumTijd(ms);
const fmtTime = (ms) => tijd(ms);

// ───────────── Login ─────────────
/** Wie is er ingelogd: { id, name, address, owner }. Alleen de eigenaar beheert servers, domein en gebruikers. */
let me = null;
const isOwner = () => !!me?.owner;
const features = createFeatures({ api, esc, datum: fmtDate, me: () => me, openers: { mail: zoekMail, agenda: zoekAfspraak, contacten: zoekContact, bestanden: zoekBestand, fotos: zoekFoto }, postvakGekozen: () => { mail.folder = "inbox"; mail.label = null; mail.q = ""; $("#mailQ").value = ""; sluitMappen(); sluitBericht(); loadFolders(); loadMessages(); }, reloadMail: () => { if (loaded.mail) { loadMessages(); loadFolders(); } }, reloadShared: async () => {
  await Promise.all([features.gezin.refresh(), features.omgevingen.laad()]); // ook wat er net bij kwam, heeft een omgeving
  if (loaded.agenda) { cal.calendars = await api("/api/calendars"); await loadCalendar(); }
  if (loaded.fotos && ph.album) fillAlbums(await api("/api/albums"));
}, openAlbum: (id) => showAlbum(id), photosChanged: () => verversFotos(), fotolijst: { items: () => ph.items, klaar: () => ph.done, album: () => ph.album, filter: () => ph.filter, meer: () => loadPhotos(), nummers: () => haalFotos(null, 1, { ids: "1" }), opnieuw: async () => { if (await verversFotos().catch(() => false) === false) loadPhotos(true); } }, ververs: { mail: verversMail, agenda: verversAgenda, fotos: verversFotos }, tasksChanged: () => { if (loaded.agenda) loadCalendar().catch(() => {}); return features.vandaag.refresh(); },
  agenda: { open: afspraakHier, nieuw: nieuweAfspraak, gewijzigd: () => afspraakGewijzigd(), stand: () => cal }, lijst: { items: () => mail.items, draw: () => drawMessages(), changed: () => mailGewijzigd(true), shut: () => sluitBericht() }, melding, naarScherm: (hash) => switchTab(hash), post: { open: zoekMail, vegen: veegMail, rondje: (m) => avatar(m.from_name || m.from_addr) }, metTerugknop,
  gezond: () => healthData, logUit: () => $("#logout").click(), klapTelefoon: (deel) => { phoneFold.open = deel; } });

// Koppelen met de app: in de browser van een Android-telefoon opent deze knop de app met het adres van deze cloud
// (eigencloud://verbinden). ?koppelen staat in de QR-code van Instellingen → Telefoon.
const linking = new URLSearchParams(location.search).has("koppelen");
const canOpenApp = !window.EigenPhone && /Android/i.test(navigator.userAgent);
$$("[data-openapp]").forEach((a) => { a.href = "eigencloud://verbinden?cloud=" + encodeURIComponent(location.origin); });
$("#appHere").hidden = !canOpenApp;
$("#appScan").hidden = canOpenApp;
$("#appQr").hidden = canOpenApp;

// ───────────── Versie van de cloud en van de app (features/bijwerken.js) ─────────────
let snelKijken;
const kijkVersie = async () => {
  if (document.hidden) return;
  const i = await fetch("/api/login/info").then((r) => (r.ok ? r.json() : null)).catch(() => null);
  features.bijwerken.versie(i?.version);
  clearTimeout(snelKijken);
  if (features.bijwerken.cloud(i)) snelKijken = setTimeout(kijkVersie, 5000);
};
setInterval(kijkVersie, 60_000);
document.addEventListener("visibilitychange", kijkVersie);
// Een tik op de versie: in de app het blok App, anders waar de software van je cloud staat.
$$("button[data-versies]").forEach((b) => (b.onclick = () => {
  if (phone) { phoneFold.open = "App"; location.hash = "instellingen/telefoon"; return; }
  if ($('[data-tab="nodes"]').hidden) { location.hash = isOwner() ? "instellingen/gezondheid" : "instellingen"; return; }
  location.hash = "nodes";
  setTimeout(() => $("#software").scrollIntoView({ block: "start" }), 400);
}));

async function showLogin() {
  $("#loginApp").hidden = !(linking && canOpenApp);
  $("#loginKeuzes").hidden = !window.EigenPhone; // in de app: terug naar de keuzes van het startscherm
  $("#app").hidden = true; $("#invite").hidden = true; $("#login").hidden = false;
  // Meer dan één gebruiker in deze cloud: ook om het adres vragen. Anders zoals altijd alleen het wachtwoord.
  const info = await fetch("/api/login/info").then((r) => r.json()).catch(() => ({ multiUser: false }));
  features.bijwerken.versie(info.version);
  $("#passkeyLogin").hidden = !passkeySupported();
  $("#telefoonLogin").hidden = !info.telefoon || !!window.EigenPhone; // in de app zelf heb je geen ander scherm
  features.inloggen.login(info, boot);
  $("#loginUser").hidden = !info.multiUser;
  $("#loginUser").required = info.multiUser;
  (info.multiUser && !$("#loginUser").value ? $("#loginUser") : $("#password")).focus();
  // In de app: met het bewaarde wachtwoord logt de app zelf opnieuw in (daarna herlaadt de pagina).
  if (!phoneSignInTried && (phoneSignInTried = true) && window.EigenPhone?.signIn?.()) $("#loginError").textContent = "Bezig met inloggen…";
}
let phoneSignInTried = false;
window.addEventListener("eigenphone", (e) => { if (e.detail?.type === "signIn" && !e.detail.ok) $("#loginError").textContent = ""; });
/** De cloud antwoordt niet en er staat hier niets bewaard: dat zeggen, en vanzelf opnieuw proberen. Een wachtwoord vragen helpt dan niet. */
let straksWeer;
function cloudWeg() {
  phoneSignInTried = true; if ($("#app").hidden) $("#login").hidden = false;
  $("#loginError").textContent = "Je cloud is nu niet bereikbaar. De app probeert het vanzelf opnieuw.";
  clearTimeout(straksWeer); straksWeer = setTimeout(() => { phoneSignInTried = false; $("#loginError").textContent = ""; boot(); }, 10_000);
}
let booted = false;
async function boot() {
  let r;
  try { r = await api("/api/me"); me = r.user; features.bijwerken.versie(r.version); kijkVersie(); } catch (err) { return err.status === undefined || err.status >= 502 ? cloudWeg() : showLogin(); }
  if (await taalVanAccount(r.taal)) return;
  features.indeling.zet(r.indeling); features.agendagedrag.start();
  // Het beginscherm staat in het adres voordat de app zichtbaar is; ga je meteen ergens heen, dan loopt dat niet door elkaar.
  if (!location.hash && !r.tweedeStap?.nu && !me.gast) history.replaceState(null, "", "#" + (linking && canOpenApp ? "instellingen/telefoon" : features.indeling.start()));
  $("#login").hidden = true; $("#invite").hidden = true; $("#app").hidden = false;
  if (r.tweedeStap?.nu) return features.eisen.eerst();
  if (me.gast) return features.gasten.scherm();
  features.boot();
  document.documentElement.classList.toggle("not-owner", !isOwner());
  $$("[data-owner]").forEach((el) => (el.hidden = !isOwner()));
  $("#logout").title = `Uitloggen (${me.address})`;
  if (booted) { location.reload(); return; } // andere gebruiker: alles opnieuw laden
  booted = true;
  await Promise.all([features.postvakken.load(), features.omgevingen.laad()]); features.postvakken.teken();
  if (isOwner()) api("/api/cluster/status").then((c) => { if (c.enabled) $('[data-tab="nodes"]').hidden = false; }).catch(() => {});
  switchTab(location.hash.slice(1) || (linking && canOpenApp ? "instellingen/telefoon" : features.indeling.start()));
  features.inloggen.ingelogd();
  if (isOwner()) {
    refreshHealthBanner();
    setInterval(refreshHealthBanner, 5 * 60_000);
  }
}
$("#loginForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const body = { password: $("#password").value, code: $("#loginCode").value };
  if (!$("#loginUser").hidden && $("#loginUser").value.trim()) body.user = $("#loginUser").value.trim();
  try {
    await api("/api/login", { method: "POST", body }); $("#password").value = ""; $("#loginError").textContent = "";
    await boot();
    window.EigenPhone?.loggedIn?.(body.user ?? "", body.password, isOwner()); // de app onthoudt het om later zelf in te loggen
  }
  catch (err) { $("#loginError").textContent = err.message; if (err.mfaRequired) { $("#loginFactor").hidden = false; $("#loginCode").focus(); } }
});
$("#passkeyLogin").onclick = async () => {
  $("#loginError").textContent = "";
  try { await loginWithPasskey(); $("#password").value = ""; boot(); }
  catch (err) { $("#loginError").textContent = err.message; }
};
$("#telefoonLogin").onclick = async () => {
  const knop = $("#telefoonLogin"), veld = $("#loginUser");
  if (!veld.hidden && !veld.value.trim()) { veld.reportValidity(); return; }
  $("#loginError").textContent = ""; knop.disabled = true;
  try { if (await loginMetTelefoon($("#telefoonVraag"), veld.hidden ? "" : veld.value.trim())) { $("#password").value = ""; boot(); } }
  catch (err) { $("#loginError").textContent = err.message; }
  finally { knop.disabled = false; }
};
$("#logout").onclick = async () => {
  if (navigator.serviceWorker?.controller && await features.offline.wacht() && !confirm("Er staan nog wijzigingen op dit apparaat die niet in je cloud staan. Als je uitlogt zijn ze weg. Toch uitloggen?")) return;
  await telefoonWeg(api); window.EigenPhone?.loggedOut?.(); await features.clearOffline(); await api("/api/logout", { method: "POST" }); if (booted) location.reload(); else showLogin(); };

// ───────────── Uitnodiging (eenmalige link: zelf een wachtwoord kiezen) ─────────────
async function showInvite(code) {
  $("#app").hidden = true; $("#login").hidden = true; $("#invite").hidden = false;
  const f = $("#inviteForm");
  let who;
  try { who = await api("/api/invite/" + encodeURIComponent(code)); }
  catch (err) {
    $("#inviteWho").textContent = err.message;
    [...f.elements].forEach((el) => { if (el.tagName !== "BUTTON") el.hidden = true; });
    f.querySelector("small").hidden = true;
    f.querySelector("button").textContent = "Naar inloggen";
    f.onsubmit = (e) => { e.preventDefault(); history.replaceState(null, "", "/"); showLogin(); };
    return;
  }
  $("#inviteWho").innerHTML = `Hallo ${esc(who.name)}. Je mailadres is <b>${esc(who.address)}</b>. Kies een wachtwoord om in te loggen.`;
  $("#inviteAddress").value = who.address;
  f.onsubmit = async (e) => {
    e.preventDefault();
    if (f.elements.password.value !== f.elements.again.value) { $("#inviteError").textContent = "De twee wachtwoorden zijn niet gelijk"; return; }
    try {
      await api("/api/invite/" + encodeURIComponent(code), { method: "POST", body: { password: f.elements.password.value } });
      history.replaceState(null, "", "/");
      boot();
    } catch (err) { $("#inviteError").textContent = err.message; }
  };
  f.elements.password.focus();
}

// ───────────── Tabs ─────────────
const loaded = {};
const TABS = ["vandaag", "meldingen", "mail", "agenda", "fotos", "bestanden", "taken", "notities", "contacten", "thuis", "werk", "nodes", "instellingen", "zoeken", "assistent", "deel"];
function switchTab(target) {
  let [tab, sub] = String(target).split("/");
  if (!TABS.includes(tab) || $(`.tabs [data-tab="${tab}"]`)?.hidden && tab !== "nodes") tab = "vandaag"; // ook een onderdeel dat uit staat
  if (tab === "nodes" && me && !me.owner) [tab, sub] = ["instellingen", "meer"]; // servers zijn van de eigenaar
  if (["meldingen", "thuis", "werk", "deel"].includes(tab)) sub = String(target).slice(tab.length + 1); // kan zelf een pad zijn, zoals agenda/12/1766…
  const album = tab === "fotos" && sub === "album" ? Number(String(target).split("/")[2]) : 0; if (tab === "fotos") sub = ""; // #fotos/album/12, vanuit zoeken of een melding
  if (tab !== "deel") features.uitbreidingen.leave();
  if (tab !== "taken" && loaded.taken) features.taken.leave();
  if (tab !== "notities" && loaded.notities) features.notities.leave(); // wat je net typte nog bewaren
  $$(".tabs button").forEach((b) => b.classList.toggle("active", b.dataset.tab === (tab === "deel" ? `deel-${sub.split("/")[0]}` : tab)));
  $$(".tab").forEach((t) => (t.hidden = t.id !== "tab-" + tab));
  const adres = "#" + tab + (sub ? "/" + sub : ""); if (location.hash !== adres || history.state) history.replaceState(null, "", adres);
  features.terug.open(location.hash);
  if (!loaded[tab]) {
    loaded[tab] = true;
    // Alleen deze onderdelen laden iets de eerste keer dat je ze opent; de rest doet dat elke keer in show().
    const eerste = new Map(Object.entries({ mail: initMail, agenda: initAgenda, fotos: initPhotos, contacten: features.contacts.load, nodes: initNodes, instellingen: initSettings })).get(tab);
    if (typeof eerste === "function") eerste();
  }
  if (album) showAlbum(album).then(() => { if (!ph.album) melding("Dit album is er niet meer."); });
  features.verversen.open(tab); features.cijfers.open(tab, sub);
  if (tab === "instellingen") showSettings(sub || "meer");
  features.bovenbalk.open(tab); features.menu.tandwiel(tab);
  $("#zoekKnop").classList.toggle("active", tab === "zoeken");
  $("#belKnop").classList.toggle("active", tab === "meldingen");
  $("#assistentKnop").classList.toggle("active", tab === "assistent");
  if (tab === "zoeken") features.zoeken.show();
  if (tab === "deel") return features.uitbreidingen.show(sub);
  if (mail.vanZoeken) { mail.vanZoeken = false; $("#tab-mail").classList.remove("reading"); }
  if (["vandaag", "meldingen", "bestanden", "taken", "notities", "assistent", "thuis", "werk"].includes(tab)) return features[tab].show(sub);
}
window.addEventListener("hashchange", () => { const h = location.hash.slice(1); if (TABS.includes(h.split("/")[0])) switchTab(h); });
// Andere klok of eerste weekdag gekozen: de agenda meteen opnieuw tekenen (als hij al geladen is).
window.addEventListener("weergave", () => { if (loaded.agenda) loadCalendar().catch(() => {}); });
$$(".tabs button").forEach((b) => (b.onclick = () => switchTab(b.dataset.tab)));

// ───────────── Zoeken in alles: een resultaat openen ─────────────
// Elk resultaat opent in zijn eigen onderdeel, als een nieuwe stap: de terugknop brengt je terug bij je zoekresultaten.
document.addEventListener("keydown", (e) => {
  if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === "k" && !$("#app").hidden && !$("dialog[open]")) { e.preventDefault(); if ($("#tab-zoeken").hidden) location.hash = "zoeken"; $("#zoekQ").select(); }
});
const vanZoeken = (hash) => { history.pushState(null, "", "#" + hash); return switchTab(hash); };
/** Een venster dat vanuit zoeken opent: de terugknop van de telefoon sluit eerst alleen dat venster. */
function metTerugknop(dlg) {
  history.pushState({ venster: dlg.id }, "");
  let terug = false;
  const pop = () => { terug = true; dlg.close(); };
  window.addEventListener("popstate", pop, { once: true });
  dlg.addEventListener("close", () => { window.removeEventListener("popstate", pop); if (!terug) history.back(); }, { once: true });
}
async function zoekMail(r) { vanZoeken("mail"); mail.vanZoeken = true; await openMessage(r.id); }
async function zoekContact(r) { loaded.contacten = true; vanZoeken("contacten"); await features.contacts.open(r.id); }
async function zoekAfspraak(r) {
  const full = await api("/api/events/" + r.id), d = new Date(r.datum);
  cal.calendars = await api("/api/calendars");
  cal.selected = d; cal.month = new Date(d.getFullYear(), d.getMonth(), 1);
  const stond = loaded.agenda; vanZoeken("agenda"); if (stond) loadCalendar();
  openEvent({ ...full, occurrence_start: full.rrule ? r.datum : undefined }); metTerugknop($("#eventDlg"));
}
/** Vanuit Vandaag: een afspraak openen of een nieuwe aanvullen, zonder dat scherm te verlaten. `bewaard` volgt na opslaan. */
async function afspraakHier(e) {
  const [full, agendas] = await Promise.all([api("/api/events/" + e.id), api("/api/calendars")]);
  cal.calendars = agendas;
  openEvent({ ...full, occurrence_start: e.recurring ? e.occurrence_start : undefined }); metTerugknop($("#eventDlg"));
}
async function nieuweAfspraak(pre, bewaard) {
  cal.calendars = await api("/api/calendars");
  openEvent(pre, bewaard); metTerugknop($("#eventDlg"));
}
const afspraakGewijzigd = () => { if (loaded.agenda) loadCalendar().catch(() => {}); features.vandaag.refresh(); };
async function zoekBestand(r) {
  await vanZoeken("bestanden" + (r.isMap ? "/" + r.id : r.map ? "/" + r.map : r.los ? "/gedeeld" : ""));
  if (!r.isMap) features.bestanden.view(r);
}
function zoekFoto(r, items) { ph.lijst = items; showPhoto(items.indexOf(r)); metTerugknop($("#photoDlg")); }

// ═════════════ MAIL ═════════════
const FOLDERS = { inbox: ["inbox", "Inbox"], sent: ["verzonden", "Verzonden"], archive: ["archief", "Archief"], drafts: ["schrijf", "Concepten"], spam: ["spam", "Spam"], trash: ["prullenbak", "Prullenbak"] };
const folderName = (f) => (FOLDERS[f] ? icoon(FOLDERS[f][0]) + FOLDERS[f][1] : esc(f));
/** Rondje met de eerste letter; dezelfde afzender krijgt altijd dezelfde tint. */
const avatar = (name) => { const t = String(name || "?").replace(/^[^\p{L}\p{N}]+/u, "") || "?"; return `<span class="ava" style="--tint:${[...t].reduce((n, c) => (n * 31 + c.codePointAt(0)) % 360, 7)}" aria-hidden="true">${esc([...t][0].toUpperCase())}</span>`; };
const mail = { folder: "inbox", label: null, q: "", items: [], current: null };

async function loadFolders() {
  const postvak = features.postvakken.huidig(), { folders, labels, snoozed = 0 } = await api("/api/mail/folders");
  if (postvak !== features.postvakken.huidig()) return; // intussen een ander postvak gekozen
  features.postvakken.ververs();
  $("#folders").innerHTML = folders.map((f) =>
    `<li data-folder="${f.folder}" class="${!mail.label && !mail.q && mail.folder === f.folder ? "active" : ""}">${folderName(f.folder)}<span class="count">${f.unread || ""}</span></li>`).join("") +
    (snoozed || mail.folder === "snoozed" ? `<li data-folder="snoozed" class="${!mail.label && !mail.q && mail.folder === "snoozed" ? "active" : ""}">${icoon("klok")}Later<span class="count">${snoozed || ""}</span></li>` : "") +
    `<li data-starred="1" class="${mail.folder === "starred" ? "active" : ""}">${icoon("ster")}Met ster</li>`;
  // Op de telefoon: dezelfde mappen als kleine icoontjes in een smalle balk links van de lijst.
  const strook = [...folders.map((f) => ({ map: f.folder, teken: FOLDERS[f.folder]?.[0] ?? "label", naam: FOLDERS[f.folder]?.[1] ?? f.folder, aantal: f.unread })),
    ...(snoozed || mail.folder === "snoozed" ? [{ map: "snoozed", teken: "klok", naam: "Later", aantal: snoozed }] : []), { map: "starred", teken: "ster", naam: "Met ster" }];
  $("#mapStrook").innerHTML = strook.map(({ map, teken, naam, aantal }) => {
    const aan = !mail.label && !mail.q && mail.folder === map;
    return `<button type="button" class="ghost" ${map === "starred" ? 'data-starred="1"' : `data-folder="${esc(map)}"`} ${aan ? 'aria-current="true"' : ""} title="${esc(naam)}" aria-label="${esc(naam)}${aantal ? `, ${Number(aantal)}` : ""}">${icoon(teken)}${aantal ? "<i></i>" : ""}</button>`;
  }).join("");
  $("#labels").innerHTML = labels.map((l) => `<li data-label="${esc(l)}" class="${mail.label === l ? "active" : ""}">${icoon("label")}${esc(l)}</li>`).join("") || `<li class="muted">Geen</li>`;
}

/** De filters van de lijst die je nu ziet, als adres. */
function mailVraag(limit) {
  const p = new URLSearchParams({ limit: String(limit) });
  if (mail.q) p.set("q", mail.q);
  else if (mail.label) p.set("label", mail.label);
  else if (mail.folder === "starred") p.set("starred", "1");
  else p.set("folder", mail.folder);
  return features.postteam.vraag(p);
}
let mailBeurt = 0;
async function loadMessages(append = false) {
  const beurt = ++mailBeurt, per = features.mailgedrag.aantal(), p = mailVraag(per);
  if (append && mail.items.length) { p.set("before", mail.items.at(-1).date); p.set("beforeId", mail.items.at(-1).id); }
  const postvak = features.postvakken.huidig(), rows = await api("/api/mail/messages?" + p);
  if (postvak !== features.postvakken.huidig() || beurt !== mailBeurt) return; // intussen een andere map gekozen
  features.postvakken.onthoud(rows);
  mail.items = append ? mail.items.concat(rows) : rows;
  $("#moreMail").hidden = rows.length < per;
  drawMessages();
}
/** Stil bijwerken: wat je al had geladen en je plek in de lijst blijven. false = er kwam iets tussen, straks nog eens. */
async function verversMail() {
  const beurt = mailBeurt, oud = mail.items, aantal = Math.min(200, Math.max(features.mailgedrag.aantal(), oud.length)), postvak = features.postvakken.huidig();
  const [rows] = await Promise.all([api("/api/mail/messages?" + mailVraag(aantal)), loadFolders()]);
  if (beurt !== mailBeurt || oud !== mail.items || postvak !== features.postvakken.huidig()) return false;
  features.postvakken.onthoud(rows);
  if (oud.length > aantal && rows.length) mail.items = rows.concat(oud.filter((m) => m.date < rows.at(-1).date)); // verder terug dan de cloud in één keer geeft
  else { mail.items = rows; $("#moreMail").hidden = rows.length < aantal; }
  drawMessages();
}

function drawMessages() {
  const who = (m) => (mail.folder === "sent" ? JSON.parse(m.to_addrs || "[]").map((a) => a.name || a.address).join(", ") : m.from_name || m.from_addr);
  $("#messages").innerHTML = mail.items.map((m) => `
    <li data-id="${m.id}" class="${m.is_read ? "" : "unread"} ${mail.current === m.id ? "active" : ""} ${features.selectie.has(m.id) ? "gekozen" : ""}">
      ${features.selectie.has(m.id) ? `<span class="ava" aria-hidden="true">${icoon("vink")}</span>` : avatar(who(m))}<span class="from">${esc(who(m))}</span>
      <span class="date">${m.is_starred ? icoon("ster", "klein vol ster") : ""}${m.attachment_count ? icoon("bijlage", "klein") : ""}${m.snoozed_until ? `${icoon("klok", "klein")}${features.gemak.comesBack(m.snoozed_until)}` : m.returned ? `${icoon("klok", "klein")}Terug` : fmtDate(m.date)}</span>
      <span class="subj">${features.omgevingen.stip("postvak", m.postvak)}${features.postvakken.merk(m)}${features.postteam.merk(m)}${esc(m.subject)}</span><span class="snip">${esc(m.snippet)}</span>
    </li>`).join("") || `<li class="muted">Geen berichten</li>`;
  if (!mail.items.length) features.mailstart.leeg($("#messages"), mail);
  features.selectie.bar();
}

// ───────── Verplaatsen, met een weg terug ─────────
const VERPLAATST = { archive: "Gearchiveerd.", trash: "Naar de prullenbak.", inbox: "Terug in je inbox." };
/** Verplaatst een bericht en geeft terug hoe je dat ongedaan maakt (ook als het nog zou terugkomen op een later moment). */
async function verplaats(m, naar) {
  const van = m.folder, later = m.snoozed_until, zet = (folder) => api("/api/mail/messages/" + m.id, { method: "PATCH", body: { folder } });
  await zet(naar);
  return async () => { await zet(van); if (later > Date.now()) await api(`/api/mail/messages/${m.id}/snooze`, { method: "POST", body: { until: later } }); };
}
/** De mappen en Vandaag bijwerken; met `lijst` ook de berichten. */
const mailGewijzigd = (lijst) => { if (loaded.mail) { loadFolders().catch(() => {}); if (lijst) loadMessages().catch(() => {}); } return features.vandaag.refresh(); };
/** Een bericht dat je opzij veegt: het gaat meteen uit de lijst, zonder dat je je plek kwijtraakt. */
async function veeg(m, naar) {
  const lijst = mail.items, plek = lijst.findIndex((x) => x.id === m.id), oud = lijst[plek];
  const uitLijst = plek >= 0 && (naar === "trash" || (!mail.q && !mail.label && mail.folder !== "starred"));
  const terug = () => { if (!oud) return; if (mail.items !== lijst) return loadMessages(); if (uitLijst) lijst.splice(plek, 0, oud); else oud.folder = m.folder; drawMessages(); };
  m = { ...m };
  if (uitLijst) lijst.splice(plek, 1); else if (oud) oud.folder = naar;
  if (oud) drawMessages();
  if (mail.current === m.id && uitLijst) sluitBericht();
  try {
    const undo = await verplaats(m, naar);
    melding(VERPLAATST[naar], async () => { await undo(); await terug(); mailGewijzigd(); });
    await mailGewijzigd(uitLijst && lijst.length < 12 && !$("#moreMail").hidden);
  } catch (err) { melding(err.message); await terug(); await features.vandaag.refresh(); }
}
function veegMail(m) {
  return {
    rechts: features.mailgedrag.veeg("rechts", m, veeg), links: features.mailgedrag.veeg("links", m, veeg),
  };
}
function sluitBericht() {
  mail.current = null;
  const r = $("#reader"); r.className = "reader empty"; r.innerHTML = `<p class="muted">${icoon("mail")}Selecteer een bericht</p>`;
  $("#tab-mail").classList.remove("reading");
}

async function openMessage(id, opmaak = false) {
  mail.current = id;
  const m = Object.assign(await api("/api/mail/messages/" + id), { opmaak });
  features.postvakken.onthoud([m]);
  $$("#messages li").forEach((li) => li.classList.toggle("active", Number(li.dataset.id) === id));
  $("#tab-mail").classList.add("reading");
  features.mailgedrag.open(m);
  const to = JSON.parse(m.to_addrs || "[]").map((a) => a.name ? `${esc(a.name)} &lt;${esc(a.address)}&gt;` : esc(a.address)).join(", ");
  const r = $("#reader");
  r.classList.remove("empty");
  r.innerHTML = `
    <div class="actions">
      <button class="ghost back" data-act="back">${icoon("links")}Terug</button>
      ${features.mailgedrag.volgorde(`<button class="ghost" data-act="reply">${icoon("antwoord")}Beantwoorden</button>`, m.has_others ? `<button class="ghost" data-act="replyAll" title="Allen beantwoorden" aria-label="Allen beantwoorden">${icoon("allen")}Allen</button>` : "")}
      <button class="ghost" data-act="forward">${icoon("doorsturen")}Doorsturen</button>
      <button class="ghost" data-act="archive" title="Archiveren" aria-label="Archiveren">${icoon("archief")}</button>
      ${m.snoozed_until ? "" : ["inbox", "archive"].includes(m.folder) ? `<button class="ghost" data-act="later" title="Later terugzien" aria-label="Later terugzien">${icoon("klok")}</button>` : ""}
      <button class="ghost" data-act="star" title="Ster" aria-label="${m.is_starred ? "Ster weghalen" : "Ster geven"}">${icoon("ster", m.is_starred ? "vol ster" : "")}</button>
      ${features.mailgedrag.knop(m)}
      <button class="ghost danger" data-act="delete" title="Verwijderen" aria-label="Verwijderen">${icoon("prullenbak")}${m.folder === "trash" ? "Definitief" : ""}</button>
      ${m.folder === "spam" ? `<button class="ghost" data-act="notspam" title="Geen spam" aria-label="Geen spam">${icoon("inbox")}Geen spam</button>` : m.folder === "trash" ? `<button class="ghost" data-act="inbox" title="Naar inbox" aria-label="Naar inbox">${icoon("inbox")}Naar inbox</button>` : m.folder === "inbox" || m.folder === "archive" ? `<button class="ghost" data-act="spam" title="Spam" aria-label="Spam">${icoon("spam")}</button>` : ""}
    </div>
    ${(() => { const d = (() => { try { return JSON.parse(m.security?.details || "[]"); } catch { return []; } })().filter((t) => /^Afzender/.test(t)); return d.length ? `<p class="muted"><small>${esc(d[0])}</small></p>` : ""; })()}
    ${m.snoozed_until ? `<p class="note">Komt terug: ${esc(features.gemak.comesBack(m.snoozed_until))}. <button type="button" class="link" data-act="nu">Nu terug in inbox</button></p>` : ""}
    ${features.nieuwsbrieven.regel(m)}
    <h2>${esc(m.subject)}</h2>
    ${features.postteam.plek(m)}
    ${features.mailideeen.plek()}
    <div class="chips labels">${JSON.parse(m.labels || "[]").map((l) => `<button type="button" data-weg="${esc(l)}" aria-label="Label ${esc(l)} weghalen">${icoon("label", "klein")} ${esc(l)} ×</button>`).join("")}<button type="button" data-act="label">+ Label</button>${features.samenvatten.knop()}</div>
    ${features.lezen.kort(m, avatar(m.from_name || m.from_addr), fmtDate(m.date))}
    <div class="meta">${avatar(m.from_name || m.from_addr)}<div><b>${esc(m.from_name || "")}</b> &lt;${esc(m.from_addr)}&gt;<br>Aan: ${to}<br>${fmtFull(m.date)}${features.postvakken.meer() && m.postvak !== features.postvakken.eigen() ? ` in ${esc(features.postvakken.naam(m.postvak))}` : ""}${features.wegwerp.regel(m)}${features.nieuwsbrieven.knop(m)}${features.afdrukken.knop()}</div></div>
    ${m.thread.length > 1 ? `<div class="thread">${m.thread.map((t) => `<div data-id="${t.id}" class="${t.id === m.id ? "cur" : ""}">${fmtDate(t.date)} · ${esc(t.from_name || t.from_addr)}${t.sent_by ? ` (verstuurd door ${esc(t.sent_by)})` : ""}</div>`).join("")}</div>` : ""}
    ${features.bijlagen.rij(m)}
    <div id="inviteCard">${features.gemak.card(m.invite)}</div>
    ${features.mailgedrag.alsTekst(m) ? `<p class="muted"><small><a href="#" id="metOpmaak">Met opmaak tonen</a></small></p>` : ""}
    ${m.body_html && !features.mailgedrag.alsTekst(m)
      ? `<p class="muted" id="imgNote"><small>Externe afbeeldingen zijn geblokkeerd. <a href="#" id="loadImgs">Toch laden</a></small></p><iframe sandbox="allow-popups allow-popups-to-escape-sandbox" referrerpolicy="no-referrer"></iframe>`
      : `<pre>${esc(m.body_text)}</pre>`}`;

  void features.postteam.vul(m); void features.mailideeen.vul(m);
  $("#metOpmaak")?.addEventListener("click", (e) => { e.preventDefault(); openMessage(m.id, true); });
  if (m.body_html && !features.mailgedrag.alsTekst(m)) {
    const frame = $("iframe", r);
    const render = (allowImgs) => {
      const csp = `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data: ${allowImgs ? "https: http:" : ""}; font-src data:">`;
      frame.srcdoc = `<!doctype html><html><head>${csp}<base target="_blank"><style>body{font-family:system-ui,sans-serif;margin:12px;color:#111}</style></head><body>${m.body_html}</body></html>`;
      frame.onload = () => { frame.style.height = Math.max(phoneScreen() ? 120 : 400, frame.contentDocument?.body?.scrollHeight + 40 || 600) + "px"; };
    };
    const meteen = features.mailgedrag.toonAfbeeldingen(m); render(meteen); if (meteen) $("#imgNote").remove();
    else $("#loadImgs").onclick = (e) => { e.preventDefault(); render(true); $("#imgNote").remove(); };
  }

  $$(".thread div", r).forEach((d) => (d.onclick = () => openMessage(Number(d.dataset.id))));
  $("#inviteCard").onclick = async (e) => {
    const b = e.target.closest("[data-invite]"); if (!b) return;
    const box = $("#inviteCard"); $$("button", box).forEach((x) => (x.disabled = true));
    try {
      const note = await features.gemak.answer(m.id, b.dataset.invite), next = await api("/api/mail/messages/" + m.id);
      if (loaded.agenda) loadCalendar().catch(() => {});
      if (box.isConnected) box.innerHTML = features.gemak.card(next.invite, note);
    } catch (err) { $$("button", box).forEach((x) => (x.disabled = false)); $(".error", box).textContent = err.message; }
  };
  r.onclick = async (e) => {
    if (features.bijlagen.tik(e, m) || features.samenvatten.tik(e, m) || features.afdrukken.tik(e, m, fmtFull)) return;
    if (await features.nieuwsbrieven.tik(e, m, () => sluitBericht(), () => openMessage(m.id)) || await features.wegwerp.tik(e, () => openMessage(m.id))) return;
    const weg = e.target.closest("[data-weg]")?.dataset.weg;
    if (weg !== undefined) { await features.postvakken.bulk([m.id], { removeLabel: weg }); loadFolders(); return openMessage(m.id); }
    const act = e.target.closest("[data-act]")?.dataset.act;
    if (!act) return;
    if (act === "label") { if (await features.labels.pick([m.id])) openMessage(m.id); return; }
    if (act === "back" && mail.vanZoeken) { $("#tab-mail").classList.remove("reading"); return history.back(); }
    if (act === "back") { $("#tab-mail").classList.remove("reading"); return; }
    if (act === "reply" || act === "replyAll") {
      const wie = await api(`/api/mail/messages/${m.id}/recipients`).catch((err) => { if (act === "replyAll") melding(err.message); return act === "reply" ? { reply: [m.from_addr] } : null; });
      if (!wie) return;
      return openCompose({ ...(act === "reply" ? { to: wie.reply } : wie.all), subject: /^re:/i.test(m.subject) ? m.subject : "Re: " + m.subject, text: features.mailgedrag.is("citaat", "nee") ? "" : `\n\nOp ${fmtFull(m.date)} schreef ${m.from_name || m.from_addr}:\n` + (m.body_text || "").split("\n").map((l) => "> " + l).join("\n"), replyToId: m.id, postvak: m.postvak, van: features.postvakken.binnenOp(m) });
    }
    if (act === "forward") return openCompose({ subject: "Fwd: " + m.subject, text: `\n\n---------- Doorgestuurd bericht ----------\nVan: ${m.from_name} <${m.from_addr}>\nDatum: ${fmtFull(m.date)}\nOnderwerp: ${m.subject}\n\n${m.body_text || ""}`, forward: m.attachments, postvak: m.postvak });
    if (act === "star") { await api("/api/mail/messages/" + m.id, { method: "PATCH", body: { is_starred: !m.is_starred } }); return openMessage(m.id); }
    if (act === "read") return features.mailgedrag.zetGelezen(m);
    if (act === "later" && !(await features.gemak.snooze(m.id))) return;
    if (act === "nu") await api(`/api/mail/messages/${m.id}/snooze`, { method: "POST", body: { until: null } });
    if (act === "unread") await api("/api/mail/messages/" + m.id, { method: "PATCH", body: { is_read: false } });
    const naar = act === "delete" && m.folder !== "trash" ? "trash" : { archive: "archive", inbox: "inbox" }[act];
    if (naar && naar !== m.folder) { const undo = await verplaats(m, naar); melding(VERPLAATST[naar], async () => { await undo(); mailGewijzigd(true); }); }
    if (act === "spam" || act === "notspam") await api(`/api/mail/messages/${m.id}/spam`, { method: "POST", body: { spam: act === "spam" } });
    if (act === "delete" && m.folder === "trash") { if (!confirm("Definitief verwijderen?")) return; await api("/api/mail/messages/" + m.id, { method: "DELETE" }); }
    const volgende = act === "unread" || mail.vanZoeken ? null : features.mailgedrag.volgende(m.id);
    if (volgende) await openMessage(volgende); else sluitBericht();
    loadMessages(); loadFolders();
  };
}

function openCompose(pre = {}) { return features.mail.open(pre); }

const sluitMappen = () => $(".side").classList.remove("open");
function initMail() {
  const menu = document.createElement("button");
  menu.className = "ghost back icoonknop"; menu.type = "button"; menu.innerHTML = icoon("meer"); menu.setAttribute("aria-label", "Mappen");
  const side = $(".side"), achter = document.createElement("div"); achter.className = "side-achter"; side.after(achter);
  const klapIn = sluitMappen;
  // Op de telefoon heeft het menu drie standen: verborgen, een smalle balk met icoontjes, en helemaal open. Verborgen of smal blijft onthouden.
  const tab = $("#tab-mail"), verberg = (dicht) => { tab.classList.toggle("strook-dicht", dicht); try { localStorage.setItem("mail-menu", dicht ? "dicht" : "smal"); } catch { /* zonder opslag onthouden we het niet */ } };
  try { tab.classList.toggle("strook-dicht", localStorage.getItem("mail-menu") === "dicht"); } catch { /* dan gewoon smal */ }
  menu.onclick = () => { if (tab.classList.contains("strook-dicht")) verberg(false); else side.classList.toggle("open"); };
  $("#strookDicht").onclick = () => { verberg(true); menu.focus(); };
  // Een tik op de open ruimte, naast het menu of in het lege deel ervan, klapt het menu in.
  achter.onclick = klapIn; side.onclick = (e) => { if (e.target === side) klapIn(); };
  document.addEventListener("keydown", (e) => { if (e.key === "Escape" && !$("dialog[open]")) klapIn(); });
  $("#mailSearch").style.display = "flex"; $("#mailSearch").prepend(menu);

  $("#folders").onclick = $("#labels").onclick = $("#mapStrook").onclick = (e) => {
    const li = e.target.closest("li, button"); if (!li) return;
    mail.q = ""; $("#mailQ").value = "";
    mail.label = li.dataset.label ?? null;
    mail.folder = li.dataset.starred ? "starred" : li.dataset.folder ?? mail.folder;
    klapIn();
    loadFolders(); loadMessages();
  };
  // Tik op het rondje om te kiezen; is er iets gekozen, dan kiest een tik op de rest van de regel ook.
  $("#messages").onclick = (e) => { const li = e.target.closest("li[data-id]"); if (!li) return; const id = Number(li.dataset.id); if (features.selectie.on() || e.target.closest(".ava")) features.selectie.toggle(id); else openMessage(id); };
  $("#kiesMail").onclick = () => features.selectie.start();
  $("#labelsBeheer").onclick = () => features.labels.manage();
  veegbaar($("#messages"), "li[data-id]", (li) => { const m = mail.items.find((x) => x.id === Number(li.dataset.id)); return m && veegMail(m); });
  $("#mailSearch").onsubmit = (e) => { e.preventDefault(); mail.q = $("#mailQ").value.trim(); loadFolders(); loadMessages(); };
  $("#moreMail").onclick = () => loadMessages(true);
  $("#composeFab").onclick = () => openCompose();
  $("#compose").onclick = () => { klapIn(); openCompose(); };
  features.gemak.start(); features.mailgedrag.start();
  loadFolders(); loadMessages();
}

// ═════════════ AGENDA ═════════════
const cal = { month: new Date(new Date().getFullYear(), new Date().getMonth(), 1), selected: new Date(), events: [], calendars: [], tasks: [], ...agendaStand((() => { try { return localStorage.getItem("agenda-weergave"); } catch { return null; } })()) };
/** Maand, week of lijst. De knop gaat steeds naar de volgende. */
function agendaStand(stand) { return { week: stand === "week", lijst: stand === "lijst" }; }
const dayKey = (d) => `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;

let calBeurt = 0;
async function loadCalendar() {
  const beurt = ++calBeurt;
  const first = cal.week || cal.lijst ? new Date(cal.selected.getFullYear(), cal.selected.getMonth(), cal.selected.getDate()) : new Date(cal.month), aantal = cal.lijst ? DAGEN : cal.week ? 7 : 42;
  const start = new Date(first); if (!cal.lijst) start.setDate((cal.week ? first.getDate() : 1) - ((first.getDay() - weekStart() + 7) % 7)); // maandag of zondag (Weergave en regio)
  const end = new Date(start); end.setDate(start.getDate() + aantal);
  // Open taken met een datum staan er ook bij (zonder verbinding of tijdens een update gewoon niet).
  const [events, taken] = await Promise.all([api(`/api/events?from=${start.getTime()}&to=${end.getTime()}`), features.agendagedrag.is("taken", "nee") ? null : api(`/api/taken?van=${dagVan(start)}&tot=${dagVan(new Date(end.getTime() - 432e5))}&aantal=200`).catch(() => null)]);
  if (beurt !== calBeurt) return; // intussen opnieuw gevraagd: een ouder antwoord mag het nieuwere niet overschrijven
  cal.events = events.filter((e) => !features.gezin.hidden(e.calendar_id)); cal.tasks = taken?.items ?? [];
  const color = (id) => cal.calendars.find((c) => c.id === id)?.color || "#3f6f4a";

  $("#calGrid").hidden = cal.week || cal.lijst; $("#dayList").hidden = cal.week; $("#dayList").classList.toggle("lijst", cal.lijst); $("#calWeek").hidden = !cal.week; $("#calMode").textContent = cal.week ? "Lijst" : cal.lijst ? "Maand" : "Week";
  for (const [k, l] of [["#calPrev", "Vorige"], ["#calNext", "Volgende"]]) $(k).setAttribute("aria-label", `${l} ${cal.lijst ? "twee weken" : cal.week ? "week" : "maand"}`);
  if (cal.lijst) {
    const laatste = new Date(start), kort = (d) => d.toLocaleDateString("nl-NL", { day: "numeric", month: "short" }); laatste.setDate(start.getDate() + DAGEN - 1);
    $("#calTitle").textContent = `${kort(start)} – ${kort(laatste)}`;
    $("#dayList").innerHTML = lijstHtml({ start, events: cal.events, bounds: dagGrens, tasks: cal.tasks, dag: dagVan, afspraak: afspraakRij, taak: taakRij }); return;
  }
  if (cal.week) {
    const days = Array.from({ length: 7 }, (_, i) => { const d = new Date(start); d.setDate(start.getDate() + i); return d; }), kort = (d) => d.toLocaleDateString("nl-NL", { day: "numeric", month: "short" });
    $("#calTitle").textContent = days[0].getMonth() === days[6].getMonth() ? `${days[0].getDate()} – ${kort(days[6])}` : `${kort(days[0])} – ${kort(days[6])}`; $("#calTitle").title = `Week ${weeknummer(days[3])}`;
    return drawWeek($("#calWeek"), { days, events: cal.events, bounds: dagGrens, tasksOn: (d) => cal.tasks.filter((t) => t.datum === dagVan(d)).length, color, esc, names: dagNamen(), begin: features.agendagedrag.begin() });
  }
  $("#calTitle").textContent = first.toLocaleDateString("nl-NL", { month: "long", ...(phoneScreen() && first.getFullYear() === new Date().getFullYear() ? {} : { year: "numeric" }) });
  const today = dayKey(new Date());
  let html = dagNamen().map((d) => `<div class="dow">${d}</div>`).join("");
  // Op de telefoon geen laatste week die helemaal van de volgende maand is.
  const na5 = new Date(start); na5.setDate(start.getDate() + 35);
  const dagen = phoneScreen() && na5.getMonth() !== first.getMonth() ? 35 : 42;
  for (let i = 0; i < dagen; i++) {
    const d = new Date(start); d.setDate(start.getDate() + i);
    const ds = d.getTime(), de = new Date(d).setDate(d.getDate() + 1);
    const evs = cal.events.filter((e) => dagGrens(e)[0] < de && dagGrens(e)[1] > ds);
    html += `<div class="day ${d.getMonth() !== first.getMonth() ? "other" : ""} ${dayKey(d) === today ? "today" : ""} ${dayKey(d) === dayKey(cal.selected) ? "sel" : ""}" data-ms="${ds}">
      <span class="num">${d.getDate()}</span>${i % 7 || features.agendagedrag.is("weeknummers", "nee") ? "" : `<small class="weeknr" title="Weeknummer">${weeknummer(new Date(d.getFullYear(), d.getMonth(), d.getDate() + 3))}</small>`}
      ${evs.slice(0, 3).map((e) => `<div class="ev" style="background:${color(e.calendar_id)}">${e.all_day ? "" : fmtTime(e.occurrence_start) + " "}${esc(e.title)}</div>`).join("")}
      ${cal.tasks.some((t) => t.datum === dagVan(d)) ? `<div class="ev taak">${icoon("taken", "klein")}${cal.tasks.filter((t) => t.datum === dagVan(d)).length}</div>` : ""}
      ${evs.length > 3 ? `<div class="muted" style="font-size:11px">+${evs.length - 3}</div>` : ""}
    </div>`;
  }
  $("#calGrid").innerHTML = html;
  renderDayList();
}

async function verversAgenda() { await features.gezin.refresh(); cal.calendars = await api("/api/calendars"); await loadCalendar(); }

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
  return `<div class="item" data-i="${cal.events.indexOf(e)}" style="border-left-color:${c?.color || "#3f6f4a"}">
      ${features.omgevingen.stip("agenda", e.calendar_id)}<b>${esc(e.title)}</b> ${e.recurring ? icoon("herhaal", "klein") : ""}<br><small>${e.all_day ? "Hele dag" : fmtTime(e.occurrence_start) + " – " + fmtTime(e.occurrence_end)}${e.location ? " · " + esc(e.location) : ""}${whose}</small>
    </div>`;
}
const taakRij = (t) => `<a class="item taak" href="#taken/${t.id}">${icoon("taken", "klein")}${features.omgevingen.stip("takenlijst", t.lijst)}<b>${esc(t.titel)}</b></a>`;

const toLocalInput = (ms, dateOnly) => {
  const d = new Date(ms - new Date(ms).getTimezoneOffset() * 60000).toISOString();
  return dateOnly ? d.slice(0, 10) : d.slice(0, 16);
};

let afspraakBewaard = null; // wie het venster opende wil weten dat er is opgeslagen (snel toevoegen)
function openEvent(ev, bewaard = null) {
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
  features.reeks.vul(ev, readOnly); features.samenplannen.vul(ev, readOnly); features.videogesprek.vul(readOnly);
  f.elements.calendar_id.value = ev?.calendar_id ?? features.omgevingen.eerste("agenda") ?? (writable.find((c) => c.role === "owner") ?? writable[0])?.id;
  f.elements.occurrence.value = ev?.occurrence_start ?? "";
  showGuests(ev?.id && !readOnly ? ev.id : null, readOnly);
  $("#eventDlg").showModal(); if (ev?.id) zonderToetsenbord($("#eventDlg"));
}
// ───────── Gasten ─────────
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
suggestAddresses($("#eventForm").elements.guests, { api });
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
$("#eventForm").elements.all_day.onchange = (e) => setAllDayInputs(e.target.checked);

$("#eventForm").addEventListener("submit", (e) => { e.preventDefault(); eventAction("save"); });
$("#deleteEvent").onclick = () => eventAction("delete");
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

async function initAgenda() {
  const vast = features.agendagedrag.weergave(); if (vast) Object.assign(cal, agendaStand(vast));
  // De knoppen werken meteen, ook als de agenda's bij een trage verbinding nog onderweg zijn.
  const agendas = api("/api/calendars").then((all) => { cal.calendars = all; });
  $("#calGrid").onclick = (e) => { const d = e.target.closest(".day"); if (!d) return; cal.selected = new Date(Number(d.dataset.ms)); $$(".day").forEach((x) => x.classList.toggle("sel", x === d)); renderDayList(); };
  $("#calGrid").ondblclick = (e) => { if (e.target.closest(".day")) openEvent(); };
  $("#calMode").onclick = () => { const naar = cal.week ? "lijst" : cal.lijst ? "maand" : "week"; Object.assign(cal, agendaStand(naar)); try { localStorage.setItem("agenda-weergave", naar); } catch { /* zonder opslag onthouden we het niet */ } cal.month = new Date(cal.selected.getFullYear(), cal.selected.getMonth(), 1); loadCalendar(); };
  $("#calWeek").onclick = async (e) => {
    if (e.target.closest(".week-ev")) return openItem(e.target.closest(".week-ev"));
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
  const blader = (n) => { if (cal.week || cal.lijst) cal.selected = new Date(cal.selected.getFullYear(), cal.selected.getMonth(), cal.selected.getDate() + (cal.lijst ? DAGEN : 7) * n); else cal.month.setMonth(cal.month.getMonth() + n); loadCalendar(); };
  $("#calPrev").onclick = () => blader(-1);
  $("#calNext").onclick = () => blader(1);
  for (const vlak of ["#calGrid", "#calWeek"]) veegVlak($(vlak), { links: () => blader(1), rechts: () => blader(-1) });
  $("#calToday").onclick = () => { const n = new Date(); cal.month = new Date(n.getFullYear(), n.getMonth(), 1); cal.selected = n; loadCalendar(); };
  $("#newEvent").onclick = async () => { await agendas.catch(() => {}); openEvent(); };
  $("#calList").onclick = features.gezin.calendars;
  await agendas;
  features.gezin.refresh();
  loadCalendar();
}

// ═════════════ FOTO'S ═════════════
// lijst = waar je doorheen bladert: het raster zelf (items) of de zoekresultaten.
const ph = { items: [], lijst: [], done: false, loading: false, filter: "", album: null, index: -1 }; // album: het geopende album (rij uit /api/albums), of null

let fotoBeurt = 0;
/** Een bladzijde foto's met de filters die nu gekozen zijn, na de foto `last`. */
function haalFotos(last, limit = 150, extra = {}) {
  const p = new URLSearchParams({ limit: String(limit), ...extra });
  if (features.photos.search()) p.set("q", features.photos.search());
  if (features.photos.tag()) p.set("tag", features.photos.tag());
  if (features.photos.person?.()) p.set("person", features.photos.person());
  if (ph.filter) p.set(ph.filter, "1");
  if (ph.album) p.set("album", ph.album.id);
  if (last) { p.set("before", last.taken_at); p.set("beforeId", last.id); }
  return api("/api/photos?" + p);
}
const tekenFotos = () => { tekenRaster($("#photoGrid"), ph.items, { esc, stip: features.omgevingen.stipVan, leeg: ph.filter === "trash" ? "De prullenbak is leeg." : ph.album && !ph.filter && !features.photos.search() ? "Dit album is nog leeg." : features.photos.search() ? "Niets gevonden." : "Nog geen foto's. Upload er een paar of importeer je Google Foto's." }); features.fotoselectie.teken(); };

async function loadPhotos(reset = false) {
  if (!reset && (ph.loading || ph.done)) return;
  const beurt = ++fotoBeurt;
  ph.loading = true;
  if (reset) { features.fotoselectie.stop(); ph.items = []; ph.done = false; $("#photoGrid").innerHTML = ""; }
  try {
    const rows = await haalFotos(ph.items.at(-1));
    if (beurt !== fotoBeurt) return; // intussen een ander filter gekozen
    ph.done = rows.length < 150;
    ph.items.push(...rows);
    tekenFotos();
  } catch (err) {
    if (beurt === fotoBeurt && !ph.items.length) $("#photoGrid").innerHTML = `<p class="muted">${esc(err.message)}</p>`;
  } finally { if (beurt === fotoBeurt) ph.loading = false; }
}

/** Stil bijwerken: nieuwe foto's komen erbij en je blijft staan waar je was. false = er kwam iets tussen, straks nog eens. */
async function verversFotos() {
  if (!loaded.fotos) return;
  if (ph.loading) return false;
  const beurt = fotoBeurt, aantal = Math.max(150, ph.items.length), rows = [];
  await features.gezin.refresh();
  if (ph.album) fillAlbums(await api("/api/albums"));
  features.photos.tags(); void features.herinneringen.ververs();
  let done = false;
  while (!done && rows.length < aantal) {
    if (beurt !== fotoBeurt) return false;
    const vraag = Math.min(500, aantal - rows.length), deel = await haalFotos(rows.at(-1), vraag);
    rows.push(...deel); done = deel.length < vraag;
  }
  if (beurt !== fotoBeurt) return false;
  ph.items = rows; ph.done = done;
  tekenFotos();
}

function showPhoto(i) {
  if (i < 0 || i >= ph.lijst.length) return;
  ph.index = i;
  const p = ph.lijst[i];
  features.fotokijker.toon(ph.lijst, i);
  features.photos.annotate(p);
  $("#pvBewerk").hidden = !!p.is_video;
  $("#pvAlbum").hidden = ph.lijst === ph.items && ph.album?.role === "read";
  $("#pvInfo").textContent = (phoneScreen() ? [new Date(p.taken_at).toLocaleDateString("nl-NL", { day: "numeric", month: "short", year: "numeric" }), p.description] : [fmtFull(p.taken_at), p.camera, p.description]).filter(Boolean).join(" · ");
  $("#pvFav").innerHTML = icoon("ster", p.is_favorite ? "vol ster" : "");
  $("#pvDownload").href = `/api/photos/${p.id}/download`;
  if (!$("#photoDlg").open) $("#photoDlg").showModal();
  if (ph.lijst === ph.items && i > ph.items.length - 10) loadPhotos();
}

/** De albums zijn (opnieuw) opgehaald: het geopende album bijwerken, of sluiten als het weg is of niet meer gedeeld wordt. */
function fillAlbums(rows) {
  if (!ph.album) return;
  ph.album = rows.find((a) => a.id === ph.album.id) ?? null;
  drawAlbum();
  if (!ph.album) loadPhotos(true);
}
async function showAlbum(id) {
  ph.album = id ? (await api("/api/albums").catch(() => [])).find((a) => a.id === id) ?? null : null;
  $("#uploadStatus").textContent = "";
  drawAlbum(); loadPhotos(true);
}
/** De balk boven een geopend album: terug, naam, foto's erbij zetten, delen en meer. */
function drawAlbum() {
  const a = ph.album, bar = $("#albumBar");
  bar.hidden = !a; $("#photoUpload").hidden = a?.role === "read";
  if (!a) { bar.innerHTML = ""; return; }
  const sub = features.gezin.from(a);
  bar.innerHTML = `<button type="button" class="ghost icoonknop" data-album="terug" aria-label="Terug naar al je foto's">${icoon("links")}</button><h2>${esc(a.name)}${sub ? `<small>${esc(sub)}</small>` : ""}</h2>
    ${a.role === "read" ? "" : `<button type="button" class="ghost" data-album="erbij" aria-label="Foto's toevoegen">${icoon("plus")}<span>Foto's toevoegen</span></button>`}
    ${a.role === "owner" ? `<button type="button" class="ghost" data-album="delen" aria-label="Album delen">${icoon("delen")}<span>Delen</span></button>` : ""}<button type="button" class="ghost icoonknop" data-album="meer" aria-label="Meer">${icoon("puntjes")}</button>`;
}

async function uploadFiles(files) {
  const list = [...files], album = ph.album;
  if (album?.role === "read") return; // slepen naar een album dat je alleen mag bekijken
  let done = 0, added = 0, dup = 0, wacht = 0; const naar = "/api/photos/upload" + (album ? `?album=${album.id}` : ""), later = features.offline.files;
  for (let i = 0; i < list.length; i += 5) {
    const fd = new FormData();
    for (const f of list.slice(i, i + 5)) { fd.append("lastModified", String(f.lastModified)); fd.append("file", f, f.name); }
    let res = null; try { if (!await later.weg()) res = await api(naar, { method: "POST", body: fd }); } catch (err) { if (err.status && err.status < 502) throw err; if (!(await features.offline.wachtAan())) throw err; }
    if (!res) { res = []; for (const f of list.slice(i, i + 5)) { if (!await later.wachten(f, naar)) throw new Error("De verbinding viel weg. Kies de foto's opnieuw."); wacht++; } }
    for (const r of res) { done++; if (r.duplicate) dup++; else if (r.id) added++; }
    $("#uploadStatus").textContent = `Uploaden… ${done}/${list.length}`;
  }
  $("#uploadStatus").textContent = wacht ? (wacht === 1 ? "Eén foto gaat naar je cloud zodra er verbinding is." : `${wacht} foto's gaan naar je cloud zodra er verbinding is.`) : `${added} toegevoegd${dup ? `, ${dup} stond er al` : ""}`;
  // Is er net iets anders aan het laden, dan haalt dat de nieuwe foto's misschien nog niet op: alles opnieuw.
  if (await verversFotos().catch(() => false) === false) loadPhotos(true);
}

// De knoppen van het fotovenster: ook nodig als je een foto opent vanuit zoeken.
$("#pvPrev").onclick = () => showPhoto(ph.index - 1);
$("#pvNext").onclick = () => showPhoto(ph.index + 1);
$("#pvClose").onclick = () => $("#photoDlg").close();
$("#pvFav").onclick = async () => { const p = ph.lijst[ph.index]; p.is_favorite = p.is_favorite ? 0 : 1; await api("/api/photos/" + p.id, { method: "PATCH", body: { is_favorite: !!p.is_favorite } }); if ($("#photoDlg").open) showPhoto(ph.index); }; // intussen gesloten? Dan niet weer open
$("#pvBewerk").onclick = () => features.fotobewerken.open(ph.lijst[ph.index], (nieuw) => { if (nieuw) { $("#photoDlg").close(); return loadPhotos(true); } showPhoto(ph.index); tekenFotos(); });
$("#pvAlbum").onclick = () => features.gezin.photo(ph.lijst[ph.index], ph.lijst === ph.items ? ph.album?.id : null);
$("#pvDelete").onclick = async () => {
  if (!confirm(`Deze foto naar de prullenbak? Daar blijft hij nog ${me.prullenbak ?? 30} dagen.`)) return;
  const p = ph.lijst[ph.index];
  await api("/api/photos/" + p.id, { method: "DELETE" });
  $("#photoDlg").close();
  if (await verversFotos().catch(() => false) === false) loadPhotos(true);
  if (!$("#tab-zoeken").hidden) features.zoeken.show();
};
document.addEventListener("keydown", (e) => {
  if (!$("#photoDlg").open || e.target.closest?.("input, textarea, select, video")) return; // pijltjes in een tekstveld horen bij de tekst
  if (e.key === "ArrowLeft") showPhoto(ph.index - 1);
  if (e.key === "ArrowRight") showPhoto(ph.index + 1);
});
veegVlak($("#pvMedia"), { links: () => showPhoto(ph.index + 1), rechts: () => showPhoto(ph.index - 1), omlaag: () => $("#pvClose").click() });
$("#photoDlg").addEventListener("close", () => { $("#pvMedia").innerHTML = ""; }); // ook met de terugknop: een filmpje speelt niet door

async function initPhotos() {
  features.photos.tags(); features.photos.onSearch(() => loadPhotos(true)); void features.herinneringen.ververs();
  features.gezin.refresh();
  $("#photoFilter").onchange = (e) => { ph.filter = e.target.value; loadPhotos(true); };
  $("#albumButton").onclick = features.gezin.albums;
  $("#albumBar").onclick = (e) => {
    const b = e.target.closest("[data-album]")?.dataset.album; if (!b) return;
    if (b === "terug") showAlbum(null); else if (b === "erbij") features.gezin.pick(ph.album); else if (b === "delen") features.gezin.shareAlbum(ph.album); else features.gezin.album(ph.album);
  };
  $("#uploadInput").onchange = (e) => uploadFiles(e.target.files);
  $("#photoGrid").onclick = (e) => { const t = e.target.closest(".ph"); if (features.fotoselectie.tik(e)) return; if (t) { ph.lijst = ph.items; showPhoto(Number(t.dataset.i)); } };
  new IntersectionObserver((en) => { if (en[0].isIntersecting) loadPhotos(); }, { root: $("#tab-fotos"), rootMargin: "800px" }).observe($("#photoSentinel"));
  // Slepen & neerzetten
  $("#tab-fotos").addEventListener("dragover", (e) => e.preventDefault());
  $("#tab-fotos").addEventListener("drop", (e) => { e.preventDefault(); uploadFiles(e.dataTransfer.files); });
  loadPhotos(true);
}

const inviteCode = new URLSearchParams(location.search).get("uitnodiging");
if (inviteCode) showInvite(inviteCode); else boot();

// ═════════════ WAAR DRAAI IK (cluster) ═════════════
const FLAGS = { NL: "🇳🇱", DE: "🇩🇪", FI: "🇫🇮", FR: "🇫🇷", PL: "🇵🇱", SE: "🇸🇪", ES: "🇪🇸", AT: "🇦🇹", CH: "🇨🇭", BE: "🇧🇪", DK: "🇩🇰", NO: "🇳🇴", IT: "🇮🇹" };
const STATUS_NL = { provisioning: "wordt aangemaakt", syncing: "synchroniseert", ready: "actief", removing: "wordt verwijderd", removed: "verwijderd", failed: "mislukt" };
const ago = (ms) => { if (!ms) return "nooit"; const s = Math.round((Date.now() - ms) / 1000); return s < 5 ? "nu" : s < 90 ? `${s} s geleden` : s < 5400 ? `${Math.round(s / 60)} min geleden` : `${Math.round(s / 3600)} u geleden`; };
const eur = (n) => n == null ? "" : "€ " + Number(n).toFixed(2).replace(".", ",");
let cluster = null;

/** Telefoon: Waar draai ik in uitklapblokken, met de servers open; de kaart en de technische regels blijven op een groot scherm. */
function foldNodes() {
  const tab = $("#tab-nodes");
  if (!phoneScreen() || tab.dataset.folded) return;
  tab.dataset.folded = "1";
  const box = document.createElement("div");
  box.className = "nodes-fold";
  const part = (title, ...els) => { const h = document.createElement("h3"); h.textContent = title; box.append(h, ...els); };
  part("Servers", $("#nodeCards"));
  part("Stand en kosten", $("#clusterSummary"));
  part("Acties", $(".nodes-head .row-actions"));
  $$(".nodes-cols > section").forEach((s) => box.append(...s.childNodes));
  tab.replaceChildren(box);
  foldSections(box, { open: "Servers" });
}

async function loadCluster() {
  cluster = await api("/api/cluster/status");
  if (!cluster.enabled) return;
  const c = cluster;
  const active = c.nodes.filter((n) => !["removed", "failed"].includes(n.status));
  foldNodes();
  const countries = [...new Set(active.map((n) => n.country).filter(Boolean))];
  const data = active.filter((n) => n.kind === "data").length, witness = active.filter((n) => n.kind === "witness").length;
  const priced = active.filter((n) => n.monthly_cost != null);
  $("#clusterSummary").innerHTML = [
    `<span class="pill ${c.sleeping ? "warn" : "ok"}">${c.sleeping ? "Slaapt" : "Wakker"}</span>`,
    `<span class="pill">Hoofdcloud: <b>${esc(c.nodes.find((n) => n.isLeader)?.place ?? c.leader)}</b></span>`,
    `<span class="pill">${data} ${data === 1 ? "dataserver" : "dataservers"}${witness ? `, ${witness} ${witness === 1 ? "scheidsrechter" : "scheidsrechters"}` : ""}</span>`,
    `<span class="pill">${countries.map((x) => FLAGS[x] || x).join(" ")} ${countries.length} ${countries.length === 1 ? "land" : "landen"}</span>`,
    // Niet elke aanbieder geeft een prijs door; dan geen € 0,00 beweren.
    priced.length ? `<span class="pill">${priced.length < active.length ? "vanaf " : ""}${eur(c.monthlyCost)} / maand</span>` : "",
    c.blobQueue ? `<span class="pill warn">${c.blobQueue} bestanden wachten op upload</span>` : "",
    c.recovery?.oldestPendingAt ? `<span class="pill warn">Oudste upload: ${fmtDate(c.recovery.oldestPendingAt)}</span>` : "",
    c.recovery ? `<span class="pill ${c.recovery.verified ? "ok" : "warn"}">Volledig herstel ${c.recovery.verified ? "gecontroleerd" : "nog niet bevestigd"}${c.recovery.verifiedAt ? " · " + fmtDate(c.recovery.verifiedAt) : ""}</span>` : "",
    ...(c.recovery?.results ?? []).map((r) => `<span class="pill ${r.ok ? "ok" : "warn"}">${esc(r.store)}: ${r.checked ?? "?"} bestanden gecontroleerd, ${r.missing ?? "?"} ontbreken, ${r.damaged ?? "?"} beschadigd · ${r.durationMs ?? "?"} ms</span>`),
  ].join("");

  if ($("#nodeMap")) $("#nodeMap").innerHTML = europeMap(active.map((n) => ({ ...n, status: n.status })));
  $("#nodeCards").innerHTML = active.map((n) => {
    const nooit = n.status === "ready" && !n.isSelf && !n.lastContact, stale = n.status === "ready" && !n.isSelf && (nooit || Date.now() - n.lastContact > 15000);
    const roleText = n.kind === "witness" ? "Scheidsrechter · beslist mee bij storingen" : n.isLeader ? "Hoofdcloud" : "Reserve · houdt alles bij en neemt het over bij een storing";
    return `<div class="node ${n.isLeader ? "leader" : ""} ${stale ? "down" : ""}">
      <div class="top"><span class="flag">${FLAGS[n.country] || icoon("server")}</span><span class="name">${esc(n.place || n.id)}</span></div>
      <div class="meta"><span class="dot ${stale ? "stale" : n.status}"></span>${stale ? nooit ? "nog geen contact" : "onbereikbaar" : STATUS_NL[n.status] || n.status} · ${roleText}<br>
        ${n.monthly_cost != null ? eur(n.monthly_cost) + " per maand · " : ""}${nooit && n.kind === "data" ? "loopt misschien achter" : `contact ${n.isSelf ? "nu (deze server)" : ago(n.lastContact)}`}${n.kind === "data" && n.lag ? ` · ${n.lag} wijzigingen achter` : ""}</div>
      <div class="tech">${esc(n.id)} · ${esc(n.size ?? "")}${n.ipv4 ? " · " + esc(n.ipv4) : ""}${c.update?.nodes?.[n.id]?.version ? " · versie " + esc(c.update.nodes[n.id].version) : ""}</div>
      ${n.mailPortsClosed ? `<p class="warn-text"><small>Mailprogramma's (zoals Thunderbird of Outlook) kunnen deze server niet bereiken: de firewall van deze oudere server laat poort 993 en 465 nog niet door. Vernieuwen zet een nieuwe server op dezelfde plek, met die poorten open; je gegevens gaan vanzelf mee.</small></p>` : ""}
      ${n.status === "ready" ? `<div class="acts">${n.mailPortsClosed ? `<button class="ghost" data-renew="${n.id}">${icoon("ververs")}Vernieuwen</button>` : ""}${n.kind === "data" && !n.isLeader && !stale ? `<button class="ghost" data-hoofd="${n.id}">${icoon("server")}Hoofdcloud maken</button>` : ""}<button class="ghost" data-move="${n.id}">${icoon("verhuis")}Verhuizen</button><button class="ghost danger" data-remove="${n.id}">Opheffen</button></div>` : ""}
    </div>`;
  }).join("");

  $("#storeList").innerHTML = c.stores.map((s) => `<div class="store"><span>${FLAGS[s.country] || icoon("opslag")} <b>${esc(s.name)}</b> · ${s.purpose === "backup" ? "back-up (onveranderbaar)" : "werkkopie"}</span>
    <span class="${s.uploadedSeq != null && c.lastSeq - s.uploadedSeq > 50 ? "error" : "muted"}">${s.uploadedSeq == null ? "?" : c.lastSeq - s.uploadedSeq === 0 ? "bij" : `${c.lastSeq - s.uploadedSeq} achter`}</span></div>`).join("");

  const f = $("#policyForm");
  if (document.activeElement?.form !== f) {
    f.elements.autoHeal.checked = !!c.policy.autoHeal;
    f.elements.terugNaarHoofd.checked = c.policy.terugNaarHoofd !== false;
    for (const k of ["minDataNodes", "witnesses", "autoReplaceAfterMin"]) f.elements[k].value = c.policy[k];
  }
  renderUpdate(c.update);
  const JOB = { update: "Bijwerken", spawn: "Server aanmaken", move: "Verhuizen", remove: "Server opheffen", sleep: "Laten slapen", drill: "Back-up testen", snapshot: "Back-up maken" };
  const JST = { pending: "wacht", running: "bezig", done: "klaar", failed: "mislukt" };
  $("#jobList").innerHTML = c.jobs.map((j) => `<li class="${j.status === "failed" ? "error" : ""}"><time>${fmtDate(j.created)}</time><b>${JOB[j.type] ?? esc(j.type)}</b> · ${JST[j.status] ?? esc(j.status)}${j.error && j.status !== "done" ? " — " + esc(j.error) : ""}</li>`).join("") || `<li class="muted">Niets bezig</li>`;
  $("#eventList").innerHTML = c.events.map((e) => `<li class="${e.level}"><time>${fmtDate(e.ts)}</time>${esc(e.message)}</li>`).join("");
}

function renderUpdate(u) {
  if (!u) return;
  const versions = [...new Set(Object.values(u.nodes).map((n) => n.version).filter(Boolean))];
  const line = features.vorigeversie.regel(u) ?? (u.running ? `Bezig met bijwerken naar <b>${esc(u.running.version ?? u.latest?.version ?? "")}</b>${u.running.current ? ` — nu ${esc(u.running.current)}` : ""}`
    : u.failed ? `<span class="error">Versie ${esc(u.failed.version)} kwam op ${esc(u.failed.node)} niet goed op (${esc(u.failed.error)}).</span> De update is gestopt; je servers draaien gewoon door op de vorige versie.`
    : u.available && u.volgt ? `De servers die meedoen hebben de nieuwste versie. ${u.volgt.map(esc).join(" en ")} antwoordt nu niet en krijgt versie <b>${esc(u.available)}</b> zodra hij weer meedoet.`
    : u.available && u.wacht && u.mode === "auto" ? `${u.wacht.op.length ? `Versie <b>${esc(u.available)}</b> is beschikbaar, maar ${u.wacht.op.map(esc).join(" en ")} antwoordt nu niet.` : `Versie <b>${esc(u.available)}</b> is beschikbaar, maar er is nu geen reserve.`} ${u.wacht.vanzelf > Date.now() ? `Je cloud wacht tot ${fmtDate(u.wacht.vanzelf)} en gaat dan vanzelf verder.` : "Je cloud gaat zo vanzelf verder."} Met <b>Nu bijwerken</b> kan het meteen. Hij is dan een paar minuten weg.`
    : u.available ? `Versie <b>${esc(u.available)}</b> is beschikbaar${u.mode === "auto" ? u.window[1] - u.window[0] >= 24 ? " en wordt binnen een paar minuten geïnstalleerd" : ` en wordt tussen ${u.window[0]}:00 en ${u.window[1]}:00 geïnstalleerd` : ""}.`
    : u.rustig ? "Een nieuwe versie komt vanzelf zodra die een week goed draait." : "Dat is de nieuwste versie.");
  const legacy = Object.entries(u.nodes).filter(([, n]) => n.updater === false).map(([id]) => id);
  $("#updateBox").innerHTML = `<p class="versie-groot">Versie ${versions.map(esc).join(" en ") || esc(u.current)}</p><p>${line}</p>${u.checkError && u.mode !== "uit" ? `<p class="muted"><small>Laatste controle mislukt: ${esc(u.checkError)}</small></p>` : ""}
    ${legacy.length ? `<p class="muted"><small>${legacy.map(esc).join(", ")} ${legacy.length === 1 ? "is" : "zijn"} van vóór het bijwerken op de plek zelf; ${legacy.length === 1 ? "die wordt" : "die worden"} bij een update vervangen door een nieuwe server.</small></p>` : ""}`;
  const f = $("#updateForm");
  if (document.activeElement?.form !== f) {
    f.elements.mode.value = u.mode;
    const win = u.window.join("-"), sel = f.elements.window;
    if (![...sel.options].some((o) => o.value === win)) sel.add(new Option(`Tussen ${u.window[0]}:00 en ${u.window[1]}:00`, win));
    sel.value = win;
  }
  $(".win", f).hidden = f.elements.mode.value !== "auto";
  $("#updateNow").hidden = !(u.available && !u.running && !u.volgt);
  features.vorigeversie.teken(u, loadCluster);
}

function choosePlacement(title, kind) {
  return new Promise((resolve) => {
    const opts = cluster.policy.placement.filter((p) => !p.kind || p.kind === kind);
    if (!opts.length) { alert("Er staan nog geen plaatsingsopties in het beleid (cluster-configuratie)."); return resolve(null); }
    $("#placeTitle").textContent = title;
    $("#placeSelect").innerHTML = `<option value="auto">Automatisch (spreiden over aanbieders en landen)</option>` +
      opts.map((p, i) => `<option value="${i}">${FLAGS[p.country] || ""} ${esc(p.provider)} / ${esc(p.region)} · ${esc(p.size)}</option>`).join("");
    $("#placeHint").textContent = "De nieuwe server haalt zelf de versleutelde data op en sluit aan. Dat duurt meestal een paar minuten.";
    const dlg = $("#placeDlg");
    dlg.returnValue = ""; // anders telt Escape als de vorige keuze
    dlg.onclose = () => resolve(dlg.returnValue === "ok" ? ($("#placeSelect").value === "auto" ? "auto" : opts[Number($("#placeSelect").value)]) : null);
    dlg.showModal();
  });
}

async function startJob(type, params = {}) {
  try { await api("/api/cluster/jobs", { method: "POST", body: { type, params } }); await loadCluster(); }
  catch (e) { alert(e.message); }
}

async function initNodes() {
  $("#addData").onclick = async () => { const p = await choosePlacement("Nieuwe data-node", "data"); if (p) startJob("spawn", { kind: "data", ...(p === "auto" ? {} : p) }); };
  $("#addWitness").onclick = async () => { const p = await choosePlacement("Nieuwe scheidsrechter", "witness"); if (p) startJob("spawn", { kind: "witness", ...(p === "auto" ? {} : p) }); };
  $("#runDrill").onclick = () => startJob("drill");
  $("#runSnapshot").onclick = () => startJob("snapshot");
  $("#sleepCluster").onclick = () => {
    if (confirm("Cluster laten slapen?\n\nAlles wordt versleuteld weggeschreven en daarna worden ALLE servers verwijderd. Je betaalt dan alleen nog voor opslag.\nWekken doe je met: eigen wake")) startJob("sleep");
  };
  $("#nodeCards").onclick = async (e) => {
    const mv = e.target.closest("[data-move]")?.dataset.move, rm = e.target.closest("[data-remove]")?.dataset.remove, rn = e.target.closest("[data-renew]")?.dataset.renew, hf = e.target.closest("[data-hoofd]")?.dataset.hoofd;
    if (hf) {
      const n = cluster.nodes.find((x) => x.id === hf);
      if (n && confirm(`${n.place || hf} de hoofdcloud maken?\n\nJe cloud is een paar tellen niet te gebruiken. De huidige hoofdcloud wordt de reserve.`)) {
        try { await api("/api/cluster/hoofd", { method: "POST", body: { nodeId: hf } }); } catch (err) { alert(err.message); }
        setTimeout(() => loadCluster().catch(() => {}), 5000);
      }
    }
    if (rn) {
      const n = cluster.nodes.find((x) => x.id === rn);
      if (n && confirm(`${rn} vernieuwen?\n\nEr komt een nieuwe server op dezelfde plek (${n.provider} / ${n.region}). Die haalt de gegevens op en neemt het over; daarna verdwijnt de oude. Dat duurt meestal een paar minuten.`))
        startJob("move", { nodeId: rn, to: { provider: n.provider, region: n.region, size: n.size, ...(n.country ? { country: n.country } : {}), kind: n.kind } });
    }
    if (mv) { const n = cluster.nodes.find((x) => x.id === mv); const p = await choosePlacement(`${mv} verhuizen naar…`, n.kind); if (p) startJob("move", { nodeId: mv, ...(p === "auto" ? {} : { to: p }) }); }
    if (rm && confirm(`${rm} verwijderen? Het beleid maakt eventueel automatisch een vervanger.`)) startJob("remove", { nodeId: rm });
  };
  const umsg = (t, ok) => { $("#updateMsg").textContent = t; $("#updateMsg").className = "form-msg " + (ok ? "ok" : "error"); };
  $("#updateForm").onchange = () => { $("#updateForm .win").hidden = $("#updateForm").elements.mode.value !== "auto"; };
  $("#updateForm").onsubmit = async (e) => {
    e.preventDefault();
    const f = e.target;
    try { await api("/api/cluster/update", { method: "POST", body: { mode: f.elements.mode.value, window: f.elements.window.value } }); umsg("Opgeslagen.", true); loadCluster(); }
    catch (err) { umsg(err.message, false); }
  };
  $("#updateCheck").onclick = async (e) => {
    e.target.disabled = true;
    try { const r = await api("/api/cluster/update", { method: "POST", body: { check: true } }); umsg(r.update.available ? `Versie ${r.update.available} is beschikbaar.` : r.update.checkError ? `Kijken mislukt: ${r.update.checkError}` : r.update.rustig ? "Er is nog geen nieuwere versie die een week goed draait." : "Je hebt de nieuwste versie.", !r.update.checkError); loadCluster(); }
    catch (err) { umsg(err.message, false); } finally { e.target.disabled = false; }
  };
  $("#updateNow").onclick = async (e) => {
    if (!confirm("Je servers nu bijwerken?\n\nEén server tegelijk; je cloud blijft gewoon werken. Een server die niet gezond terugkomt, zet zichzelf terug.")) return;
    e.target.disabled = true;
    try { await api("/api/cluster/update", { method: "POST", body: { now: true } }); umsg("Bijwerken gestart.", true); loadCluster(); }
    catch (err) { umsg(err.message, false); } finally { e.target.disabled = false; }
  };
  $("#policyForm").onsubmit = async (e) => {
    e.preventDefault();
    const f = e.target;
    await api("/api/cluster/policy", { method: "PUT", body: { autoHeal: f.elements.autoHeal.checked, terugNaarHoofd: f.elements.terugNaarHoofd.checked, minDataNodes: Number(f.elements.minDataNodes.value), witnesses: Number(f.elements.witnesses.value), autoReplaceAfterMin: Number(f.elements.autoReplaceAfterMin.value) } });
    loadCluster();
  };
  await loadCluster();
  setInterval(() => { if (!$("#tab-nodes").hidden) loadCluster().catch(() => {}); }, 3000);
}


// ═════════════ GEZONDHEID ═════════════
let healthData = null;

async function refreshHealthBanner(fresh = false) {
  try { healthData = await api("/api/health" + (fresh ? "?fresh=1" : "")); } catch { return; }
  const { summary } = healthData;
  // Sleep je net een afspraak, dan zou de regel bovenaan de agenda onder je vinger wegschuiven.
  if ($("#healthBanner").hidden === !!summary.fail && $("#calWeek.sleept")) return setTimeout(refreshHealthBanner, 1000);
  const b = $("#healthBanner"), dot = $("#healthDot");
  const n = summary.fail + summary.warn;
  dot.hidden = !n;
  dot.classList.toggle("fail", summary.fail > 0);
  if (summary.fail) {
    b.hidden = false;
    b.className = "health-banner fail";
    b.innerHTML = `<span>${summary.fail === 1 ? "Er is één probleem" : `Er zijn ${summary.fail} problemen`} met je cloud.</span><a href="#instellingen/gezondheid">Bekijken en oplossen</a>`;
  } else b.hidden = true;
  if (!$("#tab-instellingen").hidden) { renderHealth(); features.menu.bij(); }
}

// Meer en de lijsten daaronder: features/menu.js, met de indeling in shared/menu.js.
const phoneFold = { open: null }; // welk blok open staat bij Telefoon

function renderHealth() { if (healthData) tekenGezondheid(healthData, { lijst: $("#healthList"), kop: $("#healthSummary"), esc }); }

// ═════════════ INSTELLINGEN ═════════════
let settings = null;
const RELAYS = {
  none: { hint: "Je server levert mail zelf af. Dat werkt alleen als je aanbieder poort 25 openzet, en na een verhuizing moet het nieuwe IP-adres eerst vertrouwen opbouwen." },
  scaleway: { host: "smtp.tem.scw.cloud", port: 465, secure: true, hint: "Scaleway Transactional Email (Frankrijk). Gebruikersnaam is je project-ID, wachtwoord een API-sleutel. Controleer de servernaam in je Scaleway-console." },
  brevo: { host: "smtp-relay.brevo.com", port: 587, secure: false, spf: "include:spf.brevo.com", hint: "Brevo (Frankrijk). Gebruikersnaam en SMTP-sleutel vind je onder SMTP & API." },
  custom: { hint: "Elke SMTP-relay die je vertrouwt." },
};

const gmailFold = { open: "Je Gmail-account" }, mailFold = { open: "Adressen" };
/** Een vast onderdeel (uit index.html) één keer in uitklapblokken zetten. */
function foldOnce(sec) {
  const root = $(`.settings-sec[data-sec="${sec}"]`);
  if (phoneScreen() && !root.dataset.folded) { root.dataset.folded = "1"; foldSections(root); }
}

function showSettings(sec) {
  // Beheer van de cloud (gezondheid, mail-instellingen, Gmail, gebruikers) is alleen voor de eigenaar.
  if (!isOwner() && $(`#settingsNav a[data-sec="${sec}"]`)?.hasAttribute("data-owner") || !features.menu.mag(sec)) sec = "meer";
  if (sec === "werkprive") sec = "omgevingen"; // zo heette het eerst
  if (!$(`.settings-sec[data-sec="${sec}"]`)) sec = "meer";
  $$("#settingsNav a").forEach((a) => a.classList.toggle("active", a.dataset.sec === sec));
  $$(".settings-sec").forEach((s) => (s.hidden = s.dataset.sec !== sec));
  // Elk onderdeel heeft bovenaan een weg terug naar waar je vandaan kwam, of naar de lijst waar het in staat.
  features.terug.kop(sec);
  if (sec === "meer" || sec === "hulp") features.menu.tel();
  if (sec === "meer") features.gezin.refresh().then(features.menu.bij);
  if (sec === "gezondheid") healthData ? renderHealth() : refreshHealthBanner();
  if (sec === "tijdmachine") loadTimeMachine();
  if (sec === "importeren") loadUploads();
  if (sec === "gmail") { foldFieldsets($("#gmailForm"), gmailFold); foldOnce(sec); loadGmail(); }
  if (sec === "mail") foldFieldsets($("#mailForm"), mailFold);
  if (sec === "account") foldOnce(sec);
  if (sec === "telefoon") renderPhone();
  if (sec === "gebruikers") { foldFieldsets($("#userForm")); loadUsers(); }
  if (sec === "account") loadAccount();
  if (sec === "weergave") { const box = $("#weergaveBox"); box.innerHTML = weergaveFormulier({ metTaal: true }); weergaveKoppel(box); }
  features.settings(sec);
}

function msg(el, text, ok) { el.textContent = text; el.className = "form-msg " + (ok ? "ok" : "err"); }

async function initSettings() {
  settings = await api("/api/settings");
  initAccount();
  if (isOwner()) initUsers();
  if (settings.owner) initMailSettings();
  if (!canOpenApp && !phone) $("#appQr").innerHTML = await (await fetch("/api/settings/app-qr")).text();
  if (settings.icalUrl) {
    $("#icalUrl").value = settings.icalUrl;
    $("#icalQr").innerHTML = await (await fetch("/api/settings/ical-qr")).text();
  } else $("#icalUrl").value = "Niet beschikbaar (geen agenda-token ingesteld)";
  initImport();
}

// Elke kopieerknop, ook in vensters buiten Instellingen.
document.addEventListener("click", (e) => {
  const id = e.target.closest("[data-copy]")?.dataset.copy;
  if (id) { navigator.clipboard?.writeText($("#" + id).value); e.target.textContent = "Gekopieerd"; }
});

function initMailSettings() {
  const f = $("#mailForm");
  f.elements.mailFrom.value = settings.mailFrom;
  f.elements.alertEmail.value = settings.alertEmail;
  f.elements.spfExtra.value = settings.spfExtra;
  $("#mailGmailNote").hidden = !settings.gmailSend;
  const showOut = () => {
    const { open, perHour, perDay } = settings.mailOut;
    $("#mailOutState").textContent = open ? `Aan. Per gebruiker hooguit ${perHour} ontvangers per uur en ${perDay} per dag.` : "Uit. Mail binnen je cloud werkt gewoon; er gaat niets naar andere adressen, ook geen meldingen.";
    $("#mailOutAsk").hidden = open; $("#mailOutBtn").textContent = open ? "Uitzetten" : "Aanzetten"; $("#mailOutBtn").hidden = false;
  };
  showOut();
  $("#mailOutBtn").onclick = async () => {
    const open = !settings.mailOut.open;
    try {
      const r = await api("/api/security/mail-out", { method: "POST", body: open ? { open, password: $("#mailOutPassword").value, code: $("#mailOutCode").value } : { open } });
      settings.mailOut.open = r.open; $("#mailOutPassword").value = ""; $("#mailOutCode").value = ""; showOut();
      msg($("#mailOutMsg"), r.open ? "Mail naar buiten staat aan." : "Mail naar buiten staat uit.", true);
    } catch (e) { msg($("#mailOutMsg"), e.message); }
  };
  const r = settings.relay;
  const preset = !r ? "none" : r.host === RELAYS.scaleway.host ? "scaleway" : r.host === RELAYS.brevo.host ? "brevo" : "custom";
  f.elements.preset.value = preset;
  if (r) { f.elements.host.value = r.host; f.elements.port.value = r.port; f.elements.user.value = r.user; f.elements.secure.checked = r.secure; }
  const applyPreset = (fill) => {
    const p = f.elements.preset.value, d = RELAYS[p];
    $(".relay-fields").hidden = p === "none";
    $("#relayHint").textContent = d.hint;
    if (fill && d.host) { f.elements.host.value = d.host; f.elements.port.value = d.port; f.elements.secure.checked = d.secure; if (d.spf) f.elements.spfExtra.value = d.spf; }
  };
  applyPreset(false);
  $("#relayPreset").onchange = () => applyPreset(true);
  f.onsubmit = async (e) => {
    e.preventDefault();
    const none = f.elements.preset.value === "none";
    try {
      await api("/api/settings", { method: "PUT", body: {
        mailFrom: f.elements.mailFrom.value, alertEmail: f.elements.alertEmail.value, spfExtra: none ? "" : f.elements.spfExtra.value,
        relay: none ? null : { host: f.elements.host.value, port: Number(f.elements.port.value), user: f.elements.user.value, password: f.elements.password.value || undefined, secure: f.elements.secure.checked },
      } });
      f.elements.password.value = "";
      msg($("#mailMsg"), "Opgeslagen. DNS wordt zo nodig automatisch bijgewerkt.", true);
      refreshHealthBanner(true);
    } catch (err) { msg($("#mailMsg"), err.message, false); }
  };
  $("#testMail").onclick = async () => {
    msg($("#mailMsg"), "Versturen…", true);
    try { const r = await api("/api/settings/test-mail", { method: "POST", body: {} }); msg($("#mailMsg"), `Testbericht verstuurd naar ${r.to}. Kijk of het aankomt (ook in je spammap).`, true); }
    catch (err) { msg($("#mailMsg"), err.message, false); }
  };

  $("#healthRefresh").onclick = async () => { $("#healthRefresh").disabled = true; await refreshHealthBanner(true); $("#healthRefresh").disabled = false; };
  $("#healthList").onclick = async (e) => {
    const fix = e.target.closest("[data-fix]")?.dataset.fix;
    const copy = e.target.closest("[data-copytext]");
    if (copy) { navigator.clipboard?.writeText(copy.dataset.copytext); copy.textContent = "Gekopieerd"; return; }
    if (!fix) return;
    e.target.disabled = true; e.target.textContent = "Bezig…";
    try { const r = await api("/api/health/fix", { method: "POST", body: { action: fix } }); e.target.textContent = "✓"; $("#healthSummary").textContent = r.message; setTimeout(() => refreshHealthBanner(true), 1500); }
    catch (err) { e.target.textContent = "Opnieuw"; e.target.disabled = false; alert(err.message); }
  };
}

// ═════════════ ACCOUNT (iedereen) ═════════════
const fmtBytes = (n) => bytes(n);

function initAccount() {
  $("#pwForm").onsubmit = async (e) => {
    e.preventDefault();
    const next = e.target.elements.next.value;
    try {
      await api("/api/settings/password", { method: "POST", body: { current: e.target.elements.current.value, next, code: e.target.elements.code.value } });
      e.target.reset(); msg($("#pwMsg"), "Wachtwoord gewijzigd.", true);
      window.EigenPhone?.passwordChanged?.(next, isOwner()); // app en Wachtwoorden in Beheer houden het bij
    }
    catch (err) { msg($("#pwMsg"), err.message, false); }
  };
  $("#nameForm").onsubmit = async (e) => {
    e.preventDefault();
    try { await api("/api/account", { method: "PUT", body: { name: e.target.elements.name.value } }); msg($("#nameMsg"), "Opgeslagen.", true); loadAccount(); }
    catch (err) { msg($("#nameMsg"), err.message, false); }
  };
}

async function loadAccount() {
  const a = await api("/api/account").catch(() => null);
  if (!a) return;
  $("#accountWho").textContent = `${a.address}${a.owner ? " · eigenaar van deze cloud" : ""} · in gebruik: ${fmtBytes(a.storage.total)}${a.limit ? ` van ${fmtBytes(a.limit)}` : ""}`;
  if (document.activeElement !== $("#nameForm").elements.name) $("#nameForm").elements.name.value = a.name;
}

// ═════════════ GEBRUIKERS (eigenaar) ═════════════
const USER_STATUS = { invited: "uitgenodigd", disabled: "uitgeschakeld" };
let usersData = null;

function initUsers() {
  const f = $("#userForm");
  const how = () => f.elements.how.value;
  const applyHow = () => {
    $$("[data-how]", f).forEach((el) => (el.hidden = el.dataset.how !== how()));
    f.elements.password.required = how() === "password";
  };
  $("#userHow").onchange = applyHow;
  applyHow();
  f.onsubmit = async (e) => {
    e.preventDefault();
    const body = { name: f.elements.name.value.trim(), localpart: f.elements.localpart.value.trim().toLowerCase() };
    if (how() === "password") body.password = f.elements.password.value; else body.invite = true;
    Object.assign(body, features.bijnieuw.keuzes());
    try {
      const r = await api("/api/users", { method: "POST", body });
      f.reset(); applyHow(); features.bijnieuw.klaar();
      msg($("#userMsg"), `${r.user.name} is toegevoegd: ${r.user.address}.`, true);
      showInviteLink(r.user, r.inviteUrl);
      loadUsers();
    } catch (err) { msg($("#userMsg"), err.message, false); }
  };
  $("#userList").onclick = async (e) => {
    const b = e.target.closest("[data-act]");
    if (!b) return;
    const u = usersData.users.find((x) => x.id === Number(b.dataset.id));
    if (!u) return;
    try {
      if (b.dataset.act === "invite") {
        if (u.status === "active" && !confirm(`Nieuwe uitnodigingslink voor ${u.name}?\n\nHet huidige wachtwoord werkt dan niet meer en ${u.name} wordt overal uitgelogd. Met de link kiest ${u.name} een nieuw wachtwoord.`)) return;
        const r = await api(`/api/users/${u.id}/reset`, { method: "POST", body: {} });
        showInviteLink(u, r.inviteUrl);
      } else if (b.dataset.act === "password") {
        const pw = prompt(`Nieuw wachtwoord voor ${u.name} (minstens 10 tekens).\n\n${u.name} wordt overal uitgelogd en logt daarna in met dit wachtwoord.`);
        if (!pw) return;
        await api(`/api/users/${u.id}/reset`, { method: "POST", body: { password: pw } });
        alert(`Het wachtwoord van ${u.name} is gewijzigd. Geef het persoonlijk door.`);
      } else if (b.dataset.act === "disable") {
        if (!confirm(`${u.name} uitschakelen?\n\n${u.name} kan niet meer inloggen en mail naar ${u.address} wordt geweigerd. Alle gegevens blijven bewaard; je kunt dit later weer aanzetten.`)) return;
        await api(`/api/users/${u.id}`, { method: "PATCH", body: { disabled: true } });
      } else if (b.dataset.act === "enable") {
        await api(`/api/users/${u.id}`, { method: "PATCH", body: { disabled: false } });
      } else if (b.dataset.act === "quota") return features.resources.quota(u, usersData.defaultLimit, loadUsers);
      else if (b.dataset.act === "rol") return features.toegang.rol(u, loadUsers);
      else if (b.dataset.act === "vertrek") return await features.vertrek.vraag(u, loadUsers);
      else if (b.dataset.act === "remove") return removeUser(u);
      loadUsers();
    } catch (err) { alert(err.message); }
  };
}

function showInviteLink(u, url) {
  $("#inviteBox").hidden = !url;
  if (!url) return;
  $("#inviteFor").textContent = `Uitnodiging voor ${u.name}.`;
  $("#inviteLink").value = url;
  $("#inviteBox").scrollIntoView({ block: "nearest" });
}

function removeUser(u) {
  const dlg = $("#removeUserDlg"), f = $("#removeUserForm");
  $("#removeWho").textContent = u.name;
  $("#removeAddr").textContent = u.address;
  $("#removeError").textContent = "";
  f.reset();
  f.onsubmit = async (e) => {
    if (e.submitter?.value !== "ok") return;
    e.preventDefault();
    try {
      await api(`/api/users/${u.id}`, { method: "DELETE", body: { confirm: f.elements.confirm.value } });
      dlg.close();
      loadUsers();
    } catch (err) { $("#removeError").textContent = err.message; }
  };
  dlg.showModal();
}

async function loadUsers() {
  $("#userVeel").onclick = () => features.mensenveel.open(loadUsers);
  usersData = await api("/api/users").catch((err) => { $("#usersLimit").textContent = err.message; return null; });
  if (!usersData) return;
  const d = usersData;
  $("#userDomain").textContent = "@" + d.domain;
  $("#usersLimit").textContent = d.max ? `${d.count} van ${d.max} gebruikers in je abonnement.` : `${d.count} ${d.count === 1 ? "gebruiker" : "gebruikers"}.`;
  $("#userBlocked").hidden = !d.reason;
  $("#userBlocked").textContent = d.reason ?? "";
  $("#userAdd").disabled = !d.canAdd;
  $("#userList").innerHTML = d.users.map((u) => `
    <li class="${u.status === "disabled" ? "off" : ""}">
      <span class="who"><b>${esc(u.name)}</b>${u.owner ? `<span class="pill">eigenaar</span>` : ""}${features.toegang.pil(u)}${USER_STATUS[u.status] ? `<span class="pill warn">${USER_STATUS[u.status]}</span>` : ""}<small>${esc(u.address)}</small></span>
      ${phoneScreen() ? `<details class="acts-more"><summary>${u.owner ? "Bekijken" : "Wijzigen"}</summary>` : ""}<span class="acts">${u.owner ? "" : `
        ${u.status === "disabled" ? `<button class="ghost" data-act="enable" data-id="${u.id}">Weer aanzetten</button>` : `
          <button class="ghost" data-act="invite" data-id="${u.id}">${u.status === "invited" ? "Nieuwe link" : "Uitnodigingslink"}</button>
          <button class="ghost" data-act="password" data-id="${u.id}">Wachtwoord instellen</button>
          <button class="ghost" data-act="disable" data-id="${u.id}">Uitschakelen</button>`}
        <button class="ghost" data-act="rol" data-id="${u.id}">Rol</button>
        <button class="ghost" data-act="quota" data-id="${u.id}">Opslag instellen</button>
        <button class="ghost" data-act="vertrek" data-id="${u.id}">Overdragen en sluiten</button>
        <button class="ghost danger" data-act="remove" data-id="${u.id}">Verwijderen</button>`}</span>
      <span class="meta"><span${u.limit && u.storage.total >= u.limit * .9 ? ' class="warn-text"' : ""}>In gebruik: ${fmtBytes(u.storage.total)}${u.limit ? ` van ${fmtBytes(u.limit)}` : ""}</span><span>mail ${fmtBytes(u.storage.mail)}</span><span>foto's ${fmtBytes(u.storage.photos)}</span><span>bestanden ${fmtBytes(u.storage.files ?? 0)}</span>${u.status === "invited" && u.inviteExpires ? `<span>link geldig tot ${new Date(u.inviteExpires).toLocaleDateString("nl-NL", { day: "numeric", month: "long" })}</span>` : ""}</span>${phoneScreen() ? "</details>" : ""}
    </li>`).join("");
  if (phoneScreen()) oneOpen($$("#userList details"));
  features.bijnieuw.toon(d);
}

// ═════════════ GMAIL ═════════════
const GMAIL_HINTS = {
  uit: "Eigen Cloud werkt los van Gmail.",
  naast: "Je mail blijft bij Google binnenkomen. Eigen Cloud haalt hem elke minuut op, en jij kiest hoe ver terug. Wat je in Gmail leest, archiveert of een ster geeft, zie je hier ook.",
  vangnet: "Je mail komt bij Eigen Cloud binnen. Elke nieuwe mail gaat ook naar Gmail, zodat je daar altijd terug kunt.",
};
let gmail = null, gmailInit = false;

/** De eerste keer ophalen gaat in rondes; ook even tussen twee rondes in is het nog niet klaar. */
const gmailLoopt = (s) => gmail.mode === "naast" && s.initialSync?.total > 0 && s.initialSync.done < s.initialSync.total;
features.verversen.houdBij("gmail", async () => {
  if (!gmail || gmail.mode === "uit") return false;
  gmail.status = (await api("/api/gmail")).status; renderGmailStatus();
  return gmail.status.running || gmailLoopt(gmail.status);
});

function gcalRow(c = { name: "", url: "" }) {
  const li = document.createElement("div");
  li.className = "cal-row";
  li.innerHTML = `<label>Naam<input name="gcalName" value="${esc(c.name)}" placeholder="bijv. Werk"></label>
    <label>Geheim iCal-adres<input name="gcalUrl" value="${esc(c.url)}" placeholder="https://calendar.google.com/calendar/ical/…/basic.ics" spellcheck="false"></label>
    <button type="button" class="ghost danger" title="Niet meer volgen" aria-label="Niet meer volgen">${icoon("sluit")}</button>`;
  $("button", li).onclick = () => li.remove();
  $("#gcalRows").append(li);
}

function applyGmailMode() {
  const f = $("#gmailForm"), mode = f.elements.mode.value || "uit";
  $("#gmailModeHint").textContent = GMAIL_HINTS[mode];
  $$("fieldset[data-show]", f).forEach((fs) => (fs.hidden = !fs.dataset.show.split(" ").includes(mode)));
}

/** De labels uit Gmail; voor de eerste test kennen we alleen het label dat al gekozen is. */
function gmailLabels(labels, chosen) {
  const all = [...new Set([...(chosen ? [chosen] : []), ...labels])];
  $("#gmailForm").elements.scopeLabel.innerHTML = `<option value="">Alle mail</option>` + all.map((l) => `<option value="${esc(l)}"${l === chosen ? " selected" : ""}>${esc(mapNaam(l))}</option>`).join("");
}
const gmailScope = (f) => ({ days: Number(f.elements.scopeDays.value), label: f.elements.scopeLabel.value });

function fillGmail() {
  const f = $("#gmailForm");
  f.elements.scopeDays.innerHTML = periodOptions(gmail.scope.days);
  gmailLabels([...f.elements.scopeLabel.options].map((o) => o.value).filter(Boolean), gmail.scope.label);
  f.elements.mode.value = gmail.mode;
  f.elements.address.value = gmail.address;
  f.elements.password.value = "";
  f.elements.password.placeholder = gmail.hasPassword ? "ongewijzigd" : "16 letters, bijv. abcd efgh ijkl mnop";
  f.elements.sendViaGmail.checked = gmail.sendViaGmail;
  f.elements.apart.checked = gmail.apart;
  f.elements.copySent.checked = gmail.copySent;
  f.elements.copyToInbox.checked = gmail.copyToInbox;
  $("#gcalRows").innerHTML = "";
  gmail.calendars.forEach(gcalRow);
  if (!gmail.calendars.length) gcalRow();
  $("#gmailSyncNow").hidden = gmail.mode === "uit";
  applyGmailMode();
  renderGmailStatus();
}

function renderGmailStatus() {
  const el = $("#gmailStatus"), s = gmail.status;
  el.hidden = gmail.mode === "uit";
  if (el.hidden) return;
  const when = (ms) => (ms ? (new Date(ms).toDateString() === new Date().toDateString() ? fmtTime(ms) : fmtDate(ms) + " " + fmtTime(ms)) : "nog niet");
  const init = gmailLoopt(s) ? s.initialSync : null;
  const nf = (n) => Number(n).toLocaleString("nl-NL");
  const state = s.running ? "Bezig…" : !s.lastRun ? "Wacht op de eerste ronde" : s.error ? "Laatste ronde ging niet goed" : init ? "Bezig…" : "Alles bijgewerkt";
  el.className = "gmail-status" + (s.error && !s.running ? " has-error" : "");
  el.innerHTML = `<div class="phase">${esc(state)}</div>
    <div class="counters">
      ${gmail.mode === "naast"
        ? `<div><b>${nf(s.counts.imported)}</b>mails opgehaald${s.counts.failed ? ` · ${nf(s.counts.failed)} niet leesbaar` : ""}</div><div><b>${nf(s.counts.calendars)}</b>agenda${s.counts.calendars === 1 ? "" : "'s"} gevolgd${s.counts.events ? ` · ${nf(s.counts.events)} afspraken` : ""}</div>`
        : `<div><b>${nf(s.counts.copied)}</b>mails naar Gmail gekopieerd</div>`}
      <div><b>${esc(when(s.lastOk))}</b>laatst gelukt</div>
    </div>
    ${init ? `<div class="initial"><span>Eerste keer ophalen: ${nf(init.done)} van ${nf(init.total)} berichten</span><span class="bar"><i style="width:${Math.floor((init.done / init.total) * 100)}%"></i></span><small class="muted">De nieuwste mail komt eerst. Dit gaat door, ook als je deze pagina sluit.</small></div>` : ""}
    ${gmail.mode === "naast" ? '<a href="#instellingen/overzetten">Wat mist er nog?</a>' : ""}
    ${s.error ? `<p class="form-msg err">${esc(s.error)}</p>` : ""}`;
}

async function loadGmail() {
  if (!gmailInit) initGmail();
  try { gmail = await api("/api/gmail"); } catch { return; }
  fillGmail();
  if (!settings) settings = await api("/api/settings").catch(() => null);
  $("#gmailIcal").value = settings?.icalUrl ?? "Niet beschikbaar (geen agenda-token ingesteld)";
}

function initGmail() {
  gmailInit = true;
  const f = $("#gmailForm");
  $("#gmailMode").onchange = applyGmailMode;
  $("#gcalAdd").onclick = () => { gcalRow(); $$("#gcalRows input[name=gcalName]").at(-1).focus(); };
  $("#gmailTest").onclick = async () => {
    const out = $("#gmailTestMsg");
    msg(out, "Verbinden met Gmail…", true);
    try {
      const r = await api("/api/gmail/test", { method: "POST", body: { address: f.elements.address.value, password: f.elements.password.value || undefined, scope: gmailScope(f) } });
      gmailLabels(r.labels, f.elements.scopeLabel.value);
      msg(out, `Gelukt. In Gmail staan ${r.total.toLocaleString("nl-NL")} berichten.${f.elements.mode.value === "naast" && r.inScope < r.total ? ` Met je keuze hieronder kopieer je er ${r.inScope.toLocaleString("nl-NL")}.` : ""}`, true);
    } catch (err) { msg(out, err.message, false); }
  };
  $("#gmailSyncNow").onclick = async () => {
    try { gmail.status = (await api("/api/gmail/sync", { method: "POST", body: {} })).status; gmail.status.running = true; renderGmailStatus(); }
    catch (err) { msg($("#gmailMsg"), err.message, false); }
  };
  f.onsubmit = async (e) => {
    e.preventDefault();
    const calendars = $$("#gcalRows .cal-row").map((r) => ({ name: $("[name=gcalName]", r).value, url: $("[name=gcalUrl]", r).value })).filter((c) => c.name || c.url);
    try {
      gmail = await api("/api/gmail", { method: "PUT", body: {
        mode: f.elements.mode.value, address: f.elements.address.value, password: f.elements.password.value || undefined,
        sendViaGmail: f.elements.sendViaGmail.checked, copySent: f.elements.copySent.checked, copyToInbox: f.elements.copyToInbox.checked, calendars, scope: gmailScope(f), apart: f.elements.apart.checked,
      } });
      fillGmail();
      features.postvakken.load();
      msg($("#gmailMsg"), gmail.mode === "uit" ? "Opgeslagen. De koppeling staat uit." : "Opgeslagen. De eerste ronde begint meteen.", true);
      settings = await api("/api/settings").catch(() => settings);
      if (settings) $("#mailGmailNote").hidden = !settings.gmailSend;
      refreshHealthBanner(true);
    } catch (err) { msg($("#gmailMsg"), err.message, false); }
  };
}

// ═════════════ IMPORTEREN ═════════════
const CHUNK = 8 * 1024 * 1024;
const pending = new Map(); // naam|grootte → File
const fmtSize = (b) => bytes(Math.max(b, 1000));
let importLoopt = false;

async function loadUploads() {
  features.omgevingen.importKeuze($("#importOmgeving"));
  const ups = await api("/api/import/uploads");
  for (const f of pending.values()) if (!ups.some((u) => u.name === f.name && u.size === f.size)) ups.push({ name: f.name, size: f.size, received: 0, local: true });
  $("#uploadList").innerHTML = ups.map((u) => {
    const pct = Math.floor((u.received / u.size) * 100);
    const waiting = u.received < u.size && !pending.has(u.name + "|" + u.size);
    return `<li><span>${esc(u.name)}</span><span class="size">${fmtSize(u.size)}</span><span class="muted">${u.received >= u.size ? "klaar" : waiting ? "onderbroken — kies het bestand opnieuw" : pct + "%"}</span><span class="bar"><i style="width:${pct}%"></i></span>${u.id ? `<button class="ghost danger" data-remove-upload="${esc(u.id)}">Verwijderen</button>` : ""}</li>`;
  }).join("");
  $("#startImport").disabled = !ups.length || ups.some((u) => u.received < u.size);
  $("#uploadList").onclick = async (e) => { const b = e.target.closest("[data-remove-upload]"); if (!b || !confirm("Deze upload verwijderen?")) return; try { await api(`/api/import/uploads/${b.dataset.removeUpload}`, { method: "DELETE" }); await loadUploads(); } catch (err) { alert(err.message); } };
  const st = await api("/api/import/status");
  if (st.progress) renderImport(st);
  const { vrij } = await api("/api/import/ruimte");
  $("#importRuimte").textContent = ` Je hebt ${fmtSize(vrij)} vrij. Een zip heeft tijdens het importeren ongeveer twee keer zijn eigen grootte nodig.`;
}

async function uploadFile(file) {
  const key = file.name + "|" + file.size;
  pending.set(key, file);
  let meta = await api("/api/import/uploads", { method: "POST", body: { name: file.name, size: file.size } });
  let offset = meta.received;
  while (offset < file.size) {
    const blob = file.slice(offset, offset + CHUNK);
    for (let attempt = 0; ; attempt++) {
      try {
        const r = await fetch(`/api/import/uploads/${meta.id}?offset=${offset}`, { method: "PUT", headers: { "content-type": "application/octet-stream" }, body: blob });
        const j = await r.json();
        if (r.status === 409) { offset = j.received; break; }
        if (!r.ok) throw new Error(j.error);
        offset = j.received;
        break;
      } catch (e) {
        if (attempt >= 5) throw e;
        await new Promise((res) => setTimeout(res, 1000 * 2 ** attempt));
      }
    }
    const li = [...$$("#uploadList li")].find((x) => x.firstElementChild.textContent === file.name);
    if (li) { li.querySelector(".bar i").style.width = Math.floor((offset / file.size) * 100) + "%"; li.children[2].textContent = Math.floor((offset / file.size) * 100) + "%"; }
  }
  pending.delete(key);
}

function initImport() {
  const dz = $("#dropzone");
  const take = async (files) => {
    const list = [...files].filter((f) => /\.(zip|mbox|eml|ics|vcf)$/i.test(f.name));
    if (!list.length) return alert("Kies .zip-bestanden van Google Takeout (of .mbox, .eml, .ics of .vcf).");
    for (const f of list) pending.set(f.name + "|" + f.size, f);
    await loadUploads();
    for (const f of list) { try { await uploadFile(f); } catch (e) { alert(`${f.name}: ${e.message}`); } }
    loadUploads();
  };
  $("#takeoutInput").onchange = (e) => take(e.target.files);
  dz.addEventListener("dragover", (e) => { e.preventDefault(); dz.classList.add("over"); });
  dz.addEventListener("dragleave", () => dz.classList.remove("over"));
  dz.addEventListener("drop", (e) => { e.preventDefault(); dz.classList.remove("over"); take(e.dataTransfer.files); });
  $("#startImport").onclick = async () => {
    try { await api("/api/import/start", { method: "POST", body: { map: $("#importMap").value, omgeving: Number($("#importOmgeving select").value) || undefined } }); await kijkImport(); }
    catch (e) { alert(e.message); }
  };
}

async function kijkImport() {
  const st = await api("/api/import/status"), liep = importLoopt;
  renderImport(st);
  if (liep && !st.running) await loadUploads();
  return st.running;
}
features.verversen.houdBij("importeren", (knop) => (knop ? loadUploads() : kijkImport()));

function renderImport(st) {
  const p = st.progress, el = $("#importProgress");
  importLoopt = !!st.running;
  if (!p) return;
  const open = !!el.querySelector(".import-mis[open]");
  el.hidden = false;
  const phase = st.error ? `Gestopt: ${st.error}` : st.stil ? "Stilgezet door de eigenaar van je cloud. Wat al binnen is blijft staan." : st.wachtTot ? `Wacht even omdat je cloud onverwacht stopte. Gaat verder om ${new Date(st.wachtTot).toLocaleTimeString("nl-NL", { hour: "numeric", minute: "2-digit" })}.` : st.running ? `Bezig met ${p.phase}${p.file ? ` — ${p.file}` : ""}…` : "Klaar met importeren";
  el.innerHTML = `<div class="phase">${esc(phase)}</div>
    <div class="counters"><div><b>${p.mail.added}</b>mails${p.mail.skipped ? ` · ${p.mail.skipped} al aanwezig` : ""}</div>
    <div><b>${p.calendar.added + p.calendar.updated}</b>afspraken in ${p.calendar.calendars} agenda${p.calendar.calendars === 1 ? "" : "'s"}</div>
    <div><b>${p.photos.added}</b>foto's en video's${p.photos.duplicates ? ` · ${p.photos.duplicates} al aanwezig` : ""}</div>${p.contacts ? `
    <div><b>${p.contacts.added}</b>contacten${p.contacts.skipped ? ` · ${p.contacts.skipped} al aanwezig` : ""}</div>` : ""}${p.notes ? `
    <div><b>${p.notes.added}</b>notities${p.notes.skipped ? ` · ${p.notes.skipped} al aanwezig` : ""}</div>` : ""}${p.tasks ? `
    <div><b>${p.tasks.added}</b>taken${p.tasks.skipped ? ` · ${p.tasks.skipped} al aanwezig` : ""}</div>` : ""}${p.files ? `
    <div><b>${p.files.added + p.files.updated}</b>bestanden${p.files.skipped ? ` · ${p.files.skipped} al aanwezig` : ""}</div>` : ""}</div>
    ${p.mislukt?.length ? `<details class="import-mis"><summary>Dit ging niet mee</summary><ul>${p.mislukt.map((l) => `<li>${esc(l)}</li>`).join("")}</ul></details>` : ""}
    ${p.log.length ? `<ul>${p.log.slice(-8).map((l) => `<li>${esc(l)}</li>`).join("")}</ul>` : ""}
    ${st.running ? '<button class="ghost danger" data-import-action="cancel">Import stoppen</button>' : ['paused', 'cancelled'].includes(st.status) ? '<button class="ghost" data-import-action="resume">Opnieuw proberen</button>' : ""}`;
  if (open) el.querySelector(".import-mis")?.setAttribute("open", "");
  el.querySelector("[data-import-action]")?.addEventListener("click", async (e) => { try { await api(`/api/import/jobs/${st.id}/${e.target.dataset.importAction}`, { method: "POST", body: {} }); renderImport(await api("/api/import/status")); } catch (err) { alert(err.message); } });
}

// ═════════════ TIJDMACHINE ═════════════
let tmPreview = null;
const toInput = (ms) => new Date(ms - new Date(ms).getTimezoneOffset() * 60000).toISOString().slice(0, 19);

async function loadTimeMachine() {
  const info = await api("/api/timemachine");
  const body = $("#tmBody");
  if (!info.available) { body.innerHTML = `<p class="empty-note">${esc(info.reason)}</p>`; return; }
  const def = Date.now() - 864e5;
  body.innerHTML = `
    <form class="tm-pick" id="tmForm">
      <label>Hoe zag het eruit op<input type="datetime-local" name="at" step="1" min="${toInput(info.oldest)}" max="${toInput(Date.now())}" value="${toInput(Math.max(def, info.oldest))}" required></label>
      <button class="primary">Bekijken</button>
    </form>
    <div class="chips"><button data-ago="3600000">1 uur geleden</button><button data-ago="86400000">Gisteren</button><button data-ago="604800000">Vorige week</button><button data-ago="2592000000">Vorige maand</button></div>
    <p class="muted"><small>Terug tot ${fmtFull(info.oldest)}.</small></p>
    <div id="tmResult" class="tm-result"></div>`;
  const f = $("#tmForm");
  $(".chips", body).onclick = (e) => { const ago = e.target.dataset.ago; if (ago) { f.elements.at.value = toInput(Math.max(info.oldest, Date.now() - Number(ago))); f.requestSubmit(); } };
  f.onsubmit = async (e) => {
    e.preventDefault();
    const out = $("#tmResult");
    out.innerHTML = `<p class="muted">Back-up van dat moment wordt opgehaald en vergeleken…</p>`;
    try {
      tmPreview = await api("/api/timemachine/preview", { method: "POST", body: { at: new Date(f.elements.at.value).getTime() } });
      renderTm();
    } catch (err) { out.innerHTML = `<p class="form-msg err">${esc(err.message)}</p>`; }
  };
}

function renderTm() {
  const { items, counts, at, id } = tmPreview;
  const total = Object.values(counts).reduce((a, b) => a + b, 0);
  const out = $("#tmResult");
  if (!total) { out.innerHTML = `<p class="empty-note">Op ${fmtFull(at)} was alles hetzelfde als nu. Er is niets terug te halen.</p>`; return; }
  out.innerHTML = `<p>Op <b>${fmtFull(at)}</b> was er dit dat nu ontbreekt of anders is. Kies wat je terug wilt.</p>
    ${items.messages.length ? `<div class="tm-group"><h3>Mails <button type="button" class="ghost" data-all="m">alles</button></h3><ul class="tm-items">${items.messages.map((m) => `<li><label><input type="checkbox" data-m="${m.id}"><span><b>${esc(m.subject)}</b><br><small class="muted">${esc(m.from_name || m.from_addr)} · ${fmtDate(m.date)}</small></span><span class="why">${features.tijdmachine.waarom(m.reason)}</span></label></li>`).join("")}</ul></div>` : ""}
    ${items.events.length ? `<div class="tm-group"><h3>Afspraken <button type="button" class="ghost" data-all="e">alles</button></h3><ul class="tm-items">${items.events.map((e) => `<li><label><input type="checkbox" data-e="${esc(e.uid)}"><span><b>${esc(e.title)}</b><br><small class="muted">${e.all_day ? new Date(e.start).toLocaleDateString("nl-NL", { dateStyle: "medium" }) : fmtFull(e.start)}</small></span><span class="why">${features.tijdmachine.waarom(e.reason)}</span></label></li>`).join("")}</ul></div>` : ""}
    ${items.photos.length ? `<div class="tm-group"><h3>Foto's <button type="button" class="ghost" data-all="p">alles</button></h3><div class="tm-photos">${items.photos.map((p) => `<label title="${esc(p.filename)} · ${features.tijdmachine.waarom(p.reason)}"><input type="checkbox" data-p="${p.id}">${p.has_thumb ? `<img loading="lazy" src="/api/timemachine/${id}/photos/${p.id}/thumb" alt="">` : `<small>${esc(p.filename)}</small>`}</label>`).join("")}</div></div>` : ""}
    ${items.files?.length ? `<div class="tm-group"><h3>Bestanden <button type="button" class="ghost" data-all="b">alles</button></h3><ul class="tm-items">${items.files.map((b) => `<li><label><input type="checkbox" data-b="${b.id}"><span><b>${esc(b.name)}</b><br><small class="muted">${fmtSize(b.size)} · ${fmtDate(b.updated)}</small></span><span class="why">${features.tijdmachine.waarom(b.reason)}</span></label></li>`).join("")}</ul></div>` : ""}
    ${features.tijdmachine.groepen(items)}
    <div class="tm-actions"><button class="primary" id="tmRestore" disabled>Terugzetten</button><span class="muted" id="tmCount"></span></div>`;
  const update = () => {
    const n = $$("input[type=checkbox]:checked", out).length;
    $("#tmRestore").disabled = !n;
    $("#tmRestore").textContent = n ? `${n} terugzetten` : "Terugzetten";
  };
  out.onchange = update;
  out.onclick = async (e) => {
    const all = e.target.dataset.all;
    if (all) { const boxes = $$(`[data-${all}]`, out).filter((x) => x.tagName === "INPUT"); const on = boxes.some((b) => !b.checked); boxes.forEach((b) => (b.checked = on)); update(); }
    if (e.target.id === "tmRestore") {
      e.target.disabled = true; e.target.textContent = "Bezig…";
      const pick = (k) => $$(`input[data-${k}]:checked`, out).map((x) => x.dataset[k]);
      try {
        const r = await api("/api/timemachine/restore", { method: "POST", body: { id, messages: pick("m").map(Number), events: pick("e"), photos: pick("p").map(Number), files: pick("b").map(Number), contacts: pick("c"), notes: pick("n").map(Number), tasks: pick("t").map(Number) } });
        out.innerHTML = `<p class="form-msg ok">${esc(features.tijdmachine.verslag(r.restored))}</p>`;
      } catch (err) { e.target.disabled = false; e.target.textContent = "Opnieuw proberen"; alert(err.message); }
    }
  };
}

// ═════════ Android-app: wat alleen op de telefoon kan ═════════

const phone = window.EigenPhone ?? null;
// In de app: bij Agenda en Foto's kun je wisselen tussen je cloud en wat op deze telefoon staat (Google-agenda, galerij).
if (phone && typeof phone.openOnPhone === "function") {
  $$(".where").forEach((w) => {
    w.hidden = false;
    w.querySelector("[data-onphone]").onclick = (e) => phone.openOnPhone(e.currentTarget.dataset.onphone);
  });
}
if (phone) {
  document.documentElement.classList.add("in-app");
  window.addEventListener("eigenphone", (e) => {
    if (e.detail?.type === "updateStand") return; // de strook onderin (features/bijwerken.js)
    if (e.detail?.type === "update") phoneUpdateMsg = e.detail.error ?? (e.detail.installing ? `Versie ${e.detail.installing} wordt opgehaald en geïnstalleerd…` : e.detail.available ? "" : "Je hebt de nieuwste versie.");
    if (!$("#phoneApp").closest(".settings-sec").hidden) renderPhone();
  });
}
let phoneUpdateMsg = "";
let phoneAskScope = false, phoneWas = "";
// Hoeveel foto's er nog naar je cloud moeten, loopt mee zolang je kijkt. Alleen opnieuw tekenen als er iets veranderde.
if (phone) features.verversen.houdBij("telefoon", () => {
  const nu = phone.info(); if (phoneAskScope || nu === phoneWas) return JSON.parse(nu)?.backup?.pending > 0;
  renderPhone(); return true;
});

const when = (ms) => {
  if (!ms) return "nog niet";
  const d = new Date(ms), today = new Date().toDateString();
  const hm = d.toLocaleTimeString("nl-NL", { hour: "2-digit", minute: "2-digit" });
  return d.toDateString() === today ? `vandaag ${hm}` : `${d.toLocaleDateString("nl-NL", { day: "numeric", month: "short" })} ${hm}`;
};

function renderPhone() {
  if (!phone) {
    api("/app/update.json").then((u) => { $("#apkLine").hidden = false; $("#apkNone").hidden = true; $("#apkVersion").textContent = `versie ${u.version}`; }).catch(() => {});
    return;
  }
  $("#phoneWeb").hidden = true;
  const box = $("#phoneApp");
  box.hidden = false;
  let i;
  try { phoneWas = phone.info(); i = JSON.parse(phoneWas); } catch { return; }
  if (!i) return;
  const b = i.backup, sw = (flag, on, label, sub = "") =>
    `<label class="switch"><input type="checkbox" data-flag="${flag}" ${on ? "checked" : ""}><span><b>${label}</b>${sub ? `<small>${sub}</small>` : ""}</span></label>`;
  // Alleen wat je moet weten: niet dat hij later verder gaat of net pas aan staat.
  const stuck = b.state === "verbinding weg" ? "Je cloud was even niet bereikbaar; de app probeert het straks weer" : /^(Log opnieuw|Je cloud heeft)/.test(b.state ?? "") ? b.stateText ?? b.state : "";
  const backupLine = !b.photos ? "" : b.blocker ? `<p class="phone-state warn">${esc(b.blocker)}${b.pending > 0 ? ` · nog ${b.pending} te gaan` : ""}</p>`
    : `<p class="phone-state${stuck ? " warn" : ""}">${stuck ? `${esc(stuck)} · ` : ""}${b.pending > 0 ? `Nog ${b.pending} te gaan · ` : b.failed ? "" : "Alles staat erin · "}laatste back-up ${when(b.last)}${b.failed ? ` · ${b.failed} ${b.failed === 1 ? "bestand kon" : "bestanden konden"} niet mee` : ""}</p>`;
  box.innerHTML = `
    ${features.wissel.uitleg()}
    ${i.backgroundLogin ? "" : `<p class="note">Log hier één keer in en sluit de app niet af met uitloggen: dan kan de app op de achtergrond je foto's, agenda en mail bijwerken.</p>`}
    ${i.backgroundLogin && i.sync?.error ? `<p class="phone-state warn">${esc(i.sync.error)}</p>` : ""}
    <div class="phone-block">
      <h3>Foto's en video's</h3>
      ${phoneAskScope ? `<div class="phone-ask"><p>Wat moet er naar je cloud?</p>
        <div class="row-actions"><button class="primary" data-scope="all">Alles, ook wat er al op staat</button><button class="ghost" data-scope="now">Alleen nieuwe foto's</button></div></div>`
      : sw("backupPhotos", b.photos, "Automatisch in je cloud zetten", "Nieuwe foto's gaan binnen een paar minuten naar je cloud. Dubbele worden overgeslagen.")}
      ${b.photos ? `<div class="phone-sub">
        ${sw("backupVideos", b.videos, "Ook video's")}
        ${sw("backupWifiOnly", b.wifiOnly, "Alleen via wifi")}
        ${sw("backupChargingOnly", b.chargingOnly, "Alleen tijdens opladen")}
        ${backupLine}
        <div class="row-actions"><button class="ghost" id="phoneSync">Nu bijwerken</button>${b.mappen && typeof phone.openOnPhone === "function" ? '<button class="ghost" id="phoneMappen">Mappen en ruimte</button>' : ""}</div></div>` : ""}
      <p class="muted"><small>Je kunt ook vanuit de galerij of een andere app <b>Delen → Eigen Cloud</b> kiezen. Met <b>Bestanden in Eigen Cloud</b> gaat elk soort bestand naar Bestanden.</small></p>
    </div>
    <div class="phone-block">
      <h3>Agenda</h3>
      ${sw("calendar", i.calendar.on, "In de agenda-app van je telefoon", "In twee richtingen: wat je in de agenda-app maakt, wijzigt of verwijdert in de agenda Eigen Cloud, staat binnen een kwartier ook in je cloud. Een herhalende afspraak wijzig je hier.")}
      ${i.calendar.on ? `<p class="phone-state${i.calendar.error ? " warn" : ""}">${i.calendar.error ? esc(i.calendar.error) : `${i.calendar.count} afspraken · bijgewerkt ${when(i.calendar.last)}`}</p>` : ""}
    </div>
    ${i.contacts ? `<div class="phone-block">
      <h3>Contacten</h3>
      ${sw("contacts", i.contacts.on, "In de contacten-app van je telefoon", "In twee richtingen, onder het account Eigen Cloud: wat je daar maakt, wijzigt of verwijdert, staat binnen een kwartier ook in je cloud. Per contact gaan naam, mailadres en telefoonnummer mee.")}
      ${i.contacts.on ? `<p class="phone-state${i.contacts.error ? " warn" : ""}">${i.contacts.error ? esc(i.contacts.error) : `${i.contacts.count} contacten · bijgewerkt ${when(i.contacts.last)}`}</p>` : ""}
    </div>` : ""}
    ${typeof phone.widget === "function" ? `<div class="phone-block">
      <h3>Widgets</h3>
      <p>Je agenda en taken op het beginscherm van je telefoon. Taken vink je daar meteen af.</p>
      <div class="row-actions"><button class="ghost" data-widget="agenda">Agenda erbij</button><button class="ghost" data-widget="taken">Taken erbij</button>${typeof phone.klok === "function" && me?.onderdelen?.includes("werk") ? '<button class="ghost" data-widget="klok">Stopwatch erbij</button>' : ""}</div>
    </div>` : ""}
    <div class="phone-block">
      <h3>Meldingen</h3>
      ${i.notify.all === undefined ? `${sw("notifyMail", i.notify.mail, "Nieuwe mail")}
      ${i.notify.tasks === undefined ? "" : sw("notifyTasks", i.notify.tasks, "Herinneringen van taken")}
      ${sw("notifyHealth", i.notify.health, "Als er iets mis is met je cloud")}` : `${sw("notify", i.notify.all, "Meldingen op deze telefoon")}
      <div class="row-actions"><a class="btn ghost" href="#instellingen/meldingen">Kiezen waarvan en wanneer</a></div>`}
      ${!i.notify.permitted && (i.notify.all || i.notify.mail || i.notify.health || i.notify.tasks) ? `<p class="phone-state warn">Meldingen staan uit voor deze app in de instellingen van je telefoon.</p>` : ""}
      ${i.push ? `${sw("push", i.push.on, "Direct melden", i.push.available ? `Via ${esc(i.push.distributor)}: nieuwe mail en andere meldingen binnen een paar seconden in plaats van na een kwartier. Er gaat alleen een versleuteld seintje mee, geen inhoud.` : "Installeer eerst een app voor directe meldingen, zoals ntfy (via F-Droid). Kies daarin bij voorkeur een server in Europa.")}
      ${i.push.on ? `<p class="phone-state${i.push.state && !i.push.connected ? " warn" : ""}">${esc(i.push.connected ? "Verbonden: je cloud meldt alles direct." : i.push.state || "Bezig met aanmelden…")}</p>` : ""}` : ""}
      <p class="muted"><small>${i.push?.on && i.push.connected ? "Daarnaast kijkt de app elk kwartier zelf, voor het geval een seintje niet aankomt." : "Zonder Google-diensten kijkt de app zelf elk kwartier, en meteen als je hem opent. Een melding kan dus tot een kwartier later komen."}</small></p>
    </div>
    ${features.appslot.blok(i.slot)}
    <div class="phone-block">
      <h3>App</h3>
      <p>Versie van de app: <b>${esc(i.version)}</b>${features.bijwerken.nu() ? `<br>Versie van je cloud: <b>${esc(features.bijwerken.nu())}</b>` : ""}</p>
      ${i.updates.status.available ? `<p><b>Versie ${esc(i.updates.status.available)} van de app is beschikbaar</b></p>` : ""}
      ${sw("updates", i.updates.on, "Automatisch bijwerken", "Nieuwe versies komen van je eigen project op GitHub, niet uit de Play Store.")}
      ${i.updates.on ? `<div class="phone-sub">
        ${sw("autoInstall", i.updates.status.auto, "Zelf installeren via wifi", "Zonder tik vanaf Android 12, na de eerste keer.")}
        ${i.updates.status.auto && !i.updates.status.canInstall ? `<p class="phone-state warn">Android moet Eigen Cloud nog toestaan om updates te installeren.</p>
          <div class="row-actions"><button class="primary" id="phoneAllow">Toestaan</button></div>` : ""}
      </div>` : ""}
      <div class="row-actions">${i.updates.status.available ? `<button class="primary" id="phoneInstall">Nu bijwerken</button>` : ""}<button class="ghost" id="phoneCheck">Zoeken naar nieuwe versie</button>${typeof phone.whatsNew === "function" ? `<button class="ghost" id="phoneNews">Wat is er nieuw</button>` : ""}</div>
      ${phoneUpdateMsg || i.updates.status.error ? `<p class="phone-state${i.updates.status.error && !phoneUpdateMsg ? " warn" : ""}">${esc(phoneUpdateMsg || i.updates.status.error)}</p>` : ""}
      <p><button class="link danger" id="phoneForget">Deze telefoon loskoppelen</button>${typeof phone.resetApp === "function" ? ` · <a href="https://appassets.androidplatform.net/start.html#over">Over deze app en opnieuw instellen</a>` : ""}</p>
    </div>`;
  if (phoneScreen()) {
    // Elk onderdeel (foto's, agenda, contacten …) een uitklapblok, met rechts of het aan staat.
    const stand = { "Foto's en video's": b.photos, Agenda: i.calendar.on, Contacten: i.contacts?.on, Meldingen: i.notify.all ?? (i.notify.mail || i.notify.health), "Slot op de app": i.slot?.on && i.slot.kan };
    box.querySelectorAll(".phone-block").forEach((bl) => {
      const h = bl.querySelector("h3");
      if (h.textContent in stand) h.dataset.state = stand[h.textContent] ? "Aan" : "Uit";
      bl.replaceWith(...bl.childNodes);
    });
    foldSections(box, phoneFold);
  }
  box.querySelectorAll("[data-flag]").forEach((el) => el.onchange = () => {
    if (el.dataset.flag === "backupPhotos" && el.checked && !b.last && !phoneAskScope) { phoneAskScope = true; return renderPhone(); }
    phone.set(el.dataset.flag, el.checked);
  });
  box.querySelectorAll("[data-scope]").forEach((el) => el.onclick = () => { phoneAskScope = false; phone.backupFrom(el.dataset.scope); phone.set("backupPhotos", true); });
  $("#phoneSync")?.addEventListener("click", (e) => { phone.syncNow(); e.target.textContent = "Bezig…"; e.target.disabled = true; setTimeout(renderPhone, 4000); });
  $("#phoneMappen")?.addEventListener("click", () => phone.openOnPhone("fotos"));
  box.querySelectorAll("[data-widget]").forEach((el) => el.onclick = () => phone.widget(el.dataset.widget));
  $("#phoneCheck").onclick = (e) => { e.target.textContent = "Bezig…"; e.target.disabled = true; phoneUpdateMsg = ""; phone.checkUpdate(); };
  $("#phoneInstall")?.addEventListener("click", (e) => { e.target.textContent = "Bezig…"; e.target.disabled = true; phone.installUpdate(); });
  $("#phoneAllow")?.addEventListener("click", () => phone.allowInstalls());
  $("#phoneNews")?.addEventListener("click", () => phone.whatsNew());
  $("#phoneForget").onclick = () => { if (features.wissel.loskoppelen()) phone.forget(); };
}
