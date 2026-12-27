// Eigen Cloud — weergave en regio, per toestel (zoals in Tools): thema, zwart (AMOLED), tekstgrootte, 24- of 12-uursklok,
// eerste dag van de week en hoe opslag wordt getoond. Gebruikt door de cloud (web/app.js) en de beheerconsole.
// Bewaard in localStorage van dit toestel; tokens.css doet de kleuren via data-thema en data-zwart op <html>.

import { TALEN } from "./talen.js";

const KEY = "eigen-weergave";
export const STANDAARD = { thema: "auto", zwart: false, tekst: "normaal", klok: "24", week: "ma", opslag: "gb" };
const ZOOM = { kleiner: 0.9, normaal: 1, groot: 1.12, groter: 1.25, extra: 1.4 };

/** De keuzes van dit toestel (met de standaard voor wat nog niet gekozen is). */
export function weergave() {
  try { return { ...STANDAARD, ...JSON.parse(localStorage.getItem(KEY) || "{}") }; } catch { return { ...STANDAARD }; }
}

/** Keuzes bewaren en meteen toepassen. */
export function bewaar(p) {
  const v = { ...weergave(), ...p };
  try { localStorage.setItem(KEY, JSON.stringify(v)); } catch { /* geen opslag: alleen voor nu */ }
  toepassen(v);
  window.dispatchEvent(new CustomEvent("weergave", { detail: v }));
  return v;
}

/** Thema, zwart en tekstgrootte op <html> zetten. */
export function toepassen(p = weergave()) {
  const r = document.documentElement;
  r.dataset.thema = ["licht", "donker"].includes(p.thema) ? p.thema : "auto";
  r.toggleAttribute("data-zwart", !!p.zwart);
  r.style.setProperty("--zoom", String(ZOOM[p.tekst] ?? 1));
  const donker = p.thema === "donker" || (p.thema !== "licht" && matchMedia("(prefers-color-scheme: dark)").matches);
  document.querySelector("meta[name=theme-color]")?.setAttribute("content", donker ? (p.zwart ? "#000000" : "#0c1110") : "#f3f5f4");
}

// Andere tabbladen, en het thema van de telefoon dat wisselt.
window.addEventListener("storage", (e) => { if (e.key === KEY) toepassen(); });
matchMedia("(prefers-color-scheme: dark)").addEventListener?.("change", () => toepassen());

// ───────── Opmaak volgens de keuzes ─────────

const h12 = () => weergave().klok === "12";
/** 14:05 of 2:05 p.m. */
export const tijd = (ms) => new Date(ms).toLocaleTimeString("nl-NL", { hour: "2-digit", minute: "2-digit", hour12: h12() });
/** Datum en tijd voluit, bijv. "vrijdag 19 december 2026 om 14:05". */
export const datumTijd = (ms) => new Date(ms).toLocaleString("nl-NL", { dateStyle: "full", timeStyle: "short", hour12: h12() });
/** 1 = de week begint op maandag, 0 = op zondag (zoals Date.getDay()). */
export const weekStart = () => (weergave().week === "zo" ? 0 : 1);
/** Korte namen van de dagen, in de volgorde van de week. */
export const dagNamen = () => { const d = [4, 5, 6, 7, 8, 9, 10].map((n) => new Date(2026, 0, n).toLocaleDateString("nl-NL", { weekday: "short" })); const s = weekStart(); return [...d.slice(s), ...d.slice(0, s)]; };
/** Opslag: 1,5 GB (1000-tallen, zoals de meeste aanbieders) of 1,4 GiB (1024-tallen, zoals veel computers). */
export function bytes(n) {
  const bin = weergave().opslag === "gib", k = bin ? 1024 : 1000;
  const u = bin ? ["kiB", "MiB", "GiB", "TiB"] : ["kB", "MB", "GB", "TB"];
  if (!(n > 0)) return "niets";
  let v = n / k, i = 0;
  while (v >= k && i < u.length - 1) { v /= k; i++; }
  return `${v.toLocaleString("nl-NL", { maximumFractionDigits: i >= 2 ? 1 : 0 })} ${u[i]}`;
}

