/** Beheer maakt zelf opslag bij je aanbieder, met een sterke sleutel die niet naar je cloud gaat (src/console/opslaglaten.ts en sterk.ts). */
import { STERKE_SLEUTEL } from "/shared/cloudstappen.js";
import { $, api, busy, DEVICE, esc, eur, fieldInputs, formMsg, root } from "./basis.js";
import { zetTimer } from "./stand.js";
import { goHash } from "./terug.js";

const dag = (t) => new Date(t).toLocaleDateString("nl-NL", { day: "numeric", month: "long", year: "numeric" });
/** Wat je koos, ook als het scherm opnieuw getekend wordt. */
const keuze = { id: "", plek: "", doel: "backup", anders: false };

export async function renderOpslagMaken() {
  const r = await api("/api/sterk");
  if (r.bezig) return loopt(r);
  const a = r.aanbod.find((x) => x.id === keuze.id) ?? r.aanbod[0], plek = a.plekken.find((p) => p.id === keuze.plek) ?? a.plekken[0];
  Object.assign(keuze, { id: a.id, plek: plek.id });
  const kluis = a.bewaard && !keuze.anders, servers = !a.bewaard && a.servers && !keuze.anders;
  const kies = (naam, lijst, nu) => `<select name="${naam}">${lijst.map((x) => `<option value="${esc(x.id)}" ${x.id === nu ? "selected" : ""}>${esc(x.naam)}</option>`).join("")}</select>`;
  root.innerHTML = `<section class="center" style="max-width:620px">
    <h1>Opslag laten maken</h1>
    <p class="lead">Beheer maakt de opslag, met een eigen sleutel die alleen daarbij kan. Je sterke sleutel gaat nooit naar je cloud.</p>
    <form class="fields" id="f">
      <label>Aanbieder${kies("id", r.aanbod, a.id)}</label>
      <label>Locatie${kies("plek", a.plekken, plek.id)}</label>
      <fieldset class="radios"><label class="check"><input type="radio" name="doel" value="backup" ${keuze.doel === "backup" ? "checked" : ""}> Back-up, die kan niemand wissen</label>
        <label class="check"><input type="radio" name="doel" value="werk" ${keuze.doel === "werk" ? "checked" : ""}> Werkkopie</label></fieldset>
      ${a.prijs ? `<p class="muted" style="margin:0">${a.btw ? `Ongeveer ${eur(a.prijs.euro)} per ${a.prijs.gb} GB per maand, zonder btw.` : `Ongeveer ${eur(a.prijs.euro)} per ${a.prijs.gb} GB per maand.`}</p>` : ""}
      ${kluis ? `<p style="margin:0">Beheer gebruikt je sleutel van ${dag(a.bewaard)}. <button type="button" class="link" id="anders">Andere sleutel</button> <button type="button" class="link" id="wis">Sleutel wissen</button></p>`
        : servers ? `<p style="margin:0">De sleutel voor je servers kan dit ook. <button type="button" class="link" id="anders">Andere sleutel</button></p>`
        : `<details class="adv"><summary>Zo maak je de sterke sleutel</summary><ol class="guide">${(STERKE_SLEUTEL[a.id] ?? []).map((s) => `<li>${esc(r.kan ? s.bewaren ?? s.tekst : s.tekst)}${s.url ? ` <a href="${esc(s.url)}" target="_blank" rel="noopener">${esc(s.naam)}</a>` : ""}</li>`).join("")}</ol></details>
          ${fieldInputs(a.velden)}
          ${r.kan ? `<label class="check"><input type="checkbox" name="bewaren" checked> Bewaar deze sleutel in mijn kluis</label><p class="muted" style="margin:0"><small>Dan kan Beheer ook opslag maken als je cloud weg is. Hij staat op ${DEVICE}, en op slot in je opslag. Alleen je herstelblad opent hem daar.</small></p>`
            : `<p class="muted" style="margin:0"><small>Deze sleutel wordt één keer gebruikt. Bewaren kan met een nieuw herstelblad.</small> <a href="#nieuwblad">Nieuw blad</a></p>`}`}
      <p class="msg" role="status"></p>
      <div class="actions" style="margin:0"><button class="btn primary">Opslag maken</button><button type="button" class="btn quiet" id="back">Terug</button></div>
    </form></section>`;
  const f = $("#f"), opnieuw = () => void renderOpslagMaken().catch((e) => formMsg(f, e.message));
  $("#back").onclick = () => goHash("opslag");
  f.id.onchange = () => { Object.assign(keuze, { id: f.id.value, plek: "", anders: false }); opnieuw(); };
  f.plek.onchange = () => { keuze.plek = f.plek.value; };
  f.querySelectorAll("[name=doel]").forEach((x) => { x.onchange = () => { keuze.doel = f.doel.value; }; });
  if ($("#anders")) $("#anders").onclick = () => { keuze.anders = true; opnieuw(); };
  if ($("#wis")) $("#wis").onclick = async () => {
    if (!confirm(`De sleutel van ${a.naam} uit je kluis wissen? Je opslag blijft gewoon werken. Trek de sleutel ook bij ${a.naam} in.`)) return;
    try { await api(`/api/sterk/${a.id}`, { method: "DELETE" }); opnieuw(); } catch (e) { formMsg(f, e.message); }
  };
  f.onsubmit = async (e) => {
    e.preventDefault(); formMsg(f, "", true);
    const velden = kluis || servers ? {} : Object.fromEntries(a.velden.map((v) => [v.key, f[v.key].value]));
    try { await busy($("button.primary", f), () => api("/api/sterk/opslag", { method: "POST", body: { id: a.id, plek: f.plek.value, doel: f.doel.value, velden, bewaren: !!f.bewaren?.checked } })); keuze.anders = false; opnieuw(); }
    catch (err) { formMsg(f, err.message); }
  };
}

