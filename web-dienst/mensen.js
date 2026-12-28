/** Uitnodigingen, medewerkers en het logboek. */
import { $, $$, AUDIT, busy, can, confirmDlg, day, dt, esc, formObj, me, ROLE_TEXT, root, setMsg, toast } from "./basis.js";
import { bladeren } from "./kort.js";
import { rerender, start } from "./navigatie.js";
import { api } from "./sessie.js";

export async function uitnodigingen() {
  const [r, offer] = await Promise.all([api("/v1/admin/invites"), can("offering") ? api("/v1/admin/bundles") : Promise.resolve({ bundles: [] })]);
  root.innerHTML = `<h1>Uitnodigingen</h1><p class="lead">Geef een code aan nieuwe klanten. Met de code komen ze in de app bij jou uit, met jouw huisstijl; je ziet bij elke klant met welke code hij kwam.</p><p class="hint">Wil je één persoon uitnodigen? Doe dat bij <a class="link" href="#/wachtlijst">Wachtlijst</a>: dan mag die ook meteen bestellen.</p>
    <form class="panel fields" id="f"><div class="row"><label>Waarvoor <small>(alleen voor jezelf)</small><input name="label" maxlength="80" placeholder="Bijvoorbeeld Buurtvereniging"></label>
      ${offer.bundles.length ? `<label>Bundel voorselecteren<select name="bundle"><option value="">Geen</option>${offer.bundles.map((b) => `<option value="${esc(b.id)}">${esc(b.title)}</option>`).join("")}</select></label>` : ""}</div>
      <div class="row"><label>Hoe vaak te gebruiken <small>(leeg = onbeperkt)</small><input name="maxUses" type="number" min="1"></label><label>Geldig tot <small>(leeg = altijd)</small><input name="expiresAt" type="date"></label></div>
      <div class="row"><button class="btn primary">Code maken</button></div><p class="msg" id="m"></p></form>
    <h2>Codes</h2><ul class="list">${r.invites.map((i) => `<li><div class="item"><span class="title mono" style="font-size:17px">${esc(i.display)}</span>
      <span class="sub">${i.label ? `${esc(i.label)} · ` : ""}${i.uses}${i.maxUses ? ` van ${i.maxUses}` : ""} keer gebruikt · ${i.orders === 1 ? "1 bestelling" : `${i.orders} bestellingen`}${i.bundle ? ` · bundel ${esc(i.bundle)}` : ""}${i.expiresAt ? ` · tot ${day(i.expiresAt)}` : ""}${i.reason ? `<br>${esc(i.reason)}` : ""}</span>
      <span class="end">${i.valid ? `<span class="chip ok">Geldig</span>` : `<span class="chip">Ongeldig</span>`}
      <span class="row" style="gap:6px"><button class="btn small" data-copy="${esc(i.display)}">Kopiëren</button>${!i.revokedAt ? `<button class="btn small danger" data-revoke="${esc(i.code)}">Intrekken</button>` : ""}</span></span></div></li>`).join("") || `<li class="empty">Nog geen codes.</li>`}</ul>`;
  $("#f").onsubmit = async (e) => {
    e.preventDefault();
    const v = formObj(e.target);
    const body = { label: v.label, bundle: v.bundle || undefined, maxUses: v.maxUses ? Number(v.maxUses) : undefined, expiresAt: v.expiresAt ? new Date(`${v.expiresAt}T23:59:59`).getTime() : undefined };
    await busy(e.submitter, async () => {
      try { const x = await api("/v1/admin/invites", { body }); toast(`Code ${x.invite.display} gemaakt`); rerender(); } catch (err) { setMsg($("#m"), err.message); }
    });
  };
  $$("[data-copy]").forEach((b) => b.onclick = async () => { try { await navigator.clipboard.writeText(b.dataset.copy); toast("Gekopieerd"); } catch { toast(b.dataset.copy); } });
  $$("[data-revoke]").forEach((b) => b.onclick = async () => {
    if (!(await confirmDlg("Code intrekken?", "Nieuwe klanten kunnen hem dan niet meer gebruiken. Bestaande klanten merken er niets van.", "Intrekken", true))) return;
    await busy(b, async () => { await api(`/v1/admin/invites/${b.dataset.revoke}`, { method: "DELETE" }); rerender(); });
  });
}

