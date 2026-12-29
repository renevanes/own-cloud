/** Kleine hulpjes voor alle pagina's: opmaak, vensters, en wie er is ingelogd. */

export const $ = (s, el = document) => el.querySelector(s);
export const $$ = (s, el = document) => [...el.querySelectorAll(s)];
export const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
export const root = $("#root");

export const euro = (v) => {
  if (v === null || v === undefined || v === "") return "—";
  const n = typeof v === "object" ? Number(v.value) : Number(v);
  return `${n < 0 ? "-" : ""}€ ${Math.abs(n).toLocaleString("nl-NL", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
};
export const dt = (ms) => (ms ? new Date(ms).toLocaleString("nl-NL", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" }) : "—");
export const day = (ms) => (ms ? new Date(ms).toLocaleDateString("nl-NL", { day: "numeric", month: "long", year: "numeric" }) : "—");
export const dateStr = (s) => (s ? new Date(`${s}T12:00:00`).toLocaleDateString("nl-NL", { day: "numeric", month: "long", year: "numeric" }) : "—");
const MONTHS = ["januari", "februari", "maart", "april", "mei", "juni", "juli", "augustus", "september", "oktober", "november", "december"];
export const monthName = (m) => { const [y, mm] = m.split("-").map(Number); return `${MONTHS[mm - 1]} ${y}`; };
export const bytes = (n) => {
  if (n === null || n === undefined) return "—";
  const u = ["B", "kB", "MB", "GB", "TB"];
  let i = 0, x = n;
  while (x >= 1000 && i < u.length - 1) { x /= 1000; i++; }
  return `${x.toLocaleString("nl-NL", { minimumFractionDigits: i ? 1 : 0, maximumFractionDigits: i ? 1 : 0 })} ${u[i]}`;
};
const STATUS_CLASS = { ready: "ok", awaiting_payment: "", paid: "", provisioning: "", failed: "bad", payment_problem: "warn", cancelled: "", suspended: "warn" };
export const statusChip = (status, label) => `<span class="chip ${STATUS_CLASS[status] ?? ""}">${esc(label ?? status)}</span>`;
export const healthDot = (h) => (!h ? `<span class="dot" title="Nog geen melding"></span>` : h.flagged ? `<span class="dot bad" title="Probleem"></span>` : h.healthy ? `<span class="dot ok" title="Gezond"></span>` : `<span class="dot warn" title="Niet gezond"></span>`);
export const ROLE_LABELS = { eigenaar: "Eigenaar", beheer: "Beheer", support: "Support", financien: "Financiën", wederverkoper: "Wederverkoper" };
export const ROLE_TEXT = {
  eigenaar: "Alles, ook medewerkers, huisstijl en het logboek.",
  beheer: "Klanten en clouds, aanbod, uitnodigingen, berichten en hulpvragen.",
  support: "Klanten en clouds inzien en hulpvragen beantwoorden.",
  financien: "Betalingen, facturen, achterstanden, terugbetalen en omzet.",
};
export const SEVERITY = { info: "Info", onderhoud: "Onderhoud", storing: "Storing" };
export const KIND = { first: "Eerste betaling", recurring: "Maandelijks", settle: "Achterstand", klus: "Klus", mandate: "Betaalmethode", other: "Overig" };
export const PAY_STATUS = { paid: "Betaald", open: "Open", pending: "Bezig", failed: "Mislukt", canceled: "Geannuleerd", expired: "Verlopen", charged_back: "Teruggeboekt", authorized: "Goedgekeurd" };
export const AUDIT = {
  login: "Ingelogd", logout: "Uitgelogd", "second-factor-add": "Tweede stap ingesteld", "second-factor-remove": "Tweede stap verwijderd",
  "staff-add": "Medewerker toegevoegd", "staff-role": "Rol gewijzigd", "staff-remove": "Medewerker verwijderd", "staff-reset-second-factor": "Tweede stap gewist",
  "order-suspend": "Opgeschort", "order-resume": "Hervat", "order-cancel": "Opgezegd", "order-retry": "Opnieuw geprobeerd", "order-cleanup": "Opgeruimd",
  refund: "Terugbetaald", "bundle-add": "Bundel toegevoegd", "bundle-change": "Bundel gewijzigd", "bundle-delete": "Bundel verwijderd",
  "brand-change": "Huisstijl gewijzigd", "brand-logo": "Logo gewijzigd", "brand-logo-delete": "Logo verwijderd",
  "invite-create": "Uitnodiging gemaakt", "invite-revoke": "Uitnodiging ingetrokken",
  "ticket-reply": "Hulpvraag beantwoord", "ticket-close": "Hulpvraag gesloten", "ticket-reopen": "Hulpvraag heropend",
  "announcement-create": "Bericht geplaatst", "announcement-end": "Bericht beëindigd",
  "order-adres": "Gratis adres teruggegeven", "order-afboeken": "Achterstand afgeboekt", "prijs-domein": "Domeinnaam apart rekenen gewijzigd", bewaker: "Bewaker gedraaid", "costs-change": "Kosten gewijzigd", "ovh-kopen": "Servers kopen bij OVHcloud aangepast", "ovh-nakijken": "Server bij OVHcloud nagekeken", "prijs-jaar": "Een jaar vast ingesteld", "prijs-tonen": "Verdeling van de prijs getoond of verborgen", "prijs-herzien": "Prijsherziening aangekondigd", "prijs-ingetrokken": "Prijsherziening ingetrokken",
  "extra-opslag": "Extra opslag ingesteld", ruimte: "Ruimte van klant gewijzigd",
  "klus-instelling": "Klussen ingesteld", "klus-nieuw": "Klus gemaakt van hulpvraag", "klus-voorstel": "Voorstel voor klus gedaan", "klus-uren": "Tijd bij klus geschreven", "klus-uren-weg": "Tijd bij klus verwijderd", "klus-meer": "Meer tijd voor klus gevraagd", "klus-klaar": "Klus afgerond", "klus-afgewezen": "Klus afgewezen",
  "collectief-instelling": "Collectief ingesteld", "wens-nieuw": "Wens toegevoegd", "wens-gewijzigd": "Wens gewijzigd", jaarcijfers: "Jaarcijfers gepubliceerd",
  "adres-vrijgeven": "Gratis adres vrijgegeven (adressendienst)",
  "meekijken": "Link om mee te kijken gemaakt", "regel": "Regel gewijzigd", "bundel-onderdelen": "Onderdelen van bundel gewijzigd", "groep-zet": "Klantgroep gekozen", "groep-nieuw": "Klantgroep gemaakt", "groep-naam": "Klantgroep hernoemd", "groep-weg": "Klantgroep verwijderd",
  "notitie-nieuw": "Notitie bij klant", "notitie-weg": "Notitie verwijderd", "ticket-werk": "Hulpvraag verdeeld", "ticket-notitie": "Notitie bij hulpvraag",
  "antwoord-bewaard": "Vast antwoord bewaard", "antwoord-weg": "Vast antwoord verwijderd", storingspagina: "Storingspagina aan of uit gezet",
  "wederverkoper-nieuw": "Wederverkoper toegevoegd", "wederverkoper-wijzig": "Wederverkoper gewijzigd", "wederverkoper-clouds": "Klanten van wederverkoper gekozen", "wederverkoper-betaald": "Aandeel als betaald vastgelegd", "ticket-doorgezet": "Hulpvraag doorgezet",
  "juridisch-change": "Voorwaarden of privacy gepubliceerd",
  "bestellen-open": "Bestellen geopend voor iedereen", "bestellen-wachtlijst": "Bestellen geopend voor de wachtlijst", "bestellen-dicht": "Bestellen dichtgezet",
  "wachtlijst-instelling": "Wachtlijst ingesteld", "wachtlijst-erbij": "Op de wachtlijst gezet", "wachtlijst-toegelaten": "Toegelaten van de wachtlijst", "wachtlijst-afgewezen": "Afgewezen van de wachtlijst",
  "wachtlijst-terug": "Terug op de wachtlijst", "wachtlijst-weg": "Van de wachtlijst gewist", "wachtlijst-beheer": "Beheer op de wachtlijst gewijzigd", "beheer-aanbod": "Beheer voor klanten aan of uit gezet", "beheer-klant": "Beheer van een cloud gewijzigd", "server-herstart": "Server opnieuw gestart", "wachtlijst-bericht": "Bericht aan iemand van de wachtlijst",
};

const KEY = "eigen-dienst-staff";
export let token = null;
try { token = sessionStorage.getItem(KEY); } catch { /* geen opslag */ }
export let me = null; // { staff, permissions, brand }
export const can = (p) => !!me?.permissions?.includes(p);
export function setToken(t) {
  token = t;
  try { t ? sessionStorage.setItem(KEY, t) : sessionStorage.removeItem(KEY); } catch { /* */ }
}

let toastTimer = null;
export function toast(text, err = false) {
  const el = $("#toast");
  el.textContent = text;
  el.className = `toast show${err ? " err" : ""}`;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { el.className = "toast"; }, err ? 6000 : 3000);
}
export function confirmDlg(title, text, yes = "Ja", danger = false) {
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
export async function busy(btn, fn) {
  const label = btn?.textContent;
  if (btn) { btn.disabled = true; btn.textContent = "Even geduld…"; }
  try { return await fn(); }
  catch (e) { toast(e.message, true); return undefined; }
  finally { if (btn && btn.isConnected) { btn.disabled = false; btn.textContent = label; } }
}
/** Dialoog met velden; geeft de ingevulde waarden terug, of null bij annuleren. */
export function formDlg(title, text, fields, yes) {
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
export const formObj = (f) => Object.fromEntries(new FormData(f).entries());
export const loading = () => { root.innerHTML = `<p class="muted">Laden…</p>`; };
export const errorBox = (e) => `<div class="note bad">${esc(e.message ?? e)}</div>`;
export function setMsg(el, text, ok = false) { if (el) { el.textContent = text; el.className = `msg ${ok ? "ok" : "err"}`; } }
export const dateInput = (ms) => { if (!ms) return ""; const d = new Date(ms); d.setMinutes(d.getMinutes() - d.getTimezoneOffset()); return d.toISOString().slice(0, 16); };
export const zetMe = (v) => (me = v);
