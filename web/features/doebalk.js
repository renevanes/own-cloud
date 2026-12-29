import { icoon } from "/shared/iconen.js";
import { melding } from "./melding.js";
import { planVan } from "./snel.js";
import { wanneer } from "./vandaag.js";

/** Hoeveel regels er samen gevonden mogen staan; de rest staat op het scherm Zoeken. */
const MEEST = 6;

/**
 * Eén veld om iets te zoeken of te doen, voor een stijl met zo'n balk (`balk` in stijl.json: "zoek"). Typ je iets met een dag of een tijd erin, dan wordt het een taak
 * of een afspraak; anders zoekt hij in alles. Wat Enter doet staat altijd bovenaan en is gemarkeerd, zodat je nooit per ongeluk iets toevoegt.
 */
function maak({ esc, metTerugknop }, delen) {
  const $ = (s, el = document) => el.querySelector(s), knop = document.createElement("button"), dlg = document.createElement("dialog"); let regels = [], gevonden = { q: "", groepen: [] }, gekozen = 0, timer, beurt = 0;
  Object.assign(knop, { type: "button", id: "doeBalk", innerHTML: `${icoon("zoek")}<span>Zoek of doe iets</span><kbd aria-hidden="true">Ctrl K</kbd>` }); knop.dataset.geenIcoon = "";
  dlg.id = "doeDlg"; dlg.className = "dlg"; dlg.setAttribute("aria-label", "Zoek of doe iets"); document.body.append(dlg);

  /** Eerst dit venster dicht, met zijn stap in de geschiedenis; dan pas het volgende. */
  const dicht = () => new Promise((klaar) => { if (!dlg.open) return klaar(); addEventListener("popstate", () => klaar(), { once: true }); dlg.close(); });
  const veld = () => $("input", dlg);

  /** Wat er kan met wat er staat. De eerste regel is wat Enter doet. */
  function maakRegels() {
    const q = veld().value.trim(), { nieuw, magApp, begin } = delen.opbouw, uit = [];
    if (!q) return nieuw().map(([soort, [teken, naam]]) => ({ kop: "Nieuw", teken, naam, doe: () => begin(soort) }));
    const p = planVan(q), duidelijk = !!p.datum || p.start !== null || !!p.herhaal, w = wanneer(p);
    const erbij = [{ kop: "Doen", teken: p.soort === "taak" ? "taken" : "agenda", naam: p.soort === "taak" ? `Taak: ${p.titel}` : `Afspraak: ${p.titel}`, sub: w, doe: () => delen.vandaag.voegToe(p) }, { kop: "Doen", teken: "schrijf", naam: "Eerst aanpassen", doe: () => delen.vandaag.aanpassen(p) }];
    const kan = p.titel && magApp(p.soort === "taak" ? "taken" : "agenda"); if (duidelijk && kan) uit.push(...erbij);
    if (gevonden.q === q) { let over = MEEST; for (let i = 0; i < 3 && over; i++) for (const g of gevonden.groepen) if (g.items[i] && g.soort !== "fotos" && over) { over--; const r = g.items[i]; uit.push({ kop: "Gevonden", orde: gevonden.groepen.indexOf(g), html: delen.zoeken.regel(g, r, i), doe: () => delen.zoeken.open(g, r, q) }); } }
    uit.push({ kop: "Verder", teken: "zoek", naam: `Alles zoeken met “${q}”`, doe: () => delen.zoeken.alles(q) }); if (!duidelijk && kan) uit.push({ ...erbij[0], kop: "Verder" }); return uit;
  }
  function teken() {
    regels = maakRegels(); gekozen = Math.min(gekozen, regels.length - 1); let kop = "";
    $(".doe-lijst", dlg).innerHTML = regels.map((r, i) => { const nieuw = r.kop !== kop; kop = r.kop; const binnen = r.html?.replace(/^<button[^>]*>|<\/button>$/g, "") ?? `<span class="tegel">${icoon(r.teken)}</span><span class="grow"><b>${esc(r.naam)}</b>${r.sub ? `<small>${esc(r.sub)}</small>` : ""}</span>`; return `${nieuw ? `<h3>${kop}</h3>` : ""}<button type="button" class="file-row ${i === gekozen ? "nu" : ""}" data-geen-icoon data-i="${i}">${binnen}${i === gekozen ? `<kbd aria-hidden="true">Enter</kbd>` : ""}</button>`; }).join("");
  }
  async function zoek() {
    const q = veld().value.trim(), mijn = ++beurt; if (q.length < 2) return;
    try { const groepen = await delen.zoeken.paar(q); if (mijn === beurt && dlg.open) { gevonden = { q, groepen }; teken(); } } catch { /* dan staat er alleen wat je ermee kunt doen */ }
  }
  async function doe(r) { if (!r) return; await dicht(); try { await r.doe(); } catch (err) { melding(err.message); } }
  function open() {
    if (dlg.open) return; gekozen = 0; gevonden = { q: "", groepen: [] };
    dlg.innerHTML = `<form class="doe-veld">${icoon("zoek")}<input type="text" name="q" maxlength="200" autocomplete="off" enterkeyhint="go" placeholder="Bijvoorbeeld: vrijdag 15 uur bellen" aria-label="Zoek of doe iets"><button type="button" class="ghost icoonknop" data-dicht data-geen-icoon aria-label="Sluiten">${icoon("sluit")}</button></form><div class="doe-lijst"></div>`;
    dlg.showModal(); metTerugknop(dlg); teken(); veld().focus();
  }
  knop.onclick = open;
  dlg.addEventListener("input", () => { gekozen = 0; clearTimeout(timer); timer = setTimeout(zoek, 200); teken(); });
  dlg.addEventListener("submit", (e) => { e.preventDefault(); void doe(regels[gekozen]); });
  dlg.addEventListener("keydown", (e) => { const n = { ArrowDown: 1, ArrowUp: -1 }[e.key]; if (!n || e.target !== veld()) return; e.preventDefault(); gekozen = (gekozen + n + regels.length) % regels.length; teken(); $(".nu", dlg)?.scrollIntoView({ block: "nearest" }); });
  dlg.addEventListener("click", (e) => { if (e.target === dlg || e.target.closest("[data-dicht]")) return dlg.close(); const b = e.target.closest("[data-i]"); if (b) void doe(regels[b.dataset.i]); });

  return {
    /** Staat deze balk er in de stijl die nu geldt? Onderaan boven de knoppen op de telefoon, in de balk links op de computer. */
    plaats(aan) { if (!aan) { knop.remove(); return; } document.querySelector("#app .tabs").before(knop); },
    /** Voor Ctrl+K: false als deze stijl de balk niet heeft. */
    open() { if (!knop.isConnected) return false; open(); return true; },
  };
}

/** Hoe dit onderdeel in de app komt: zie index.js. */
export const onderdeel = { maak };
