/** Kleine hulpjes voor alle schermen van de console: vragen aan de server, bedragen, tijden en meldingen in een formulier. */
import { icoon } from "/shared/iconen.js";
import { misluktVerzoek } from "/shared/probleem.js";
import { koppelSoev } from "/shared/soevereiniteit.js";
import { renderLock } from "./kluis.js";
import { telefoon } from "./kort.js";
import { state, timer } from "./stand.js";

export const $ = (s, el = document) => el.querySelector(s);
export const $$ = (s, el = document) => [...el.querySelectorAll(s)];
export const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
export const root = $("#root");
koppelSoev(root);
/** Vlag bij een landcode (NL → 🇳🇱), voor elk land dat een aanbieder opgeeft. */
export const FLAGS = new Proxy({}, { get: (_t, cc) => (typeof cc === "string" && /^[A-Z]{2}$/.test(cc) ? String.fromCodePoint(...[...cc].map((c) => 0x1f1e6 + c.charCodeAt(0) - 65)) : undefined) });
export const eurStr = (m) => (m ? "€ " + String(m.value).replace(".", ",") : "");
export const eur = (n) => (n == null ? "prijs onbekend" : "€ " + Number(n).toFixed(2).replace(".", ","));
export const time = (ms) => {
  const d = new Date(ms), now = new Date();
  const hm = d.toLocaleTimeString("nl-NL", { hour: "2-digit", minute: "2-digit" });
  if (d.toDateString() === now.toDateString()) return `vandaag ${hm}`;
  if (d.toDateString() === new Date(Date.now() - 864e5).toDateString()) return `gisteren ${hm}`;
  return `${d.toLocaleDateString("nl-NL", { day: "numeric", month: "short" })} ${hm}`;
};
/** "Scaleway Amsterdam" in plaats van "scaleway nl-ams-1". */
export function placeName(n) {
  const o = state?.offers?.servers.find((x) => x.id === n.provider);
  const r = o?.regions.find((x) => x.id === n.region);
  return `${o?.name.replace(/ Cloud$/, "") ?? n.provider}${r ? " " + r.city : n.region ? " " + n.region : ""}`;
}

// In de Android-app is er geen webserver: de console praat via een brug met de app (ConsoleApi.java).
export const NATIVE = window.EigenNative ?? null;
export const DEVICE = NATIVE ? "deze telefoon" : "deze computer";
const pending = new Map();
let seq = 0;
window.__eigenReply = (id, status, text) => {
  const p = pending.get(id);
  if (!p) return;
  pending.delete(id);
  let json = null;
  try { json = text ? JSON.parse(text) : null; } catch { /* geen JSON */ }
  p({ status, ok: status >= 200 && status < 300, json, statusText: "Mislukt" });
};
function nativeFetch(method, path, body) {
  return new Promise((resolve) => { const id = ++seq; pending.set(id, resolve); NATIVE.call(id, method, path, body ? JSON.stringify(body) : ""); });
}

