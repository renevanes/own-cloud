/**
 * Hoe de kluis bij de cloud en bij het apparaat komt. In de browser gaat dat gewoon via fetch. In de app komt deze pagina uit
 * de app zelf (KluisActivity), niet van de server, en doet de app het verkeer, de vingerafdruk en het bewaren van bestanden.
 */
import { b64, van64 } from "./geheim.js";

const app = window.EigenKluis ?? null;
/** Een app van vóór de kluis toont deze pagina vanaf de server: dan eerst bijwerken. */
export const oudeApp = !app && !!window.EigenPhone;
export const inApp = !!app;

const wacht = new Map(); let teller = 0;
/** Een opdracht aan de app. Het antwoord komt terug via __kluisAntwoord(id, status, soort, base64). */
const vraag = (doe) => new Promise((klaar) => { const id = ++teller; wacht.set(id, klaar); doe(id); });
window.__kluisAntwoord = (id, status, soort, data) => { wacht.get(id)?.({ status, soort, data: van64(data) }); wacht.delete(id); };

async function stuur(method, path, soort, data, signal) {
  if (app) return vraag((id) => app.stuur(id, method, path, soort, data ? b64(data) : ""));
  const r = await fetch(path, { method, headers: soort ? { "Content-Type": soort } : {}, body: data, cache: "no-store", signal });
  return { status: r.status, soort: r.headers.get("content-type") ?? "", data: new Uint8Array(await r.arrayBuffer()) };
}

const pauze = (ms) => new Promise((r) => setTimeout(r, ms));
/**
 * Een verzoek aan de cloud. `body` is een object (JSON) of bytes. Elk verzoek van de kluis mag herhaald worden: valt de
 * verbinding weg of is de tweede kopie nog niet bevestigd, dan proberen we het vanzelf een paar keer opnieuw, tot `signal` zegt
 * dat het niet meer hoeft.
 */
export async function api(method, path, body, pogingen = 5, signal) {
  const bytes = body instanceof Uint8Array, data = body === undefined ? (method === "GET" ? undefined : new TextEncoder().encode("{}")) : bytes ? body : new TextEncoder().encode(JSON.stringify(body));
  for (let poging = 1; ; poging++) {
    let r = null;
    try { r = await stuur(method, path, data ? (bytes ? "application/octet-stream" : "application/json") : "", data, signal); } catch { /* geen verbinding */ }
    const status = r?.status ?? 0;
    let antwoord = null;
    if (r && /json/.test(r.soort)) try { antwoord = JSON.parse(new TextDecoder().decode(r.data)); } catch { /* geen geldig antwoord */ }
    if (status >= 200 && status < 300) return antwoord ?? r.data;
    if ((status === 0 || status === 429 && bytes || status >= 502) && poging < pogingen && !signal?.aborted) { await pauze(700 * poging); if (!signal?.aborted) continue; }
    throw Object.assign(new Error(antwoord?.error ?? (status === 401 ? "Niet ingelogd" : status ? "Dat lukte niet. Probeer het zo opnieuw." : "Geen verbinding met je cloud.")), { status });
  }
}

/** Een bestand buiten de kluis bewaren. In de app kies je eerst waar. Geeft false als je dat afbreekt. */
export async function bewaar(naam, blob) {
  if (app) {
    const { status } = await vraag((id) => app.bewaarBegin(id, naam, blob.type || "application/octet-stream"));
    if (status === 204) return false;
    if (status !== 200) throw new Error("Bewaren op deze telefoon lukte niet");
    for (let i = 0; i < blob.size; i += 1 << 20) {
      const deel = new Uint8Array(await blob.slice(i, i + (1 << 20)).arrayBuffer());
      if ((await vraag((id) => app.bewaarDeel(id, b64(deel)))).status !== 200) throw new Error("Bewaren op deze telefoon lukte niet");
    }
    if ((await vraag((id) => app.bewaarKlaar(id))).status !== 200) throw new Error("Bewaren op deze telefoon lukte niet");
    return true;
  }
  const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = naam; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 60_000);
  return true;
}
let kopie = 0;
/**
 * `na` = na zoveel seconden het klembord weer leegmaken (0 = niet). In de app doet de telefoon dat, ook als je al ergens anders bent. Een browser mag het
 * klembord alleen aanraken als deze pagina voor je staat; anders gebeurt het zodra je terugkomt.
 */
export async function kopieer(tekst, na = 0) {
  const deze = ++kopie; if (app) { if (na && app.kopieerKort) app.kopieerKort(tekst, na); else app.kopieer(tekst); return; }
  await navigator.clipboard.writeText(tekst); if (!na) return;
  const leeg = () => { if (deze !== kopie) return; if (document.hasFocus()) navigator.clipboard.writeText("").catch(() => {}); else addEventListener("focus", leeg, { once: true }); };
  setTimeout(leeg, na * 1000);
}
/** Een website openen in je browser. Geeft false als dat niet kan: een oudere app kent het nog niet. */
export function openSite(adres) {
  if (!/^https?:\/\//i.test(adres)) return false;
  if (!app) { window.open(adres, "_blank", "noopener,noreferrer"); return true; }
  if (!app.openSite) return false; app.openSite(adres); return true;
}

/** Openen met je vingerafdruk: alleen in de app. `kluis` = het nummer van de kluis waar de sleutel bij hoort. */
export const vinger = {
  stand: (kluis) => (app ? JSON.parse(app.vinger(kluis)) : { kan: false, aan: false }),
  async aan(kluis, sleutel) { const r = await vraag((id) => app.vingerAan(id, kluis, b64(sleutel))); if (r.status !== 200) throw new Error(new TextDecoder().decode(r.data)); },
  async open() { const r = await vraag((id) => app.vingerOpen(id)); if (r.status !== 200) throw new Error(new TextDecoder().decode(r.data)); return r.data; },
  uit: () => app?.vingerUit(),
};
/** Tijdstippen (ms) waarop de telefoon zegt dat er iets in de kluis is om naar te kijken. Een oudere app kent dit nog niet. */
export const wekkers = (tijden) => app?.wekkers?.(JSON.stringify(tijden));
/** Terug naar de cloud, waar je vandaan kwam. */
export function weg() { if (app) app.sluit(); else location.href = /[?&]van=bestanden\b/.test(location.search) ? "/#bestanden" : "/#meer"; }
