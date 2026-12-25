import { icoon } from "/shared/iconen.js";
import { tijd } from "/shared/weergave.js";
import { dagTekst, dagVan } from "./taken.js";

const KEUZES = [["", "Alles"], ["mij", "Voor mij"], ["niemand", "Van niemand"], ["klaar", "Afgehandeld"]];

/**
 * Post in een gedeeld postvak verdelen (src/postvakken/team.ts): wie een gesprek doet, of het klaar is, en notities die alleen
 * de mensen in het postvak zien. In een postvak dat je met niemand deelt is hier niets van te zien.
 */
export function createPostteam({ api, esc, me, postvakken, reloadMail }) {
  const dialog = document.createElement("dialog"); dialog.className = "dlg"; dialog.id = "teamDlg"; document.body.append(dialog);
  const rij = document.createElement("div"); rij.id = "teamKeuze"; rij.className = "chips"; rij.hidden = true; rij.setAttribute("role", "group"); rij.setAttribute("aria-label", "Welke gesprekken"); document.querySelector("#postvakBalk").after(rij);
  let keuze = "", vak = null;
  /** Staat het gekozen postvak open voor meer mensen? Dan kun je de lijst kleiner maken. */
  function tekenKeuze() {
    const id = postvakken.huidig(), aan = postvakken.gedeeld(id);
    if (vak !== id || !aan) { keuze = ""; vak = id; }
    rij.hidden = !aan; if (!aan) return;
    rij.innerHTML = KEUZES.map(([k, naam]) => `<button type="button" data-team="${k}" data-geen-icoon aria-pressed="${k === keuze}">${naam}</button>`).join("");
  }
  rij.onclick = (e) => { const b = e.target.closest("[data-team]"); if (!b) return; keuze = b.dataset.team; tekenKeuze(); rij.querySelector(`[data-team="${keuze}"]`).focus(); reloadMail(); };

  /** In de lijst: van wie dit gesprek is. */
  const merk = (m) => (!m.team ? "" : `${m.team.klaar ? `<span class="vak klaar">${icoon("vink", "klein")}Klaar</span> ` : m.team.wie ? `<span class="vak">${m.team.wie.id === me()?.id ? "Voor jou" : esc(m.team.wie.naam)}</span> ` : ""}${m.team.notities ? `<span class="vak" title="Notities">${icoon("notitie", "klein")}${m.team.notities}</span> ` : ""}`);

  // ───────── Bij een geopend bericht ─────────
  const plek = (m) => (postvakken.gedeeld(m.postvak) ? `<div class="team-balk" id="teamBalk" data-id="${m.id}"></div>` : "");
  function teken(m, d) {
    const balk = document.querySelector("#teamBalk"); if (Number(balk?.dataset.id) !== m.id) return;
    balk.innerHTML = `<label>${icoon("persoon", "klein")}<select aria-label="Wie doet dit">${[["", "Van niemand"], ...d.mensen.map((p) => [p.id, p.id === me().id ? "Ik doe dit" : esc(p.naam)])].map(([id, naam]) => `<option value="${id}" ${String(d.wie ?? "") === String(id) ? "selected" : ""}>${naam}</option>`).join("")}</select></label>
      <button type="button" class="ghost" data-klaar aria-pressed="${d.klaar}">${icoon("vink")}${d.klaar ? "Afgehandeld" : "Afhandelen"}</button>
      <button type="button" class="ghost" data-notities>${icoon("notitie")}${d.notities.length ? `Notities (${d.notities.length})` : "Notitie"}</button>
      ${d.schrijft.length ? `<p class="note">${esc(d.schrijft.join(", "))} schrijft op dit moment een antwoord.</p>` : ""}<p class="error" role="alert"></p>`;
    const zet = async (body) => { try { teken(m, await api(`/api/mail/messages/${m.id}/team`, { method: "PUT", body })); reloadMail(); } catch (err) { balk.querySelector(".error").textContent = err.message; } };
    balk.querySelector("select").onchange = (e) => zet({ wie: e.target.value ? Number(e.target.value) : null });
    balk.querySelector("[data-klaar]").onclick = () => zet({ klaar: !d.klaar });
    balk.querySelector("[data-notities]").onclick = () => notities(m, d);
  }
  async function vul(m) { if (postvakken.gedeeld(m.postvak)) try { teken(m, await api(`/api/mail/messages/${m.id}/team`)); } catch { /* zonder verbinding: gewoon het bericht */ } }

  function notities(m, d) {
    dialog.innerHTML = `<form><h3>Notities</h3><p class="muted">Alleen zichtbaar voor de mensen in dit postvak. Ze gaan nooit mee met een antwoord.</p>
      <ul class="reacties">${d.notities.map((n) => `<li><span class="grow"><b>${n.ik ? "Jij" : esc(n.naam)}</b> <small class="muted">${esc(dagTekst(dagVan(new Date(n.op))))} ${tijd(n.op)}</small><p>${esc(n.tekst)}</p></span>${n.ik ? `<button type="button" class="ghost icoonknop" data-wis="${n.id}" aria-label="Notitie verwijderen">${icoon("prullenbak")}</button>` : ""}</li>`).join("") || '<li class="muted">Nog geen notities.</li>'}</ul>
      <label>Nieuwe notitie<textarea name="tekst" rows="3" maxlength="5000" required></textarea></label><p class="error" role="alert"></p>
      <div class="row"><span class="grow"></span><button type="button" class="ghost" data-close>Sluiten</button><button class="primary">Opslaan</button></div></form>`;
    const form = dialog.querySelector("form"), doe = async (method, pad, body) => {
      try { const nu = await api(`/api/mail/messages/${m.id}/notities${pad}`, { method, body }); teken(m, nu); notities(m, nu); reloadMail(); } catch (err) { form.querySelector(".error").textContent = err.message; }
    };
    form.onsubmit = (e) => { e.preventDefault(); void doe("POST", "", { tekst: form.elements.tekst.value }); };
    form.onclick = (e) => { const b = e.target.closest("button"); if (!b) return; if ("close" in b.dataset) dialog.close(); else if (b.dataset.wis) void doe("DELETE", `/${b.dataset.wis}`); };
    if (!dialog.open) dialog.showModal();
  }
  return { tekenKeuze, merk, plek, vul, /** Zet de keuze achter het verzoek om de lijst. */ vraag(p) { tekenKeuze(); if (keuze) p.set("team", keuze); if (keuze === "klaar") p.delete("folder"); return p; } };
}

/** Hoe dit onderdeel in de app komt: zie index.js. */
export const onderdeel = { maak: (c, delen) => createPostteam({ ...c, postvakken: delen.postvakken }) };
