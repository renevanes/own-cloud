/** Het stukje op een scherm waar Beheer je sterke sleutel nodig heeft: die uit je kluis, die voor je servers als dat kan, of een nieuwe invullen. */
import { STERKE_SLEUTEL } from "/shared/cloudstappen.js";
import { $, api, DEVICE, esc, fieldInputs, formMsg } from "./basis.js";

const dag = (t) => new Date(t).toLocaleDateString("nl-NL", { day: "numeric", month: "long", year: "numeric" });
/** `a` is de aanbieder uit /api/sterk, `kan` of bewaren kan (null: daar gaat het nu niet over), `anders` of iemand een andere sleutel wil invullen. */
const vanzelf = (a, anders) => !anders && !!(a.bewaard || a.servers);
export const sleutelVak = (a, kan, anders) => (vanzelf(a, anders)
  ? a.bewaard ? `<p style="margin:0">Beheer gebruikt je sleutel van ${dag(a.bewaard)}. <button type="button" class="link" id="anders">Andere sleutel</button> <button type="button" class="link" id="wis">Sleutel wissen</button></p>`
    : `<p style="margin:0">De sleutel voor je servers kan dit ook. <button type="button" class="link" id="anders">Andere sleutel</button></p>`
  : `<details class="adv"><summary>Zo maak je de sterke sleutel</summary><ol class="guide">${(STERKE_SLEUTEL[a.id] ?? []).map((s) => `<li>${esc(kan ? s.bewaren ?? s.tekst : s.tekst)}${s.url ? ` <a href="${esc(s.url)}" target="_blank" rel="noopener">${esc(s.naam)}</a>` : ""}</li>`).join("")}</ol></details>
    ${fieldInputs(a.velden)}
    ${kan ? `<label class="check"><input type="checkbox" name="bewaren" checked> Bewaar deze sleutel in mijn kluis</label><p class="muted" style="margin:0"><small>Dan kan Beheer ook opslag maken als je cloud weg is. Hij staat op ${DEVICE}, en op slot in je opslag. Alleen je herstelblad opent hem daar.</small></p>`
      : kan === null ? "" : `<p class="muted" style="margin:0"><small>Deze sleutel wordt één keer gebruikt. Bewaren kan met een nieuw herstelblad.</small> <a href="#nieuwblad">Nieuw blad</a></p>`}`);
/** Wat er naar Beheer gaat. */
export const sleutelUit = (f, a, anders) => ({ velden: vanzelf(a, anders) ? {} : Object.fromEntries(a.velden.map((v) => [v.key, f[v.key].value])), bewaren: !!f.bewaren?.checked });
/** De knoppen in het vak. */
export function koppelSleutel(f, a, wilAnders, opnieuw) {
  if ($("#anders")) $("#anders").onclick = wilAnders;
  if ($("#wis")) $("#wis").onclick = async () => {
    if (!confirm(`De sleutel van ${a.naam} uit je kluis wissen? Je opslag blijft gewoon werken. Trek de sleutel ook bij ${a.naam} in.`)) return;
    try { await api(`/api/sterk/${a.id}`, { method: "DELETE" }); opnieuw(); } catch (e) { formMsg(f, e.message); }
  };
}
