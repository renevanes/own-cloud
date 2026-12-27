/** Berichten aan klanten. */
import { $, $$, busy, can, confirmDlg, dt, esc, formObj, root, setMsg, SEVERITY, toast } from "./basis.js";
import { rerender } from "./navigatie.js";
import { api } from "./sessie.js";

export async function berichten() {
  const r = await api("/v1/admin/announcements");
  const pagina = await api("/v1/admin/storingspagina");
  let customers = [];
  if (can("announcements") && can("customers.read")) customers = (await api("/v1/admin/customers?status=ready,payment_problem,provisioning,suspended&limit=500")).orders;
  const STATE = { actief: "ok", gepland: "", afgelopen: "" };
  const STATE_TEKST = { actief: "Actief", gepland: "Gepland", afgelopen: "Afgelopen" };
  root.innerHTML = `<h1>Berichten</h1><p class="lead">Berichten verschijnen in de app van je klanten: onderhoud, storingen of gewoon nieuws. Automatische berichten bij een ongezonde cloud staan hier ook.</p>
    ${can("announcements") ? `<details class="panel"${r.announcements.length ? "" : " open"}><summary><b>Nieuw bericht</b></summary>
      <form class="fields" id="f" style="margin-top:12px">
        <label>Titel<input name="title" required maxlength="140"></label>
        <label>Tekst<textarea name="body" required maxlength="5000"></textarea></label>
        <fieldset class="row" style="border:0;padding:0;margin:0"><legend class="hint">Soort</legend>
          ${Object.entries(SEVERITY).map(([k, l], i) => `<label class="check" style="flex:0 0 auto"><input type="radio" name="severity" value="${k}"${i === 0 ? " checked" : ""}> ${l}</label>`).join("")}</fieldset>
        <div class="row"><label>Vanaf <small>(leeg = meteen)</small><input type="datetime-local" name="startsAt"></label><label>Tot <small>(leeg = tot je het beëindigt)</small><input type="datetime-local" name="endsAt"></label></div>
        <fieldset style="border:0;padding:0;margin:0" class="fields"><legend class="hint">Voor wie</legend>
          <label class="check"><input type="radio" name="audience" value="all" checked> Alle klanten</label>
          ${pagina.groepen.length ? `<label class="check"><input type="radio" name="audience" value="groep"> Een klantgroep</label><select name="groepId" id="kiesgroep" aria-label="Klantgroep" hidden>${pagina.groepen.map((x) => `<option value="${esc(x.id)}">${esc(x.naam)}</option>`).join("")}</select>` : ""}
          <label class="check"><input type="radio" name="audience" value="orders"> Alleen bepaalde klanten</label>
          <div class="picklist" id="pick" hidden>${customers.map((o) => `<label class="check"><input type="checkbox" name="order" value="${esc(o.id)}"> ${esc(o.domain)} <small class="muted">${esc(o.customer.email)}</small></label>`).join("") || `<span class="muted">Geen actieve klanten.</span>`}</div>
        </fieldset>
        ${pagina.aan ? `<label class="check" id="opPagina" hidden><input type="checkbox" name="openbaar" checked> Ook op de openbare storingspagina</label>` : ""}
        <div class="row"><button class="btn primary">Plaatsen</button></div><p class="msg" id="m"></p>
      </form></details>` : ""}
    <h2>Alle berichten</h2>
    <ul class="list" data-per="4">${r.announcements.map((a) => `<li><div class="item"><span class="title">${esc(a.title)} ${a.auto ? `<span class="chip">automatisch</span>` : ""}</span>
      <span class="sub">${esc(SEVERITY[a.severity])} · ${a.orderIds ? `${a.orderIds.length === 1 ? "1 klant" : `${a.orderIds.length} klanten`}` : "alle klanten"} · ${dt(a.startsAt ?? a.createdAt)}${a.endsAt ? ` tot ${dt(a.endsAt)}` : ""}<br>${esc(a.body.slice(0, 240))}</span>
      <span class="end"><span class="chip ${STATE[a.state]}">${esc(STATE_TEKST[a.state] ?? a.state)}</span>${a.state !== "afgelopen" && can("announcements") ? `<button class="btn small" data-end="${esc(a.id)}">Beëindigen</button>` : ""}</span></div></li>`).join("") || `<li class="empty">Nog geen berichten.</li>`}</ul>
    <h2>Openbare storingspagina</h2><p class="hint">${pagina.aan ? `Iedereen kan op <a class="link" href="${esc(pagina.url)}" target="_blank" rel="noopener">${esc(pagina.url)}</a> zien of er een storing is, ook als de eigen cloud niet werkt.` : "Een pagina zonder inloggen waar klanten zien of er een storing of onderhoud is, ook als hun eigen cloud niet werkt. Alleen berichten aan alle klanten komen erop, en je kiest het per bericht."}</p>
    ${can("announcements") ? `<div class="actions"><button class="btn" id="pagina">${pagina.aan ? "Uitzetten" : "Aanzetten"}</button></div>` : ""}`;
  const pk = $("#pagina");
  if (pk) pk.onclick = () => busy(pk, async () => { await api("/v1/admin/storingspagina", { method: "PUT", body: { aan: !pagina.aan } }); rerender(); });
  const f = $("#f");
  if (f) {
    const bij = () => {
      const v = formObj(f), kg = $("#kiesgroep"), op = $("#opPagina");
      $("#pick").hidden = v.audience !== "orders";
      if (kg) kg.hidden = v.audience !== "groep";
      if (op) op.hidden = v.audience !== "all" || v.severity === "info";
    };
    $$("input[type=radio]", f).forEach((x) => { x.onchange = bij; });
    f.onsubmit = async (e) => {
      e.preventDefault();
      const v = formObj(f);
      const body = { title: v.title, body: v.body, severity: v.severity, startsAt: v.startsAt ? new Date(v.startsAt).getTime() : null, endsAt: v.endsAt ? new Date(v.endsAt).getTime() : null };
      if (v.audience === "orders") { body.audience = "orders"; body.orderIds = $$("input[name=order]:checked", f).map((x) => x.value); }
      else if (v.audience === "groep") body.groepId = v.groepId;
      else if (v.openbaar && v.severity !== "info") body.openbaar = true;
      await busy(f.querySelector("button.primary"), async () => {
        try { await api("/v1/admin/announcements", { body }); toast("Bericht geplaatst"); rerender(); } catch (err) { setMsg($("#m"), err.message); }
      });
    };
  }
  $$("[data-end]").forEach((b) => b.onclick = async () => {
    if (!(await confirmDlg("Bericht beëindigen?", "Klanten zien het bericht dan niet meer.", "Beëindigen"))) return;
    await busy(b, async () => { await api(`/v1/admin/announcements/${b.dataset.end}/end`, { body: {} }); rerender(); });
  });
}
