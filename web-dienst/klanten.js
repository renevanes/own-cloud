/** Klanten, één klant met zijn betalingen, en herroepingen. */
import { PROVIDER_NAME } from "./aanbod.js";
import { beheerFeit, beheerWissel, herstartKnop, herstartKnoppen } from "./beheerd.js";
import { $, $$, busy, bytes, can, confirmDlg, dateStr, day, dt, errorBox, esc, euro, formDlg, formObj, healthDot, PAY_STATUS, root, statusChip, toast } from "./basis.js";
import { klantWerk } from "./clouds.js";
import { icoon } from "./iconen.js";
import { counts, gereedschap, renderNav, rerender } from "./navigatie.js";
import { klantRegels } from "./regels.js";
import { ruimteKlant } from "./ruimte.js";
import { api } from "./sessie.js";

export async function klanten() {
  const q = new URLSearchParams(location.hash.split("?")[1] ?? "");
  const params = new URLSearchParams();
  for (const k of ["q", "status", "health"]) if (q.get(k)) params.set(k, q.get(k));
  const r = await api(`/v1/admin/customers?${params}`);
  const opts = Object.entries(r.statusLabels).map(([k, v]) => `<option value="${k}"${q.get("status") === k ? " selected" : ""}>${esc(v)}</option>`).join("");
  root.innerHTML = `<h1>Klanten</h1><p class="lead">${r.total === 1 ? "1 bestelling" : `${r.total} bestellingen`}. Zoek op e-mailadres, domein, ordernummer of uitnodigingscode.</p>
    <form class="row" id="f" role="search">
      <label>Zoeken<input name="q" type="search" value="${esc(q.get("q") ?? "")}" placeholder="Bijvoorbeeld bakkerij.nl"></label>
      <label>Status<select name="status"><option value="">Alle</option>${opts}</select></label>
      <label class="check" style="flex:0 0 auto;align-self:center"><input type="checkbox" name="health" value="problem"${q.get("health") ? " checked" : ""}> Alleen problemen</label>
      <button class="btn">Zoeken</button>
    </form>
    <ul class="list" style="margin-top:16px">${r.orders.map((o) => `<li><a href="#/klant/${esc(o.id)}">
      <span class="title">${healthDot(o.health)}${esc(o.domain)}</span>
      <span class="sub">${esc(o.customer.email)} · ${esc(o.bundleTitle)}${o.beheerd ? " · wij beheren" : ""} · ${o.users === 1 ? "1 gebruiker" : `${o.users} gebruikers`}${o.openTickets ? ` · ${o.openTickets} open hulpvraag` : ""}</span>
      <span class="end">${statusChip(o.status, o.statusLabel)}<small class="muted">${euro(o.amount)} p/m</small></span></a></li>`).join("") || `<li class="empty">Niets gevonden.</li>`}</ul>`;
  $("#f").onsubmit = (e) => {
    e.preventDefault();
    const v = formObj(e.target);
    const p = new URLSearchParams(Object.entries(v).filter(([, x]) => x));
    location.hash = `#/klanten${p.toString() ? `?${p}` : ""}`;
  };
}

