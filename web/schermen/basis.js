/** Kleine hulpjes voor alle schermen van de app: vragen aan de cloud, tijden, bedragen en de brug naar de telefoon. */
import { isAfgesloten } from "/shared/afgesloten.js";
import { misluktVerzoek } from "/shared/probleem.js";
import { bytes, datumTijd, tijd } from "/shared/weergave.js";
import { booted, showLogin } from "./inloggen.js";
import { features } from "./onderdelen.js";

export const $ = (s, el = document) => el.querySelector(s);
export const $$ = (s, el = document) => [...el.querySelectorAll(s)];
export const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

const pendingRequests = new Map();
export async function api(path, opts = {}) {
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
  const res = await fetch(features.omgevingen.pad(features.postvakken.pad(path), method), { ...opts, headers, body }).catch((e) => { if (e.name !== "AbortError") misluktVerzoek(method, path, e); throw e; });
  if (res.status === 401 && !path.startsWith("/api/login")) { pendingRequests.clear(); if (!(await isAfgesloten(res))) showLogin(); throw Object.assign(new Error("Niet ingelogd"), { status: 401 }); }
  if (res.headers.has("X-Eigen-Bewaard")) features.verversen.bewaard();
  const data = res.headers.get("content-type")?.includes("json") ? await res.json() : await res.text();
  if (fingerprint && (res.ok || res.status < 500 && !data?.uncertain)) pendingRequests.delete(fingerprint);
  if (data?.tweedeStap && res.status === 403 && booted) location.reload(); // het uitstel is voorbij terwijl de app openstond
  if (!res.ok) { const e = Object.assign(new Error(data?.error || res.statusText || `Je cloud gaf geen goed antwoord (${res.status}).`), { status: res.status, ...data }); if (!e.nakijken) misluktVerzoek(method, path, e); throw e; }
  return data;
}

export const fmtDate = (ms) => {
  const d = new Date(ms), now = new Date();
  if (d.toDateString() === now.toDateString()) return tijd(ms);
  if (d.getFullYear() === now.getFullYear()) return d.toLocaleDateString("nl-NL", { day: "numeric", month: "short" });
  return d.toLocaleDateString("nl-NL", { day: "numeric", month: "short", year: "numeric" });
};
// Tijden en opslag volgens Weergave en regio (web/shared/weergave.js): 24- of 12-uursklok, GB of GiB.
export const fmtFull = (ms) => datumTijd(ms);
export const fmtTime = (ms) => tijd(ms);
export const ago = (ms) => { if (!ms) return "nooit"; const s = Math.round((Date.now() - ms) / 1000); return s < 5 ? "nu" : s < 90 ? `${s} s geleden` : s < 5400 ? `${Math.round(s / 60)} min geleden` : `${Math.round(s / 3600)} u geleden`; };
export const eur = (n) => n == null ? "" : "€ " + Number(n).toFixed(2).replace(".", ",");

export function msg(el, text, ok) { el.textContent = text; el.className = "form-msg " + (ok ? "ok" : "err"); }

export const fmtBytes = (n) => bytes(n);
export const fmtSize = (b) => bytes(Math.max(b, 1000));
export const toInput = (ms) => new Date(ms - new Date(ms).getTimezoneOffset() * 60000).toISOString().slice(0, 19);

export const phone = window.EigenPhone ?? null;
