/** Geld en kosten. */
import { $, $$, busy, can, dateStr, dt, esc, euro, formObj, KIND, monthName, PAY_STATUS, root, setMsg, toast } from "./basis.js";
import { refund, showInvoice } from "./klanten.js";
import { rerender } from "./navigatie.js";
import { api } from "./sessie.js";

export async function geld(tab) {
  tab = tab || "betalingen";
  const tabs = [["betalingen", "Betalingen"], ["facturen", "Facturen"], ["achterstand", "Achterstanden"], ["omzet", "Omzet"]];
  let html = `<h1>Geld</h1><nav class="tabs" aria-label="Onderdeel">${tabs.map(([k, l]) => `<a href="#/geld/${k}"${k === tab ? ' aria-current="page"' : ""}>${l}</a>`).join("")}</nav>`;
  if (tab === "betalingen") {
    const r = await api("/v1/admin/payments?limit=300");
    html += `<p class="lead">Eerste betalingen, maandelijkse incasso's en betaalde achterstanden (zonder de controlebetalingen van € 0,01).</p>
      <div class="table-wrap"><table class="data"><thead><tr><th>Datum</th><th>Klant</th><th>Soort</th><th>Status</th><th class="num">Bedrag</th><th class="num">Terug</th><th><span class="sr">Doen</span></th></tr></thead><tbody>
      ${r.payments.map((p) => `<tr><td>${dt(p.paidAt ?? p.createdAt)}</td><td><a class="link" href="#/klant/${esc(p.orderId)}">${esc(p.domain)}</a><br><small class="muted">${esc(p.email)}</small></td>
        <td>${esc(KIND[p.kind] ?? p.kind ?? "")}</td><td>${esc(PAY_STATUS[p.status] ?? p.status)}${p.settledBy ? "<br><small class=muted>alsnog betaald</small>" : ""}</td>
        <td class="num">${euro(p.amount)}</td><td class="num">${Number(p.refunded) ? euro(p.refunded) : ""}</td>
        <td>${p.invoice ? `<button class="btn small" data-invoice="${esc(p.invoice.id)}">${esc(p.invoice.number)}</button> ` : ""}${Number(p.refundable) > 0 && can("refund") ? `<button class="btn small" data-refund="${esc(p.id)}" data-amount="${esc(p.refundable)}">Terugbetalen</button>` : ""}</td></tr>`).join("") || `<tr><td colspan="7" class="muted">Nog geen betalingen.</td></tr>`}
      </tbody></table></div>`;
  } else if (tab === "facturen") {
    const r = await api("/v1/admin/invoices");
    html += `<p class="lead">Alle facturen, nieuwste eerst. Neem ze mee in je boekhouding.</p><ul class="list">${r.invoices.map((i) => `<li><div class="item"><span class="title">${esc(i.number)} · ${euro(i.amount)}</span>
      <span class="sub">${dateStr(i.date)} · ${esc(i.domain)} · ${esc(i.email)}</span><span class="end"><button class="btn small" data-invoice="${esc(i.id)}">Bekijken</button></span></div></li>`).join("") || `<li class="empty">Nog geen facturen.</li>`}</ul>`;
  } else if (tab === "achterstand") {
    const r = await api("/v1/admin/arrears");
    html += `<p class="lead">Klanten bij wie iets openstaat of de incasso is gestopt. De cloud blijft werken; de klant kan zelf betalen in de app. Opschorten doe je bij de klant.</p>
      <ul class="list">${r.orders.map((o) => `<li><a href="#/klant/${esc(o.id)}"><span class="title">${esc(o.domain)}</span><span class="sub">${esc(o.email)}${o.since ? ` · sinds ${dt(o.since)}` : ""}${o.failedPayments.length ? ` · ${o.failedPayments.length === 1 ? "1 mislukte incasso" : `${o.failedPayments.length} mislukte incasso's`}` : ""}${o.incassoStil ? " · incasso gestopt" : ""}</span>
      <span class="end"><span class="chip warn">${euro(o.outstanding)}</span></span></a></li>`).join("") || `<li class="empty">Geen achterstanden.</li>`}</ul>`;
  } else {
    const r = await api("/v1/admin/revenue?months=24");
    html += `<p class="lead">Ontvangen per maand (op de dag van betalen), met de btw (${Number(r.vatPercent).toLocaleString("nl-NL")}%) apart en min terugbetalingen.</p>
      <div class="table-wrap"><table class="data"><thead><tr><th>Maand</th><th class="num">Betalingen</th><th class="num">Incl. btw</th><th class="num">Btw</th><th class="num">Excl. btw</th><th class="num">Terugbetaald</th><th class="num">Netto</th></tr></thead><tbody>
      ${r.months.map((m) => `<tr><td>${monthName(m.month)}</td><td class="num">${m.count}</td><td class="num">${euro(m.incl)}</td><td class="num">${euro(m.vat)}</td><td class="num">${euro(m.excl)}</td><td class="num">${Number(m.refunded) ? euro(m.refunded) : ""}</td><td class="num"><b>${euro(m.net)}</b></td></tr>`).join("") || `<tr><td colspan="7" class="muted">Nog geen omzet.</td></tr>`}
      </tbody></table></div>`;
  }
  root.innerHTML = html;
  $$("[data-invoice]").forEach((b) => b.onclick = () => showInvoice(b.dataset.invoice, b));
  $$("[data-refund]").forEach((b) => b.onclick = () => refund(b.dataset.refund, b.dataset.amount, b));
}

export async function kosten() {
  const r = await api("/v1/admin/costs");
  // Wat in je pakketten zit staat vooraan; op de telefoon gaat de lijst per bladzijde.
  const formaten = Object.entries(r.table.servers).sort(([a], [b]) => r.inAanbod.includes(b) - r.inAanbod.includes(a));
  root.innerHTML = `<h1>Kosten</h1><p class="lead">Geschatte maandkosten per klant naast wat de klant betaalt, excl. btw. Jouw eigen tijd en de server van de Dienst zitten er niet in. De echte facturen kunnen afwijken.</p>
    <div class="cards"><div class="card"><span class="muted">Prijs, samen</span><span class="big">${euro(r.totals.priceExcl)}</span></div>
      <div class="card"><span class="muted">Kosten, samen</span><span class="big">${euro(r.totals.cost)}</span></div>
      <div class="card ${Number(r.totals.margin) < 0 ? "bad" : ""}"><span class="muted">Marge per maand</span><span class="big">${euro(r.totals.margin)}</span></div></div>
    <h2 class="alleen-tel">Per klant</h2>
    <div class="table-wrap"><table class="data"><thead><tr><th>Klant</th><th>Bundel</th><th class="num">Prijs excl.</th><th class="num">Kosten</th><th class="num">Marge</th></tr></thead><tbody>
    ${r.orders.map((o) => `<tr><td><a class="link" href="#/klant/${esc(o.id)}">${esc(o.domain)}</a></td><td>${esc(o.bundle)}</td><td class="num">${euro(o.price.excl)}</td><td class="num">${o.cost ? euro(o.cost.total) : "?"}</td><td class="num ${Number(o.margin) < 0 ? "neg" : ""}">${euro(o.margin)}</td></tr>`).join("") || `<tr><td colspan="5" class="muted">Nog geen actieve klanten.</td></tr>`}
    </tbody></table></div>
    <h2>Prijzen die we aannemen</h2><p class="hint">Wat je zelf betaalt, excl. btw, per maand. Vergelijk ze met je eigen factuur; de marge rekent hiermee.</p>
    ${can("offering") ? `<form class="panel fields" id="cf">
      <div class="table-wrap"><table class="data"><thead><tr><th>Serverformaat</th><th class="num">€ per maand</th><th class="num">Jaar vooruit</th></tr></thead><tbody>
      ${formaten.map(([k, v]) => `<tr><td class="mono">${esc(k)}</td><td class="num"><input name="s:${esc(k)}" aria-label="${esc(k)}, € per maand" value="${esc(v)}" inputmode="decimal" style="max-width:5.6em"></td><td class="num"><input name="j:${esc(k)}" aria-label="${esc(k)}, € per maand bij een jaar vooruit" value="${esc(r.table.serversJaar?.[k] ?? "")}" inputmode="decimal" style="max-width:5.6em"></td></tr>`).join("")}
      <tr><td><input name="newSize" placeholder="Ander formaat, bijv. PRO2-XXS" style="max-width:14em"></td><td class="num"><input name="newPrice" inputmode="decimal" style="max-width:5.6em"></td><td></td></tr>
      </tbody></table></div>
      <label>Opslag (€ per GB per maand, per kopie)<input name="gb" value="${esc(r.table.storageGbMonthly)}" inputmode="decimal" style="max-width:8em"></label>
      <label>Goedkope opslag voor back-ups (€ per GB per maand)<input name="gbz" value="${esc(r.table.storageZuinigGbMonthly ?? "")}" inputmode="decimal" style="max-width:8em"></label>
      <label>Per server bij Scaleway: IP-adres en schijf (€ per maand)<input name="scw" value="${esc(r.table.scalewayServerMonthly)}" inputmode="decimal" style="max-width:8em"></label>
      <label>Per klant: betalingen en domeinnaam (€ per maand)<input name="klant" value="${esc(r.table.customerMonthly)}" inputmode="decimal" style="max-width:8em"></label>
      <label>Daarvan per betaling bij Mollie (€)<input name="keer" value="${esc(r.table.perBetaling ?? "")}" inputmode="decimal" style="max-width:8em"></label>
      <label>Daarvan voor de domeinnaam (€ per maand)<input name="dom" value="${esc(r.table.domeinMonthly ?? "")}" inputmode="decimal" style="max-width:8em"></label>
      <p class="hint">Een prijs per maand leegmaken haalt het formaat weg. Een prijs bij een jaar vooruit vul je alleen in als de aanbieder dan korting geeft. Die telt mee als een klant <a class="link" href="#/prijs">een jaar vastlegt</a>.</p>
      <div class="row"><button class="btn primary">Opslaan</button></div><p class="msg"></p></form>`
    : `<dl class="facts">${Object.entries(r.table.servers).map(([k, v]) => `<dt>${esc(k)}</dt><dd>${euro(v)} per maand</dd>`).join("")}<dt>Opslag</dt><dd>€ ${esc(Number(r.table.storageGbMonthly).toLocaleString("nl-NL", { maximumFractionDigits: 6 }))} per GB per maand (per kopie)</dd></dl>`}
    ${can("customers.act") ? `<h2>Bewaker</h2><p class="hint">Elk uur kijkt de Dienst of een klant meer servers draait dan zijn bundel toestaat (plus één reserve). Je kunt dat ook nu laten doen.</p>
      <div class="actions"><button class="btn" id="guard">Nu controleren</button></div><div id="guardOut"></div>` : ""}`;
  const cf = $("#cf");
  if (cf) cf.onsubmit = async (e) => {
    e.preventDefault();
    const v = formObj(cf);
    const lijst = (kop) => Object.fromEntries(Object.entries(v).filter(([k]) => k.startsWith(kop)).map(([k, x]) => [k.slice(2), x.trim() ? x.trim().replace(",", ".") : null]));
    const servers = lijst("s:"), serversJaar = lijst("j:");
    if (v.newSize.trim()) servers[v.newSize.trim()] = v.newPrice.trim().replace(",", ".");
    await busy(cf.querySelector("button.primary"), async () => {
      try { await api("/v1/admin/costs", { method: "PUT", body: { servers, serversJaar, perBetaling: v.keer.trim().replace(",", ".") || "0", storageGbMonthly: v.gb.trim().replace(",", "."), ...(v.gbz.trim() ? { storageZuinigGbMonthly: v.gbz.trim().replace(",", ".") } : {}), domeinMonthly: v.dom.trim().replace(",", ".") || "0", scalewayServerMonthly: v.scw.trim().replace(",", "."), customerMonthly: v.klant.trim().replace(",", ".") } }); toast("Opgeslagen"); rerender(); }
      catch (err) { setMsg(cf.querySelector(".msg"), err.message); }
    });
  };
  const g = $("#guard");
  if (g) g.onclick = () => busy(g, async () => {
    const r2 = await api("/v1/admin/bewaker", { body: {} });
    $("#guardOut").innerHTML = r2.findings.length
      ? `<ul class="list">${r2.findings.map((f) => `<li><a href="#/klant/${esc(f.orderId)}"><span class="title">${esc(f.domain)}</span><span class="sub">${f.running} servers, ${f.allowed} toegestaan${f.poweredOff.length ? ` · ${f.poweredOff.length} uitgezet` : ""}</span></a></li>`).join("")}</ul>`
      : `<p class="note">Geen klant draait te veel servers.</p>`;
  });
}
