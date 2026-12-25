// Het beheer zoals een wederverkoper het ziet: alleen zijn eigen klanten, hun vragen, uitnodigingen, berichten en zijn aandeel.
import { cloudRegel } from "./clouds.js";
import { meekijkBlok, meekijkKnop } from "./meekijken.js";
import { koppelCsv, maandLijst, pct, waarvan } from "./wederverkopers.js";

const VRAAG_KLEUR = { open: "warn", answered: "ok", closed: "" };

export async function eigen(g) {
  const { esc, root, api, euro } = g;
  const r = await api("/v1/admin/eigen");
  const kaart = (label, big, sub, href) => `<${href ? `a href="${href}"` : "div"} class="card"><span class="muted">${label}</span><span class="big">${big}</span><small class="muted">${sub}</small></${href ? "a" : "div"}>`;
  const lijst = [...r.clouds].sort((a, b) => b.redenen.length - a.redenen.length || a.domain.localeCompare(b.domain));
  root.innerHTML = `<h1>Mijn klanten</h1><p class="lead">${esc(r.ik.naam)}</p>
    <div class="cards">${kaart("Lopende clouds", r.samen.clouds, r.samen.aandacht === 1 ? "1 vraagt aandacht" : `${r.samen.aandacht} vragen aandacht`)}
      ${r.ik.hulp ? kaart("Open vragen", r.openVragen, "wachten op antwoord", "#/eigen-vragen") : ""}
      ${kaart("Aandeel deze maand", euro(r.maand.deel), `${pct(r.ik.aandeel)} ${waarvan(r.ik.over)}`, "#/eigen-aandeel")}</div>
    <ul class="list" style="margin-top:14px">${lijst.map((c) => cloudRegel(g, c, `#/eigen-klant/${c.id}`)).join("") || `<li class="empty">Nog geen klanten. Maak een <a class="link" href="#/eigen-uitnodigingen">uitnodiging</a> en stuur die op.</li>`}</ul>`;
}

export async function eigenKlant(g, id) {
  const { esc, root, api, icoon, bytes, dt, euro } = g;
  const o = await api(`/v1/admin/eigen/klant/${encodeURIComponent(id)}`), c = o.cloud, h = o.health;
  const rij = (k, v) => (v === null || v === undefined || v === "" ? "" : `<dt>${k}</dt><dd>${v}</dd>`);
  root.innerHTML = `<p><a class="link" href="#/eigen">${icoon("links", "klein")} Mijn klanten</a></p><h1>${esc(o.domain)}</h1>
    <p class="lead">${esc(o.statusLabel)}</p>
    ${c?.redenen.length ? `<div class="note ${c.vertrek ? "bad" : "warn"}">${c.redenen.map((r) => esc(r.uitleg)).join("; ")}</div>` : ""}
    <dl class="facts">${rij("Klant", c && esc(c.email))}${rij("Pakket", c && `${esc(c.bundle)}, ${euro(o.amount)} per maand`)}${rij("Gebruikers", c?.gebruikers != null ? `${c.gebruikers} van ${c.gebruikersLimiet}` : null)}
      ${rij("Opslag", c?.opslag != null ? `${bytes(c.opslag)}${c.opslagPct !== null ? ` (${c.opslagPct}%)` : ""}` : null)}${rij("Versie", c?.versie && esc(c.versie))}
      ${rij("Laatste melding", h ? dt(h.reportedAt) : "Nog geen melding")}${rij("Laatste 30 dagen", c?.gezondPct != null ? `${c.gezondPct.toLocaleString("nl-NL")}% gezond` : null)}</dl>
    ${h?.problems.length ? `<h2>Wat er mis is</h2><ul class="list">${h.problems.map((p) => `<li><div class="item"><span class="sub">${esc(p)}</span></div></li>`).join("")}</ul>` : ""}
    ${o.vragen.length ? `<h2>Hulpvragen</h2><ul class="list">${o.vragen.map((t) => `<li><a href="#/eigen-vraag/${esc(t.id)}"><span class="title">${esc(t.subject)}</span></a></li>`).join("")}</ul>` : ""}
    ${meekijkBlok(o.meekijken)}<p class="hint">Je ziet alleen hoe de cloud draait. Wat iemand erin bewaart, kan niemand hier zien.</p>`;
  meekijkKnop(g, root, `/v1/admin/eigen/klant/${encodeURIComponent(id)}/meekijken`);
}