// ───────── Taal ─────────

/** De gekozen taal op dit toestel, of "auto" (de taal van het toestel zelf). */
export const taal = () => /(?:^|;\s*)taal=([a-z]{2})\b/.exec(document.cookie)?.[1] ?? "auto";
/** Kiest een taal voor dit toestel. De teksten komen al vertaald van de server (src/taal); daarom daarna opnieuw laden. */
export async function kiesTaal(t) {
  const r = await fetch(`/taal/kies/${t}`, { cache: "no-store" });
  if (!r.ok) throw new Error("Deze taal is er nog niet.");
  // De schermen voor zonder verbinding haalt de browser na het opnieuw laden zelf op. Niet hier om vragen: opnieuw laden
  // terwijl hij daarmee bezig is, laat de pagina soms hangen.
}

// ───────── Het formulier ─────────

const opties = (name, list, cur) => list.map(([v, l]) => `<option value="${v}" ${String(cur) === v ? "selected" : ""}>${l}</option>`).join("");

/** Het formulier "Weergave en regio" (zelfde in de cloud en de console). */
export function formulier({ metTaal = false } = {}) {
  const p = weergave();
  return `<form class="weergave" data-weergave>
    <h3>Weergave</h3>
    <label>Thema<select name="thema">${opties("thema", [["auto", "Zoals de telefoon of computer"], ["licht", "Licht"], ["donker", "Donker"]], p.thema)}</select></label>
    <label class="check"><input type="checkbox" name="zwart" ${p.zwart ? "checked" : ""}> Zwart bij donker (AMOLED)<small>Een zwarte achtergrond: rustig en zuinig op een AMOLED-scherm.</small></label>
    <label>Tekstgrootte<select name="tekst">${opties("tekst", [["kleiner", "Kleiner"], ["normaal", "Normaal"], ["groot", "Groot"], ["groter", "Groter"], ["extra", "Extra groot"]], p.tekst)}</select></label>
    <h3>${metTaal ? "Taal en regio" : "Regio"}</h3>
    ${metTaal ? `<label>Taal<select name="taal">${opties("taal", [["auto", "Taal van dit apparaat"], ...TALEN], taal())}</select></label>` : ""}
    <label>Tijd<select name="klok">${opties("klok", [["24", "24-uursklok (14:05)"], ["12", "12-uursklok (2:05 p.m.)"]], p.klok)}</select></label>
    <label>Eerste dag van de week<select name="week">${opties("week", [["ma", "Maandag"], ["zo", "Zondag"]], p.week)}</select></label>
    <label>Opslag tonen in<select name="opslag">${opties("opslag", [["gb", "GB (1000-tallen, zoals aanbieders)"], ["gib", "GiB (1024-tallen, zoals veel computers)"]], p.opslag)}</select></label>
    <p class="muted"><small>Geldt voor dit apparaat. <button type="button" class="link" data-standaard>Terug naar de standaard</button></small></p>
  </form>`;
}

/** Het formulier in `el` laten werken: elke wijziging meteen bewaren. */
export function koppel(el) {
  const f = el.querySelector("[data-weergave]");
  if (!f) return;
  f.onchange = async (e) => {
    if (e.target.name === "taal") {
      // De cloud onthoudt de keuze ook bij je account (web/app.js): die luistert hiernaar en geeft een belofte terug.
      const wacht = []; const t = f.taal.value;
      try {
        await kiesTaal(t); window.dispatchEvent(new CustomEvent("taal", { detail: { taal: t, wacht: (p) => wacht.push(p) } }));
        await Promise.allSettled(wacht); location.reload();
      } catch { f.taal.value = taal(); }
      return;
    }
    bewaar({ thema: f.thema.value, zwart: f.zwart.checked, tekst: f.tekst.value, klok: f.klok.value, week: f.week.value, opslag: f.opslag.value });
  };
  f.onsubmit = (e) => e.preventDefault();
  f.querySelector("[data-standaard]").onclick = () => { bewaar({ ...STANDAARD }); el.innerHTML = formulier({ metTaal: !!f.taal }); koppel(el); };
}

toepassen();
