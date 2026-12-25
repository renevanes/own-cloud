// Eigen Cloud Dienst — beheer voor medewerkers van de aanbieder. Gewoon JavaScript, geen bouwstap.
// Praat met /v1/admin/… met "Authorization: Staff <token>". Zie BROKER.md (Beheer door de aanbieder).

import { kort, bladeren } from "./kort.js";
import { icoon, vulIconen } from "./iconen.js";
import { volgKnoppen } from "./knopiconen.js";
import { TALEN } from "./shared/talen.js";
import { clouds, klantWerk } from "./clouds.js";
import { klantRegels, regels } from "./regels.js";
import { prijs } from "./prijs.js";
import { opslagAanbod, ruimteKlant } from "./ruimte.js";
import { hulpAanbod } from "./apart.js";
import { collectief, klus, klussen } from "./samen.js";
import { hulpvragen, hulpvraag, antwoorden } from "./hulp.js";
import { wederverkopers, wederverkoper } from "./wederverkopers.js";
import { eigen, eigenKlant, eigenVragen, eigenVraag, eigenUitnodigingen, eigenBerichten, eigenAandeel } from "./eigen.js";
vulIconen();
volgKnoppen();

const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const root = $("#root");

// ───────── Opmaak ─────────

const euro = (v) => {
  if (v === null || v === undefined || v === "") return "—";
  const n = typeof v === "object" ? Number(v.value) : Number(v);
  return `${n < 0 ? "-" : ""}€ ${Math.abs(n).toLocaleString("nl-NL", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
};
const dt = (ms) => (ms ? new Date(ms).toLocaleString("nl-NL", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" }) : "—");
const day = (ms) => (ms ? new Date(ms).toLocaleDateString("nl-NL", { day: "numeric", month: "long", year: "numeric" }) : "—");
const dateStr = (s) => (s ? new Date(`${s}T12:00:00`).toLocaleDateString("nl-NL", { day: "numeric", month: "long", year: "numeric" }) : "—");
const MONTHS = ["januari", "februari", "maart", "april", "mei", "juni", "juli", "augustus", "september", "oktober", "november", "december"];
const monthName = (m) => { const [y, mm] = m.split("-").map(Number); return `${MONTHS[mm - 1]} ${y}`; };
const bytes = (n) => {
  if (n === null || n === undefined) return "—";
  const u = ["B", "kB", "MB", "GB", "TB"];
  let i = 0, x = n;
  while (x >= 1000 && i < u.length - 1) { x /= 1000; i++; }
  return `${x.toLocaleString("nl-NL", { minimumFractionDigits: i ? 1 : 0, maximumFractionDigits: i ? 1 : 0 })} ${u[i]}`;
};
const STATUS_CLASS = { ready: "ok", awaiting_payment: "", paid: "", provisioning: "", failed: "bad", payment_problem: "warn", cancelled: "", suspended: "warn" };
const statusChip = (status, label) => `<span class="chip ${STATUS_CLASS[status] ?? ""}">${esc(label ?? status)}</span>`;
const healthDot = (h) => (!h ? `<span class="dot" title="Nog geen melding"></span>` : h.flagged ? `<span class="dot bad" title="Probleem"></span>` : h.healthy ? `<span class="dot ok" title="Gezond"></span>` : `<span class="dot warn" title="Niet gezond"></span>`);
const ROLE_LABELS = { eigenaar: "Eigenaar", beheer: "Beheer", support: "Support", financien: "Financiën", wederverkoper: "Wederverkoper" };
const ROLE_TEXT = {
  eigenaar: "Alles, ook medewerkers, huisstijl en het logboek.",
  beheer: "Klanten en clouds, aanbod, uitnodigingen, berichten en hulpvragen.",
  support: "Klanten en clouds inzien en hulpvragen beantwoorden.",
  financien: "Betalingen, facturen, achterstanden, terugbetalen en omzet.",
};
const SEVERITY = { info: "Info", onderhoud: "Onderhoud", storing: "Storing" };
const KIND = { first: "Eerste betaling", recurring: "Maandelijks", settle: "Achterstand", klus: "Klus", mandate: "Betaalmethode", other: "Overig" };
const PAY_STATUS = { paid: "Betaald", open: "Open", pending: "Bezig", failed: "Mislukt", canceled: "Geannuleerd", expired: "Verlopen", charged_back: "Teruggeboekt", authorized: "Goedgekeurd" };
const AUDIT = {
  login: "Ingelogd", logout: "Uitgelogd", "second-factor-add": "Tweede stap ingesteld", "second-factor-remove": "Tweede stap verwijderd",
  "staff-add": "Medewerker toegevoegd", "staff-role": "Rol gewijzigd", "staff-remove": "Medewerker verwijderd", "staff-reset-second-factor": "Tweede stap gewist",
  "order-suspend": "Opgeschort", "order-resume": "Hervat", "order-cancel": "Opgezegd", "order-retry": "Opnieuw geprobeerd", "order-cleanup": "Opgeruimd",
  refund: "Terugbetaald", "bundle-add": "Bundel toegevoegd", "bundle-change": "Bundel gewijzigd", "bundle-delete": "Bundel verwijderd",
  "brand-change": "Huisstijl gewijzigd", "brand-logo": "Logo gewijzigd", "brand-logo-delete": "Logo verwijderd",
  "invite-create": "Uitnodiging gemaakt", "invite-revoke": "Uitnodiging ingetrokken",
  "ticket-reply": "Hulpvraag beantwoord", "ticket-close": "Hulpvraag gesloten", "ticket-reopen": "Hulpvraag heropend",
  "announcement-create": "Bericht geplaatst", "announcement-end": "Bericht beëindigd",
  "order-adres": "Gratis adres teruggegeven", "order-afboeken": "Achterstand afgeboekt", bewaker: "Bewaker gedraaid", "costs-change": "Kosten gewijzigd", "prijs-tonen": "Verdeling van de prijs getoond of verborgen", "prijs-herzien": "Prijsherziening aangekondigd", "prijs-ingetrokken": "Prijsherziening ingetrokken",
  "extra-opslag": "Extra opslag ingesteld", ruimte: "Ruimte van klant gewijzigd",
  "klus-instelling": "Klussen ingesteld", "klus-nieuw": "Klus gemaakt van hulpvraag", "klus-voorstel": "Voorstel voor klus gedaan", "klus-uren": "Tijd bij klus geschreven", "klus-uren-weg": "Tijd bij klus verwijderd", "klus-meer": "Meer tijd voor klus gevraagd", "klus-klaar": "Klus afgerond", "klus-afgewezen": "Klus afgewezen",
  "collectief-instelling": "Collectief ingesteld", "wens-nieuw": "Wens toegevoegd", "wens-gewijzigd": "Wens gewijzigd", jaarcijfers: "Jaarcijfers gepubliceerd",
  "adres-vrijgeven": "Gratis adres vrijgegeven (adressendienst)",
  "meekijken": "Link om mee te kijken gemaakt", "regel": "Regel gewijzigd", "bundel-onderdelen": "Onderdelen van bundel gewijzigd", "groep-zet": "Klantgroep gekozen", "groep-nieuw": "Klantgroep gemaakt", "groep-naam": "Klantgroep hernoemd", "groep-weg": "Klantgroep verwijderd",
  "notitie-nieuw": "Notitie bij klant", "notitie-weg": "Notitie verwijderd", "ticket-werk": "Hulpvraag verdeeld", "ticket-notitie": "Notitie bij hulpvraag",
  "antwoord-bewaard": "Vast antwoord bewaard", "antwoord-weg": "Vast antwoord verwijderd", storingspagina: "Storingspagina aan of uit gezet",
  "wederverkoper-nieuw": "Wederverkoper toegevoegd", "wederverkoper-wijzig": "Wederverkoper gewijzigd", "wederverkoper-clouds": "Klanten van wederverkoper gekozen", "wederverkoper-betaald": "Aandeel als betaald vastgelegd", "ticket-doorgezet": "Hulpvraag doorgezet",
  "juridisch-change": "Voorwaarden of privacy gepubliceerd",
};

// ───────── Sessie en API ─────────

const KEY = "eigen-dienst-staff";
let token = null;
try { token = sessionStorage.getItem(KEY); } catch { /* geen opslag */ }
let me = null; // { staff, permissions, brand }
const can = (p) => !!me?.permissions?.includes(p);

async function api(path, opts = {}) {
  const headers = {};
  if (opts.body !== undefined) headers["content-type"] = "application/json";
  if (token) headers.authorization = `Staff ${token}`;
  let r;
  try { r = await fetch(path, { method: opts.method ?? (opts.body !== undefined ? "POST" : "GET"), headers, body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined }); }
  catch { throw new Error("De dienst is niet bereikbaar. Controleer je verbinding."); }
  if (opts.raw) { if (!r.ok) throw new Error(`Mislukt (${r.status})`); return r; }
  let j = null;
  try { j = await r.json(); } catch { /* geen JSON */ }
  if (r.status === 401 && token && !opts.login) { setToken(null); me = null; renderLogin(); throw new Error("Je bent uitgelogd. Log opnieuw in."); }
  if (!r.ok) throw new Error(j?.error ?? `Mislukt (${r.status})`);
  return j;
}
function setToken(t) {
  token = t;
  try { t ? sessionStorage.setItem(KEY, t) : sessionStorage.removeItem(KEY); } catch { /* */ }
}

// ───────── Kleine hulpjes voor de pagina ─────────

let toastTimer = null;
function toast(text, err = false) {
  const el = $("#toast");
  el.textContent = text;
  el.className = `toast show${err ? " err" : ""}`;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { el.className = "toast"; }, err ? 6000 : 3000);
}
function confirmDlg(title, text, yes = "Ja", danger = false) {
  const d = $("#confirm");
  $("#confirmTitle").textContent = title;
  $("#confirmText").textContent = text;
  $("#confirmYes").textContent = yes;
  $("#confirmYes").className = `btn ${danger ? "danger" : "primary"}`;
  d.returnValue = "";
  d.showModal();
  return new Promise((res) => d.addEventListener("close", () => res(d.returnValue === "yes"), { once: true }));
}
/** Knop tijdelijk uit tijdens een handeling; fouten als melding. */
async function busy(btn, fn) {
  const label = btn?.textContent;
  if (btn) { btn.disabled = true; btn.textContent = "Even geduld…"; }
  try { return await fn(); }
  catch (e) { toast(e.message, true); return undefined; }
  finally { if (btn && btn.isConnected) { btn.disabled = false; btn.textContent = label; } }
}
/** Dialoog met velden; geeft de ingevulde waarden terug, of null bij annuleren. */
function formDlg(title, text, fields, yes) {
  const d = $("#formDlg");
  $("#formDlgTitle").textContent = title;
  $("#formDlgText").textContent = text;
  $("#formDlgFields").innerHTML = fields;
  $("#formDlgYes").textContent = yes;
  d.returnValue = "";
  d.showModal();
  $("#formDlgFields input")?.focus();
  return new Promise((res) => d.addEventListener("close", () => res(d.returnValue === "yes" ? formObj($("#formDlgForm")) : null), { once: true }));
}
const formObj = (f) => Object.fromEntries(new FormData(f).entries());
const loading = () => { root.innerHTML = `<p class="muted">Laden…</p>`; };
const errorBox = (e) => `<div class="note bad">${esc(e.message ?? e)}</div>`;
function setMsg(el, text, ok = false) { if (el) { el.textContent = text; el.className = `msg ${ok ? "ok" : "err"}`; } }
const dateInput = (ms) => { if (!ms) return ""; const d = new Date(ms); d.setMinutes(d.getMinutes() - d.getTimezoneOffset()); return d.toISOString().slice(0, 16); };

// ───────── Brug met de app (toestelsleutel achter de vingerafdruk) ─────────
// Zie BROKER.md: window.EigenNative.dienstKey(origin) en .dienstSign(challenge, origin).
// Antwoord: direct een tekst, een Promise, of later window.eigenDienstKey(waarde, fout) / window.eigenDienstSigned(waarde, fout).

const NATIVE = window.EigenNative ?? null;
const hasBridge = () => !!(NATIVE && typeof NATIVE.dienstKey === "function" && typeof NATIVE.dienstSign === "function");
function nativeCall(fn, callback, args) {
  return new Promise((resolve, reject) => {
    let done = false;
    const finish = (value, error) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      delete window[callback];
      if (error || !value) reject(new Error(error || "Afgebroken")); else resolve(String(value));
    };
    const timer = setTimeout(() => finish(null, "De app gaf geen antwoord"), 120_000);
    window[callback] = (value, error) => finish(value, error);
    try {
      const r = NATIVE[fn](...args);
      if (r && typeof r.then === "function") r.then((v) => finish(v, null), (e) => finish(null, e?.message ?? String(e)));
      else if (typeof r === "string" && r) finish(r, null);
    } catch (e) { finish(null, e.message); }
  });
}
const deviceKey = () => nativeCall("dienstKey", "eigenDienstKey", [location.origin]);
const deviceSign = (challenge) => nativeCall("dienstSign", "eigenDienstSigned", [challenge, location.origin]);
const deviceLabel = () => { try { return NATIVE?.deviceName?.() || "Telefoon"; } catch { return "Telefoon"; } };

// ───────── Huisstijl in de balk ─────────

function applyBrand(b) {
  if (!b) return;
  $("#brandName").textContent = b.name;
  document.title = `Beheer — ${b.name}`;
  const logo = $("#brandLogo");
  if (b.logoUrl) logo.innerHTML = `<img src="${esc(new URL(b.logoUrl).pathname + new URL(b.logoUrl).search)}" alt="">`;
  if (b.accentColor) { $("meta[name=theme-color]").content = b.accentColor; logo.querySelector("svg")?.style.setProperty("--merk", b.accentColor); }
}

// ───────── Inloggen ─────────

let login = { email: "", pending: null, next: null, methods: [] };

function shell(loggedIn) {
  $("#nav").hidden = !loggedIn;
  $(".shell").classList.toggle("solo", !loggedIn);
  $("#logoutBtn").hidden = !loggedIn;
  $("#meLink").hidden = !loggedIn;
}

function renderLogin(step = "email", extra = {}) {
  shell(false);
  const bridge = hasBridge();
  const card = (inner) => { root.innerHTML = `<div class="login">${inner}</div>`; root.focus(); };
  if (step === "email") {
    card(`<h1>Inloggen</h1><p class="lead">Voor medewerkers. Je krijgt een code per mail; daarna vragen we je vingerafdruk of de code uit je authenticator-app.</p>
      <form class="panel fields" id="f"><label>E-mailadres<input name="email" type="email" autocomplete="username" required value="${esc(login.email)}"></label>
      <button class="btn primary big">Stuur me een code</button><p class="msg" id="m"></p></form>
      <div class="panel fields">${taalKeuze()}</div>`);
    koppelTaal();
    $("#f input").focus();
    $("#f").onsubmit = async (e) => {
      e.preventDefault();
      login.email = formObj(e.target).email.trim().toLowerCase();
      await busy($("#f button"), async () => { await api("/v1/admin/auth/start", { body: { email: login.email }, login: true }); renderLogin("code"); });
    };
  } else if (step === "code") {
    card(`<h1>Kijk in je mail</h1><p class="lead">We hebben een code van 6 cijfers gestuurd naar <b>${esc(login.email)}</b>. Alleen medewerkers krijgen een code.</p>
      <form class="panel fields" id="f"><label>Code<input name="code" class="code-input" inputmode="numeric" autocomplete="one-time-code" maxlength="6" pattern="\\d{6}" required></label>
      <button class="btn primary big">Verder</button><p class="msg" id="m"></p>
      <button type="button" class="link" id="back">Ander e-mailadres</button></form>`);
    $("#f input").focus();
    $("#back").onclick = () => renderLogin("email");
    $("#f").onsubmit = async (e) => {
      e.preventDefault();
      await busy($("#f button"), async () => {
        try {
          const r = await api("/v1/admin/auth/verify", { body: { email: login.email, code: formObj(e.target).code }, login: true });
          Object.assign(login, { pending: r.pending, next: r.next, methods: r.methods });
          renderLogin(r.next === "enrol" ? "enrol" : "second");
        } catch (err) { setMsg($("#m"), err.message); }
      });
    };
  } else if (step === "second") {
    const dev = login.methods.includes("device") && bridge;
    const totp = login.methods.includes("totp");
    card(`<h1>Bevestig dat jij het bent</h1><p class="lead">${dev && totp ? "Gebruik je vingerafdruk of de code uit je authenticator-app." : dev ? "Gebruik je vingerafdruk." : totp ? "Vul de code uit je authenticator-app in." : ""}</p>
      ${dev ? `<button class="btn primary big" id="fp">Inloggen met vingerafdruk</button>` : ""}
      ${totp ? `<form class="panel fields" id="f"><label>Code uit je authenticator-app<input name="code" class="code-input" inputmode="numeric" autocomplete="one-time-code" maxlength="6" required></label>
        <button class="btn ${dev ? "" : "primary"} big">Inloggen</button></form>` : ""}
      ${!dev && !totp ? `<div class="note warn">Je hebt alleen je telefoon als tweede stap ingesteld. Open dit beheer in de Eigen Cloud-app op die telefoon, of vraag de eigenaar om je tweede stap te wissen.</div>` : ""}
      <p class="msg" id="m"></p><button type="button" class="link" id="back">Opnieuw beginnen</button>`);
    $("#back").onclick = () => renderLogin("email");
    if (dev) $("#fp").onclick = () => busy($("#fp"), async () => {
      try {
        const { challenge } = await api("/v1/admin/auth/challenge", { body: { pending: login.pending }, login: true });
        const signature = await deviceSign(challenge);
        let publicKey;
        try { publicKey = await deviceKey(); } catch { publicKey = undefined; }
        loggedIn(await api("/v1/admin/auth/device", { body: { pending: login.pending, signature, publicKey }, login: true }));
      } catch (err) { setMsg($("#m"), err.message); }
    });
    if (totp) {
      if (!dev) $("#f input").focus();
      $("#f").onsubmit = async (e) => {
        e.preventDefault();
        await busy($("#f button"), async () => {
          try { loggedIn(await api("/v1/admin/auth/totp", { body: { pending: login.pending, code: formObj(e.target).code }, login: true })); }
          catch (err) { setMsg($("#m"), err.message); if (/verlopen/.test(err.message)) setTimeout(() => renderLogin("email"), 1500); }
        });
      };
    }
  } else if (step === "enrol") {
    card(`<h1>Stel je tweede stap in</h1><p class="lead">Dit doe je één keer. Daarna log je in met je e-mail én deze tweede stap, zodat niemand met alleen je mail bij het beheer kan.</p>
      <div class="fields">
        ${bridge ? `<button class="choice" id="useDevice"><b>Vingerafdruk van deze telefoon</b><span class="muted">De app maakt een sleutel die alleen met jouw vingerafdruk werkt.</span></button>` : ""}
        <button class="choice" id="useTotp"><b>Authenticator-app</b><span class="muted">Bijvoorbeeld Aegis, Google Authenticator of 1Password: die geeft elke 30 seconden een nieuwe code.</span></button>
      </div><p class="msg" id="m"></p><button type="button" class="link" id="back">Opnieuw beginnen</button>`);
    $("#back").onclick = () => renderLogin("email");
    if (bridge) $("#useDevice").onclick = () => busy($("#useDevice"), async () => {
      try {
        const publicKey = await deviceKey();
        const { challenge } = await api("/v1/admin/auth/challenge", { body: { pending: login.pending }, login: true });
        const signature = await deviceSign(challenge);
        loggedIn(await api("/v1/admin/auth/enrol/device", { body: { pending: login.pending, publicKey, signature, label: deviceLabel() }, login: true }));
      } catch (err) { setMsg($("#m"), err.message); }
    });
    $("#useTotp").onclick = () => busy($("#useTotp"), async () => {
      try { renderLogin("totp", await api("/v1/admin/auth/enrol/totp", { body: { pending: login.pending }, login: true })); }
      catch (err) { setMsg($("#m"), err.message); }
    });
  } else if (step === "totp") {
    card(`<h1>Authenticator-app koppelen</h1>
      <ol class="fields" style="padding-left:20px">
        <li>Scan deze code met je authenticator-app${NATIVE ? `, of <a class="link" href="${esc(extra.uri)}">open hem direct</a>` : ""}.
          <div class="qr" style="margin-top:8px"><img alt="QR-code voor je authenticator-app" src="data:image/svg+xml;utf8,${encodeURIComponent(extra.qrSvg)}"></div></li>
        <li>Lukt scannen niet? Typ dan deze sleutel over:<div class="secret" style="margin-top:6px">${esc(extra.secret.replace(/(.{4})/g, "$1 ").trim())}</div></li>
        <li>Vul de code van 6 cijfers in die de app nu laat zien.</li>
      </ol>
      <form class="panel fields" id="f"><label>Code<input name="code" class="code-input" inputmode="numeric" autocomplete="one-time-code" maxlength="6" required></label>
      <button class="btn primary big">Koppelen en inloggen</button><p class="msg" id="m"></p></form>`);
    $("#f").onsubmit = async (e) => {
      e.preventDefault();
      await busy($("#f button"), async () => {
        try { loggedIn(await api("/v1/admin/auth/enrol/totp/confirm", { body: { pending: login.pending, code: formObj(e.target).code }, login: true })); }
        catch (err) { setMsg($("#m"), err.message); }
      });
    };
  }
}

async function loggedIn(r) {
  setToken(r.token);
  login = { email: "", pending: null, next: null, methods: [] };
  // Geopend op een bepaalde pagina (bijv. /beheer#/klanten vanuit de app)? Dan na het inloggen daarheen.
  if (!pageOf(location.hash)) location.hash = "#/overzicht";
  await start();
}

/**
 * De pagina uit een adres: "#/klanten", "#klanten" en "#/klant/ord_1" (ook met ?zoekterm) → ["klanten", arg]. Alleen
 * bekende pagina's; anders null. Zo kan de console van de aanbieder het beheer meteen op de goede plek openen.
 */
function pageOf(hash) {
  const [page = "", arg] = String(hash ?? "").replace(/^#\/?/, "").split("?")[0].split("/");
  return KNOWN_PAGES.includes(page) ? [page, arg] : null;
}

$("#logoutBtn").onclick = async () => {
  try { await api("/v1/admin/auth/logout", { body: {} }); } catch { /* */ }
  setToken(null); me = null;
  location.hash = "#/overzicht";
  renderLogin();
};
const KNOWN_PAGES = ["overzicht", "clouds", "klanten", "klant", "hulpvragen", "hulpvraag", "antwoorden", "klussen", "klus", "collectief", "wederverkopers", "wederverkoper", "eigen", "eigen-klant", "eigen-vragen", "eigen-vraag", "eigen-uitnodigingen", "eigen-berichten", "eigen-aandeel", "herroepingen", "berichten", "geld", "kosten", "aanbod", "prijs", "regels", "uitnodigingen", "huisstijl", "voorwaarden", "medewerkers", "logboek", "gereed", "datalekken", "datalek", "account", "lijst", "adressen"];

// ───────── Navigatie ─────────

const PAGES = [
  { id: "overzicht", label: "Overzicht", icon: "overzicht", perm: "announcements.read" },
  { id: "clouds", label: "Alle clouds", icon: "server", perm: "health" },
  { id: "klanten", label: "Klanten", icon: "persoon", perm: "customers.read" },
  { id: "wederverkopers", label: "Wederverkopers", icon: "personen", perm: "wederverkoop" },
  { id: "hulpvragen", label: "Hulpvragen", icon: "vraag", perm: "tickets", count: "openTickets" },
  { id: "klussen", label: "Klussen", icon: "lijst", perm: "tickets" },
  { id: "herroepingen", label: "Herroepingen", icon: "terug", perm: "customers.read", count: "herroepingen" },
  { id: "datalekken", label: "Datalekken", icon: "vraag", perm: "announcements", count: "incidenten" },
  { id: "berichten", label: "Berichten", icon: "bericht", perm: "announcements.read" },
  { id: "geld", label: "Geld", icon: "euro", perm: "money" },
  { id: "kosten", label: "Kosten", icon: "kosten", perm: "costs" },
  { id: "aanbod", label: "Aanbod", icon: "pakket", perm: "offering" },
  { id: "prijs", label: "Prijs en herziening", icon: "euro", perm: "offering" },
  { id: "regels", label: "Regels en pakketten", icon: "slot", perm: "offering" },
  { id: "collectief", label: "Collectief", icon: "personen", perm: "offering" },
  { id: "uitnodigingen", label: "Uitnodigingen", icon: "kaartje", perm: "invites" },
  { id: "huisstijl", label: "Huisstijl", icon: "palet", perm: "brand" },
  { id: "voorwaarden", label: "Voorwaarden en privacy", icon: "recht", perm: "brand" },
  { id: "medewerkers", label: "Medewerkers", icon: "personen", perm: "staff" },
  { id: "logboek", label: "Logboek", icon: "logboek", perm: "audit" },
  { id: "gereed", label: "Klaar voor klanten", icon: "lijst", perm: "staff" },
  { id: "lijst", label: "Op de lijst", icon: "lijst", perm: "brand" },
  { id: "adressen", label: "Adressendienst", icon: "wereld", perm: "adressen", when: () => !!me?.adressendienst },
  { id: "eigen", label: "Mijn klanten", icon: "persoon", perm: "eigen" },
  { id: "eigen-vragen", label: "Hulpvragen", icon: "vraag", perm: "eigen" },
  { id: "eigen-uitnodigingen", label: "Uitnodigingen", icon: "kaartje", perm: "eigen" },
  { id: "eigen-berichten", label: "Berichten", icon: "bericht", perm: "eigen" },
  { id: "eigen-aandeel", label: "Mijn aandeel", icon: "euro", perm: "eigen" },
];
let counts = {};
function renderNav(current) {
  const parent = { klant: "klanten", hulpvraag: "hulpvragen", antwoorden: "hulpvragen", klus: "klussen", wederverkoper: "wederverkopers", "eigen-klant": "eigen", "eigen-vraag": "eigen-vragen", datalek: "datalekken" }[current] ?? current;
  $("#nav").innerHTML = PAGES.filter((p) => can(p.perm) && (!p.when || p.when())).map((p) =>
    `<a href="#/${p.id}"${p.id === parent ? ' aria-current="page"' : ""}>${icoon(p.icon)}<span class="grow">${esc(p.label)}</span>${p.count && counts[p.count] ? `<span class="count">${counts[p.count]}</span>` : ""}</a>`).join("");
}

async function start() {
  if (!token) return renderLogin();
  try { me = await api("/v1/admin/me"); }
  catch (e) { if (token) root.innerHTML = `<div class="login">${errorBox(e)}<button class="btn" id="again">Opnieuw proberen</button></div>`, $("#again").onclick = start; return; }
  shell(true);
  applyBrand(me.brand);
  $("#meLink").textContent = me.staff.name || me.staff.email;
  route();
}

window.addEventListener("hashchange", () => { if (me) route(); });
/** De terugveeg in de app sluit eerst een open venster; anders gaat hij gewoon een pagina terug. */
window.__eigenBack = () => { const d = $("dialog[open]"); if (!d) return null; d.close(); return true; };

async function route() {
  // "#klanten" (zonder schuine streep) werkt ook: dat maakt de console in de app.
  if (/^#[a-z]/.test(location.hash)) { history.replaceState(null, "", `#/${location.hash.slice(1)}`); }
  let [page = "overzicht", arg] = pageOf(location.hash) ?? [];
  if (page === "overzicht" && can("eigen")) page = "eigen"; // een wederverkoper begint bij zijn eigen klanten
  const known = { overzicht, clouds: () => clouds(gereedschap), regels: () => regels(gereedschap), prijs: () => prijs(gereedschap), klanten, klant, hulpvragen: () => hulpvragen(gereedschap), hulpvraag: (id) => hulpvraag(gereedschap, id), antwoorden: () => antwoorden(gereedschap), klussen: () => klussen(gereedschap), klus: (id) => klus(gereedschap, id), collectief: () => collectief(gereedschap), wederverkopers: () => wederverkopers(gereedschap), wederverkoper: (id) => wederverkoper(gereedschap, id), ...EIGEN, herroepingen, berichten, geld, kosten, aanbod, uitnodigingen, huisstijl, voorwaarden, medewerkers, logboek, gereed, datalekken, datalek, account, lijst, adressen };
  const fn = known[page] ?? overzicht;
  renderNav(page);
  loading();
  try { await fn(decodeURIComponent(arg ?? "")); kort(root); }
  catch (e) { if (me) root.innerHTML = errorBox(e); }
  root.focus({ preventScroll: true });
}
const rerender = () => route();
/** De pagina's van een wederverkoper. */
const EIGEN = Object.fromEntries(Object.entries({ eigen, "eigen-klant": eigenKlant, "eigen-vragen": eigenVragen, "eigen-vraag": eigenVraag, "eigen-uitnodigingen": eigenUitnodigingen, "eigen-berichten": eigenBerichten, "eigen-aandeel": eigenAandeel }).map(([id, f]) => [id, (arg) => f(gereedschap, arg)]));
/** Voor de pagina's in een eigen bestand. */
const gereedschap = { $, $$, esc, root, api, can, busy, toast, confirmDlg, formDlg, formObj, euro, dt, bytes, icoon, monthName, rerender, me: () => me };