export async function eigenVragen(g) {
  const { esc, root, api, dt } = g;
  const { vragen } = await api("/v1/admin/eigen/vragen"), toon = location.hash.includes("toon=alle") ? "alle" : "lopend";
  const lijst = vragen.filter((t) => toon === "alle" || t.status !== "closed");
  root.innerHTML = `<h1>Hulpvragen</h1><p class="lead">Je antwoord gaat per mail naar de klant en staat in de app.</p>
    <nav class="tabs" aria-label="Filter">${[["lopend", "Lopend"], ["alle", "Alle"]].map(([k, l]) => `<a href="#/eigen-vragen?toon=${k}"${k === toon ? ' aria-current="page"' : ""}>${l}</a>`).join("")}</nav>
    <ul class="list">${lijst.map((t) => `<li><a href="#/eigen-vraag/${esc(t.id)}"><span class="title">${esc(t.subject)}</span><span class="sub">${esc(t.customer.email)}${t.domain ? ` · ${esc(t.domain)}` : ""} · ${dt(t.updatedAt)}</span>
      <span class="end"><span class="chip ${VRAAG_KLEUR[t.status]}">${esc(t.statusLabel)}</span>${t.teLaat ? `<span class="chip bad">Te laat</span>` : ""}</span></a></li>`).join("") || `<li class="empty">Geen hulpvragen.</li>`}</ul>`;
}

export async function eigenVraag(g, id) {
  const { $, esc, root, api, icoon, dt, busy, toast, formObj, confirmDlg, rerender } = g;
  const pad = `/v1/admin/eigen/vragen/${encodeURIComponent(id)}`, t = await api(pad);
  root.innerHTML = `<p><a class="link" href="#/eigen-vragen">${icoon("links", "klein")} Alle hulpvragen</a></p><h1>${esc(t.subject)}</h1>
    <p class="lead"><span class="chip ${VRAAG_KLEUR[t.status]}">${esc(t.statusLabel)}</span> ${esc(t.customer.email)}</p>
    <ul class="thread" data-per="3" data-eind>${t.messages.map((m) => `<li class="${m.from}"><span class="who">${esc(m.name || (m.from === "customer" ? "Klant" : "Medewerker"))} · ${dt(m.at)}</span>${esc(m.body)}</li>`).join("")}</ul>
    <form class="panel fields" id="f"><label>Je antwoord<textarea name="message" required maxlength="5000"></textarea></label>
      <div class="row"><button class="btn primary">Versturen</button><button class="btn" value="close">Versturen en sluiten</button><span class="grow"></span><button type="button" class="btn small" id="door">Doorzetten naar de Dienst</button></div></form>`;
  $("#f").onsubmit = (e) => { e.preventDefault(); const close = e.submitter?.value === "close"; busy(e.submitter, async () => { await api(`${pad}/berichten`, { body: { message: formObj($("#f")).message, close } }); toast("Verstuurd"); rerender(); }); };
  $("#door").onclick = async () => {
    if (!(await confirmDlg("Vraag doorzetten?", "De Dienst neemt de vraag over. Jij ziet hem daarna niet meer.", "Doorzetten"))) return;
    await busy($("#door"), async () => { await api(`${pad}/doorzetten`, { body: {} }); toast("Doorgezet"); location.hash = "#/eigen-vragen"; });
  };
}