export async function api(path, opts = {}) {
  let r, j;
  if (NATIVE) {
    r = await nativeFetch(opts.method ?? "GET", path, opts.body);
    j = r.json;
  } else {
    r = await fetch(path, { method: opts.method ?? "GET", headers: opts.body ? { "content-type": "application/json" } : {}, body: opts.body ? JSON.stringify(opts.body) : undefined });
    j = r.headers.get("content-type")?.includes("json") ? await r.json() : null;
  }
  if (r.status === 401 && path !== "/api/unlock" && path !== "/api/unlock/biometric") {
    // Op slot (verlopen of in een andere browser geopend): slotscherm tonen, niet opnieuw proberen.
    if (state) { state.unlocked = false; clearInterval(timer); $("#lockBtn").hidden = true; renderLock(); }
    throw new Error("De kluis is op slot");
  }
  // Hier gaat bijna elke weigering over een aanbieder of een server: de knop om het door te geven staat er dan meteen bij (probleem.js).
  const mis = (message, naast) => misluktVerzoek(opts.method ?? "GET", path, { message, naast, status: r.status, stappen: stappen?.map((x) => `${x.ok ? "Gelukt" : x.ok === false ? "Mislukt" : "Onbekend"}: ${x.label}${x.detail ? `, ${x.detail}` : ""}`) }, true);
  const stappen = [j?.steps, j?.checks].find(Array.isArray);
  if (!r.ok) {
    const e = Object.assign(new Error(j?.error ?? r.statusText), { data: j, status: r.status });
    mis(e.message); throw e;
  }
  // Een test bij een aanbieder geeft gewoon antwoord, met per stap of het lukte. De knop komt dan onder die lijst. Zoeken op de
  // uitleg: de naam van een stap ("Hetzner") staat vaak ook ergens anders op het scherm.
  const eerste = opts.method && stappen?.find((x) => x.ok === false);
  if (eerste) mis(eerste.label, eerste.detail);
  return j;
}

if (NATIVE) {
  document.documentElement.classList.add("phone");
  // Links die op een computer een nieuw tabblad openen, regelt de app zelf.
  document.addEventListener("click", (e) => {
    const a = e.target.closest?.("a[href]");
    if (!a) return;
    const href = a.getAttribute("href");
    if (href === "/api/recovery-sheet") { e.preventDefault(); NATIVE.printRecoverySheet(); }
    else if (a.dataset.cloud !== undefined) { e.preventDefault(); NATIVE.openCloud(a.href); }
    else if (/^https?:/.test(href)) { e.preventDefault(); NATIVE.openUrl(a.href); }
  }, true);
}

export function formMsg(form, text, ok = false) {
  const m = $(".msg", form);
  m.textContent = text;
  m.className = "msg " + (ok ? "ok" : "err");
}

export async function busy(btn, fn) {
  const label = btn.textContent;
  btn.disabled = true;
  btn.textContent = "Bezig…";
  try { return await fn(); } finally { btn.disabled = false; btn.textContent = label; }
}

/** Het lijstje van "Sleutels controleren": ✓ in orde, ✕ niet in orde (met wat je moet doen), ? onbekend. */
export const checkItems = (checks) => checks.map((x) => `<li class="${x.ok === true ? "" : x.ok === false ? "bad" : "unknown"}">${esc(x.label)}${x.detail ? `<small>${esc(x.detail)}</small>` : ""}</li>`).join("");

/**
 * Knop "Sleutels controleren": <button data-check-kind="servers|dns|storage" data-check-id="…" data-check-title="…"
 * data-check-box="#id">. Alleen lezen bij de aanbieder; het resultaat komt in het vak `data-check-box`.
 */
export const checkButton = (kind, id, title, box = "#checkBox") => `<button type="button" class="link" data-check-kind="${esc(kind)}" data-check-id="${esc(id)}" data-check-title="${esc(title)}" data-check-box="${esc(box)}">Sleutels controleren</button>`;
document.addEventListener("click", async (e) => {
  const btn = e.target.closest?.("[data-check-kind]");
  if (!btn) return;
  const box = $(btn.dataset.checkBox);
  if (!box) return;
  try {
    const r = await busy(btn, () => api("/api/check", { method: "POST", body: { kind: btn.dataset.checkKind, id: btn.dataset.checkId } }));
    const bad = r.checks.some((x) => x.ok === false);
    box.innerHTML = `<div class="panel"><b>Sleutels van ${esc(btn.dataset.checkTitle)}</b><ul class="results">${checkItems(r.checks)}</ul>
      <p class="muted" style="margin:0"><small>${bad ? "Pas aan wat met ✕ is gemarkeerd en koppel daarna opnieuw." : "Alleen gekeken, niets veranderd. Met ? kan de aanbieder het niet laten zien; dat blijkt bij het starten."}</small></p></div>`;
  } catch (err) { box.innerHTML = `<p class="msg err">${esc(err.message)}</p>`; }
});