// ───────── Overzicht ─────────

async function overzicht() {
  const o = await api("/v1/admin/overview");
  counts.openTickets = o.openTickets ?? 0;
  counts.herroepingen = o.herroepingen ?? 0;
  counts.incidenten = o.incidenten ?? 0;
  renderNav("overzicht");
  const order = ["ready", "provisioning", "paid", "awaiting_payment", "payment_problem", "suspended", "failed", "cancelled"];
  const card = (href, label, big, cls = "", sub = "") => `<${href ? `a href="${href}"` : "div"} class="card ${cls}"><span class="muted">${esc(label)}</span><span class="big">${big}</span>${sub ? `<small class="muted">${sub}</small>` : ""}</${href ? "a" : "div"}>`;
  let html = `<h1>Overzicht</h1><p class="lead">Goedendag${me.staff.name ? ` ${esc(me.staff.name)}` : ""}. Je bent ingelogd als ${esc(ROLE_LABELS[me.staff.role])}.</p><div class="cards">`;
  if (o.revenueThisMonth) html += card("#/geld/omzet", "Omzet deze maand", euro(o.revenueThisMonth.net), "", `${o.revenueThisMonth.count === 1 ? "1 betaling" : `${o.revenueThisMonth.count} betalingen`}, incl. btw`);
  if (o.arrears !== undefined) html += card("#/geld/achterstand", "Achterstanden", o.arrears, o.arrears ? "warn" : "");
  if (o.bestellenOpen === false) html += card("#/gereed", "Bestellen", "Dicht", "", "Zie Klaar voor klanten");
  if (o.incidenten) html += card("#/datalekken", "Datalekken", o.incidenten, "bad");
  if (o.openTickets !== undefined) html += card("#/hulpvragen", "Open hulpvragen", o.openTickets, o.teLaat ? "bad" : o.openTickets ? "warn" : "", o.teLaat ? (o.teLaat === 1 ? "1 wacht te lang" : `${o.teLaat} wachten te lang`) : "");
  if (o.herroepingen) html += card("#/herroepingen", "Herroepingen", o.herroepingen, "warn");
  if (o.terugVast) html += card("#/geld", "Terugbetalen lukt niet", o.terugVast, "bad", "Kijk bij Mollie");
  if (o.unhealthy) html += card("#/klanten?health=problem", "Clouds met een probleem", o.unhealthy.length, o.unhealthy.length ? "bad" : "");
  html += `</div>`;
  if (o.orders) {
    html += `<h2>Klanten per status</h2><div class="cards">${order.filter((s) => o.orders[s]).map((s) => card(`#/klanten?status=${s}`, o.statusLabels[s], o.orders[s])).join("") || `<p class="empty">Nog geen bestellingen.</p>`}</div>`;
  }
  if (o.opTeRuimen?.length) {
    html += `<h2>Op te ruimen</h2><ul class="list" data-per="3">${o.opTeRuimen.map((x) => `<li><a href="#/klant/${esc(x.orderId)}"><span class="title">${esc(x.domain)}</span><span class="sub">Bewaard tot en met ${dateStr(x.tot)}. Zolang de servers draaien, betaal jij ervoor.</span></a></li>`).join("")}</ul>`;
  }
  if (o.unhealthy?.length) {
    html += `<h2>Clouds met een probleem</h2><ul class="list">${o.unhealthy.map((h) => `<li><a href="#/klant/${esc(h.orderId)}"><span class="title">${healthDot(h)}${esc(h.domain)}</span>
      <span class="sub">${h.flagReason === "silent" ? `Niets gehoord sinds ${dt(h.reportedAt)}` : `Niet gezond sinds ${dt(h.unhealthySince)}`}${h.problems?.length ? ` — ${esc(h.problems.join("; "))}` : ""}</span>
      <span class="end">${h.flagged ? `<span class="chip bad">Klant ziet een bericht</span>` : `<span class="chip warn">Nog binnen de wachttijd</span>`}</span></a></li>`).join("")}</ul>`;
  }
  const { renderOperations } = await import("./operations.js");
  root.innerHTML = html + renderOperations(o.operations, { esc, dt, euro });
}