export async function medewerkers() {
  const r = await api("/v1/admin/staff");
  root.innerHTML = `<h1>Medewerkers</h1><p class="lead">Wie mag wat. Iedereen logt in met een code per mail én een vingerafdruk of authenticator-app.</p>
    <ul class="list">${r.staff.map((s) => `<li><div class="item"><span class="title">${esc(s.name || s.email)}${s.id === me.staff.id ? " (jij)" : ""}</span>
      <span class="sub">${esc(s.email)} · ${s.totp || s.devices.length ? [s.totp ? "authenticator-app" : "", s.devices.length ? `${s.devices.length === 1 ? "1 toestel" : `${s.devices.length} toestellen`}` : ""].filter(Boolean).join(" + ") : "nog niet ingelogd"}${s.lastLoginAt ? ` · laatst ${dt(s.lastLoginAt)}` : ""}</span>
      <span class="end"><select data-role="${esc(s.id)}" aria-label="Rol van ${esc(s.email)}">${r.roles.map((x) => `<option value="${x.id}"${x.id === s.role ? " selected" : ""}>${esc(x.label)}</option>`).join("")}</select>
      <span class="row" style="gap:6px"><button class="btn small" data-reset="${esc(s.id)}" data-email="${esc(s.email)}">Tweede stap wissen</button><button class="btn small danger" data-remove="${esc(s.id)}" data-email="${esc(s.email)}">Verwijderen</button></span></span></div></li>`).join("")}</ul>
    <h2>Iemand uitnodigen</h2><form class="panel fields" id="f">
      <div class="row"><label>E-mailadres<input name="email" type="email" required></label><label>Naam <small>(mag leeg)</small><input name="name" maxlength="80"></label></div>
      <fieldset style="border:0;padding:0;margin:0" class="fields"><legend class="hint">Rol</legend>${r.roles.map((x, i) => `<label class="check"><input type="radio" name="role" value="${x.id}"${i === 2 ? " checked" : ""}> <span><b>${esc(x.label)}</b> — <span class="muted">${esc(ROLE_TEXT[x.id])}</span></span></label>`).join("")}</fieldset>
      <div class="row"><button class="btn primary">Uitnodigen</button></div><p class="msg" id="m"></p></form>`;
  $("#f").onsubmit = async (e) => {
    e.preventDefault();
    await busy(e.submitter, async () => {
      try { await api("/v1/admin/staff", { body: formObj(e.target) }); toast("Uitgenodigd; er is een mail verstuurd"); rerender(); } catch (err) { setMsg($("#m"), err.message); }
    });
  };
  $$("[data-role]").forEach((sel) => sel.onchange = async () => {
    try { await api(`/v1/admin/staff/${sel.dataset.role}`, { method: "PATCH", body: { role: sel.value } }); toast("Rol gewijzigd"); if (sel.dataset.role === me.staff.id) return start(); }
    catch (err) { toast(err.message, true); }
    rerender();
  });
  $$("[data-remove]").forEach((b) => b.onclick = async () => {
    if (!(await confirmDlg("Medewerker verwijderen?", `${b.dataset.email} kan dan meteen niet meer in het beheer.`, "Verwijderen", true))) return;
    await busy(b, async () => { await api(`/v1/admin/staff/${b.dataset.remove}`, { method: "DELETE" }); rerender(); });
  });
  $$("[data-reset]").forEach((b) => b.onclick = async () => {
    if (!(await confirmDlg("Tweede stap wissen?", `Telefoon kwijt? ${b.dataset.email} wordt uitgelogd en stelt bij de volgende keer inloggen opnieuw een vingerafdruk of authenticator-app in.`, "Wissen", true))) return;
    await busy(b, async () => { await api(`/v1/admin/staff/${b.dataset.reset}/reset`, { body: {} }); toast("Gewist"); rerender(); });
  });
}

export async function logboek() {
  let before = null;
  root.innerHTML = `<h1>Logboek</h1><p class="lead">Alles wat medewerkers in het beheer doen: wie, wat en wanneer.</p><ul class="events" id="log"></ul><p><button class="btn" id="more">Meer laden</button></p>`;
  const more = async () => {
    const r = await api(`/v1/admin/audit?limit=100${before ? `&before=${before}` : ""}`);
    $("#log").insertAdjacentHTML("beforeend", r.entries.map((e) => `<li><time>${dt(e.at)}</time><b>${esc(e.staff ?? "systeem")}</b> — ${esc(AUDIT[e.action] ?? e.action)}${e.target ? ` <span class="mono">${esc(e.target)}</span>` : ""}${e.detail ? ` <code>${esc(typeof e.detail === "string" ? e.detail : JSON.stringify(e.detail)).slice(0, 300)}</code>` : ""}</li>`).join(""));
    if (r.entries.length) before = r.entries[r.entries.length - 1].id;
    $("#more").hidden = r.entries.length < 100;
    if (!$("#log").children.length) $("#log").innerHTML = `<li class="muted">Nog niets.</li>`;
  };
  $("#more").onclick = () => busy($("#more"), async () => {
    // Op de telefoon staat het logboek per bladzijde: na het bijladen de bladzijden opnieuw indelen.
    $(".blader")?.remove();
    await more();
    bladeren($("#log"));
  });
  await more();
}
