import { icoon } from "/shared/iconen.js";
import { lokaal } from "/shared/persoonlijk.js";
import { weergave } from "/shared/weergave.js";

/** Zoveel foto's gaan er in één vraag. */
const PER_KEER = 500;
const moment = (ms) => new Date(ms).toLocaleString("nl-NL", { dateStyle: "medium", timeStyle: "short", hour12: weergave().klok === "12" });
const aantal = (n) => (n === 1 ? "1 foto" : `${n} foto's`);

/**
 * De datum van een of meer foto's wijzigen (src/photos/datum.ts). Verschuiven houdt de tijd tussen de foto's gelijk, voor een camera waarvan de klok
 * verkeerd stond; allemaal hetzelfde is voor gescande foto's.
 */
export function createFotodatum({ api, esc }) {
  const dialog = document.createElement("dialog"); dialog.className = "dlg"; dialog.id = "fotoDatumDlg"; document.body.append(dialog);
  const $ = (s) => dialog.querySelector(s);
  dialog.addEventListener("click", (e) => { if (e.target === dialog || e.target.closest("[data-close]")) dialog.close(); });
  const inStukken = async (lijst, doe) => { for (let i = 0; i < lijst.length; i += PER_KEER) await doe(lijst.slice(i, i + PER_KEER)); };

  /** Van wanneer tot wanneer al deze foto's zijn, ook de foto's die nog niet in beeld zijn geweest. */
  async function standVan(ids) {
    const uit = { aantal: 0, gewijzigd: 0, eerste: Infinity, laatste: -Infinity };
    await inStukken(ids, async (deel) => { const s = await api("/api/photos/datum/stand", { method: "POST", body: { ids: deel } }); if (!s.aantal) return; uit.aantal += s.aantal; uit.gewijzigd += s.gewijzigd; uit.eerste = Math.min(uit.eerste, s.eerste); uit.laatste = Math.max(uit.laatste, s.laatste); });
    return uit;
  }

  /** Laat kiezen wat er met de datums gebeurt. Geeft { schuif }, { op } of { eigen }, of null als je ervan afziet. */
  async function kies(ids) {
    const s = await standVan(ids); if (!s.aantal) throw new Error("Alleen van je eigen foto's kun je de datum wijzigen.");
    const spreiding = s.laatste > s.eerste, was = lokaal(s.eerste);
    dialog.innerHTML = `<div class="row"><h3 class="grow">Datum wijzigen</h3><button type="button" class="ghost icoonknop" data-close aria-label="Sluiten">${icoon("sluit")}</button></div>
      <form><p class="muted">${aantal(s.aantal)}, ${spreiding ? `van ${moment(s.eerste)} tot ${moment(s.laatste)}` : `van ${moment(s.eerste)}`}</p>
      <label><span data-kop></span><input type="datetime-local" name="op" required value="${was}" max="9999-12-31T23:59"></label>
      ${spreiding ? `<label class="check"><input type="radio" name="hoe" value="schuif" checked><span>De rest schuift mee<small class="muted" style="display:block">Voor een camera waarvan de klok verkeerd stond.</small></span></label>
      <label class="check"><input type="radio" name="hoe" value="op"><span>Allemaal dezelfde datum en tijd<small class="muted" style="display:block">Voor gescande foto's.</small></span></label>` : ""}
      <p data-wordt role="status"></p><p class="error" role="alert"></p>
      ${s.gewijzigd ? `<p><button type="button" class="ghost" data-eigen>${icoon("terugdraai")}Terug naar de eerste datum</button></p>` : ""}<div class="row"><span class="grow"></span><button type="button" class="ghost" data-close>Annuleren</button><button class="primary">Opslaan</button></div></form>`;
    const f = $("form"), hoe = () => (spreiding ? f.elements.hoe.value : "schuif"), nieuw = () => new Date(f.elements.op.value).getTime(), schuif = () => nieuw() - new Date(was).getTime();
    const teken = () => {
      const samen = hoe() === "op", op = nieuw(), eind = samen ? op : s.laatste + schuif();
      $("[data-kop]").textContent = !spreiding ? "Datum en tijd" : samen ? "Datum en tijd voor allemaal" : "De vroegste foto is van";
      $("[data-wordt]").textContent = Number.isNaN(op) || (!samen && !schuif()) ? "" : samen || !spreiding ? `Wordt ${moment(op)}` : `Wordt ${moment(op)} tot ${moment(eind)}`;
      $(".error").textContent = eind > Date.now() + 864e5 ? "Dan staan er foto's in de toekomst." : "";
      $("button.primary").disabled = Number.isNaN(op) || eind > Date.now() + 864e5 || (!samen && !schuif());
    };
    f.oninput = teken; teken(); dialog.showModal();
    return new Promise((klaar) => {
      let keuze = null; dialog.addEventListener("close", () => klaar(keuze), { once: true });
      f.onsubmit = (e) => { e.preventDefault(); keuze = hoe() === "op" ? { op: nieuw() } : { schuif: schuif() }; dialog.close(); };
      const eigen = $("[data-eigen]"); if (eigen) eigen.onclick = () => { keuze = { eigen: true }; dialog.close(); };
    });
  }

  /** Doet het, en geeft { tekst, terug } voor de melding onderin. */
  async function wijzig(ids, keuze) {
    const was = []; let ander = 0;
    const terug = () => inStukken(was, (deel) => api("/api/photos/datum/terug", { method: "POST", body: { was: deel } }));
    // Gaat het halverwege mis, dan hoort niet de helft verschoven te zijn.
    try { await inStukken(ids, async (deel) => { const r = await api("/api/photos/datum", { method: "POST", body: { ids: deel, ...keuze } }); was.push(...r.was); ander += r.ander; }); }
    catch (err) { await terug().catch(() => {}); throw err; }
    return { tekst: `Datum gewijzigd van ${aantal(was.length)}.${ander ? " Foto's van een ander bleven zoals ze waren." : ""}`, terug: was.length && terug };
  }
  return { kies, wijzig };
}

/** Hoe dit onderdeel in de app komt: zie index.js. */
export const onderdeel = { maak: createFotodatum };