export async function readClipboard() {
  if (NATIVE?.clipboard) return NATIVE.clipboard();
  try { return await navigator.clipboard.readText(); } catch { return ""; }
}

/** Naar het klembord; in de app als gevoelig gemarkeerd (Android toont het dan niet in de melding). */
export async function kopieer(text) {
  try { if (NATIVE?.copySecret) { NATIVE.copySecret(text); return true; } } catch { /* oude app */ }
  try { await navigator.clipboard.writeText(text); return true; } catch { return false; }
}

export const resultItems = (steps) => steps.map((x) => `<li class="${x.ok ? "" : "bad"}">${esc(x.label)}${x.detail ? `<small>${esc(x.detail)}</small>` : ""}</li>`).join("");

/** Invoervelden voor inloggegevens van een aanbieder (uit de registry: label, geheim, uitleg, optioneel). */
export function fieldInputs(fields, { optional = false, placeholder = () => "" } = {}) {
  return fields.map((fl) => `<label>${esc(fl.label)}<input name="${esc(fl.key)}" ${fl.secret ? 'type="password"' : ""} autocomplete="off" spellcheck="false" ${optional || fl.optional ? "" : "required"} placeholder="${esc(placeholder(fl.key) || fl.placeholder || "")}">${fl.help ? `<small>${esc(fl.help)}</small>` : ""}</label>`).join("");
}

/** Afrekenen bij Mollie: in de app zelf (en daarna vanzelf terug), op de computer in een nieuw tabblad. */
export function openCheckout(url) {
  if (NATIVE?.openPay) NATIVE.openPay(url);
  else if (NATIVE) NATIVE.openUrl(url);
  else window.open(url, "_blank", "noopener");
}

export const PAY_STATUS = { paid: "betaald", failed: "niet gelukt", open: "nog open", pending: "bezig", expired: "verlopen", canceled: "afgebroken", charged_back: "teruggeboekt" };
export const day = (d) => new Date(typeof d === "number" ? d : d + "T12:00:00").toLocaleDateString("nl-NL", { day: "numeric", month: "long", year: "numeric" });

export const mbStr = (b) => (b < 1e6 ? `${Math.max(1, Math.round(b / 1e3))} kB` : b < 1e9 ? `${Math.round(b / 1e6)} MB` : `${(b / 1e9).toFixed(1).replace(".", ",")} GB`);

/**
 * Het beheer van je Dienst openen, eventueel meteen op een pagina (…/beheer#/klanten). Je bent meteen ingelogd: de
 * console vraagt de Dienst om een eenmalig inlogbewijs (geen mailcode of authenticator nodig). Lukt dat niet, dan de
 * gewone inlog.
 */
export async function openBeheer(url) {
  const w = NATIVE ? null : window.open("", "_blank");
  let u = url;
  try {
    const page = String(url).split("#/")[1] || "overzicht";
    const r = await api("/api/aanbieder/beheer-link", { method: "POST", body: { page } });
    if (r?.url) u = r.url;
  } catch { /* gewone link */ }
  if (NATIVE?.openDienst) NATIVE.openDienst(u);
  else if (NATIVE) NATIVE.openUrl(u);
  else if (w) { w.opener = null; w.location.href = u; }
  else window.open(u, "_blank", "noopener");
}

/** Een langere uitleg: op de telefoon achter een tik. */
export const uitleg = (t) => (telefoon() ? `<details class="uitleg"><summary>Uitleg</summary><small class="muted">${t}</small></details>` : `<small class="muted">${t}</small>`);
/** Achter een kopje: dit account is al ingevuld. */
export const heb = (v) => (v ? ` <small class="heb">${icoon("vink", "klein")} ingevuld</small>` : "");

export const dateLong = (ms) => new Date(ms).toLocaleDateString("nl-NL", { day: "numeric", month: "long", year: "numeric" });
