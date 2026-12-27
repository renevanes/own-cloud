/** De pagina Overzicht. */
import { dateStr, dt, esc, euro, healthDot, me, ROLE_LABELS, root } from "./basis.js";
import { counts, renderNav } from "./navigatie.js";
import { api } from "./sessie.js";

export async function overzicht() {
  const o = await api("/v1/admin/overview");
  counts.openTickets = o.openTickets ?? 0;
  counts.herroepingen = o.herroepingen ?? 0;
  counts.incidenten = o.incidenten ?? 0;
  counts.wachtlijst = o.wachtlijst ?? 0;
  renderNav("overzicht");
  const order = ["ready", "provisioning", "paid", "awaiting_payment", "payment_problem", "suspended", "failed", "cancelled"];
  const card = (href, label, big, cls = "", sub = "") => `<${href ? `a href="${href}"` : "div"} class="card ${cls}"><span class="muted">${esc(label)}</span><span class="big">${big}</span>${sub ? `<small class="muted">${sub}</small>` : ""}</${href ? "a" : "div"}>`;
  let html = `<h1>Overzicht</h1><p class="lead">Goedendag${me.staff.name ? ` ${esc(me.staff.name)}` : ""}. Je bent ingelogd als ${esc(ROLE_LABELS[me.staff.role])}.</p><div class="cards">`;
  if (o.revenueThisMonth) html += card("#/geld/omzet", "Omzet deze maand", euro(o.revenueThisMonth.net), "", `${o.revenueThisMonth.count === 1 ? "1 betaling" : `${o.revenueThisMonth.count} betalingen`}, incl. btw`);
  if (o.arrears !== undefined) html += card("#/geld/achterstand", "Achterstanden", o.arrears, o.arrears ? "warn" : "");
  if (o.bestellenOpen === false) html += o.wie === "wachtlijst" ? card("#/gereed", "Bestellen", "Wachtlijst", "", "Wie je toelaat, kan bestellen") : card("#/gereed", "Bestellen", "Dicht", "", "Zie Klaar voor klanten");
  if (o.wachtlijst) html += card("#/wachtlijst", "Op de wachtlijst", o.wachtlijst);
  if (o.incidenten) html += card("#/datalekken", "Datalekken", o.incidenten, "bad");
  if (o.openTickets !== undefined) html += card("#/hulpvragen", "Open hulpvragen", o.openTickets, o.teLaat ? "bad" : o.openTickets ? "warn" : "", o.teLaat ? (o.teLaat === 1 ? "1 wacht te lang" : `${o.teLaat} wachten te lang`) : "");
  if (o.herroepingen) html += card("#/herroepingen", "Herroepingen", o.herroepingen, "warn");
  if (o.terugVast) html += card("#/geld", "Terugbetalen lukt niet", o.terugVast, "bad", "Kijk bij Mollie");
  if (o.unhealthy) html += card("#/klanten?health=problem", "Clouds met een probleem", o.unhealthy.length, o.unhealthy.length ? "bad" : "");
  html += `</div>`;
  if (o.orders) {
    html += `<h2>Klanten per status</h2><div class="cards">${order.filter((s) => o.orders[s]).map((s) => card(`#/klanten?status=${s}`, o.statusLabels[s], o.orders[s])).join("") || `<p class="empty">Nog geen bestellingen.</p>`}</div>`;
  }
  if (o.opTeRuimen?.length) {
    html += `<h2>Op te ruimen</h2><ul class="list" data-per="3">${o.opTeRuimen.map((x) => `<li><a href="#/klant/${esc(x.orderId)}"><span class="title">${esc(x.domain)}</span><span class="sub">Bewaard tot en met ${dateStr(x.tot)}. Zolang de servers draaien, betaal jij ervoor.</span></a></li>`).join("")}</ul>`;
  }
  if (o.unhealthy?.length) {
    html += `<h2>Clouds met een probleem</h2><ul class="list">${o.unhealthy.map((h) => `<li><a href="#/klant/${esc(h.orderId)}"><span class="title">${healthDot(h)}${esc(h.domain)}</span>
      <span class="sub">${h.flagReason === "silent" ? `Niets gehoord sinds ${dt(h.reportedAt)}` : `Niet gezond sinds ${dt(h.unhealthySince)}`}${h.problems?.length ? ` — ${esc(h.problems.join("; "))}` : ""}</span>
      <span class="end">${h.flagged ? `<span class="chip bad">Klant ziet een bericht</span>` : `<span class="chip warn">Nog binnen de wachttijd</span>`}</span></a></li>`).join("")}</ul>`;
  }
  const { renderOperations } = await import("./operations.js");
  root.innerHTML = html + renderOperations(o.operations, { esc, dt, euro });
}