export async function klant(id) {
  const d = await api(`/v1/admin/orders/${encodeURIComponent(id)}`);
  const o = d.order;
  const h = d.health;
  const a = d.actions;
  let html = `<p><a class="link" href="#/klanten">${icoon("links", "klein")} Alle klanten</a></p>
    <h1>${esc(o.domain)}</h1><p class="lead">${statusChip(o.status, o.statusLabel)} ${o.error ? `<span class="muted">${esc(o.error)}</span>` : ""}</p>`;
  if (a) {
    const btns = [
      a.suspend && `<button class="btn" data-act="suspend">Opschorten</button>`,
      a.resume && `<button class="btn primary" data-act="resume">Hervatten</button>`,
      a.retry && `<button class="btn primary" data-act="retry">Opnieuw proberen</button>`,
      a.cancel && `<button class="btn danger" data-act="cancel">Opzeggen</button>`,
      a.cleanup && `<button class="btn danger" data-act="cleanup">Opruimen…</button>`,
      a.adres && `<button class="btn danger" data-act="adres">Gratis adres teruggeven…</button>`,
    ].filter(Boolean);
    if (btns.length) html += `<div class="actions">${btns.join("")}</div>`;
  }
  html += `<div class="split"><section><h2>Klant en abonnement</h2><dl class="facts">
    <dt>Klant</dt><dd>${esc(o.customer.email)}</dd>
    <dt>Bundel</dt><dd>${esc(o.bundleTitle)}</dd>${beheerFeit(gereedschap, o)}
    <dt>Maandbedrag</dt><dd>${euro(o.amount)} (incl. btw)</dd>
    <dt>Gebruikers</dt><dd>${o.users}${o.extraUsers ? ` (waarvan ${o.extraUsers} extra)` : ""}</dd>
    <dt>Besteld</dt><dd>${dt(o.createdAt)}</dd>
    <dt>Betaald</dt><dd>${dt(o.paidAt)}</dd>
    ${o.jaar ? `<dt>Een jaar vast</dt><dd>Tot ${dateStr(o.jaar.tot)}, ${euro(o.jaar.totaal)} vooruit betaald</dd>` : ""}
    ${o.endsAt ? `<dt>Loopt tot</dt><dd>${dateStr(o.endsAt)}</dd>` : ""}
    ${o.inviteCode ? `<dt>Uitnodiging</dt><dd class="mono">${esc(o.inviteCode)}</dd>` : ""}
    <dt>Bestelling</dt><dd class="mono">${esc(o.id)}</dd>
  </dl></section><section><h2>Gezondheid van de cloud</h2>`;
  if (!h) html += `<p class="muted">De cloud heeft zich nog niet gemeld. Dat gebeurt zodra de klant hem gestart heeft.</p>`;
  else html += `<p>${healthDot(h)}<b>${h.flagged ? (h.flagReason === "silent" ? "Meldt zich niet meer" : "Probleem") : h.healthy ? "Gezond" : "Niet gezond"}</b></p>
    ${h.problems.length ? `<div class="note ${h.flagged ? "bad" : "warn"}">${h.problems.map(esc).join("<br>")}</div>` : ""}
    <dl class="facts"><dt>Laatste melding</dt><dd>${dt(h.reportedAt)}</dd><dt>Versie</dt><dd>${esc(h.version ?? "—")}</dd>
    <dt>Opslag in gebruik</dt><dd>${bytes(h.storageUsedBytes)}</dd><dt>Gebruikers</dt><dd>${h.users ?? "—"}</dd>
    <dt>Servers</dt><dd>${h.nodes.map((n) => `${esc(n.id)} (${esc(n.region)}): ${esc(n.status)}`).join("<br>") || "—"}</dd></dl>`;
  html += `<p class="hint">Je ziet alleen techniek. Mail, agenda en foto's van de klant staan niet in dit beheer.</p></section></div>`;

  if (d.costs) {
    const c = d.costs;
    html += `<h2>Kosten en marge</h2><dl class="facts"><dt>Prijs excl. btw</dt><dd>${euro(c.price.excl)}</dd>
      <dt>Geschatte kosten</dt><dd>${c.cost ? euro(c.cost.total) : "onbekend"}${c.cost?.unknownSizes?.length ? ` <small class="muted">(geen prijs voor ${esc(c.cost.unknownSizes.join(", "))})</small>` : ""}</dd>
      <dt>Marge</dt><dd class="${c.margin && Number(c.margin) < 0 ? "neg" : ""}">${euro(c.margin)}</dd></dl>
      <div class="actions"><button class="btn small" id="servers">Servers bij Scaleway bekijken</button></div><div id="serverList"></div>`;
  }
  html += `<h2>Groep en notities</h2><div id="werk"></div><h2>Regels</h2><div id="regels"></div><h2>Ruimte</h2><div id="ruimte"></div>`;
  html += `<h2>Klaarzetten</h2><ol class="progress">${d.steps.map((s) => `<li class="${esc(s.state)}"><span class="pip" aria-hidden="true"></span><span>${esc(s.label)}</span>${s.detail ? `<span class="det">${esc(s.detail)}</span>` : ""}</li>`).join("")}</ol>`;
  const t = d.technical;
  html += `<h2>Techniek</h2><dl class="facts"><dt>Scaleway-project</dt><dd class="mono">${esc(t.projectId ?? "—")}</dd><dt>Toegangssleutel</dt><dd class="mono">${esc(t.apiKey ?? "—")}</dd>
    <dt>Maildomein</dt><dd class="mono">${esc(t.mailDomain ?? "—")}</dd><dt>Pakket</dt><dd>${t.kitReady ? `klaar (${t.kitUsers} gebruikers)` : "nog niet"}</dd>
    <dt>Plaatsing</dt><dd>${t.placement.map((p) => `${esc(p.size)} in ${esc(p.region)}${p.provider && p.provider !== "scaleway" ? ` bij ${esc(PROVIDER_NAME[p.provider] ?? p.provider)}` : ""} (${p.kind === "witness" ? "witness" : "gegevens"})`).join("<br>")}</dd></dl>`;

  if (d.billing && !d.billing.error) {
    const b = d.billing;
    html += `<h2>Betalingen</h2>${b.outstanding ? `<div class="note warn">Openstaand: ${euro(b.outstanding)}${can("money") ? ` <button class="btn small" id="afboeken">Al betaald? Afboeken…</button>` : ""}</div>` : ""}
      <p class="muted">${b.mandate ? `Betaalmethode: ${esc(b.mandate.label)}. ` : ""}${b.nextPaymentDate ? `Volgende incasso: ${dateStr(b.nextPaymentDate)}.` : ""}</p>
      <ul class="list">${b.payments.map((p) => `<li><div class="item"><span class="title">${euro(p.amount)} · ${esc(PAY_STATUS[p.status] ?? p.status)}</span><span class="sub">${dateStr(p.date)} · ${esc(p.description)}</span>
        <span class="end">${p.invoiceId && can("money") ? `<button class="btn small" data-invoice="${esc(p.invoiceId)}">Factuur</button>` : ""}${p.status === "paid" && can("refund") ? `<button class="btn small" data-refund="${esc(p.id)}" data-amount="${esc(p.amount.value)}">Terugbetalen</button>` : ""}</span></div></li>`).join("") || `<li class="empty">Nog geen betalingen.</li>`}</ul>`;
  } else if (d.billing?.error) html += `<h2>Betalingen</h2>${errorBox(d.billing.error)}`;

  if (d.tickets?.length) html += `<h2>Hulpvragen</h2><ul class="list">${d.tickets.map((x) => `<li><a href="#/hulpvraag/${esc(x.id)}"><span class="title">${esc(x.subject)}</span><span class="sub">${dt(x.updatedAt)}</span><span class="end"><span class="chip ${x.status === "open" ? "warn" : ""}">${esc(x.statusLabel)}</span></span></a></li>`).join("")}</ul>`;
  if (d.otherOrders.length) html += `<h2>Andere bestellingen van deze klant</h2><ul class="list">${d.otherOrders.map((x) => `<li><a href="#/klant/${esc(x.id)}"><span class="title">${esc(x.domain)}</span><span class="sub">${esc(x.bundleTitle)}</span><span class="end">${statusChip(x.status, x.statusLabel)}</span></a></li>`).join("")}</ul>`;
  html += `<h2>Gebeurtenissen</h2><ul class="events">${d.events.slice(0, 40).map((e) => `<li><time>${dt(e.at)}</time>${esc(e.kind)}${e.detail ? ` <code>${esc(e.detail.slice(0, 200))}</code>` : ""}</li>`).join("") || `<li class="muted">Nog niets.</li>`}</ul>`;
  root.innerHTML = html;
  beheerWissel(gereedschap, o);
  await klantWerk(gereedschap, o, $("#werk"));
  await klantRegels(gereedschap, o, $("#regels"));
  await ruimteKlant(gereedschap, o, $("#ruimte"));

  const ACT = {
    suspend: ["Opschorten?", `De toegangssleutel van ${o.domain} wordt ingetrokken en de servers gaan uit. De gegevens blijven bewaard. De klant krijgt een mail.`, "Opschorten", true],
    resume: ["Hervatten?", "De klant krijgt een nieuwe sleutel; de app zet de servers weer aan.", "Hervatten", false],
    retry: ["Opnieuw proberen?", "Het klaarzetten gaat verder bij de stap die misging.", "Opnieuw proberen", false],
    cancel: ["Opzeggen?", `Het abonnement van ${o.domain} stopt meteen bij Mollie. Alles blijft werken tot het einde van de betaalde maand, of van het jaar dat de klant vastlegde. De klant krijgt een mail.`, "Opzeggen", true],
  };
  $$("[data-act]").forEach((btn) => btn.onclick = async () => {
    const act = btn.dataset.act;
    if (act === "cleanup") return cleanup(o, btn);
    if (act === "adres") return releaseAdres(o, btn);
    const [title, text, yes, danger] = ACT[act];
    if (!(await confirmDlg(title, text, yes, danger))) return;
    await busy(btn, async () => { await api(`/v1/admin/orders/${o.id}/${act}`, { body: {} }); toast("Gedaan"); rerender(); });
  });
  $$("[data-invoice]").forEach((btn) => btn.onclick = () => showInvoice(btn.dataset.invoice, btn));
  $$("[data-refund]").forEach((btn) => btn.onclick = () => refund(btn.dataset.refund, btn.dataset.amount, btn));
  const af = $("#afboeken");
  if (af) af.onclick = async () => {
    const v = await formDlg("Achterstand afboeken?", `Heeft ${o.domain} de mislukte incasso's buiten de app om betaald (bijvoorbeeld per overschrijving)? Dan boek je ze hier af en staat de klant weer op "klaar". Er komt geen factuur; die maak je zelf.`,
      `<label>Notitie <small>(bijv. datum en kenmerk van de overschrijving)</small><input name="note" maxlength="200"></label>`, "Afboeken");
    if (!v) return;
    await busy(af, async () => { const r = await api(`/v1/admin/orders/${o.id}/afboeken`, { body: { note: v.note } }); toast(`${r.settled === 1 ? "1 incasso" : `${r.settled} incasso's`} afgeboekt`); rerender(); });
  };
  const sv = $("#servers");
  if (sv) sv.onclick = () => busy(sv, async () => {
    const s = await api(`/v1/admin/orders/${o.id}/servers`);
    $("#serverList").innerHTML = `<p class="muted">${s.running} draaiend, ${s.allowed ?? "?"} toegestaan (bundel + 1 reserve)${s.runningCost ? `; draaiend ca. ${euro(s.runningCost)} per maand` : ""}.</p>
      <div class="table-wrap"><table class="data"><thead><tr><th>Naam</th><th>Zone</th><th>Soort</th><th>Status</th></tr></thead><tbody>
      ${s.servers.map((x) => `<tr><td>${esc(x.name || x.id)}</td><td>${x.provider && x.provider !== "scaleway" ? `${esc(PROVIDER_NAME[x.provider] ?? x.provider)} ` : ""}${esc(x.zone)}</td><td>${esc(x.type ?? "—")}</td><td>${esc(x.state)}${herstartKnop(gereedschap, o, x)}</td></tr>`).join("") || `<tr><td colspan="4" class="muted">Geen servers in dit project.</td></tr>`}</tbody></table></div>`;
    herstartKnoppen(gereedschap, o, $("#serverList"), s.running);
  });
}

async function cleanup(o, btn) {
  const plan = await busy(btn, () => api(`/v1/admin/orders/${o.id}/cleanup`, { body: {} }));
  if (!plan) return;
  const text = `Dit gebeurt:\n• ${plan.result.plan.join("\n• ")}\n\nDaarna zelf doen:\n• ${plan.result.manual.join("\n• ")}`;
  if (!(await confirmDlg(`${o.domain} opruimen?`, text, "Opruimen", true))) return;
  await busy(btn, async () => { await api(`/v1/admin/orders/${o.id}/cleanup`, { body: { sure: true } }); toast("Opgeruimd"); rerender(); });
}

async function releaseAdres(o, btn) {
  const plan = await busy(btn, () => api(`/v1/admin/orders/${o.id}/adres-vrijgeven`, { body: {} }));
  if (!plan) return;
  if (!(await confirmDlg(`${o.domain} teruggeven?`, `Dit gebeurt:\n• ${plan.result.plan.join("\n• ")}\n\nDe klant kan het adres daarna niet meer meenemen naar een andere aanbieder.`, "Teruggeven", true))) return;
  await busy(btn, async () => { const r = await api(`/v1/admin/orders/${o.id}/adres-vrijgeven`, { body: { sure: true } }); toast(r.result.done.join(" ")); rerender(); });
}

export async function showInvoice(id, btn) {
  await busy(btn, async () => {
    const r = await api(`/v1/admin/invoices/${encodeURIComponent(id)}`, { raw: true });
    $("#viewerFrame").srcdoc = await r.text();
    $("#viewer").showModal();
  });
}

export async function refund(paymentId, max, btn) {
  const v = await formDlg("Terugbetalen", `Via Mollie terug naar de klant. Hooguit ${euro(max)}. Dit kan niet ongedaan worden gemaakt.`,
    `<label>Bedrag in € <small>(leeg = alles wat nog kan)</small><input name="amount" inputmode="decimal" placeholder="${esc(Number(max).toLocaleString("nl-NL", { minimumFractionDigits: 2, useGrouping: false }))}"></label>
     <label>Omschrijving voor de klant <small>(mag leeg)</small><input name="description" maxlength="140"></label>`, "Terugbetalen");
  if (!v) return;
  const { amount, description } = v;
  await busy(btn, async () => {
    const r = await api(`/v1/admin/payments/${encodeURIComponent(paymentId)}/refund`, { body: { amount: amount || undefined, description: description || undefined } });
    toast(`${euro(r.refund.amount)} wordt terugbetaald`);
    rerender();
  });
}

export async function herroepingen() {
  const { herroepingen: rows } = await api("/v1/admin/herroepingen");
  counts.herroepingen = rows.filter((r) => ["ontvangen", "uitvoeren"].includes(r.status)).length;
  renderNav("herroepingen");
  root.innerHTML = `<h1>Herroepingen</h1><p class="lead">Klanten mogen hun bestelling 14 dagen zonder reden ontbinden. Uit de app gaat dat vanzelf. Via de openbare pagina kijk jij of het echt de klant is.</p>
    <ul class="list">${rows.map((r) => `<li><div class="item"><span class="title"><a class="link" href="#/klant/${esc(r.orderId)}">${esc(r.domain)}</a></span>
      <span class="sub">${esc(r.naam)} · ${esc(r.email)} · ${esc(r.kenmerk)}<br>${dt(r.receivedAt)} · ${r.via === "app" ? "in de app" : "via de openbare pagina"}${r.opTijd ? "" : " · na de bedenktijd"}${r.bevestigdAt ? "" : " · bevestiging nog niet verstuurd"}${r.note ? `<br>${esc(r.note)}` : ""}</span>
      <span class="end"><span class="chip ${r.status === "verwerkt" ? "ok" : r.status === "afgesloten" ? "" : "warn"}">${esc(r.statusLabel)}</span>
        ${r.status === "verwerkt" ? `<small class="muted">${euro(r.refunded)} terug</small>` : r.status === "afgesloten" ? "" : `<small class="muted">Geld terug vóór ${day(r.uiterlijk)}</small>`}
        ${can("refund") && r.status === "ontvangen" ? `<button class="btn small primary" data-doe="${esc(r.id)}">Uitvoeren</button><button class="btn small" data-niet="${esc(r.id)}">Niet uitvoeren</button>` : ""}</span></div></li>`).join("") || `<li class="empty">Nog geen herroepingen.</li>`}</ul>`;
  $$("[data-doe]").forEach((btn) => btn.onclick = async () => {
    const r = rows.find((x) => x.id === btn.dataset.doe);
    if (!(await confirmDlg("Herroeping uitvoeren?", `Het abonnement van ${r.domain} stopt vandaag en de klant krijgt alles terug wat er is betaald. Dit kan niet ongedaan worden gemaakt. Weet je zeker dat de klant dit zelf heeft gevraagd?`, "Uitvoeren", true))) return;
    await busy(btn, async () => { const x = await api(`/v1/admin/herroepingen/${r.id}/uitvoeren`, { body: {} }); toast(x.status === "verwerkt" ? "Uitgevoerd" : "Dat lukte nog niet; de Dienst probeert het vanzelf opnieuw"); rerender(); });
  });
  $$("[data-niet]").forEach((btn) => btn.onclick = async () => {
    const v = await formDlg("Niet uitvoeren?", "Alleen als de klant dit niet zelf heeft gevraagd, of als de bedenktijd voorbij was. Laat het de klant zelf ook weten.", `<label>Reden<input name="note" required minlength="5" maxlength="500"></label>`, "Afsluiten");
    if (v) await busy(btn, async () => { await api(`/v1/admin/herroepingen/${btn.dataset.niet}/afsluiten`, { body: { note: v.note } }); toast("Afgesloten"); rerender(); });
  });
}