// ───────── Klanten ─────────

async function klanten() {
  const q = new URLSearchParams(location.hash.split("?")[1] ?? "");
  const params = new URLSearchParams();
  for (const k of ["q", "status", "health"]) if (q.get(k)) params.set(k, q.get(k));
  const r = await api(`/v1/admin/customers?${params}`);
  const opts = Object.entries(r.statusLabels).map(([k, v]) => `<option value="${k}"${q.get("status") === k ? " selected" : ""}>${esc(v)}</option>`).join("");
  root.innerHTML = `<h1>Klanten</h1><p class="lead">${r.total === 1 ? "1 bestelling" : `${r.total} bestellingen`}. Zoek op e-mailadres, domein, ordernummer of uitnodigingscode.</p>
    <form class="row" id="f" role="search">
      <label>Zoeken<input name="q" type="search" value="${esc(q.get("q") ?? "")}" placeholder="bijv. vanes.nl"></label>
      <label>Status<select name="status"><option value="">Alle</option>${opts}</select></label>
      <label class="check" style="flex:0 0 auto;align-self:center"><input type="checkbox" name="health" value="problem"${q.get("health") ? " checked" : ""}> Alleen problemen</label>
      <button class="btn">Zoeken</button>
    </form>
    <ul class="list" style="margin-top:16px">${r.orders.map((o) => `<li><a href="#/klant/${esc(o.id)}">
      <span class="title">${healthDot(o.health)}${esc(o.domain)}</span>
      <span class="sub">${esc(o.customer.email)} · ${esc(o.bundleTitle)} · ${o.users === 1 ? "1 gebruiker" : `${o.users} gebruikers`}${o.openTickets ? ` · ${o.openTickets} open hulpvraag` : ""}</span>
      <span class="end">${statusChip(o.status, o.statusLabel)}<small class="muted">${euro(o.amount)} p/m</small></span></a></li>`).join("") || `<li class="empty">Niets gevonden.</li>`}</ul>`;
  $("#f").onsubmit = (e) => {
    e.preventDefault();
    const v = formObj(e.target);
    const p = new URLSearchParams(Object.entries(v).filter(([, x]) => x));
    location.hash = `#/klanten${p.toString() ? `?${p}` : ""}`;
  };
}

