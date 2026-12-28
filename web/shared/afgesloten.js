/**
 * Iemand sloot dit toestel af (src/toestellen): de cloud zegt dat bij een 401. Dan gaat alles van deze cloud van dit toestel, ook wat hier nog
 * wachtte om naar je cloud te gaan, en staat er op het inlogscherm wie het deed. In de app wist de telefoon zelf ook je agenda, contacten en
 * widgets (Toestel.java).
 */
const BRIEFJE = "eigen.afgesloten", even = (belofte, ms = 5000) => Promise.race([Promise.resolve(belofte).catch(() => {}), new Promise((r) => setTimeout(r, ms))]);
const gewist = () => even(fetch("/api/toestel/gewist", { method: "POST", credentials: "same-origin" }));
/** Staat er zolang het wissen loopt, en gaat als laatste weg: ververst of sluit iemand halverwege, dan maakt de volgende pagina het af. */
const HALF = "eigen.wissen";
let bezig = false;

async function wis() {
  const sw = (await navigator.serviceWorker?.getRegistration())?.active;
  if (sw) await even(new Promise((klaar) => { const k = new MessageChannel(); k.port1.onmessage = klaar; sw.postMessage({ type: "clear" }, [k.port2]); }));
  for (const naam of await caches.keys()) if (naam.startsWith("eigen-private-")) await caches.delete(naam);
  // De tabel van de service worker is hierboven al leeggemaakt, en blijft van hem. De rest gaat weg zodra deze pagina opnieuw laadt.
  for (const { name } of await indexedDB.databases?.() ?? []) if (name && name !== "eigen-offline-v1") indexedDB.deleteDatabase(name);
}

async function sluitAf(dicht) {
  bezig = true; document.body.style.visibility = "hidden"; // meteen niets meer te zien
  try { localStorage.setItem(HALF, JSON.stringify(dicht)); } catch { /* geen opslag */ }
  await even(wis()); try { localStorage.clear(); sessionStorage.clear(); sessionStorage.setItem(BRIEFJE, JSON.stringify(dicht)); } catch { /* geen opslag */ }
  const app = window.EigenPhone;
  if (app?.afgesloten) return app.afgesloten(JSON.stringify(dicht)); // de telefoon wist de rest en meldt het zelf
  await gewist(); if (app?.forget) return app.forget(); // een app van voor deze versie: loskoppelen haalt ook alles weg
  history.replaceState(null, "", "/"); location.reload();
}

/** Waar als dit antwoord zegt dat dit toestel is afgesloten; dan is het wissen begonnen en laadt de pagina straks opnieuw. */
export async function isAfgesloten(res) {
  const dicht = (await res.clone().json().catch(() => null))?.afgesloten; if (dicht && !bezig) void sluitAf(dicht);
  return !!dicht;
}

/** Bij het openen: was het wissen nog niet klaar, dan eerst dat. Waar als deze pagina straks opnieuw laadt. */
export function maaktAf() {
  let dicht; try { dicht = JSON.parse(localStorage.getItem(HALF)); } catch { /* geen opslag */ }
  if (dicht && !bezig) void sluitAf(dicht);
  return !!dicht;
}

/** Er is weer ingelogd: het bericht kan weg. */
export const weerIngelogd = () => { try { sessionStorage.removeItem(BRIEFJE); } catch { /* geen opslag */ } };

/** Voor het inlogscherm, tot er weer iemand inlogt. */
export function afgeslotenTekst() {
  let d; try { d = JSON.parse(sessionStorage.getItem(BRIEFJE)); } catch { /* geen opslag */ }
  if (!d) return "";
  const op = new Date(d.op).toLocaleDateString("nl-NL", { day: "numeric", month: "long" });
  return `${d.door ? `Dit apparaat is op ${op} afgesloten door ${d.door}.` : `Dit apparaat is op ${op} afgesloten.`} Wat hier van je cloud stond, is gewist. Opnieuw inloggen kan met je wachtwoord.`;
}
