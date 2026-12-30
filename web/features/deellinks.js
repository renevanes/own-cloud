import { icoon } from "/shared/iconen.js";

const SOORT = { bestand: "Bestand of map", album: "Album", ontvangen: "Map om iets in te zetten", boeken: "Boekingspagina", offerte: "Offerte", uren: "Urenbriefje", vragen: "Vragenlijst", klant: "Klantpagina", bestellen: "Bestelformulier", melden: "Formulier om iets te melden", tekenen: "Om te ondertekenen", geheim: "Geheim" };
/** Deze gaan alleen uit: dezelfde link kan later weer werken. */
const ALLEEN_UIT = ["boeken", "bestellen"];

/** Alles wat je met een link deelt (src/deellinks.ts), onder "Delen": zien wat er open staat en het intrekken. */
export function createDeellinks({ api, esc }) {
  const keer = (l) => (l.soort === "vragen" ? (l.aantal === 1 ? "1 antwoord" : `${l.aantal} antwoorden`) : l.soort === "boeken" ? (l.aantal === 1 ? "1 afspraak" : `${l.aantal} afspraken`) : l.soort === "bestellen" ? (l.aantal === 1 ? "1 bestelling" : `${l.aantal} bestellingen`) : l.soort === "melden" ? (l.aantal === 1 ? "1 melding" : `${l.aantal} meldingen`) : l.soort === "ontvangen" ? (l.aantal === 1 ? "1 bestand ontvangen" : `${l.aantal} bestanden ontvangen`)
    : l.soort === "offerte" || l.soort === "uren" ? "wacht op antwoord" : !l.aantal ? "nog niet geopend" : l.aantal === 1 ? "1 keer geopend" : `${l.aantal} keer geopend`);
  const dag = (ms) => new Date(ms).toLocaleDateString("nl-NL", { day: "numeric", month: "long" });
  function html({ aan, links }) {
    if (!links.length) return "";
    return `<h3>Met een link</h3>${aan ? "" : '<p class="muted">Delen met een link staat nu uit, dus deze links werken niet.</p>'}<ul class="feature-list" id="deellinks">${links.map((l, i) => `<li><span class="grow">${esc(l.naam)}<small>${SOORT[l.soort]} · ${l.tot ? `tot ${dag(l.tot)}` : "tot je hem uitzet"} · ${keer(l)}${l.slot ? ` · ${icoon("slot", "klein")} met wachtwoord` : ""}</small></span><button type="button" class="ghost danger" data-link-weg="${i}">${ALLEEN_UIT.includes(l.soort) ? "Uitzetten" : "Intrekken"}</button></li>`).join("")}</ul>`;
  }
  const haal = () => api("/api/sharing/links").catch(() => ({ aan: true, links: [] }));
  /** Een boekingspagina gaat alleen uit, zodat dezelfde link later weer kan werken; een andere link is daarna echt weg. */
  const weg = (l) => (ALLEEN_UIT.includes(l.soort) ? api(l.weg, { method: "PATCH", body: { aan: false } }) : api(l.weg, { method: "DELETE" }));
  return { haal, html, weg };
}

export const onderdeel = { maak: createDeellinks };