export async function eigenUitnodigingen(g) {
  const { $, $$, esc, root, api, busy, toast, formObj, confirmDlg, rerender } = g;
  const r = await api("/v1/admin/eigen/uitnodigingen");
  root.innerHTML = `<h1>Uitnodigingen</h1><p class="lead">Stuur een klant de link. Hij ziet jouw naam, en wie ermee bestelt staat daarna bij jouw klanten.</p>
    <ul class="list">${r.invites.map((i) => `<li><div class="item"><span class="title mono">${esc(i.display)}</span><span class="sub">${i.label ? `${esc(i.label)} · ` : ""}${i.orders === 1 ? "1 bestelling" : `${i.orders} bestellingen`}${i.reason ? `<br>${esc(i.reason)}` : ""}</span>
      ${i.valid ? `<span class="end"><span class="row" style="gap:6px"><button class="btn small" data-link="${esc(i.link)}">Link kopiëren</button><button class="btn small danger" data-weg="${esc(i.code)}">Intrekken</button></span></span>` : ""}</div></li>`).join("") || `<li class="empty">Nog geen uitnodigingen.</li>`}</ul>
    <h2>Nieuwe uitnodiging</h2><form class="panel fields" id="f"><div class="row"><label>Voor wie <small>(alleen voor jezelf)</small><input name="label" maxlength="80"></label>
      <label>Pakket<select name="bundle"><option value="">Klant kiest zelf</option>${r.bundels.map((b) => `<option value="${esc(b.id)}">${esc(b.title)}</option>`).join("")}</select></label></div>
      <label class="check"><input type="checkbox" name="een" checked> Eén keer te gebruiken</label><div class="row"><button class="btn primary">Maken</button></div></form>`;
  $("#f").onsubmit = (e) => { e.preventDefault(); const v = formObj($("#f")); busy(e.submitter, async () => { await api("/v1/admin/eigen/uitnodigingen", { body: { label: v.label, bundle: v.bundle, maxUses: v.een ? 1 : null } }); rerender(); }); };
  $$("[data-link]").forEach((b) => b.onclick = async () => { try { await navigator.clipboard.writeText(b.dataset.link); toast("Gekopieerd"); } catch { toast(b.dataset.link); } });
  $$("[data-weg]").forEach((b) => b.onclick = async () => { if (await confirmDlg("Uitnodiging intrekken?", "De link werkt dan niet meer.", "Intrekken", true)) await busy(b, async () => { await api(`/v1/admin/eigen/uitnodigingen/${b.dataset.weg}`, { method: "DELETE" }); rerender(); }); });
}

export async function eigenBerichten(g) {
  const { $, $$, esc, root, api, dt, busy, toast, formObj, rerender } = g;
  const { berichten } = await api("/v1/admin/eigen/berichten");
  root.innerHTML = `<h1>Berichten</h1><p class="lead">Je klanten zien een bericht in hun app, met jouw naam eronder.</p>
    <ul class="list">${berichten.map((a) => `<li><div class="item"><span class="title">${esc(a.title)}</span><span class="sub">${dt(a.createdAt)}</span><span class="end">${a.state === "afgelopen" ? `<span class="chip">Afgelopen</span>` : `<button class="btn small" data-einde="${esc(a.id)}">Beëindigen</button>`}</span></div></li>`).join("") || `<li class="empty">Nog geen berichten.</li>`}</ul>
    <h2>Nieuw bericht</h2><form class="panel fields" id="f"><label>Titel<input name="title" required maxlength="140"></label><label>Tekst<textarea name="body" required maxlength="4900"></textarea></label>
      <label>Soort<select name="severity"><option value="info">Nieuws</option><option value="onderhoud">Onderhoud</option><option value="storing">Storing</option></select></label>
      <div class="row"><button class="btn primary">Aan al mijn klanten</button></div></form>`;
  $("#f").onsubmit = (e) => { e.preventDefault(); busy(e.submitter, async () => { await api("/v1/admin/eigen/berichten", { body: formObj($("#f")) }); toast("Geplaatst"); rerender(); }); };
  $$("[data-einde]").forEach((b) => b.onclick = () => busy(b, async () => { await api(`/v1/admin/eigen/berichten/${b.dataset.einde}/einde`, { body: {} }); rerender(); }));
}

export async function eigenAandeel(g) {
  const { esc, root, api, euro } = g;
  const a = await api("/v1/admin/eigen/afrekening");
  root.innerHTML = `<h1>Mijn aandeel</h1><p class="lead">Je krijgt ${pct(a.aandeel)} ${waarvan(a.over)}.${a.over === "omzet" ? "" : " De vergoeding is wat er van de prijs overblijft na btw en de geschatte kosten voor servers, opslag, betaling en domeinnaam."}</p>
    <div class="cards"><div class="card"><span class="muted">Nog te ontvangen</span><span class="big">${euro(a.open)}</span><small class="muted">over de maanden die voorbij zijn</small></div></div>
    <p class="hint">${a.leverancier ? `Stuur ${esc(a.leverancier)} hiervoor een factuur.` : "Stuur hiervoor een factuur aan de Dienst."} Gaat er later geld terug naar een klant, dan gaat jouw deel daarvan er in die maand af.</p>
    ${maandLijst(g, a)}`;
  koppelCsv(g, "/v1/admin/eigen/afrekening");
}