/** Het loopt, het is klaar, of het ging mis. */
function loopt(r) {
  const b = r.bezig, waar = `${esc(b.naam)} in ${esc(b.plek)}`, traag = r.aanbod.find((x) => x.id === b.aanbieder)?.traag;
  root.innerHTML = `<section class="center" style="max-width:620px">${b.fout ? `<h1>De opslag maken lukte niet</h1><p class="msg err" role="alert">${esc(b.fout)}</p>
      <div class="actions"><button class="btn primary" id="ok">Opnieuw proberen</button><button class="btn quiet" id="weg">Terug</button></div>`
    : b.klaar ? `<h1>De opslag is klaar</h1><p class="lead">${waar} hoort nu bij je cloud. Draait je cloud, dan zet hij er vanzelf alles neer.</p><div class="actions"><button class="btn primary" id="weg">Klaar</button></div>`
    : `<h1>Bezig met je opslag</h1><p class="lead" role="status">${waar} wordt klaargezet. ${traag ? "Dat kan een halfuur duren." : "Dat duurt meestal een paar minuten."} Houd Beheer open.</p><progress aria-label="Bezig met je opslag"></progress>`}</section>`;
  const gezien = async (dan) => { await api("/api/sterk/gezien", { method: "POST" }).catch(() => {}); dan(); };
  if ($("#ok")) $("#ok").onclick = () => gezien(renderOpslagMaken);
  if ($("#weg")) $("#weg").onclick = () => gezien(() => goHash("opslag"));
  if (b.fout || b.klaar) return;
  const klok = setInterval(async () => {
    if (location.hash !== "#opslagmaken") return clearInterval(klok);
    const nu = await api("/api/sterk").catch(() => null);
    if (nu?.bezig && (nu.bezig.fout || nu.bezig.klaar)) { clearInterval(klok); loopt(nu); }
  }, 2000);
  zetTimer(klok);
}
