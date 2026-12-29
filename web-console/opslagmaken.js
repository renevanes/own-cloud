/** Beheer maakt zelf opslag bij je aanbieder, met een sterke sleutel die niet naar je cloud gaat (src/console/opslaglaten.ts en sterk.ts). */
import { $, api, busy, esc, eur, formMsg, root } from "./basis.js";
import { zetTimer } from "./stand.js";
import { koppelSleutel, sleutelUit, sleutelVak } from "./sterkesleutel.js";
import { goHash } from "./terug.js";

/** Wat je koos, ook als het scherm opnieuw getekend wordt. */
const keuze = { id: "", plek: "", doel: "backup", anders: false };

export async function renderOpslagMaken() {
  const r = await api("/api/sterk");
  if (r.bezig) return loopt(r);
  const a = r.aanbod.find((x) => x.id === keuze.id) ?? r.aanbod[0], plek = a.plekken.find((p) => p.id === keuze.plek) ?? a.plekken[0];
  Object.assign(keuze, { id: a.id, plek: plek.id });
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
      ${sleutelVak(a, r.kan, keuze.anders)}
      <p class="msg" role="status"></p>
      <div class="actions" style="margin:0"><button class="btn primary">Opslag maken</button><button type="button" class="btn quiet" id="back">Terug</button></div>
    </form></section>`;
  const f = $("#f"), opnieuw = () => void renderOpslagMaken().catch((e) => formMsg(f, e.message));
  $("#back").onclick = () => goHash("opslag");
  f.id.onchange = () => { Object.assign(keuze, { id: f.id.value, plek: "", anders: false }); opnieuw(); };
  f.plek.onchange = () => { keuze.plek = f.plek.value; };
  f.querySelectorAll("[name=doel]").forEach((x) => { x.onchange = () => { keuze.doel = f.doel.value; }; });
  koppelSleutel(f, a, () => { keuze.anders = true; opnieuw(); }, opnieuw);
  f.onsubmit = async (e) => {
    e.preventDefault(); formMsg(f, "", true);
    try { await busy($("button.primary", f), () => api("/api/sterk/opslag", { method: "POST", body: { id: a.id, plek: f.plek.value, doel: f.doel.value, ...sleutelUit(f, a, keuze.anders) } })); keuze.anders = false; opnieuw(); }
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