async function klant(id) {
  const d = await api(`/v1/admin/orders/${encodeURIComponent(id)}`);
  const o = d.order;
  const h = d.health;
  const a = d.actions;
  let html = `<p><a class="link" href="#/klanten">${icoon("links", "klein")} Alle klanten</a></p>
    <h1>${esc(o.domain)}</h1><p class="lead">${statusChip(o.status, o.statusLabel)} ${o.error ? `<span class="muted">${esc(o.error)}</span>` : ""}</p>`;
  if (a) {
    const btns = [
      a.suspend && `<button class="btn" data-act="suspend">Opschorten</button>`,
      a.resume && `<button class="btn primary" data-act="resume">Hervatten</button>`,
      a.retry && `<button class="btn primary" data-act="retry">Opnieuw proberen</button>`,
      a.cancel && `<button class="btn danger" data-act="cancel">Opzeggen</button>`,
      a.cleanup && `<button class="btn danger" data-act="cleanup">Opruimen…</button>`,
      a.adres && `<button class="btn danger" data-act="adres">Gratis adres teruggeven…</button>`,
    ].filter(Boolean);
    if (btns.length) html += `<div class="actions">${btns.join("")}</div>`;
  }
  html += `<div class="split"><section><h2>Klant en abonnement</h2><dl class="facts">
    <dt>Klant</dt><dd>${esc(o.customer.email)}</dd>
    <dt>Bundel</dt><dd>${esc(o.bundleTitle)}</dd>
    <dt>Maandbedrag</dt><dd>${euro(o.amount)} (incl. btw)</dd>
    <dt>Gebruikers</dt><dd>${o.users}${o.extraUsers ? ` (waarvan ${o.extraUsers} extra)` : ""}</dd>
    <dt>Besteld</dt><dd>${dt(o.createdAt)}</dd>
    <dt>Betaald</dt><dd>${dt(o.paidAt)}</dd>
    ${o.endsAt ? `<dt>Loopt tot</dt><dd>${dateStr(o.endsAt)}</dd>` : ""}
    ${o.inviteCode ? `<dt>Uitnodiging</dt><dd class="mono">${esc(o.inviteCode)}</dd>` : ""}
    <dt>Bestelling</dt><dd class="mono">${esc(o.id)}</dd>
  </dl></section><section><h2>Gezondheid van de cloud</h2>`;
  if (!h) html += `<p class="muted">De cloud heeft zich nog niet gemeld. Dat gebeurt zodra de klant hem gestart heeft.</p>`;
  else html += `<p>${healthDot(h)}<b>${h.flagged ? (h.flagReason === "silent" ? "Meldt zich niet meer" : "Probleem") : h.healthy ? "Gezond" : "Niet gezond"}</b></p>
    ${h.problems.length ? `<div class="note ${h.flagged ? "bad" : "warn"}">${h.problems.map(esc).join("<br>")}</div>` : ""}
    <dl class="facts"><dt>Laatste melding</dt><dd>${dt(h.reportedAt)}</dd><dt>Versie</dt><dd>${esc(h.version ?? "—")}</dd>
    <dt>Opslag in gebruik</dt><dd>${bytes(h.storageUsedBytes)}</dd><dt>Gebruikers</dt><dd>${h.users ?? "—"}</dd>
    <dt>Servers</dt><dd>${h.nodes.map((n) => `${esc(n.id)} (${esc(n.region)}): ${esc(n.status)}`).join("<br>") || "—"}</dd></dl>`;
  html += `<p class="hint">Je ziet alleen techniek. Mail, agenda en foto's van de klant staan niet in dit beheer.</p></section></div>`;

  if (d.costs) {
    const c = d.costs;
    html += `<h2>Kosten en marge</h2><dl class="facts"><dt>Prijs excl. btw</dt><dd>${euro(c.price.excl)}</dd>
      <dt>Geschatte kosten</dt><dd>${c.cost ? euro(c.cost.total) : "onbekend"}${c.cost?.unknownSizes?.length ? ` <small class="muted">(geen prijs voor ${esc(c.cost.unknownSizes.join(", "))})</small>` : ""}</dd>
      <dt>Marge</dt><dd class="${c.margin && Number(c.margin) < 0 ? "neg" : ""}">${euro(c.margin)}</dd></dl>
      <div class="actions"><button class="btn small" id="servers">Servers bij Scaleway bekijken</button></div><div id="serverList"></div>`;
  }
  html += `<h2>Groep en notities</h2><div id="werk"></div><h2>Regels</h2><div id="regels"></div><h2>Ruimte</h2><div id="ruimte"></div>`;
  html += `<h2>Klaarzetten</h2><ol class="progress">${d.steps.map((s) => `<li class="${esc(s.state)}"><span class="pip" aria-hidden="true"></span><span>${esc(s.label)}</span>${s.detail ? `<span class="det">${esc(s.detail)}</span>` : ""}</li>`).join("")}</ol>`;
  const t = d.technical;
  html += `<h2>Techniek</h2><dl class="facts"><dt>Scaleway-project</dt><dd class="mono">${esc(t.projectId ?? "—")}</dd><dt>Toegangssleutel</dt><dd class="mono">${esc(t.apiKey ?? "—")}</dd>
    <dt>Maildomein</dt><dd class="mono">${esc(t.mailDomain ?? "—")}</dd><dt>Pakket</dt><dd>${t.kitReady ? `klaar (${t.kitUsers} gebruikers)` : "nog niet"}</dd>
    <dt>Plaatsing</dt><dd>${t.placement.map((p) => `${esc(p.size)} in ${esc(p.region)}${p.provider && p.provider !== "scaleway" ? ` bij ${esc(PROVIDER_NAME[p.provider] ?? p.provider)}` : ""} (${p.kind === "witness" ? "witness" : "gegevens"})`).join("<br>")}</dd></dl>`;

  if (d.billing && !d.billing.error) {
    const b = d.billing;
    html += `<h2>Betalingen</h2>${b.outstanding ? `<div class="note warn">Openstaand: ${euro(b.outstanding)}${can("money") ? ` <button class="btn small" id="afboeken">Al betaald? Afboeken…</button>` : ""}</div>` : ""}
      <p class="muted">${b.mandate ? `Betaalmethode: ${esc(b.mandate.label)}. ` : ""}${b.nextPaymentDate ? `Volgende incasso: ${dateStr(b.nextPaymentDate)}.` : ""}</p>
      <ul class="list">${b.payments.map((p) => `<li><div class="item"><span class="title">${euro(p.amount)} · ${esc(PAY_STATUS[p.status] ?? p.status)}</span><span class="sub">${dateStr(p.date)} · ${esc(p.description)}</span>
        <span class="end">${p.invoiceId && can("money") ? `<button class="btn small" data-invoice="${esc(p.invoiceId)}">Factuur</button>` : ""}${p.status === "paid" && can("refund") ? `<button class="btn small" data-refund="${esc(p.id)}" data-amount="${esc(p.amount.value)}">Terugbetalen</button>` : ""}</span></div></li>`).join("") || `<li class="empty">Nog geen betalingen.</li>`}</ul>`;
  } else if (d.billing?.error) html += `<h2>Betalingen</h2>${errorBox(d.billing.error)}`;

  if (d.tickets?.length) html += `<h2>Hulpvragen</h2><ul class="list">${d.tickets.map((x) => `<li><a href="#/hulpvraag/${esc(x.id)}"><span class="title">${esc(x.subject)}</span><span class="sub">${dt(x.updatedAt)}</span><span class="end"><span class="chip ${x.status === "open" ? "warn" : ""}">${esc(x.statusLabel)}</span></span></a></li>`).join("")}</ul>`;
  if (d.otherOrders.length) html += `<h2>Andere bestellingen van deze klant</h2><ul class="list">${d.otherOrders.map((x) => `<li><a href="#/klant/${esc(x.id)}"><span class="title">${esc(x.domain)}</span><span class="sub">${esc(x.bundleTitle)}</span><span class="end">${statusChip(x.status, x.statusLabel)}</span></a></li>`).join("")}</ul>`;
  html += `<h2>Gebeurtenissen</h2><ul class="events">${d.events.slice(0, 40).map((e) => `<li><time>${dt(e.at)}</time>${esc(e.kind)}${e.detail ? ` <code>${esc(e.detail.slice(0, 200))}</code>` : ""}</li>`).join("") || `<li class="muted">Nog niets.</li>`}</ul>`;
  root.innerHTML = html;
  await klantWerk(gereedschap, o, $("#werk"));
  await klantRegels(gereedschap, o, $("#regels"));
  await ruimteKlant(gereedschap, o, $("#ruimte"));

  const ACT = {
    suspend: ["Opschorten?", `De toegangssleutel van ${o.domain} wordt ingetrokken en de servers gaan uit. De gegevens blijven bewaard. De klant krijgt een mail.`, "Opschorten", true],
    resume: ["Hervatten?", "De klant krijgt een nieuwe sleutel; de app zet de servers weer aan.", "Hervatten", false],
    retry: ["Opnieuw proberen?", "Het klaarzetten gaat verder bij de stap die misging.", "Opnieuw proberen", false],
    cancel: ["Opzeggen?", `Het abonnement van ${o.domain} stopt meteen bij Mollie. Alles blijft werken tot het einde van de betaalde maand. De klant krijgt een mail.`, "Opzeggen", true],
  };
  $$("[data-act]").forEach((btn) => btn.onclick = async () => {
    const act = btn.dataset.act;
    if (act === "cleanup") return cleanup(o, btn);
    if (act === "adres") return releaseAdres(o, btn);
    const [title, text, yes, danger] = ACT[act];
    if (!(await confirmDlg(title, text, yes, danger))) return;
    await busy(btn, async () => { await api(`/v1/admin/orders/${o.id}/${act}`, { body: {} }); toast("Gedaan"); rerender(); });
  });
  $$("[data-invoice]").forEach((btn) => btn.onclick = () => showInvoice(btn.dataset.invoice, btn));
  $$("[data-refund]").forEach((btn) => btn.onclick = () => refund(btn.dataset.refund, btn.dataset.amount, btn));
  const af = $("#afboeken");
  if (af) af.onclick = async () => {
    const v = await formDlg("Achterstand afboeken?", `Heeft ${o.domain} de mislukte incasso's buiten de app om betaald (bijvoorbeeld per overschrijving)? Dan boek je ze hier af en staat de klant weer op "klaar". Er komt geen factuur; die maak je zelf.`,
      `<label>Notitie <small>(bijv. datum en kenmerk van de overschrijving)</small><input name="note" maxlength="200"></label>`, "Afboeken");
    if (!v) return;
    await busy(af, async () => { const r = await api(`/v1/admin/orders/${o.id}/afboeken`, { body: { note: v.note } }); toast(`${r.settled === 1 ? "1 incasso" : `${r.settled} incasso's`} afgeboekt`); rerender(); });
  };
  const sv = $("#servers");
  if (sv) sv.onclick = () => busy(sv, async () => {
    const s = await api(`/v1/admin/orders/${o.id}/servers`);
    $("#serverList").innerHTML = `<p class="muted">${s.running} draaiend, ${s.allowed ?? "?"} toegestaan (bundel + 1 reserve)${s.runningCost ? `; draaiend ca. ${euro(s.runningCost)} per maand` : ""}.</p>
      <div class="table-wrap"><table class="data"><thead><tr><th>Naam</th><th>Zone</th><th>Soort</th><th>Status</th></tr></thead><tbody>
      ${s.servers.map((x) => `<tr><td>${esc(x.name || x.id)}</td><td>${x.provider && x.provider !== "scaleway" ? `${esc(PROVIDER_NAME[x.provider] ?? x.provider)} ` : ""}${esc(x.zone)}</td><td>${esc(x.type ?? "—")}</td><td>${esc(x.state)}</td></tr>`).join("") || `<tr><td colspan="4" class="muted">Geen servers in dit project.</td></tr>`}</tbody></table></div>`;
  });
}

async function cleanup(o, btn) {
  const plan = await busy(btn, () => api(`/v1/admin/orders/${o.id}/cleanup`, { body: {} }));
  if (!plan) return;
  const text = `Dit gebeurt:\n• ${plan.result.plan.join("\n• ")}\n\nDaarna zelf doen:\n• ${plan.result.manual.join("\n• ")}`;
  if (!(await confirmDlg(`${o.domain} opruimen?`, text, "Opruimen", true))) return;
  await busy(btn, async () => { await api(`/v1/admin/orders/${o.id}/cleanup`, { body: { sure: true } }); toast("Opgeruimd"); rerender(); });
}

async function releaseAdres(o, btn) {
  const plan = await busy(btn, () => api(`/v1/admin/orders/${o.id}/adres-vrijgeven`, { body: {} }));
  if (!plan) return;
  if (!(await confirmDlg(`${o.domain} teruggeven?`, `Dit gebeurt:\n• ${plan.result.plan.join("\n• ")}\n\nDe klant kan het adres daarna niet meer meenemen naar een andere aanbieder.`, "Teruggeven", true))) return;
  await busy(btn, async () => { const r = await api(`/v1/admin/orders/${o.id}/adres-vrijgeven`, { body: { sure: true } }); toast(r.result.done.join(" ")); rerender(); });
}

async function showInvoice(id, btn) {
  await busy(btn, async () => {
    const r = await api(`/v1/admin/invoices/${encodeURIComponent(id)}`, { raw: true });
    $("#viewerFrame").srcdoc = await r.text();
    $("#viewer").showModal();
  });
}

async function refund(paymentId, max, btn) {
  const v = await formDlg("Terugbetalen", `Via Mollie terug naar de klant. Hooguit ${euro(max)}. Dit kan niet ongedaan worden gemaakt.`,
    `<label>Bedrag in € <small>(leeg = alles wat nog kan)</small><input name="amount" inputmode="decimal" placeholder="${esc(Number(max).toLocaleString("nl-NL", { minimumFractionDigits: 2, useGrouping: false }))}"></label>
     <label>Omschrijving voor de klant <small>(mag leeg)</small><input name="description" maxlength="140"></label>`, "Terugbetalen");
  if (!v) return;
  const { amount, description } = v;
  await busy(btn, async () => {
    const r = await api(`/v1/admin/payments/${encodeURIComponent(paymentId)}/refund`, { body: { amount: amount || undefined, description: description || undefined } });
    toast(`${euro(r.refund.amount)} wordt terugbetaald`);
    rerender();
  });
}

// ───────── Herroepingen (binnen de bedenktijd) ─────────

async function herroepingen() {
  const { herroepingen: rows } = await api("/v1/admin/herroepingen");
  counts.herroepingen = rows.filter((r) => ["ontvangen", "uitvoeren"].includes(r.status)).length;
  renderNav("herroepingen");
  root.innerHTML = `<h1>Herroepingen</h1><p class="lead">Klanten mogen hun bestelling 14 dagen zonder reden ontbinden. Uit de app gaat dat vanzelf. Via de openbare pagina kijk jij of het echt de klant is.</p>
    <ul class="list">${rows.map((r) => `<li><div class="item"><span class="title"><a class="link" href="#/klant/${esc(r.orderId)}">${esc(r.domain)}</a></span>
      <span class="sub">${esc(r.naam)} · ${esc(r.email)} · ${esc(r.kenmerk)}<br>${dt(r.receivedAt)} · ${r.via === "app" ? "in de app" : "via de openbare pagina"}${r.opTijd ? "" : " · na de bedenktijd"}${r.bevestigdAt ? "" : " · bevestiging nog niet verstuurd"}${r.note ? `<br>${esc(r.note)}` : ""}</span>
      <span class="end"><span class="chip ${r.status === "verwerkt" ? "ok" : r.status === "afgesloten" ? "" : "warn"}">${esc(r.statusLabel)}</span>
        ${r.status === "verwerkt" ? `<small class="muted">${euro(r.refunded)} terug</small>` : r.status === "afgesloten" ? "" : `<small class="muted">Geld terug vóór ${day(r.uiterlijk)}</small>`}
        ${can("refund") && r.status === "ontvangen" ? `<button class="btn small primary" data-doe="${esc(r.id)}">Uitvoeren</button><button class="btn small" data-niet="${esc(r.id)}">Niet uitvoeren</button>` : ""}</span></div></li>`).join("") || `<li class="empty">Nog geen herroepingen.</li>`}</ul>`;
  $$("[data-doe]").forEach((btn) => btn.onclick = async () => {
    const r = rows.find((x) => x.id === btn.dataset.doe);
    if (!(await confirmDlg("Herroeping uitvoeren?", `Het abonnement van ${r.domain} stopt vandaag en de klant krijgt alles terug wat er is betaald. Dit kan niet ongedaan worden gemaakt. Weet je zeker dat de klant dit zelf heeft gevraagd?`, "Uitvoeren", true))) return;
    await busy(btn, async () => { const x = await api(`/v1/admin/herroepingen/${r.id}/uitvoeren`, { body: {} }); toast(x.status === "verwerkt" ? "Uitgevoerd" : "Dat lukte nog niet; de Dienst probeert het vanzelf opnieuw"); rerender(); });
  });
  $$("[data-niet]").forEach((btn) => btn.onclick = async () => {
    const v = await formDlg("Niet uitvoeren?", "Alleen als de klant dit niet zelf heeft gevraagd, of als de bedenktijd voorbij was. Laat het de klant zelf ook weten.", `<label>Reden<input name="note" required minlength="5" maxlength="500"></label>`, "Afsluiten");
    if (v) await busy(btn, async () => { await api(`/v1/admin/herroepingen/${btn.dataset.niet}/afsluiten`, { body: { note: v.note } }); toast("Afgesloten"); rerender(); });
  });
}

// ───────── Klaar voor klanten ─────────

const punt = (ok) => `<span class="dot ${ok ? "ok" : ""}" aria-hidden="true"></span><span class="sr">${ok ? "Klaar:" : "Nog niet:"}</span> `;

async function gereed(id) {
  const r = await api("/v1/admin/gereed");
  const p = r.punten.find((x) => x.id === id);
  if (p) return gereedPunt(p, r);
  const klaar = r.klaar === r.punten.length;
  root.innerHTML = `<h1>Klaar voor klanten</h1><p class="lead">${r.open ? "Iedereen kan bestellen." : `Bestellen is dicht. ${r.klaar} van de ${r.punten.length} punten zijn af. Alleen medewerkers kunnen een proefbestelling doen.`}</p>
    <ul class="list" data-per="8">${r.punten.map((x) => `<li><a href="#/gereed/${esc(x.id)}"><span class="title">${punt(x.klaar)}${esc(x.titel)}</span></a></li>`).join("")}</ul>
    <div class="actions">${r.open ? `<button class="btn" id="dicht">Bestellen dichtzetten</button>` : `<button class="btn primary" id="open"${klaar ? "" : " disabled"}>Bestellen openzetten</button>`}</div>`;
  const zet = (btn, open) => busy(btn, async () => { await api("/v1/admin/gereed/bestellen", { body: { open, sure: true } }); toast(open ? "Bestellen staat open" : "Bestellen is dicht"); rerender(); });
  const o = $("#open"), d = $("#dicht");
  if (o) o.onclick = async () => { if (await confirmDlg("Bestellen openzetten?", "Iedereen kan dan een cloud bestellen en betalen. Dichtzetten kan altijd weer; wie al klant is, merkt daar niets van.", "Openzetten")) zet(o, true); };
  if (d) d.onclick = () => zet(d, false);
}

function gereedPunt(p, r) {
  const a = r.afspraken;
  root.innerHTML = `<p><a class="link" href="#/gereed">${icoon("links", "klein")} Alle punten</a></p><h1>${esc(p.titel)}</h1><p class="lead">${esc(p.uitleg)}</p>
    ${p.feiten.length ? `<ul class="list" data-per="6">${p.feiten.map((f) => `<li><div class="item"><span class="title">${punt(f.ok)}${esc(f.tekst)}</span></div></li>`).join("")}</ul>` : ""}
    ${p.id === "hulp" ? `<details class="panel"><summary><b>Je afspraken</b></summary><form class="fields" id="af" style="margin-top:12px">
      <div class="row"><label>Antwoord op een vraag <small>(werkdagen)</small><input type="number" name="antwoordDagen" min="1" max="10" required value="${a.antwoordDagen}"></label>
      <label>Beginnen aan een storing <small>(werkdagen)</small><input type="number" name="storingDagen" min="1" max="5" required value="${a.storingDagen}"></label></div>
      <label>Klanten vooraf inlichten als je stopt <small>(dagen)</small><input type="number" name="stopDagen" min="30" max="365" required value="${a.stopDagen}"></label>
      <label>Wie vervangt je? <small>(alleen hier te zien)</small><input name="vervanger" maxlength="100" value="${esc(a.vervanger)}"></label>
      <p class="hint">Dit staat in het voorbeeld van je voorwaarden. Wijzig je het, publiceer die dan opnieuw.</p>
      <div class="row"><button class="btn">Opslaan</button></div></form></details>` : ""}
    ${p.id === "klantweg" && !p.akkoord ? `<div class="panel fields"><p class="hint">Verstuurt je Dienst nog geen mail? Vul in de app je adres ${esc(me.staff.email)} in, tik op Stuur de code en haal de code daarna hier op.</p><button class="btn" id="code">Inlogcode voor een proefbestelling</button><p class="msg ok" id="cm" role="status"></p></div>` : ""}
    <form class="panel fields" id="pf">${p.akkoord ? `<div><span class="chip ${p.klaar ? "ok" : "warn"}">${p.klaar ? "Afgetekend" : "Klopt niet meer"}</span> ${day(p.akkoord.at)}, ${esc(p.akkoord.by)}</div><p>${esc(p.akkoord.bewijs)}</p><div class="row"><button class="btn">Weer openzetten</button></div>`
      : `<label>Hoe is dit bewezen?<textarea name="bewijs" required minlength="10" maxlength="500"></textarea></label><div class="row"><button class="btn primary"${p.feiten.every((f) => f.ok) ? "" : " disabled"}>Aftekenen</button></div>`}</form>`;
  $("#pf").onsubmit = (e) => {
    e.preventDefault();
    busy(e.submitter, async () => { await api(`/v1/admin/gereed/punt/${p.id}`, { body: p.akkoord ? { klaar: false } : { klaar: true, bewijs: formObj(e.target).bewijs } }); toast(p.akkoord ? "Staat weer open" : "Afgetekend"); rerender(); });
  };
  const cb = $("#code");
  if (cb) cb.onclick = () => busy(cb, async () => { const c = await api("/v1/admin/gereed/code", { body: {} }); setMsg($("#cm"), `Je code is ${c.code}, 15 minuten geldig.`, true); });
  const af = $("#af");
  if (af) af.onsubmit = (e) => {
    e.preventDefault();
    busy(e.submitter, async () => { await api("/v1/admin/gereed/afspraken", { method: "PUT", body: formObj(af) }); toast("Opgeslagen"); rerender(); });
  };
}

// ───────── Datalekken ─────────

async function datalekken() {
  const { incidenten: rows } = await api("/v1/admin/incidenten");
  counts.incidenten = rows.filter((i) => i.status === "open").length;
  renderNav("datalekken");
  let klanten = [];
  if (can("customers.read")) klanten = (await api("/v1/admin/customers?status=ready,payment_problem,provisioning,suspended&limit=500")).orders;
  root.innerHTML = `<h1>Datalekken</h1><p class="lead">Leg elk datalek vast, ook als je het niet hoeft te melden. Hier staat wat je voor wanneer moet doen.</p>
    <details class="panel"><summary><b>Nieuw datalek of oefening</b></summary><form class="fields" id="f" style="margin-top:12px">
      <label>Titel<input name="titel" required maxlength="140"></label>
      <label>Wat is er gebeurd?<textarea name="wat" required minlength="10" maxlength="5000"></textarea></label>
      <label>Ontdekt op<input type="datetime-local" name="ontdekt" value="${dateInput(Date.now())}" required></label>
      <label class="check"><input type="checkbox" name="software"> Iemand misbruikt een fout in de app of de software</label>
      <label class="check"><input type="checkbox" name="oefening"> Dit is een oefening; klanten krijgen niets</label>
      ${klanten.length ? `<label class="check"><input type="checkbox" name="sommige"> Alleen bepaalde klanten</label><div class="picklist" id="pick" hidden>${klanten.map((o) => `<label class="check"><input type="checkbox" name="order" value="${esc(o.id)}"> ${esc(o.domain)}</label>`).join("")}</div>` : ""}
      <div class="row"><button class="btn primary">Vastleggen</button></div></form></details>
    <ul class="list">${rows.map((i) => `<li><a href="#/datalek/${esc(i.id)}"><span class="title">${esc(i.titel)}</span><span class="sub">${dt(i.ontdektAt)}${i.oefening ? " · oefening" : ""}</span>
      <span class="end"><span class="chip ${i.status === "afgerond" ? "ok" : i.meldingen.some((m) => m.teLaat) ? "bad" : "warn"}">${i.status === "afgerond" ? "Afgerond" : i.meldingen.some((m) => m.teLaat) ? "Te laat" : "Loopt"}</span></span></a></li>`).join("") || `<li class="empty">Nog niets vastgelegd.</li>`}</ul>`;
  const f = $("#f"), s = f.elements.sommige;
  if (s) s.onchange = () => { $("#pick").hidden = !s.checked; };
  f.onsubmit = (e) => {
    e.preventDefault();
    const v = formObj(f), body = { titel: v.titel, wat: v.wat, ontdektAt: new Date(v.ontdekt).getTime(), software: !!v.software, oefening: !!v.oefening };
    if (v.sommige) body.orderIds = $$("input[name=order]:checked", f).map((x) => x.value);
    busy(e.submitter, async () => { const i = await api("/v1/admin/incidenten", { body }); location.hash = `#/datalek/${i.id}`; });
  };
}

const MELDPUNT = { ap: ["https://www.autoriteitpersoonsgegevens.nl/", "Naar de Autoriteit Persoonsgegevens"], enisa: ["https://www.enisa.europa.eu/", "Naar ENISA"] };
const MELDUITLEG = {
  klanten: "Schrijf wat er is gebeurd, om welke gegevens het gaat, wat jij doet en wat de klant zelf kan doen. Het bericht gaat per mail en staat in de app.",
  ap: "Nodig bij gegevens waar jij zelf over gaat, zoals namen, adressen en betalingen, tenzij er voor mensen geen risico is. Over de inhoud van een cloud beslist de klant.",
  enisa: "Geldt voor wie de app en de software uitbrengt. Verkoop je alleen, geef het dan door aan de maker.",
};

async function datalek(id) {
  const i = await api(`/v1/admin/incidenten/${encodeURIComponent(id)}`);
  const over = i.meldingen.filter((m) => !m.gedaan), m = over[0];
  root.innerHTML = `<p><a class="link" href="#/datalekken">${icoon("links", "klein")} Alle datalekken</a></p><h1>${esc(i.titel)}</h1>
    <p class="lead">Ontdekt op ${dt(i.ontdektAt)}${i.oefening ? " · oefening" : ""}</p><p>${esc(i.wat)}</p>
    <ul class="list">${i.meldingen.map((x) => `<li><div class="item"><span class="title">${esc(x.label)}</span><span class="sub">${x.gedaan ? `${dt(x.gedaan.at)} · ${esc(x.gedaan.note.slice(0, 160))}` : `Uiterlijk ${dt(x.voor)}`}</span>
      <span class="end"><span class="chip ${x.gedaan ? "ok" : x.teLaat ? "bad" : "warn"}">${x.gedaan ? (x.gedaan.nodig ? "Gedaan" : "Niet nodig") : x.teLaat ? "Te laat" : "Te doen"}</span></span></div></li>`).join("")}</ul>
    ${i.status === "afgerond" ? `<div class="panel"><b>Afgerond op ${day(i.closedAt)}</b><p>${esc(i.maatregelen)}</p></div>`
      : m ? `<form class="panel fields" id="mf"><b>${esc(m.label)}</b><p class="hint">${esc(MELDUITLEG[m.soort])}</p>${MELDPUNT[m.soort] ? `<div><a class="btn small" href="${MELDPUNT[m.soort][0]}" target="_blank" rel="noopener">${MELDPUNT[m.soort][1]} ${icoon("extern", "klein")}</a></div>` : ""}
        <label>${m.soort === "klanten" ? "Bericht, of waarom het niet nodig is" : "Wanneer en hoe gemeld, of waarom het niet nodig is"}<textarea name="note" required minlength="10" maxlength="5000"></textarea></label>
        <div class="row"><button class="btn primary" value="ja">${m.soort === "klanten" ? "Bericht versturen" : "Is gemeld"}</button><button class="btn" value="nee">Niet nodig</button></div></form>`
      : `<form class="panel fields" id="ef"><label>Wat heb je gedaan om het op te lossen?<textarea name="maatregelen" required minlength="10" maxlength="5000"></textarea></label><div class="row"><button class="btn primary">Afronden</button></div></form>`}`;
  const mf = $("#mf"), ef = $("#ef");
  if (mf) mf.onsubmit = async (e) => {
    e.preventDefault();
    const btn = e.submitter, nodig = btn?.value !== "nee", note = formObj(mf).note;
    if (m.soort === "klanten" && nodig && !i.oefening && !(await confirmDlg("Bericht versturen?", i.orderIds ? "Het bericht gaat nu naar de klanten die je hebt gekozen." : "Het bericht gaat nu naar al je klanten.", "Versturen"))) return;
    busy(btn, async () => { await api(`/v1/admin/incidenten/${i.id}/melding`, { body: { soort: m.soort, nodig, note } }); toast("Vastgelegd"); rerender(); });
  };
  if (ef) ef.onsubmit = (e) => { e.preventDefault(); busy(e.submitter, async () => { await api(`/v1/admin/incidenten/${i.id}/afronden`, { body: { maatregelen: formObj(ef).maatregelen } }); toast("Afgerond"); rerender(); }); };
}

// ───────── Berichten ─────────

async function berichten() {
  const r = await api("/v1/admin/announcements");
  const pagina = await api("/v1/admin/storingspagina");
  let customers = [];
  if (can("announcements") && can("customers.read")) customers = (await api("/v1/admin/customers?status=ready,payment_problem,provisioning,suspended&limit=500")).orders;
  const STATE = { actief: "ok", gepland: "", afgelopen: "" };
  const STATE_TEKST = { actief: "Actief", gepland: "Gepland", afgelopen: "Afgelopen" };
  root.innerHTML = `<h1>Berichten</h1><p class="lead">Berichten verschijnen in de app van je klanten: onderhoud, storingen of gewoon nieuws. Automatische berichten bij een ongezonde cloud staan hier ook.</p>
    ${can("announcements") ? `<details class="panel"${r.announcements.length ? "" : " open"}><summary><b>Nieuw bericht</b></summary>
      <form class="fields" id="f" style="margin-top:12px">
        <label>Titel<input name="title" required maxlength="140"></label>
        <label>Tekst<textarea name="body" required maxlength="5000"></textarea></label>
        <fieldset class="row" style="border:0;padding:0;margin:0"><legend class="hint">Soort</legend>
          ${Object.entries(SEVERITY).map(([k, l], i) => `<label class="check" style="flex:0 0 auto"><input type="radio" name="severity" value="${k}"${i === 0 ? " checked" : ""}> ${l}</label>`).join("")}</fieldset>
        <div class="row"><label>Vanaf <small>(leeg = meteen)</small><input type="datetime-local" name="startsAt"></label><label>Tot <small>(leeg = tot je het beëindigt)</small><input type="datetime-local" name="endsAt"></label></div>
        <fieldset style="border:0;padding:0;margin:0" class="fields"><legend class="hint">Voor wie</legend>
          <label class="check"><input type="radio" name="audience" value="all" checked> Alle klanten</label>
          ${pagina.groepen.length ? `<label class="check"><input type="radio" name="audience" value="groep"> Een klantgroep</label><select name="groepId" id="kiesgroep" aria-label="Klantgroep" hidden>${pagina.groepen.map((x) => `<option value="${esc(x.id)}">${esc(x.naam)}</option>`).join("")}</select>` : ""}
          <label class="check"><input type="radio" name="audience" value="orders"> Alleen bepaalde klanten</label>
          <div class="picklist" id="pick" hidden>${customers.map((o) => `<label class="check"><input type="checkbox" name="order" value="${esc(o.id)}"> ${esc(o.domain)} <small class="muted">${esc(o.customer.email)}</small></label>`).join("") || `<span class="muted">Geen actieve klanten.</span>`}</div>
        </fieldset>
        ${pagina.aan ? `<label class="check" id="opPagina" hidden><input type="checkbox" name="openbaar" checked> Ook op de openbare storingspagina</label>` : ""}
        <div class="row"><button class="btn primary">Plaatsen</button></div><p class="msg" id="m"></p>
      </form></details>` : ""}
    <h2>Alle berichten</h2>
    <ul class="list" data-per="4">${r.announcements.map((a) => `<li><div class="item"><span class="title">${esc(a.title)} ${a.auto ? `<span class="chip">automatisch</span>` : ""}</span>
      <span class="sub">${esc(SEVERITY[a.severity])} · ${a.orderIds ? `${a.orderIds.length === 1 ? "1 klant" : `${a.orderIds.length} klanten`}` : "alle klanten"} · ${dt(a.startsAt ?? a.createdAt)}${a.endsAt ? ` tot ${dt(a.endsAt)}` : ""}<br>${esc(a.body.slice(0, 240))}</span>
      <span class="end"><span class="chip ${STATE[a.state]}">${esc(STATE_TEKST[a.state] ?? a.state)}</span>${a.state !== "afgelopen" && can("announcements") ? `<button class="btn small" data-end="${esc(a.id)}">Beëindigen</button>` : ""}</span></div></li>`).join("") || `<li class="empty">Nog geen berichten.</li>`}</ul>
    <h2>Openbare storingspagina</h2><p class="hint">${pagina.aan ? `Iedereen kan op <a class="link" href="${esc(pagina.url)}" target="_blank" rel="noopener">${esc(pagina.url)}</a> zien of er een storing is, ook als de eigen cloud niet werkt.` : "Een pagina zonder inloggen waar klanten zien of er een storing of onderhoud is, ook als hun eigen cloud niet werkt. Alleen berichten aan alle klanten komen erop, en je kiest het per bericht."}</p>
    ${can("announcements") ? `<div class="actions"><button class="btn" id="pagina">${pagina.aan ? "Uitzetten" : "Aanzetten"}</button></div>` : ""}`;
  const pk = $("#pagina");
  if (pk) pk.onclick = () => busy(pk, async () => { await api("/v1/admin/storingspagina", { method: "PUT", body: { aan: !pagina.aan } }); rerender(); });
  const f = $("#f");
  if (f) {
    const bij = () => {
      const v = formObj(f), kg = $("#kiesgroep"), op = $("#opPagina");
      $("#pick").hidden = v.audience !== "orders";
      if (kg) kg.hidden = v.audience !== "groep";
      if (op) op.hidden = v.audience !== "all" || v.severity === "info";
    };
    $$("input[type=radio]", f).forEach((x) => { x.onchange = bij; });
    f.onsubmit = async (e) => {
      e.preventDefault();
      const v = formObj(f);
      const body = { title: v.title, body: v.body, severity: v.severity, startsAt: v.startsAt ? new Date(v.startsAt).getTime() : null, endsAt: v.endsAt ? new Date(v.endsAt).getTime() : null };
      if (v.audience === "orders") { body.audience = "orders"; body.orderIds = $$("input[name=order]:checked", f).map((x) => x.value); }
      else if (v.audience === "groep") body.groepId = v.groepId;
      else if (v.openbaar && v.severity !== "info") body.openbaar = true;
      await busy(f.querySelector("button.primary"), async () => {
        try { await api("/v1/admin/announcements", { body }); toast("Bericht geplaatst"); rerender(); } catch (err) { setMsg($("#m"), err.message); }
      });
    };
  }
  $$("[data-end]").forEach((b) => b.onclick = async () => {
    if (!(await confirmDlg("Bericht beëindigen?", "Klanten zien het bericht dan niet meer.", "Beëindigen"))) return;
    await busy(b, async () => { await api(`/v1/admin/announcements/${b.dataset.end}/end`, { body: {} }); rerender(); });
  });
}

// ───────── Geld ─────────

async function geld(tab) {
  tab = tab || "betalingen";
  const tabs = [["betalingen", "Betalingen"], ["facturen", "Facturen"], ["achterstand", "Achterstanden"], ["omzet", "Omzet"]];
  let html = `<h1>Geld</h1><nav class="tabs" aria-label="Onderdeel">${tabs.map(([k, l]) => `<a href="#/geld/${k}"${k === tab ? ' aria-current="page"' : ""}>${l}</a>`).join("")}</nav>`;
  if (tab === "betalingen") {
    const r = await api("/v1/admin/payments?limit=300");
    html += `<p class="lead">Eerste betalingen, maandelijkse incasso's en betaalde achterstanden (zonder de controlebetalingen van € 0,01).</p>
      <div class="table-wrap"><table class="data"><thead><tr><th>Datum</th><th>Klant</th><th>Soort</th><th>Status</th><th class="num">Bedrag</th><th class="num">Terug</th><th></th></tr></thead><tbody>
      ${r.payments.map((p) => `<tr><td>${dt(p.paidAt ?? p.createdAt)}</td><td><a class="link" href="#/klant/${esc(p.orderId)}">${esc(p.domain)}</a><br><small class="muted">${esc(p.email)}</small></td>
        <td>${esc(KIND[p.kind] ?? p.kind ?? "")}</td><td>${esc(PAY_STATUS[p.status] ?? p.status)}${p.settledBy ? "<br><small class=muted>alsnog betaald</small>" : ""}</td>
        <td class="num">${euro(p.amount)}</td><td class="num">${Number(p.refunded) ? euro(p.refunded) : ""}</td>
        <td>${p.invoice ? `<button class="btn small" data-invoice="${esc(p.invoice.id)}">${esc(p.invoice.number)}</button> ` : ""}${Number(p.refundable) > 0 && can("refund") ? `<button class="btn small" data-refund="${esc(p.id)}" data-amount="${esc(p.refundable)}">Terugbetalen</button>` : ""}</td></tr>`).join("") || `<tr><td colspan="7" class="muted">Nog geen betalingen.</td></tr>`}
      </tbody></table></div>`;
  } else if (tab === "facturen") {
    const r = await api("/v1/admin/invoices");
    html += `<p class="lead">Alle facturen, nieuwste eerst. Neem ze mee in je boekhouding.</p><ul class="list">${r.invoices.map((i) => `<li><div class="item"><span class="title">${esc(i.number)} · ${euro(i.amount)}</span>
      <span class="sub">${dateStr(i.date)} · ${esc(i.domain)} · ${esc(i.email)}</span><span class="end"><button class="btn small" data-invoice="${esc(i.id)}">Bekijken</button></span></div></li>`).join("") || `<li class="empty">Nog geen facturen.</li>`}</ul>`;
  } else if (tab === "achterstand") {
    const r = await api("/v1/admin/arrears");
    html += `<p class="lead">Klanten bij wie een maandelijkse incasso is mislukt. De cloud blijft werken; de klant kan zelf betalen in de app. Opschorten doe je bij de klant.</p>
      <ul class="list">${r.orders.map((o) => `<li><a href="#/klant/${esc(o.id)}"><span class="title">${esc(o.domain)}</span><span class="sub">${esc(o.email)} · sinds ${dt(o.since)} · ${o.failedPayments.length === 1 ? "1 mislukte incasso" : `${o.failedPayments.length} mislukte incasso's`}</span>
      <span class="end"><span class="chip warn">${euro(o.outstanding)}</span></span></a></li>`).join("") || `<li class="empty">Geen achterstanden.</li>`}</ul>`;
  } else {
    const r = await api("/v1/admin/revenue?months=24");
    html += `<p class="lead">Ontvangen per maand (op de dag van betalen), met de btw (${Number(r.vatPercent).toLocaleString("nl-NL")}%) apart en min terugbetalingen.</p>
      <div class="table-wrap"><table class="data"><thead><tr><th>Maand</th><th class="num">Betalingen</th><th class="num">Incl. btw</th><th class="num">Btw</th><th class="num">Excl. btw</th><th class="num">Terugbetaald</th><th class="num">Netto</th></tr></thead><tbody>
      ${r.months.map((m) => `<tr><td>${monthName(m.month)}</td><td class="num">${m.count}</td><td class="num">${euro(m.incl)}</td><td class="num">${euro(m.vat)}</td><td class="num">${euro(m.excl)}</td><td class="num">${Number(m.refunded) ? euro(m.refunded) : ""}</td><td class="num"><b>${euro(m.net)}</b></td></tr>`).join("") || `<tr><td colspan="7" class="muted">Nog geen omzet.</td></tr>`}
      </tbody></table></div>`;
  }
  root.innerHTML = html;
  $$("[data-invoice]").forEach((b) => b.onclick = () => showInvoice(b.dataset.invoice, b));
  $$("[data-refund]").forEach((b) => b.onclick = () => refund(b.dataset.refund, b.dataset.amount, b));
}

async function kosten() {
  const r = await api("/v1/admin/costs");
  root.innerHTML = `<h1>Kosten</h1><p class="lead">Geschatte maandkosten per klant naast wat de klant betaalt, excl. btw. Jouw eigen tijd en de server van de Dienst zitten er niet in. De echte facturen kunnen afwijken.</p>
    <div class="cards"><div class="card"><span class="muted">Prijs, samen</span><span class="big">${euro(r.totals.priceExcl)}</span></div>
      <div class="card"><span class="muted">Kosten, samen</span><span class="big">${euro(r.totals.cost)}</span></div>
      <div class="card ${Number(r.totals.margin) < 0 ? "bad" : ""}"><span class="muted">Marge per maand</span><span class="big">${euro(r.totals.margin)}</span></div></div>
    <h2 class="alleen-tel">Per klant</h2>
    <div class="table-wrap"><table class="data"><thead><tr><th>Klant</th><th>Bundel</th><th class="num">Prijs excl.</th><th class="num">Kosten</th><th class="num">Marge</th></tr></thead><tbody>
    ${r.orders.map((o) => `<tr><td><a class="link" href="#/klant/${esc(o.id)}">${esc(o.domain)}</a></td><td>${esc(o.bundle)}</td><td class="num">${euro(o.price.excl)}</td><td class="num">${o.cost ? euro(o.cost.total) : "?"}</td><td class="num ${Number(o.margin) < 0 ? "neg" : ""}">${euro(o.margin)}</td></tr>`).join("") || `<tr><td colspan="5" class="muted">Nog geen actieve klanten.</td></tr>`}
    </tbody></table></div>
    <h2>Prijzen die we aannemen</h2><p class="hint">Wat je zelf betaalt, excl. btw, per maand. Vergelijk ze met je eigen factuur; de marge rekent hiermee.</p>
    ${can("offering") ? `<form class="panel fields" id="cf">
      <div class="table-wrap"><table class="data"><thead><tr><th>Serverformaat</th><th class="num">€ per maand</th></tr></thead><tbody>
      ${Object.entries(r.table.servers).map(([k, v]) => `<tr><td class="mono">${esc(k)}</td><td class="num"><input name="s:${esc(k)}" value="${esc(v)}" inputmode="decimal" style="max-width:8em"></td></tr>`).join("")}
      <tr><td><input name="newSize" placeholder="Ander formaat, bijv. PRO2-XXS" style="max-width:14em"></td><td class="num"><input name="newPrice" inputmode="decimal" style="max-width:8em"></td></tr>
      </tbody></table></div>
      <label>Opslag (€ per GB per maand, per kopie)<input name="gb" value="${esc(r.table.storageGbMonthly)}" inputmode="decimal" style="max-width:8em"></label>
      <label>Per server bij Scaleway: IP-adres en schijf (€ per maand)<input name="scw" value="${esc(r.table.scalewayServerMonthly)}" inputmode="decimal" style="max-width:8em"></label>
      <label>Per klant: betalingen en domeinnaam (€ per maand)<input name="klant" value="${esc(r.table.customerMonthly)}" inputmode="decimal" style="max-width:8em"></label>
      <p class="hint">Een prijs leegmaken haalt het formaat weg.</p>
      <div class="row"><button class="btn primary">Opslaan</button></div><p class="msg"></p></form>`
    : `<dl class="facts">${Object.entries(r.table.servers).map(([k, v]) => `<dt>${esc(k)}</dt><dd>${euro(v)} per maand</dd>`).join("")}<dt>Opslag</dt><dd>€ ${esc(Number(r.table.storageGbMonthly).toLocaleString("nl-NL", { maximumFractionDigits: 6 }))} per GB per maand (per kopie)</dd></dl>`}
    ${can("customers.act") ? `<h2>Bewaker</h2><p class="hint">Elk uur kijkt de Dienst of een klant meer servers draait dan zijn bundel toestaat (plus één reserve). Je kunt dat ook nu laten doen.</p>
      <div class="actions"><button class="btn" id="guard">Nu controleren</button></div><div id="guardOut"></div>` : ""}`;
  const cf = $("#cf");
  if (cf) cf.onsubmit = async (e) => {
    e.preventDefault();
    const v = formObj(cf);
    const servers = {};
    for (const [k, x] of Object.entries(v)) if (k.startsWith("s:")) servers[k.slice(2)] = x.trim() ? x.trim().replace(",", ".") : null;
    if (v.newSize.trim()) servers[v.newSize.trim()] = v.newPrice.trim().replace(",", ".");
    await busy(cf.querySelector("button.primary"), async () => {
      try { await api("/v1/admin/costs", { method: "PUT", body: { servers, storageGbMonthly: v.gb.trim().replace(",", "."), scalewayServerMonthly: v.scw.trim().replace(",", "."), customerMonthly: v.klant.trim().replace(",", ".") } }); toast("Opgeslagen"); rerender(); }
      catch (err) { setMsg(cf.querySelector(".msg"), err.message); }
    });
  };
  const g = $("#guard");
  if (g) g.onclick = () => busy(g, async () => {
    const r2 = await api("/v1/admin/bewaker", { body: {} });
    $("#guardOut").innerHTML = r2.findings.length
      ? `<ul class="list">${r2.findings.map((f) => `<li><a href="#/klant/${esc(f.orderId)}"><span class="title">${esc(f.domain)}</span><span class="sub">${f.running} servers, ${f.allowed} toegestaan${f.poweredOff.length ? ` · ${f.poweredOff.length} uitgezet` : ""}</span></a></li>`).join("")}</ul>`
      : `<p class="note">Geen klant draait te veel servers.</p>`;
  });
}

// ───────── Aanbod ─────────

async function aanbod() {
  const r = await api("/v1/admin/bundles");
  const bundleForm = (b) => `<form class="panel fields bundle" data-id="${esc(b.id)}" data-titel="${esc(b.title)} · ${esc(euro(b.monthly))}">
    <div class="row"><h3 style="margin:0">${esc(b.title)}</h3><span class="grow"></span><small class="muted">${b.orders === 1 ? "1 actieve klant" : `${b.orders} actieve klanten`}</small></div>
    <div class="row"><label>Naam<input name="title" value="${esc(b.title)}" required maxlength="60"></label><label>Prijs per maand (€, incl. btw)<input name="monthly" value="${esc(b.monthly.value)}" inputmode="decimal" required></label></div>
    <label>Omschrijving<textarea name="description" maxlength="400" style="min-height:70px">${esc(b.description)}</textarea></label>
    <div class="row"><label>Gebruikers inbegrepen<input name="users" type="number" min="1" max="1000" value="${b.includes.users}"></label>
      <label>Prijs per extra gebruiker (€ p/m, leeg = niet te koop)<input name="extra" value="${esc(b.extraUserMonthly?.value ?? "")}" inputmode="decimal"></label>
      <label>Opslag (GB)<input name="storageGb" type="number" min="0" value="${b.includes.storageGb}"></label></div>
    <p class="hint">Servers: ${b.placement.map((p) => `${esc(p.size)} (${p.provider && p.provider !== "scaleway" ? `${esc(PROVIDER_NAME[p.provider] ?? p.provider)} ` : ""}${esc(p.region)})`).join(", ")}. Geschatte kosten ${b.cost ? euro(b.cost.total) : "onbekend"} per maand; marge ${euro(b.margin)} excl. btw.</p>
    <div class="row"><button class="btn primary">Opslaan</button><button type="button" class="btn" data-place="${esc(b.id)}">Servers en opslag wijzigen</button>${b.orders ? "" : `<button type="button" class="btn danger" data-del="${esc(b.id)}">Verwijderen</button>`}</div><p class="msg"></p>
    <div class="placement" id="pl-${esc(b.id)}" hidden></div></form>`;
  root.innerHTML = `<h1>Aanbod</h1><p class="lead">Je bundels en prijzen. Een nieuwe prijs geldt voor nieuwe bestellingen; bestaande klanten houden hun bedrag tot ze zelf iets wijzigen, of tot je het herziet bij <a class="link" href="#/prijs">Prijs en herziening</a>.</p>
    <div class="fields">${r.bundles.map(bundleForm).join("")}</div>
    <h2>Extra opslag</h2><div id="opslagExtra"></div><h2>Alleen hulp</h2><div id="alleenHulp"></div>
    <h2>Nieuwe bundel</h2><form class="panel fields" id="nb">
      <div class="row"><label>Code <small>(kleine letters, bijv. gezin)</small><input name="id" pattern="[a-z0-9][a-z0-9-]{0,31}" required></label><label>Naam<input name="title" required></label><label>Prijs (€ p/m)<input name="monthly" required inputmode="decimal"></label></div>
      <div class="row"><label>Gebruikers<input name="users" type="number" min="1" value="1"></label><label>Prijs extra gebruiker<input name="extra" inputmode="decimal"></label>
        <label>Servers en opslag zoals<select name="like">${r.bundles.map((b) => `<option value="${esc(b.id)}">${esc(b.title)}</option>`).join("")}</select></label></div>
      <div class="row"><button class="btn primary">Toevoegen</button></div><p class="msg" id="nbm"></p></form>`;
  await opslagAanbod(gereedschap, $("#opslagExtra")); await hulpAanbod(gereedschap, $("#alleenHulp"));
  const money = (v) => String(v ?? "").trim().replace(",", ".").replace(/^(\d+)$/, "$1.00").replace(/^(\d+\.\d)$/, "$10");
  $$("form.bundle").forEach((f) => f.onsubmit = async (e) => {
    e.preventDefault();
    const v = formObj(f);
    const body = { title: v.title, description: v.description, monthly: { value: money(v.monthly) }, includes: { users: Number(v.users), storageGb: Number(v.storageGb) }, extraUserMonthly: v.extra.trim() ? { value: money(v.extra) } : null };
    await busy(f.querySelector("button.primary"), async () => {
      try { await api(`/v1/admin/bundles/${f.dataset.id}`, { method: "PUT", body }); toast("Opgeslagen"); rerender(); } catch (err) { setMsg(f.querySelector(".msg"), err.message); }
    });
  });
  let options = null;
  $$("[data-place]").forEach((btn) => btn.onclick = () => busy(btn, async () => {
    const b = r.bundles.find((x) => x.id === btn.dataset.place);
    const box = $(`#pl-${CSS.escape(b.id)}`);
    if (!box.hidden) { box.hidden = true; return; }
    options ??= await api("/v1/admin/placement");
    placementEditor(box, b, options);
    box.hidden = false;
  }));
  $$("[data-del]").forEach((b) => b.onclick = async () => {
    if (!(await confirmDlg("Bundel verwijderen?", "Nieuwe klanten kunnen hem dan niet meer kiezen.", "Verwijderen", true))) return;
    await busy(b, async () => { await api(`/v1/admin/bundles/${b.dataset.del}`, { method: "DELETE" }); rerender(); });
  });
  $("#nb").onsubmit = async (e) => {
    e.preventDefault();
    const v = formObj(e.target);
    const like = r.bundles.find((b) => b.id === v.like);
    const body = { title: v.title, description: "", monthly: { value: money(v.monthly) }, includes: { ...like.includes, users: Number(v.users) }, extraUserMonthly: v.extra.trim() ? { value: money(v.extra) } : null, placement: like.placement, storage: like.storage };
    await busy(e.submitter, async () => {
      try { await api(`/v1/admin/bundles/${encodeURIComponent(v.id)}`, { method: "PUT", body }); toast("Toegevoegd"); rerender(); } catch (err) { setMsg($("#nbm"), err.message); }
    });
  };
}

const PROVIDER_NAME = { scaleway: "Scaleway", upcloud: "UpCloud", hetzner: "Hetzner" };

/**
 * Waar de servers en de opslag van een bundel komen: per server de soort (gegevens of witness), de regio en het formaat
 * met de live prijs, bij Scaleway, UpCloud of Hetzner (ook gemengd; UpCloud en Hetzner zodra de Dienst er een token voor
 * heeft). Geldt voor nieuwe bestellingen; bestaande clouds blijven waar ze staan.
 */
function placementEditor(box, b, o) {
  const FLAG = (cc) => (/^[A-Z]{2}$/.test(cc ?? "") ? String.fromCodePoint(...[...cc].map((c) => 0x1f1e6 + c.charCodeAt(0) - 65)) : "");
  const rows = b.placement.map((p) => ({ kind: p.kind, provider: p.provider ?? "scaleway", region: p.region, size: p.size }));
  const provs = o.providers ?? [{ id: "scaleway", name: o.name, ready: true, error: o.error, regions: o.regions }];
  const provOf = (id) => provs.find((x) => x.id === id);
  const store = { replica: b.storage.find((x) => x.purpose === "replica")?.region ?? "nl-ams", backup: b.storage.find((x) => x.purpose === "backup")?.region ?? "fr-par" };
  const sizesOf = (row) => provOf(row.provider)?.regions.find((x) => x.id === row.region)?.sizes ?? null;
  const fits = (s, kind) => kind !== "data" || s.ramGb >= o.rules.dataRamGb;
  const priceOf = (row) => sizesOf(row)?.find((s) => s.size === row.size)?.monthly ?? null;
  const where = (row) => `${row.provider}:${row.region}`;
  const errors = provs.filter((p) => p.ready && p.error).map((p) => `${esc(p.name)}: ${esc(p.error)}`);
  const later = provs.filter((p) => !p.ready && p.id !== "scaleway").map((p) => esc(p.name));
  const draw = () => {
    const total = rows.reduce((n, r) => (n === null || priceOf(r) === null ? null : n + priceOf(r)), 0);
    box.innerHTML = `<h4 style="margin:6px 0 0">Servers en opslag</h4>
      <p class="hint">Formaten en prijzen (per maand, excl. btw) komen live van de aanbieder.${errors.length ? ` Prijzen ophalen lukte niet bij ${errors.join("; ")}; je kunt de formaten zelf intypen.` : ""}${later.length ? ` ${later.join(" en ")} kun je kiezen zodra je het token van je Dienst invult (Aanbieder worden → Accounts).` : ""} Eén server is het goedkoopst, maar valt die uit, dan is de cloud even weg. Met twee servers met gegevens en een witness neemt de ander het over. Een server met gegevens heeft ${o.rules.dataRamGb} GB geheugen of meer. Een wijziging geldt voor nieuwe bestellingen.</p>
      <div class="fields">${rows.map((row, i) => {
        const sizes = sizesOf(row);
        return `<div class="row prow" data-i="${i}">
          <label>Soort<select data-k="kind"><option value="data" ${row.kind === "data" ? "selected" : ""}>Gegevens</option><option value="witness" ${row.kind === "witness" ? "selected" : ""}>Witness</option></select></label>
          <label>Regio<select data-k="where">${provs.filter((p) => p.ready || p.id === row.provider).map((p) => `<optgroup label="${esc(p.name)}">${p.regions.map((g) => `<option value="${esc(`${p.id}:${g.id}`)}" ${`${p.id}:${g.id}` === where(row) ? "selected" : ""}>${FLAG(g.country)} ${esc(g.label)}</option>`).join("")}</optgroup>`).join("")}</select></label>
          <label>Formaat${sizes ? `<select data-k="size">${sizes.some((s) => s.size === row.size) ? "" : `<option value="${esc(row.size)}" selected>${esc(row.size)} (niet beschikbaar)</option>`}${sizes.filter((s) => fits(s, row.kind) || s.size === row.size).map((s) => `<option value="${esc(s.size)}" ${s.size === row.size ? "selected" : ""}>${esc(s.size)} · ${esc(s.label)}${s.monthly != null ? ` · ${euro(s.monthly.toFixed(2))}` : ""}</option>`).join("")}</select>` : `<input data-k="size" value="${esc(row.size)}" autocapitalize="characters" spellcheck="false">`}</label>
          <button type="button" class="btn small" data-rm="${i}" ${rows.length <= 1 ? "disabled" : ""} aria-label="Server ${i + 1} weghalen">Weg</button></div>`;
      }).join("")}</div>
      <div class="row"><button type="button" class="btn small" data-add="data">Server met gegevens erbij</button><button type="button" class="btn small" data-add="witness">Witness erbij</button></div>
      <div class="row"><label>Werkkopie<select data-store="replica">${o.storage.map((g) => `<option value="${esc(g.id)}" ${g.id === store.replica ? "selected" : ""}>${FLAG(g.country)} ${esc(g.label)}</option>`).join("")}</select></label>
        <label>Back-up<select data-store="backup">${o.storage.map((g) => `<option value="${esc(g.id)}" ${g.id === store.backup ? "selected" : ""}>${FLAG(g.country)} ${esc(g.label)}</option>`).join("")}</select></label></div>
      <p class="hint">${total === null ? "Van een deel is de prijs onbekend." : `Servers samen ongeveer ${euro(total.toFixed(2))} per maand (excl. btw), plus opslag.`}</p>
      <div class="row"><button type="button" class="btn primary" data-save>Servers en opslag bewaren</button></div><p class="msg" data-msg></p>`;
    $$(".prow", box).forEach((el) => {
      const row = rows[Number(el.dataset.i)];
      $$("[data-k]", el).forEach((inp) => inp.onchange = () => {
        if (inp.dataset.k === "where") { const i = inp.value.indexOf(":"); row.provider = inp.value.slice(0, i); row.region = inp.value.slice(i + 1); }
        else row[inp.dataset.k] = inp.value;
        if (inp.dataset.k !== "size") {
          // Andere regio of soort: het goedkoopste passende formaat daar, als het huidige er niet is of niet past.
          const sizes = sizesOf(row);
          const cur = sizes?.find((s) => s.size === row.size);
          if (sizes && (!cur || !fits(cur, row.kind))) row.size = sizes.filter((s) => fits(s, row.kind)).sort((a, z) => (a.monthly ?? 999) - (z.monthly ?? 999))[0]?.size ?? row.size;
        }
        draw();
      });
    });
    $$("[data-rm]", box).forEach((x) => x.onclick = () => { rows.splice(Number(x.dataset.rm), 1); draw(); });
    $$("[data-add]", box).forEach((x) => x.onclick = () => {
      const kind = x.dataset.add, provider = rows.at(-1)?.provider ?? "scaleway", region = rows.at(-1)?.region ?? provOf(provider).regions[0].id;
      const s = (sizesOf({ provider, region }) ?? []).filter((y) => fits(y, kind)).sort((a, z) => (a.monthly ?? 999) - (z.monthly ?? 999))[0];
      rows.push({ kind, provider, region, size: s?.size ?? rows.at(-1)?.size ?? "" });
      draw();
    });
    $$("[data-store]", box).forEach((x) => x.onchange = () => { store[x.dataset.store] = x.value; });
    $("[data-save]", box).onclick = (e) => busy(e.target, async () => {
      try {
        await api(`/v1/admin/bundles/${encodeURIComponent(b.id)}`, { method: "PUT", body: { placement: rows, storage: [{ region: store.replica, purpose: "replica" }, { region: store.backup, purpose: "backup" }] } });
        toast("Servers en opslag bewaard"); rerender();
      } catch (err) { setMsg($("[data-msg]", box), err.message); }
    });
  };
  draw();
}

// ───────── Uitnodigingen ─────────

async function uitnodigingen() {
  const [r, offer] = await Promise.all([api("/v1/admin/invites"), can("offering") ? api("/v1/admin/bundles") : Promise.resolve({ bundles: [] })]);
  root.innerHTML = `<h1>Uitnodigingen</h1><p class="lead">Geef een code aan nieuwe klanten. Met de code komen ze in de app bij jou uit, met jouw huisstijl; je ziet bij elke klant met welke code hij kwam.</p>
    <form class="panel fields" id="f"><div class="row"><label>Waarvoor <small>(alleen voor jezelf)</small><input name="label" maxlength="80" placeholder="bijv. Buurtvereniging"></label>
      ${offer.bundles.length ? `<label>Bundel voorselecteren<select name="bundle"><option value="">Geen</option>${offer.bundles.map((b) => `<option value="${esc(b.id)}">${esc(b.title)}</option>`).join("")}</select></label>` : ""}</div>
      <div class="row"><label>Hoe vaak te gebruiken <small>(leeg = onbeperkt)</small><input name="maxUses" type="number" min="1"></label><label>Geldig tot <small>(leeg = altijd)</small><input name="expiresAt" type="date"></label></div>
      <div class="row"><button class="btn primary">Code maken</button></div><p class="msg" id="m"></p></form>
    <h2>Codes</h2><ul class="list">${r.invites.map((i) => `<li><div class="item"><span class="title mono" style="font-size:17px">${esc(i.display)}</span>
      <span class="sub">${i.label ? `${esc(i.label)} · ` : ""}${i.uses}${i.maxUses ? ` van ${i.maxUses}` : ""} keer gebruikt · ${i.orders === 1 ? "1 bestelling" : `${i.orders} bestellingen`}${i.bundle ? ` · bundel ${esc(i.bundle)}` : ""}${i.expiresAt ? ` · tot ${day(i.expiresAt)}` : ""}${i.reason ? `<br>${esc(i.reason)}` : ""}</span>
      <span class="end">${i.valid ? `<span class="chip ok">Geldig</span>` : `<span class="chip">Ongeldig</span>`}
      <span class="row" style="gap:6px"><button class="btn small" data-copy="${esc(i.display)}">Kopiëren</button>${!i.revokedAt ? `<button class="btn small danger" data-revoke="${esc(i.code)}">Intrekken</button>` : ""}</span></span></div></li>`).join("") || `<li class="empty">Nog geen codes.</li>`}</ul>`;
  $("#f").onsubmit = async (e) => {
    e.preventDefault();
    const v = formObj(e.target);
    const body = { label: v.label, bundle: v.bundle || undefined, maxUses: v.maxUses ? Number(v.maxUses) : undefined, expiresAt: v.expiresAt ? new Date(`${v.expiresAt}T23:59:59`).getTime() : undefined };
    await busy(e.submitter, async () => {
      try { const x = await api("/v1/admin/invites", { body }); toast(`Code ${x.invite.display} gemaakt`); rerender(); } catch (err) { setMsg($("#m"), err.message); }
    });
  };
  $$("[data-copy]").forEach((b) => b.onclick = async () => { try { await navigator.clipboard.writeText(b.dataset.copy); toast("Gekopieerd"); } catch { toast(b.dataset.copy); } });
  $$("[data-revoke]").forEach((b) => b.onclick = async () => {
    if (!(await confirmDlg("Code intrekken?", "Nieuwe klanten kunnen hem dan niet meer gebruiken. Bestaande klanten merken er niets van.", "Intrekken", true))) return;
    await busy(b, async () => { await api(`/v1/admin/invites/${b.dataset.revoke}`, { method: "DELETE" }); rerender(); });
  });
}

// ───────── Huisstijl ─────────

async function huisstijl() {
  const { brand: b, defaults, own } = await api("/v1/admin/brand");
  const ownLink = (k) => (own ? own[k] : b[k]) ?? "";
  root.innerHTML = `<h1>Huisstijl</h1><p class="lead">Zo zien je klanten jou in de app: naam, logo, kleur en hoe ze je bereiken.</p>
    <h2 class="alleen-tel">Naam, kleur en contact</h2>
    <form class="panel fields" id="f">
      <label>Naam van je bedrijf of dienst<input name="name" value="${esc(b.name)}" maxlength="80" placeholder="${esc(defaults.name)}"></label>
      <label>Accentkleur<span class="row" style="align-items:center"><input type="color" id="pick" value="${esc(b.accentColor ?? "#0c6b4e")}"><input name="accentColor" id="hex" value="${esc(b.accentColor ?? "")}" placeholder="#0c6b4e" maxlength="7" style="flex:1 1 120px"></span><small>Kies een kleur waar witte tekst goed op leesbaar is.</small></label>
      <div class="row"><label>E-mail voor klanten<input name="email" type="email" value="${esc(b.contact.email ?? "")}"></label><label>Telefoon<input name="phone" type="tel" value="${esc(b.contact.phone ?? "")}"></label></div>
      <label>Website<input name="website" type="url" value="${esc(b.contact.website ?? "")}" placeholder="https://"></label>
      <div class="row"><label>Algemene voorwaarden<input name="termsUrl" type="url" value="${esc(ownLink("termsUrl"))}" placeholder="${esc(defaults.termsUrl ?? "https://")}"></label>
        <label>Privacyverklaring<input name="privacyUrl" type="url" value="${esc(ownLink("privacyUrl"))}" placeholder="${esc(defaults.privacyUrl ?? "https://")}"></label></div>
      <p class="hint" style="margin:0">Alleen als je ze ergens anders hebt. Leeg laten: de pagina's die je bij <a href="#/voorwaarden">Voorwaarden en privacy</a> maakt.</p>
      <div class="row"><button class="btn primary">Opslaan</button></div><p class="msg" id="m"></p></form>
    <h2>Logo</h2><div class="panel fields">
      ${b.logoUrl ? `<img class="logo-preview" alt="Huidig logo" src="${esc(new URL(b.logoUrl).pathname + new URL(b.logoUrl).search)}">` : `<p class="muted">Nog geen logo.</p>`}
      <label>PNG of SVG, hooguit 200 KB<input type="file" id="logo" accept="image/png,image/svg+xml"></label>
      <div class="row">${b.logoUrl ? `<button class="btn danger" id="dellogo" type="button">Logo verwijderen</button>` : ""}</div><p class="msg" id="lm"></p></div>`;
  $("#pick").oninput = () => { $("#hex").value = $("#pick").value; };
  $("#f").onsubmit = async (e) => {
    e.preventDefault();
    const v = formObj(e.target);
    const body = { name: v.name, accentColor: v.accentColor, termsUrl: v.termsUrl, privacyUrl: v.privacyUrl, contact: { email: v.email, phone: v.phone, website: v.website } };
    await busy(e.submitter, async () => {
      try { const r = await api("/v1/admin/brand", { method: "PUT", body }); applyBrand(r.brand); setMsg($("#m"), "Opgeslagen", true); } catch (err) { setMsg($("#m"), err.message); }
    });
  };
  $("#logo").onchange = () => {
    const file = $("#logo").files[0];
    if (!file) return;
    if (file.size > 200 * 1024) return setMsg($("#lm"), "Het logo is te groot (hooguit 200 KB)");
    const rd = new FileReader();
    rd.onload = async () => {
      try { const r = await api("/v1/admin/brand/logo", { method: "PUT", body: { dataUrl: rd.result } }); applyBrand(r.brand); toast("Logo opgeslagen"); rerender(); }
      catch (err) { setMsg($("#lm"), err.message); }
    };
    rd.readAsDataURL(file);
  };
  const del = $("#dellogo");
  if (del) del.onclick = () => busy(del, async () => { await api("/v1/admin/brand/logo", { method: "DELETE" }); location.reload(); });
}

// ───────── Voorwaarden en privacy ─────────
// De Dienst host ze zelf (/voorwaarden, /privacy, /verwerkersovereenkomst); zie src/broker/juridisch.ts.

const DOCS = [["voorwaarden", "Voorwaarden"], ["privacy", "Privacyverklaring"], ["verwerkersovereenkomst", "Verwerkersovereenkomst"]];
/** Tekst die nog niet is opgeslagen, per document (zolang deze pagina open is). */
const docDrafts = {};

async function voorwaarden(tab) {
  const kind = DOCS.some(([k]) => k === tab) ? tab : "voorwaarden";
  const r = await api("/v1/admin/juridisch");
  const d = r.documents.find((x) => x.kind === kind);
  const own = kind === "voorwaarden" ? r.own.termsUrl : kind === "privacy" ? r.own.privacyUrl : false;
  const ownUrl = kind === "voorwaarden" ? r.termsUrl : r.privacyUrl;
  const path = new URL(d.url).pathname;
  const draft = docDrafts[kind] !== undefined && docDrafts[kind] !== d.body ? docDrafts[kind] : null;
  root.innerHTML = `<h1>Voorwaarden en privacy</h1>
    <p class="lead">Je algemene voorwaarden, privacyverklaring en verwerkersovereenkomst. Je Dienst zet ze op een eigen pagina; de app en het bestellen linken er vanzelf naartoe.</p>
    <div class="note warn"><b>Dit is een voorbeeld, geen juridisch advies. Laat het nakijken.</b><br class="alleen-pc"><small class="alleen-pc">Het voorbeeld komt uit de gegevens van je Dienst: je bedrijf, je bundels en prijzen, en de partijen waar alles echt staat. Lees het na en pas aan wat niet bij jou past.</small></div>
    <nav class="tabs" aria-label="Document">${DOCS.map(([k, l]) => `<a href="#/voorwaarden/${k}"${k === kind ? ' aria-current="page"' : ""}>${esc(l)}${r.documents.find((x) => x.kind === k)?.published ? "" : " · nog niet"}</a>`).join("")}</nav>
    <div class="fields"><div class="panel">
      <div>${d.published ? `<span class="chip ok">Gepubliceerd</span> Versie ${d.version}, laatst gewijzigd op ${day(d.updatedAt)}${d.updatedBy ? ` door ${esc(d.updatedBy)}` : ""}.` : `<span class="chip">Nog niet gepubliceerd</span> Maak een voorbeeld, lees het na en publiceer het.`}</div>
      <div class="hint">${kind === "verwerkersovereenkomst" ? "Je voorwaarden en je privacyverklaring verwijzen naar deze pagina. Hij geldt voor wat er in de clouds van je klanten staat."
        : own ? `In de app staat je eigen link uit <a href="#/huisstijl">Huisstijl</a>: ${esc(ownUrl)}. Die gaat voor; maak hem daar leeg om deze pagina te gebruiken.`
        : d.published ? "Deze pagina staat in de app en bij het bestellen." : "Zodra je publiceert, staat deze pagina in de app en bij het bestellen."}</div>
      ${d.published ? `<div><a class="btn small" href="${esc(path)}" target="_blank" rel="noopener">Bekijken ${icoon("extern", "klein")}</a></div>` : ""}
    </div>
    <form class="panel fields" id="jf">
      <div class="row"><button type="button" class="btn" id="gen">Maak een voorbeeld</button><button type="button" class="btn" id="prev">Bekijken zoals klanten het zien</button></div>
      <label>Tekst<textarea name="body" class="doc" spellcheck="true" placeholder="Kies Maak een voorbeeld, of plak je eigen tekst.">${esc(draft ?? d.body)}</textarea>
        <small>Opmaak: <code># Kop</code>, <code>## Tussenkop</code>, <code>- opsomming</code>, <code>**vet**</code> en <code>[tekst](https://…)</code>. Een lege regel begint een nieuwe alinea. Plekken met [vul in: …] vul je zelf aan.</small></label>
      ${d.published ? `<label class="check"><input type="checkbox" name="announce"> Klanten een bericht sturen dat dit is gewijzigd</label>
      <label id="sumWrap" hidden>Wat er verandert <small>(één zin; komt in het bericht in de app, 30 dagen zichtbaar)</small><input name="summary" maxlength="300"></label>` : ""}
      <div class="row"><button class="btn primary">${d.published ? "Opslaan en publiceren" : "Publiceren"}</button></div><p class="msg${draft ? " ok" : ""}" id="jm">${draft ? "Je tekst die nog niet is opgeslagen, staat er nog." : ""}</p>
    </form></div>
    ${d.history.length > 1 ? `<h2>Eerdere versies</h2><ul class="list">${d.history.slice(1).map((h) => `<li><a href="${esc(path)}?versie=${h.version}" target="_blank" rel="noopener"><span class="title">Versie ${h.version}</span><span class="sub">${day(h.at)}</span></a></li>`).join("")}</ul>` : ""}`;
  const f = $("#jf");
  const ta = f.elements.body;
  const ann = f.elements.announce;
  ta.oninput = () => { docDrafts[kind] = ta.value; };
  if (ann) ann.onchange = () => { $("#sumWrap").hidden = !ann.checked; };
  $("#gen").onclick = () => busy($("#gen"), async () => {
    const changed = ta.value.trim() && ta.value.trim() !== d.body.trim();
    if (changed && !(await confirmDlg("Tekst vervangen?", "De tekst in het veld wordt vervangen door een nieuw voorbeeld. Wat je nog niet hebt opgeslagen, gaat verloren.", "Vervangen"))) return;
    const x = await api(`/v1/admin/juridisch/${kind}/voorbeeld`);
    ta.value = x.body;
    docDrafts[kind] = x.body;
    setMsg($("#jm"), `Voorbeeld gemaakt uit de gegevens van je Dienst${d.published ? "; de gepubliceerde tekst blijft staan tot je opslaat" : ""}. Lees het na en vul aan wat ontbreekt.`, true);
  });
  $("#prev").onclick = () => busy($("#prev"), async () => {
    if (ta.value.trim().length < 20) throw new Error("Er is nog geen tekst om te bekijken");
    const res = await api(`/v1/admin/juridisch/${kind}/weergave`, { body: { body: ta.value }, raw: true });
    $("#viewerFrame").title = "Voorbeeld";
    $("#viewerFrame").srcdoc = await res.text();
    $("#viewer").showModal();
  });
  f.onsubmit = async (e) => {
    e.preventDefault();
    if (/\[vul in/i.test(ta.value) && !(await confirmDlg("Nog niet alles ingevuld", "Er staan nog plekken met [vul in: …] in de tekst. Toch publiceren?", "Toch publiceren"))) return;
    await busy(e.submitter, async () => {
      try {
        const x = await api(`/v1/admin/juridisch/${kind}`, { method: "PUT", body: { body: ta.value, announce: !!ann?.checked, summary: f.elements.summary?.value ?? "" } });
        delete docDrafts[kind];
        toast(!x.changed ? "Niets gewijzigd" : x.announcement ? `Gepubliceerd als versie ${x.document.version}; je klanten krijgen een bericht` : `Gepubliceerd als versie ${x.document.version}`);
        rerender();
      } catch (err) { setMsg($("#jm"), err.message); }
    });
  };
}

// ───────── Medewerkers ─────────

async function medewerkers() {
  const r = await api("/v1/admin/staff");
  root.innerHTML = `<h1>Medewerkers</h1><p class="lead">Wie mag wat. Iedereen logt in met een code per mail én een vingerafdruk of authenticator-app.</p>
    <ul class="list">${r.staff.map((s) => `<li><div class="item"><span class="title">${esc(s.name || s.email)}${s.id === me.staff.id ? " (jij)" : ""}</span>
      <span class="sub">${esc(s.email)} · ${s.totp || s.devices.length ? [s.totp ? "authenticator-app" : "", s.devices.length ? `${s.devices.length === 1 ? "1 toestel" : `${s.devices.length} toestellen`}` : ""].filter(Boolean).join(" + ") : "nog niet ingelogd"}${s.lastLoginAt ? ` · laatst ${dt(s.lastLoginAt)}` : ""}</span>
      <span class="end"><select data-role="${esc(s.id)}" aria-label="Rol van ${esc(s.email)}">${r.roles.map((x) => `<option value="${x.id}"${x.id === s.role ? " selected" : ""}>${esc(x.label)}</option>`).join("")}</select>
      <span class="row" style="gap:6px"><button class="btn small" data-reset="${esc(s.id)}" data-email="${esc(s.email)}">Tweede stap wissen</button><button class="btn small danger" data-remove="${esc(s.id)}" data-email="${esc(s.email)}">Verwijderen</button></span></span></div></li>`).join("")}</ul>
    <h2>Iemand uitnodigen</h2><form class="panel fields" id="f">
      <div class="row"><label>E-mailadres<input name="email" type="email" required></label><label>Naam <small>(mag leeg)</small><input name="name" maxlength="80"></label></div>
      <fieldset style="border:0;padding:0;margin:0" class="fields"><legend class="hint">Rol</legend>${r.roles.map((x, i) => `<label class="check"><input type="radio" name="role" value="${x.id}"${i === 2 ? " checked" : ""}> <span><b>${esc(x.label)}</b> — <span class="muted">${esc(ROLE_TEXT[x.id])}</span></span></label>`).join("")}</fieldset>
      <div class="row"><button class="btn primary">Uitnodigen</button></div><p class="msg" id="m"></p></form>`;
  $("#f").onsubmit = async (e) => {
    e.preventDefault();
    await busy(e.submitter, async () => {
      try { await api("/v1/admin/staff", { body: formObj(e.target) }); toast("Uitgenodigd; er is een mail verstuurd"); rerender(); } catch (err) { setMsg($("#m"), err.message); }
    });
  };
  $$("[data-role]").forEach((sel) => sel.onchange = async () => {
    try { await api(`/v1/admin/staff/${sel.dataset.role}`, { method: "PATCH", body: { role: sel.value } }); toast("Rol gewijzigd"); if (sel.dataset.role === me.staff.id) return start(); }
    catch (err) { toast(err.message, true); }
    rerender();
  });
  $$("[data-remove]").forEach((b) => b.onclick = async () => {
    if (!(await confirmDlg("Medewerker verwijderen?", `${b.dataset.email} kan dan meteen niet meer in het beheer.`, "Verwijderen", true))) return;
    await busy(b, async () => { await api(`/v1/admin/staff/${b.dataset.remove}`, { method: "DELETE" }); rerender(); });
  });
  $$("[data-reset]").forEach((b) => b.onclick = async () => {
    if (!(await confirmDlg("Tweede stap wissen?", `Telefoon kwijt? ${b.dataset.email} wordt uitgelogd en stelt bij de volgende keer inloggen opnieuw een vingerafdruk of authenticator-app in.`, "Wissen", true))) return;
    await busy(b, async () => { await api(`/v1/admin/staff/${b.dataset.reset}/reset`, { body: {} }); toast("Gewist"); rerender(); });
  });
}

// ───────── Logboek ─────────

async function logboek() {
  let before = null;
  root.innerHTML = `<h1>Logboek</h1><p class="lead">Alles wat medewerkers in het beheer doen: wie, wat en wanneer.</p><ul class="events" id="log"></ul><p><button class="btn" id="more">Meer laden</button></p>`;
  const more = async () => {
    const r = await api(`/v1/admin/audit?limit=100${before ? `&before=${before}` : ""}`);
    $("#log").insertAdjacentHTML("beforeend", r.entries.map((e) => `<li><time>${dt(e.at)}</time><b>${esc(e.staff ?? "systeem")}</b> — ${esc(AUDIT[e.action] ?? e.action)}${e.target ? ` <span class="mono">${esc(e.target)}</span>` : ""}${e.detail ? ` <code>${esc(typeof e.detail === "string" ? e.detail : JSON.stringify(e.detail)).slice(0, 300)}</code>` : ""}</li>`).join(""));
    if (r.entries.length) before = r.entries[r.entries.length - 1].id;
    $("#more").hidden = r.entries.length < 100;
    if (!$("#log").children.length) $("#log").innerHTML = `<li class="muted">Nog niets.</li>`;
  };
  $("#more").onclick = () => busy($("#more"), async () => {
    // Op de telefoon staat het logboek per bladzijde: na het bijladen de bladzijden opnieuw indelen.
    $(".blader")?.remove();
    await more();
    bladeren($("#log"));
  });
  await more();
}

// ───────── Taal ─────────

/** De keuze voor deze browser (cookie); zonder keuze geldt de taal van het toestel. */
function taalKeuze() {
  const nu = /(?:^|;\s*)taal=([a-z]{2})/.exec(document.cookie)?.[1] ?? "auto";
  return `<label>Taal<select id="taal">${[["auto", "Taal van dit toestel"], ...TALEN].map(([t, naam]) => `<option value="${t}" ${t === nu ? "selected" : ""}>${naam}</option>`).join("")}</select></label>`;
}
function koppelTaal() {
  $("#taal").onchange = async (e) => {
    const r = await fetch(`/taal/kies/${e.target.value}`, { cache: "no-store" }).catch(() => null);
    if (r?.ok) location.reload(); else toast("Dat lukte niet. Probeer het zo opnieuw.");
  };
}

// ───────── Mijn account ─────────

async function account() {
  const { staff: s } = await api("/v1/admin/me");
  me.staff = s;
  root.innerHTML = `<h1>Mijn account</h1><p class="lead">${esc(s.email)} · ${esc(ROLE_LABELS[s.role])}</p>
    <form class="panel row" id="nf"><label>Naam <small>(klanten zien je voornaam bij antwoorden)</small><input name="name" value="${esc(s.name ?? "")}" maxlength="80"></label><button class="btn">Opslaan</button></form>
    <div class="panel fields">${taalKeuze()}</div>
    <h2>Tweede stap</h2>
    <ul class="list">
      <li><div class="item"><span class="title">Authenticator-app</span><span class="sub">${s.totp ? "Ingesteld" : "Niet ingesteld"}</span>
        <span class="end">${s.totp ? `<button class="btn small danger" id="totpOff">Uitzetten</button>` : `<button class="btn small" id="totpOn">Instellen</button>`}</span></div></li>
      ${s.devices.map((d) => `<li><div class="item"><span class="title">${esc(d.label ?? "Toestel")}</span><span class="sub">Gekoppeld ${dt(d.createdAt)}${d.lastUsedAt ? ` · laatst ${dt(d.lastUsedAt)}` : ""}</span>
        <span class="end"><button class="btn small danger" data-dev="${esc(d.id)}">Ontkoppelen</button></span></div></li>`).join("")}
    </ul>
    ${hasBridge() ? `<p><button class="btn" id="addDev">Deze telefoon koppelen (vingerafdruk)</button></p>` : `<p class="hint">Een telefoon koppel je door dit beheer te openen in de Eigen Cloud-app.</p>`}
    <div id="totpBox"></div>`;
  koppelTaal();
  $("#nf").onsubmit = async (e) => {
    e.preventDefault();
    await busy(e.submitter, async () => { const r = await api("/v1/admin/me/name", { body: formObj(e.target) }); me.staff = r.staff; $("#meLink").textContent = r.staff.name || r.staff.email; toast("Opgeslagen"); });
  };
  const on = $("#totpOn"), off = $("#totpOff"), add = $("#addDev");
  if (on) on.onclick = () => busy(on, async () => {
    const t = await api("/v1/admin/me/totp", { body: {} });
    $("#totpBox").innerHTML = `<div class="panel fields"><div class="qr"><img alt="QR-code voor je authenticator-app" src="data:image/svg+xml;utf8,${encodeURIComponent(t.qrSvg)}"></div>
      <div class="secret">${esc(t.secret.replace(/(.{4})/g, "$1 ").trim())}</div>
      <form class="row" id="tf"><label>Code uit de app<input name="code" class="code-input" inputmode="numeric" maxlength="6" required></label><button class="btn primary">Bevestigen</button></form><p class="msg" id="tm"></p></div>`;
    $("#tf").onsubmit = async (e) => {
      e.preventDefault();
      await busy(e.submitter, async () => { try { await api("/v1/admin/me/totp/confirm", { body: formObj(e.target) }); toast("Authenticator-app ingesteld"); rerender(); } catch (err) { setMsg($("#tm"), err.message); } });
    };
  });
  if (off) off.onclick = async () => {
    if (!(await confirmDlg("Authenticator-app uitzetten?", "Je logt daarna alleen nog in met je gekoppelde telefoon.", "Uitzetten", true))) return;
    await busy(off, async () => { await api("/v1/admin/me/totp", { method: "DELETE" }); rerender(); });
  };
  if (add) add.onclick = () => busy(add, async () => {
    const publicKey = await deviceKey();
    const { challenge } = await api("/v1/admin/me/device/challenge", { body: {} });
    const signature = await deviceSign(challenge);
    await api("/v1/admin/me/device", { body: { publicKey, signature, label: deviceLabel() } });
    toast("Telefoon gekoppeld");
    rerender();
  });
  $$("[data-dev]").forEach((b) => b.onclick = async () => {
    if (!(await confirmDlg("Toestel ontkoppelen?", "Met dit toestel kun je dan niet meer inloggen.", "Ontkoppelen", true))) return;
    await busy(b, async () => { await api(`/v1/admin/me/device/${b.dataset.dev}`, { method: "DELETE" }); rerender(); });
  });
}

// ───────── Start ─────────

fetch("/v1/brand").then((r) => r.json()).then(applyBrand).catch(() => {});
// Geopend vanuit de app of console van de eigenaar met een eenmalig inlogbewijs (#/overzicht?ticket=…): meteen
// inloggen, zonder mailcode. Het bewijs gaat daarna uit het adres.
(async () => {
  const m = /[?&]ticket=([0-9a-f]{64})/i.exec(location.hash);
  if (m) {
    history.replaceState(null, "", location.hash.replace(/[?&]ticket=[0-9a-f]{64}/i, "") || "#/overzicht");
    try { return await loggedIn(await api("/v1/admin/auth/ticket", { body: { ticket: m[1] }, login: true })); }
    catch (e) { if (!token) { renderLogin(); toast(e.message, true); return; } }
  }
  start();
})();


// ───────── Op de openbare lijst van aanbieders ─────────

async function lijst() {
  const r = await api("/v1/admin/lijst");
  const entry = { ...r.entry };
  const show = () => JSON.stringify(entry, null, 2);
  const full = () => {
    if (!r.nieuweLijst) return null;
    const list = JSON.parse(r.nieuweLijst);
    const i = list.findIndex((a) => String(a.url ?? "").replace(/\/+$/, "").toLowerCase() === String(entry.url).toLowerCase());
    if (i >= 0) list[i] = entry; else list.push(entry);
    return `${JSON.stringify(list, null, 2)}\n`;
  };
  root.innerHTML = `<h1>Op de lijst van aanbieders</h1>
    <p class="lead">In de app kiezen nieuwe klanten een aanbieder uit een openbare lijst. Je zet jezelf erop met een voorstel dat de beheerders van het project goedkeuren.</p>
    <div class="note"><b>Sneller in de app:</b> in de Eigen Cloud-app of de beheerconsole doe je dit in één tik bij <b>Je dienst → Op de lijst</b>. Hieronder kan het ook met de hand.</div>
    ${!r.voorwaarden?.termsUrl || !r.voorwaarden?.privacyUrl ? `<p class="note warn">Zet eerst je <a href="#/voorwaarden">voorwaarden en privacyverklaring</a> klaar: de beheerders van de lijst kijken daarnaar.</p>` : ""}
    ${r.opLijst ? (r.actueel ? `<p class="note">${icoon("vink", "klein")} Je staat op de lijst, en je regel klopt.</p>` : `<p class="note warn">Je staat op de lijst, maar je regel is niet meer actueel${r.sleutelKlopt ? "" : " (de sleutel klopt niet: gratis adressen werken dan niet)"}. Werk hem bij zoals hieronder.</p>`) : ""}
    <h2 class="alleen-tel">Je regel</h2>
    <form class="panel fields" id="lf"><div class="row"><label>Land<input name="land" value="${esc(entry.land ?? "NL")}" maxlength="2" style="max-width:5em"></label>
      <label>Omschrijving <small>(één zin, gewone taal)</small><input name="omschrijving" value="${esc(entry.omschrijving ?? "")}" maxlength="140"></label></div>
      <p class="hint">Naam en contact komen uit je huisstijl.${entry.adressen ? ` Op deze server draait de gratis-adressendienst (${esc(entry.adressen)}); andere Diensten vinden hem via "adressen" op de standaardregel.` : ""}${entry.standaard ? " Deze regel is de standaard van de app (alleen de beheerders van het project zetten dat)." : ""}</p></form>
    <h2 class="alleen-tel">Met de hand op de lijst</h2>
    <ol class="steps">
      <li>Kopieer ${r.nieuweLijst ? "de hele nieuwe lijst (met jouw regel erin)" : "je regel"}.</li>
      <li>Open het bestand op GitHub (je hebt een gratis GitHub-account nodig), kies het potlood, ${r.nieuweLijst ? "selecteer alles en plak de nieuwe lijst eroverheen" : "zet de regel tussen de blokhaken (met een komma ertussen als er al aanbieders staan)"}.</li>
      <li>Kies <i>Propose changes</i>. Daarmee maak je een voorstel; je hoeft niets te installeren.</li>
    </ol>
    <h2 class="alleen-tel">Regel kopiëren</h2>
    <pre class="code" id="entry">${esc(show())}</pre>
    <p>${r.nieuweLijst ? `<button class="btn primary" id="copyAll">Hele lijst kopiëren</button> ` : ""}<button class="btn" id="copy">Regel kopiëren</button> <a class="btn" href="${esc(r.editUrl)}" target="_blank" rel="noopener">aanbieders.json openen op GitHub</a></p>
    <p class="muted"><small>De sleutel hoort bij deze dienst; daarmee herkent de gedeelde adressendienst je, zodat je klanten een gratis adres kunnen nemen en meenemen als ze overstappen. Deel nooit het bestand aanbieder.key zelf.${r.adresUrl ? ` Gratis adressen komen nu van ${esc(r.adresUrl)}.` : ""}</small></p>`;
  $("#lf").oninput = () => {
    const v = formObj($("#lf"));
    entry.land = v.land.trim().toUpperCase();
    entry.omschrijving = v.omschrijving.trim();
    $("#entry").textContent = show();
  };
  const copy = async (text) => {
    try { await navigator.clipboard.writeText(text); toast("Gekopieerd"); }
    catch { const sel = getSelection(); const range = document.createRange(); range.selectNodeContents($("#entry")); sel.removeAllRanges(); sel.addRange(range); toast("Geselecteerd: kopieer met je toetsenbord"); }
  };
  $("#copy").onclick = () => copy(show());
  const ca = $("#copyAll");
  if (ca) ca.onclick = () => copy(full());
}

// ───────── Adressendienst op deze server ─────────

const NAAM_STATUS = { actief: "In gebruik", bezig: "Wordt aangemaakt", vrijgegeven: "Vrijgegeven" };
async function adressen() {
  const r = await api("/v1/admin/adressendienst");
  const st = r.status;
  const ab = r.aanbieders;
  root.innerHTML = `<h1>Gratis-adressendienst</h1>
    <p class="lead">Deze server geeft gratis adressen (naam.${esc(st.zone)}) uit aan alle aanbieders op de lijst. Klanten houden zo hun adres als ze overstappen. Hij draait op ${esc(r.publicUrl)}.</p>
    <div class="cards"><div class="card ${st.zoneOk === false ? "bad" : ""}"><span class="muted">Gedeelde zone</span><span class="big">${esc(st.zone)}</span><small class="muted">${st.zoneOk === true ? "staat bij deSEC" : st.zoneOk === false ? "niet gevonden bij deSEC" : "deSEC niet bereikbaar"}</small></div>
      <div class="card"><span class="muted">In gebruik</span><span class="big">${st.namen.actief}</span></div>
      <div class="card"><span class="muted">Vrijgegeven</span><span class="big">${st.namen.vrijgegeven}</span></div></div>
    <h2>Aanbieders</h2>${ab.error ? errorBox(ab.error) : `<ul class="list">${ab.aanbieders.map((a) => `<li><div class="item"><span class="title">${esc(a.naam)}</span><span class="sub">${esc(a.url)}</span><span class="end"><span class="chip ${a.sleutel ? "" : "warn"}">${a.sleutel ? "sleutel klopt" : "geen geldige sleutel"}</span> <small class="muted">${a.namen === 1 ? "1 adres" : `${a.namen} adressen`}</small></span></div></li>`).join("") || `<li class="empty">Nog niemand op de lijst.</li>`}</ul>`}
    <h2>Adressen</h2><ul class="list">${r.namen.map((n) => `<li><div class="item"><span class="title">${esc(n.naam)}</span><span class="sub">${esc(NAAM_STATUS[n.status] ?? n.status)}${n.status === "vrijgegeven" ? ` · weer vrij vanaf ${dateStr(new Date(n.vrijVanaf).toISOString().slice(0, 10))}` : ` · ${esc(n.dienst ?? "")}${n.ref ? ` (${esc(n.ref)})` : ""} · sinds ${dt(n.createdAt)}`}</span>
      <span class="end"><button class="btn small" data-log="${esc(n.naam)}">Logboek</button>${n.status !== "vrijgegeven" ? ` <button class="btn small danger" data-free="${esc(n.naam)}">Vrijgeven…</button>` : ""}</span></div></li>`).join("") || `<li class="empty">Nog geen adressen uitgegeven.</li>`}</ul>
    <h2>Logboek</h2><div id="alog"><button class="btn" data-log="">Laatste gebeurtenissen</button></div>`;
  $$("[data-log]").forEach((b) => b.onclick = () => busy(b, async () => {
    const l = await api(`/v1/admin/adressendienst/logboek${b.dataset.log ? `?naam=${encodeURIComponent(b.dataset.log)}` : ""}`);
    $("#alog").closest("details")?.setAttribute("open", "");
    $("#alog").innerHTML = `<ul class="events">${l.logboek.map((e) => `<li><time>${dt(e.at)}</time>${esc(e.actie)} ${esc(e.naam ?? "")} <small class="muted">${esc(e.dienst ?? "")}</small>${e.detail ? ` <code>${esc(e.detail.slice(0, 200))}</code>` : ""}</li>`).join("") || `<li class="muted">Nog niets.</li>`}</ul>`;
    $("#alog").scrollIntoView({ behavior: "smooth" });
  }));
  $$("[data-free]").forEach((b) => b.onclick = async () => {
    const naam = b.dataset.free;
    if (!(await confirmDlg(`${naam} vrijgeven?`, "Het token van de aanbieder wordt ingetrokken, de verwijzing en de zone (met alle records van de klant) gaan weg. De naam is daarna 30 dagen niet opnieuw uit te geven. Doe dit alleen als de aanbieder het zelf niet meer kan.", "Vrijgeven", true))) return;
    await busy(b, async () => { const x = await api(`/v1/admin/adressendienst/namen/${encodeURIComponent(naam)}/vrijgeven`, { body: { sure: true } }); toast(`${x.naam} vrijgegeven`); rerender(); });
  });
}
