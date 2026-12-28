/**
 * Iemand laten meekijken om je te helpen (src/meekijken). Jij kiest wat er te zien is en hoe lang, geeft de code door, en ziet hier
 * wat de ander opent. Eén scherm: aanzetten, of zolang het loopt wie er kijkt en een knop om te stoppen.
 */
import { icoon } from "/shared/iconen.js";
import { datumTijd } from "/shared/weergave.js";
import { foldSections } from "./fold.js";

const DEEL = {
  techniek: ["Techniek", "Of alles werkt, je opslag en fouten van de app"],
  instellingen: ["Instellingen", "Je meldingen en mailregels"],
  mail: ["Mail", "Afzender, onderwerp en datum, niet de berichten zelf"],
  agenda: ["Agenda", "Titel en tijd van je afspraken de komende maand"],
  bestanden: ["Bestanden", "Namen van mappen en bestanden, niet wat erin staat"],
  fotos: ["Foto's", "Hoeveel het er zijn en je albums, niet de foto's"],
};
const DUUR = [[60, "1 uur"], [240, "4 uur"], [1440, "1 dag"]];
const MAP = { inbox: "Inbox", sent: "Verzonden", drafts: "Concepten", archive: "Archief", spam: "Spam", trash: "Prullenbak" };

export function createMeekijken({ api, esc, section }) {
  const root = section("meekijken", "Laten meekijken"), fold = { open: "Wat de ander bekeek" };
  let d = null, nieuw = null;
  const $ = (s) => root.querySelector(s);

  const wat = (r) => {
    if (r.soort === "begin") return "Begon met meekijken";
    if (r.soort === "tip") return `Tip: ${r.detail}`;
    const naam = DEEL[r.soort]?.[0] ?? "Iets nieuws";
    return r.detail ? `Bekeek ${naam}: ${r.soort === "mail" ? MAP[r.detail] ?? r.detail : r.detail}` : `Bekeek ${naam}`;
  };
  const regels = (b) => (b.log.length ? `<ul class="feature-list">${b.log.map((r) => `<li><span class="grow">${esc(wat(r))}<small>${esc(datumTijd(r.at))}</small></span></li>`).join("")}</ul>` : `<p class="muted">Er is nog niets bekeken.</p>`);
  const einde = (b) => (b.door === "tijd" ? "stopte vanzelf" : b.door === "helper" ? "de ander was klaar" : b.door === "eigenaar" ? "de eigenaar van de cloud stopte het" : "jij stopte het");
  const delen = (b) => b.delen.map((x) => DEEL[x][0]).join(", ");

  const formulier = () => `<form class="narrow-form"><fieldset class="meekijk-delen"><legend>Wat mag de ander zien?</legend>${Object.entries(DEEL).map(([id, [naam, uitleg]]) => `<label class="check"><input type="checkbox" name="deel" value="${id}" ${id === "techniek" ? "checked" : ""}><span>${naam}<small class="muted" style="display:block">${uitleg}</small></span></label>`).join("")}</fieldset>
      <label>Hoe lang<select name="minuten">${DUUR.map(([m, t]) => `<option value="${m}">${t}</option>`).join("")}</select></label>
      <p class="muted">Geef de code alleen aan iemand die jij zelf om hulp vroeg. Word je gebeld door iemand die erom vraagt? Hang dan op.</p>
      <button class="primary">Code maken</button></form>`;
  const metCode = (b) => `<p class="meekijk-code" aria-label="Code">${esc(nieuw.code)}</p><p>De ander opent <b>${esc(nieuw.url.replace(/^https?:\/\//, ""))}</b> en vult daar deze code in. Hij werkt één keer.</p>
      <div class="row"><button type="button" class="primary" data-act="${navigator.share ? "stuur" : "kopie"}">${icoon(navigator.share ? "delen" : "link")} ${navigator.share ? "Versturen" : "Kopiëren"}</button><button type="button" class="ghost danger" data-act="stop">Stoppen</button></div>
      <p class="muted">Tot ${esc(datumTijd(b.tot))}. Te zien: ${esc(delen(b))}.</p>`;
  const wacht = (b) => `<p>Er staat een code klaar tot ${esc(datumTijd(b.tot))}, maar hij is nog niet gebruikt. Ben je hem kwijt? Stop dan en maak een nieuwe.</p><div class="row"><button type="button" class="ghost danger" data-act="stop">Stoppen</button></div>`;
  const bezig = (b) => `<p><b>${esc(b.wie)}</b> kijkt mee tot ${esc(datumTijd(b.tot))}. <span class="pill ${b.bevestigd ? "ok" : "warn"}">${b.bevestigd ? "Bevestigd door je aanbieder" : "Naam niet bevestigd"}</span></p>
      <p class="muted">Te zien: ${esc(delen(b))}.</p><div class="row"><button type="button" class="primary" data-act="stop">Nu stoppen</button><button type="button" class="ghost" data-act="ververs">${icoon("herhaal")} Verversen</button></div>
      <h3>Wat de ander bekeek</h3>${regels(b)}`;

  function teken(tekst = "", mis = false) {
    const nu = d.beurten.find((b) => b.loopt), eerder = d.beurten.filter((b) => !b.loopt && b.begonnen);
    if (!nu || nu.begonnen) nieuw = null;
    root.innerHTML = `<h2>Laten meekijken</h2><p class="muted">Kom je er niet uit? Laat iemand die je vertrouwt even meekijken. Die kan alleen kijken en niets wijzigen, en het stopt vanzelf.</p><p class="form-msg ${mis ? "error" : "ok"}" role="status">${esc(tekst)}</p>
      ${nu ? (nu.begonnen ? bezig(nu) : nieuw ? metCode(nu) : wacht(nu)) : d.mag ? formulier() : "<p>Meekijken staat uit in deze cloud.</p>"}
      ${eerder.length ? `<h3 data-state="${eerder.length}">Eerder</h3>${eerder.map((b) => `<details><summary>${esc(b.wie)}, ${esc(datumTijd(b.begonnen))}</summary><p class="muted">Tot ${esc(datumTijd(b.gestopt))}, ${einde(b)}. ${b.bevestigd ? "Bevestigd door je aanbieder." : "Naam niet bevestigd."}</p>${regels(b)}</details>`).join("")}` : ""}`;
    foldSections(root, fold);
    const form = $("form");
    if (form) form.onsubmit = (e) => { e.preventDefault(); doe(e.submitter, async () => {
      const uit = await api("/api/meekijken", { method: "POST", body: { delen: [...form.querySelectorAll("[name=deel]:checked")].map((x) => x.value), minuten: Number(form.elements.minuten.value) } });
      nieuw = { code: uit.code, url: uit.url }; d.beurten = uit.beurten; teken();
    }); };
  }
  async function doe(knop, werk) {
    if (knop) knop.disabled = true;
    try { await werk(); } catch (err) { if (knop) knop.disabled = false; const s = $('[role="status"]'); if (s) { s.className = "form-msg error"; s.textContent = err.message; } }
  }
  root.addEventListener("click", (e) => {
    const b = e.target.closest("[data-act]"); if (!b) return;
    const bericht = nieuw && `Kijk je even mee? Open ${nieuw.url} en vul deze code in: ${nieuw.code}`;
    if (b.dataset.act === "stop") doe(b, async () => { d.beurten = (await api("/api/meekijken", { method: "DELETE" })).beurten; nieuw = null; teken("Gestopt. De ander ziet niets meer."); });
    if (b.dataset.act === "ververs") doe(b, show);
    if (b.dataset.act === "stuur") navigator.share({ text: bericht }).catch(() => {});
    if (b.dataset.act === "kopie") navigator.clipboard.writeText(bericht).then(() => teken("Gekopieerd. Plak het in een bericht aan de ander."), () => teken("Kopiëren lukt hier niet. Lees de code voor.", true));
  });
  async function show() {
    try { d = await api("/api/meekijken"); teken(); } catch (err) { root.innerHTML = `<h2>Laten meekijken</h2><p class="error" role="alert">${esc(err.message)}</p>`; }
  }
  return { show };
}

/** Hoe dit onderdeel in de app komt: zie index.js. */
export const onderdeel = { maak: createMeekijken, instellingen: (d, naam) => { if (naam === "meekijken") d.show(); } };
