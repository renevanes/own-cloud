/** De wachtlijst van een aanbieder: mag je hier al bestellen, en zo niet, sta je op de lijst? */
import { $, api, busy, esc } from "./basis.js";

const link = (info) => `<a href="${esc(info.wachtlijst)}" target="_blank" rel="noopener">Zet jezelf op de wachtlijst</a>`;
/** Boven de pakketten, als niet iedereen kan bestellen. */
export const wachtlijstRegel = (info) => (info.bestellen !== false ? "" : `<p class="note warn">${info.wie === "wachtlijst"
  ? `Hier bestel je als je aan de beurt bent. Ben je dat? Kies dan een pakket en log in met het e-mailadres van je inschrijving.${info.wachtlijst ? ` Nog niet? ${link(info)}.` : ""}`
  : `Je kunt hier nog niet bestellen. We maken eerst alles goed af.${info.wachtlijst ? ` ${link(info)}, dan krijg je bericht.` : ""}`}</p>`);

/** Na het inloggen, voordat iemand alles invult: gewoon door naar bestellen (`verder`), of zien waar je staat. `toon` zet het op het scherm. */
export async function eerstWachtlijst(info, bundel, toon, verder) {
  const s = info?.bestellen === false ? await api("/api/dienst/mag").catch(() => null) : null;
  if (!s || s.mag) return verder();
  const { open, stand } = s.wachtlijst, opnieuw = () => eerstWachtlijst(info, bundel, toon, verder), naam = esc(info.name), aan = open && !stand;
  const [kop, tekst] = stand === "wacht" ? ["Je staat op de wachtlijst", `Je krijgt bericht op ${esc(s.email)} als je aan de beurt bent. Daarna ga je hier verder.`]
    : stand === "toegelaten" ? ["Je bent aan de beurt", `Bestellen bij ${naam} gaat bijna open. Je krijgt bericht op ${esc(s.email)}.`]
    : stand === "afgewezen" ? ["Er is nu geen plek voor je", `${naam} kan je nu niet als klant aannemen. Je kunt een andere aanbieder kiezen of het zelf regelen.`]
    : aan ? ["Zet jezelf op de wachtlijst", `Bij ${naam} kun je nog niet meteen bestellen. Je krijgt bericht op ${esc(s.email)} als je aan de beurt bent. Je zit nergens aan vast.`]
    : ["Bestellen kan nog niet", `${naam} maakt eerst alles goed af.`];
  toon(`<h1>${kop}</h1><p class="lead">${tekst}</p>${aan ? `<label class="check"><input type="checkbox" id="wbeheer"> Beheer mijn cloud voor mij</label><p class="hint">Wij houden hem dan draaiende. Je herstelsleutel heb jij alleen.</p>` : ""}<p class="msg" id="wmsg"></p>${stand === "afgewezen" ? "" : `<div class="next"><button class="btn${aan ? " primary" : ""}" id="wdoe">${aan ? "Zet me op de wachtlijst" : "Opnieuw kijken"}</button></div>`}`);
  $("#wdoe")?.addEventListener("click", async (e) => {
    try { if (aan) await busy(e.target, () => api("/api/dienst/wachtlijst", { method: "POST", body: { bundel, hoe: $("#wbeheer").checked ? "beheerd" : "zelf" } })); await opnieuw(); }
    catch (err) { const m = $("#wmsg"); m.textContent = err.message; m.className = "msg err"; }
  });
}
