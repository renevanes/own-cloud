import { icoonVan } from "/shared/keuzeiconen.js";
import { zonder } from "/shared/profielverschil.js";

/** Onder een schuif of keuze die anders staat: wat het profiel zou kiezen, en een knop om dat weer te nemen. */
export const wasRegel = ({ esc, id, naam }) => `<div class="pf-was" data-was="${esc(id)}" hidden><span></span><button type="button" class="ghost" data-terugnaar="${esc(id)}" aria-label="Terugzetten: ${esc(naam)}">Terugzetten</button></div>`;
export function toonWas(vak, id, anders, tekst) {
  const r = vak.querySelector(`[data-was="${id}"]`); if (!r) return;
  r.hidden = !anders; r.querySelector("span").textContent = tekst;
}

/** Oude bestanden en het testen van back-ups volgen een keuze meteen; bij één back-up komen bestanden ook meteen terug op de server (verdelen.ts). */
const VOLGT_METEEN = ["opslag", "backup"];
const watMeteen = (lijst) => [...new Set(lijst.flatMap((x) => (VOLGT_METEEN.includes(x.id) ? [x.naam] : x.id === "kopie" && (x.nu === 0 || x.was === 0) ? ["Oude bestanden"] : [])))];

export function createVerschil({ esc, eur, venster, rekenen, bewaar }) {
  const html = (lijst, profiel, dicht) => `<ul class="sv-lijst pf-anders">${lijst.map((x) => `<li data-teken="${icoonVan(x.naam) ?? "aanuit"}"><div><span class="sv-naam"><small>${esc(x.naam)}</small><b>${esc(x.tekst)}</b><small>${esc(profiel)}: ${esc(x.wasTekst)}</small>${x.later ? `<small>Dit kwam erbij nadat je je profiel koos.</small>` : ""}</span><button type="button" class="ghost" data-zetterug="${esc(x.id)}" aria-label="${x.later ? "Overnemen" : "Terugzetten"}: ${esc(x.naam)}" ${dicht ? "disabled" : ""}>${x.later ? "Overnemen" : "Terugzetten"}</button></div></li>`).join("")}</ul>
    ${lijst.length > 1 ? `<button type="button" class="ghost" data-zetterug="" ${dicht ? "disabled" : ""}>Alles terugzetten</button>` : ""}`;

  /** Eerst zien wat het betekent, dan pas terugzetten. */
  async function vraag(lijst, voorkeur, profiel) {
    const nieuw = zonder(voorkeur, lijst), direct = watMeteen(lijst), rest = lijst.some((x) => !VOLGT_METEEN.includes(x.id));
    const straks = voorkeur.zelf ? "Wat er met je servers gebeurt, hoor je een dag van tevoren." : "Er verhuist pas iets als je het advies doorvoert.";
    const d = venster(`<h3>Terug naar ${esc(profiel.naam)}?</h3><dl class="pf-gevolg">${lijst.map((x) => `<div><dt>${esc(x.naam)}</dt><dd>${esc(x.wasTekst)}<small>Nu: ${esc(x.tekst)}</small></dd></div>`).join("")}</dl>
      <p data-prijs aria-live="polite">Bezig met uitrekenen…</p>
      <p class="muted">${!direct.length ? straks : !rest ? "Dit gaat meteen in." : `Dit gaat meteen in: ${direct.map(esc).join(", ")}. ${straks}`}</p><p class="error" role="alert"></p>
      <div class="row wrap"><span class="grow"></span><button type="button" class="ghost" data-dicht>Annuleren</button><button type="button" class="primary" data-ja>Terugzetten</button></div>`);
    const ja = d.querySelector("[data-ja]"), err = d.querySelector(".error"), prijs = d.querySelector("[data-prijs]");
    ja.onclick = async () => { ja.disabled = true; try { await bewaar(nieuw); d.close(); } catch (e) { err.textContent = e.message; ja.disabled = false; } };
    try { const { plan } = await rekenen(nieuw); prijs.innerHTML = plan ? `<b>Ongeveer ${eur(plan.bedrag)} per maand voor servers en opslag</b>, nu ${eur(plan.nu)}` : "Hierbij past er geen enkele server. Verhoog je grens, of kies ruimer."; }
    catch (e) { prijs.textContent = ""; err.textContent = e.message; }
  }
  return { html, vraag };
}
