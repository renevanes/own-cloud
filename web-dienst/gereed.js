/** Klaar voor klanten: wat er nog geregeld moet worden. */
import { $, busy, confirmDlg, day, esc, formObj, me, root, setMsg, toast } from "./basis.js";
import { icoon } from "./iconen.js";
import { rerender } from "./navigatie.js";
import { api } from "./sessie.js";

const punt = (ok) => `<span class="dot ${ok ? "ok" : ""}" aria-hidden="true"></span><span class="sr">${ok ? "Klaar:" : "Nog niet:"}</span> `;

export async function gereed(id) {
  const r = await api("/v1/admin/gereed");
  const p = r.punten.find((x) => x.id === id);
  if (p) return gereedPunt(p, r);
  const klaar = r.klaar === r.punten.length;
  const stand = { iedereen: "Iedereen kan bestellen.", wachtlijst: "Wie je toelaat van de wachtlijst, kan bestellen.", niemand: `Bestellen is dicht. ${r.klaar} van de ${r.punten.length} punten zijn af. Alleen medewerkers kunnen een proefbestelling doen.` }[r.wie];
  root.innerHTML = `<h1>Klaar voor klanten</h1><p class="lead">${stand}</p>
    <ul class="list" data-per="8">${r.punten.map((x) => `<li><a href="#/gereed/${esc(x.id)}"><span class="title">${punt(x.klaar)}${esc(x.titel)}</span></a></li>`).join("")}</ul>
    <form class="panel fields" id="wie"><label>Wie mag bestellen?<select name="wie">${KEUZE.map(([k, l]) => `<option value="${k}"${k === r.wie ? " selected" : ""}${klaar || k === "niemand" || k === r.wie ? "" : " disabled"}>${l}</option>`).join("")}</select></label>
      ${klaar ? "" : `<p class="hint">Openen kan als alle punten af zijn.</p>`}<div class="row"><button class="btn primary"${klaar || r.wie !== "niemand" ? "" : " disabled"}>Opslaan</button></div></form>`;
  const f = $("#wie");
  f.onsubmit = async (e) => {
    e.preventDefault();
    const wie = f.elements.wie.value, vraag = VRAAG[wie], knop = e.submitter;
    if (wie === r.wie || (vraag && !(await confirmDlg(...vraag)))) return;
    busy(knop, async () => { await api("/v1/admin/gereed/bestellen", { body: { wie, sure: true } }); toast(wie === "niemand" ? "Bestellen is dicht" : "Bestellen staat open"); rerender(); });
  };
}
const KEUZE = [["niemand", "Niemand"], ["wachtlijst", "Wie ik toelaat van de wachtlijst"], ["iedereen", "Iedereen"]];
const VRAAG = {
  wachtlijst: ["Openen voor de wachtlijst?", "Wie je toelaat, kan dan een cloud bestellen en betalen. Wie al is toegelaten, krijgt bericht als de Dienst zelf mailt.", "Openen"],
  iedereen: ["Bestellen openzetten?", "Iedereen kan dan een cloud bestellen en betalen. Dichtzetten kan altijd weer; wie al klant is, merkt daar niets van.", "Openzetten"],
};

function gereedPunt(p, r) {
  const a = r.afspraken;
  root.innerHTML = `<p><a class="link" href="#/gereed">${icoon("links", "klein")} Alle punten</a></p><h1>${esc(p.titel)}</h1><p class="lead">${esc(p.uitleg)}</p>
    ${p.feiten.length ? `<ul class="list" data-per="6">${p.feiten.map((f) => `<li><div class="item"><span class="title">${punt(f.ok)}${esc(f.tekst)}</span></div></li>`).join("")}</ul>` : ""}
    ${p.id === "hulp" ? `<details class="panel"><summary><b>Je afspraken</b></summary><form class="fields" id="af" style="margin-top:12px">
      <div class="row"><label>Antwoord op een vraag <small>(werkdagen)</small><input type="number" name="antwoordDagen" min="1" max="10" required value="${a.antwoordDagen}"></label>
      <label>Beginnen aan een storing <small>(werkdagen)</small><input type="number" name="storingDagen" min="1" max="5" required value="${a.storingDagen}"></label></div>
      <label>Klanten vooraf inlichten als je stopt <small>(dagen)</small><input type="number" name="stopDagen" min="30" max="365" required value="${a.stopDagen}"></label>
      <label>Wie vervangt je? <small>(alleen hier te zien)</small><input name="vervanger" maxlength="100" value="${esc(a.vervanger)}"></label>
      <p class="hint">Dit staat in het voorbeeld van je voorwaarden. Wijzig je het, publiceer die dan opnieuw.</p>
      <div class="row"><button class="btn">Opslaan</button></div></form></details>` : ""}
    ${p.id === "klantweg" && !p.akkoord ? `<div class="panel fields"><p class="hint">Verstuurt je Dienst nog geen mail? Vul in de app je adres ${esc(me.staff.email)} in, tik op Stuur de code en haal de code daarna hier op.</p><button class="btn" id="code">Inlogcode voor een proefbestelling</button><p class="msg ok" id="cm" role="status"></p></div>` : ""}
    <form class="panel fields" id="pf">${p.akkoord ? `<div><span class="chip ${p.klaar ? "ok" : "warn"}">${p.klaar ? "Afgetekend" : "Klopt niet meer"}</span> ${day(p.akkoord.at)}, ${esc(p.akkoord.by)}</div><p>${esc(p.akkoord.bewijs)}</p><div class="row"><button class="btn">Weer openzetten</button></div>`
      : `<label>Hoe is dit bewezen?<textarea name="bewijs" required minlength="10" maxlength="500"></textarea></label><div class="row"><button class="btn primary"${p.feiten.every((f) => f.ok) ? "" : " disabled"}>Aftekenen</button></div>`}</form>`;
  $("#pf").onsubmit = (e) => {
    e.preventDefault();
    busy(e.submitter, async () => { await api(`/v1/admin/gereed/punt/${p.id}`, { body: p.akkoord ? { klaar: false } : { klaar: true, bewijs: formObj(e.target).bewijs } }); toast(p.akkoord ? "Staat weer open" : "Afgetekend"); rerender(); });
  };
  const cb = $("#code");
  if (cb) cb.onclick = () => busy(cb, async () => { const c = await api("/v1/admin/gereed/code", { body: {} }); setMsg($("#cm"), `Je code is ${c.code}, 15 minuten geldig.`, true); });
  const af = $("#af");
  if (af) af.onsubmit = (e) => {
    e.preventDefault();
    busy(e.submitter, async () => { await api("/v1/admin/gereed/afspraken", { method: "PUT", body: formObj(af) }); toast("Opgeslagen"); rerender(); });
  };
}
