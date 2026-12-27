// Alle klantclouds op één scherm, klantgroepen, en het blokje groep en notities op de pagina van een klant.

import { onderwegLijst } from "./beheerd.js";
import { meekijkBlok, meekijkKnop } from "./meekijken.js";

export const cloudRegel = (g, c, href = `#/klant/${c.id}`) => {
  const { esc, dt, bytes, euro, can } = g;
  const feiten = [
    c.beheerd && "wij beheren", c.groep && esc(c.groep.naam), esc(c.bundle),
    c.versie && `versie ${esc(c.versie)}`,
    c.opslag !== null && (c.opslagPct !== null ? `${bytes(c.opslag)} (${c.opslagPct}%)` : bytes(c.opslag)),
    c.gezondPct !== null && `${c.gezondPct.toLocaleString("nl-NL")}% gezond`,
    can("costs") && c.marge !== undefined && c.marge !== null && `marge ${euro(c.marge)}`,
  ].filter(Boolean);
  return `<li><a href="${esc(href)}"><span class="title"><span class="dot ${c.gezond === null ? "" : c.gezond ? "ok" : "bad"}" title="${c.gezond === null ? "Nog geen melding" : c.gezond ? "Gezond" : "Probleem"}"></span>${esc(c.domain)}</span>
    <span class="sub">${feiten.join(" · ")}${c.redenen.length ? `<br>${c.redenen.map((r) => esc(r.uitleg)).join("; ")}` : ""}</span>
    <span class="end">${c.vertrek ? `<span class="chip bad">Kan vertrekken</span>` : c.redenen.length ? `<span class="chip warn">Let op</span>` : ""}<small class="muted">${c.gemeldAt ? dt(c.gemeldAt) : "Nog geen melding"}</small></span></a></li>`;
};

export async function clouds(g) {
  const { $, $$, esc, root, api, can, euro, bytes, busy, toast, confirmDlg, formDlg, formObj, monthName, rerender } = g;
  const q = new URLSearchParams(location.hash.split("?")[1] ?? ""), groep = q.get("groep") ?? "";
  const r = await api("/v1/admin/clouds");
  const toon = q.get("toon") ?? (r.samen.aandacht ? "aandacht" : "alle");
  const lijst = r.clouds.filter((c) => (toon === "alle" || (toon === "vertrek" ? c.vertrek : toon === "beheerd" ? c.beheerd : c.redenen.length)) && (!groep || (groep === "geen" ? !c.groep : c.groep?.id === groep)))
    .sort((a, b) => b.vertrek - a.vertrek || b.redenen.length - a.redenen.length || a.domain.localeCompare(b.domain));
  const naar = (t) => `#/clouds?${new URLSearchParams({ toon: t, ...(groep ? { groep } : {}) })}`;
  const tabs = [["aandacht", "Vraagt aandacht", r.samen.aandacht], ["vertrek", "Kan vertrekken", r.samen.vertrek], ...(r.samen.beheerd ? [["beheerd", "Wij beheren", r.samen.beheerd]] : []), ["alle", "Alle", r.samen.clouds]];
  const kaart = (label, big, sub = "") => `<div class="card"><span class="muted">${label}</span><span class="big">${big}</span>${sub ? `<small class="muted">${sub}</small>` : ""}</div>`;
  const doe = can("customers.act");
  root.innerHTML = `<h1>Alle clouds</h1>
    <div class="cards">${kaart("Lopende clouds", r.samen.clouds, r.samen.gebruikers === 1 ? "1 gebruiker" : `${r.samen.gebruikers} gebruikers`)}
      ${r.groei ? kaart("Vaste omzet per maand", euro(r.groei.perMaand), "excl. btw") : ""}
      ${r.samen.marge !== undefined ? kaart("Marge per maand", euro(r.samen.marge), "volgens je kosten") : ""}
      ${kaart("Opslag in gebruik", bytes(r.samen.opslag))}</div>
    <nav class="tabs" aria-label="Filter">${tabs.map(([k, l, n]) => `<a href="${naar(k)}"${k === toon ? ' aria-current="page"' : ""}>${l} (${n})</a>`).join("")}</nav>
    ${r.groepen.length ? `<label>Klantgroep<select id="groep"><option value="">Alle groepen</option>${r.groepen.map((x) => `<option value="${esc(x.id)}"${x.id === groep ? " selected" : ""}>${esc(x.naam)}</option>`).join("")}<option value="geen"${groep === "geen" ? " selected" : ""}>Zonder groep</option></select></label>` : ""}
    <ul class="list" style="margin-top:12px">${lijst.map((c) => cloudRegel(g, c)).join("") || `<li class="empty">${r.clouds.length ? "Hier is niets dat aandacht vraagt." : "Nog geen lopende clouds."}</li>`}</ul>
    ${onderwegLijst(g, r.onderweg)}
    <h2>Klantgroepen</h2><p class="hint">Voor een bericht aan een deel van je klanten, of om ze apart te bekijken. Een cloud zit in één groep.</p>
    <ul class="list">${r.groepen.map((x) => `<li><div class="item"><span class="title">${esc(x.naam)}</span><span class="sub">${x.clouds === 1 ? "1 cloud" : `${x.clouds} clouds`}</span>
      ${doe ? `<span class="end"><span class="row" style="gap:6px;flex-wrap:nowrap"><button class="btn small" data-vul="${esc(x.id)}">Clouds kiezen</button><button class="btn small" data-naam="${esc(x.id)}">Hernoemen</button><button class="btn small danger" data-weg="${esc(x.id)}">Verwijderen</button></span></span>` : ""}</div></li>`).join("") || `<li class="empty">Nog geen groepen.</li>`}</ul>
    ${doe ? `<form class="row" id="gf" style="margin-top:12px"><label>Nieuwe groep<input name="naam" required maxlength="60" placeholder="bijv. Verenigingen"></label><button class="btn">Toevoegen</button></form>` : ""}
    ${r.versies.length ? `<h2>Versies</h2><ul class="list">${r.versies.map((v) => `<li><div class="item"><span class="title">${esc(v.versie)}</span><span class="end">${v.aantal === 1 ? "1 cloud" : `${v.aantal} clouds`}</span></div></li>`).join("")}</ul>` : ""}
    <h2>Wat mensen gebruiken</h2>${r.gebruik.maand ? `<p class="hint">${esc(monthName(r.gebruik.maand))}, van ${r.gebruik.mensen} mensen in ${r.gebruik.clouds} clouds die dit zelf aanzetten.</p><ul class="list">${r.gebruik.functies.map((f) => `<li><div class="item"><span class="title">${esc(f.naam)}</span><span class="end">${f.pct}%</span></div></li>`).join("")}</ul>`
      : `<p class="hint">Je ziet dit zodra er in een maand ${r.gebruik.minstens} clouds meedoen. Mensen kiezen dat zelf, en je ziet nooit van wie iets komt.</p>`}
    ${r.groei ? `<h2>Nieuw en vertrokken</h2><div class="table-wrap"><table class="data"><thead><tr><th>Maand</th><th class="num">Nieuw</th><th class="num">Opgezegd</th></tr></thead><tbody>${r.groei.maanden.map((m) => `<tr><td>${monthName(m.maand)}</td><td class="num">${m.nieuw}</td><td class="num">${m.weg}</td></tr>`).join("")}</tbody></table></div>` : ""}`;

  const kies = $("#groep");
  if (kies) kies.onchange = () => { location.hash = `#/clouds?${new URLSearchParams({ toon: "alle", ...(kies.value ? { groep: kies.value } : {}) })}`; };
  const gf = $("#gf");
  if (gf) gf.onsubmit = (e) => { e.preventDefault(); busy(e.submitter, async () => { await api("/v1/admin/klantgroepen", { body: formObj(gf) }); toast("Groep gemaakt"); rerender(); }); };
  const van = (id) => r.groepen.find((x) => x.id === id);
  $$("[data-naam]").forEach((b) => b.onclick = async () => {
    const v = await formDlg("Groep hernoemen", "", `<label>Naam<input name="naam" required maxlength="60" value="${esc(van(b.dataset.naam).naam)}"></label>`, "Opslaan");
    if (v) await busy(b, async () => { await api(`/v1/admin/klantgroepen/${b.dataset.naam}`, { method: "PUT", body: v }); rerender(); });
  });
  $$("[data-weg]").forEach((b) => b.onclick = async () => {
    if (!(await confirmDlg("Groep verwijderen?", "De klanten zelf blijven gewoon staan; ze horen alleen niet meer bij deze groep.", "Verwijderen", true))) return;
    await busy(b, async () => { await api(`/v1/admin/klantgroepen/${b.dataset.weg}`, { method: "DELETE" }); rerender(); });
  });
  $$("[data-vul]").forEach((b) => b.onclick = async () => {
    const id = b.dataset.vul, erin = new Set(r.clouds.filter((c) => c.groep?.id === id).map((c) => c.id));
    const v = await formDlg(van(id).naam, "Kies welke clouds bij deze groep horen. Een cloud uit een andere groep verhuist mee.",
      `<div class="picklist">${r.clouds.map((c) => `<label class="check"><input type="checkbox" name="c:${esc(c.id)}"${erin.has(c.id) ? " checked" : ""}> ${esc(c.domain)}${c.groep && c.groep.id !== id ? ` <small>${esc(c.groep.naam)}</small>` : ""}</label>`).join("") || `<p class="muted">Nog geen lopende clouds.</p>`}</div>`, "Opslaan");
    if (!v) return;
    const nu = new Set(Object.keys(v).map((k) => k.slice(2))), bij = [...nu].filter((x) => !erin.has(x)), af = [...erin].filter((x) => !nu.has(x));
    await busy(b, async () => {
      if (bij.length) await api("/v1/admin/clouds/groep", { body: { groepId: id, orderIds: bij } });
      if (af.length) await api("/v1/admin/clouds/groep", { body: { groepId: null, orderIds: af } });
      toast("Opgeslagen"); rerender();
    });
  });
}

/** Groep, notities en de laatste maand, op de pagina van één klant. */
export async function klantWerk(g, o, el) {
  const { $, $$, esc, dt, api, can, busy, toast, formObj, confirmDlg } = g;
  const r = await api(`/v1/admin/clouds/${encodeURIComponent(o.id)}/werk`);
  const n = r.dagen.reduce((a, d) => a + d.meldingen, 0), goed = r.dagen.reduce((a, d) => a + d.gezond, 0), mis = r.dagen.filter((d) => d.gezond < d.meldingen).length;
  const teken = (notities) => {
    el.innerHTML = `${meekijkBlok(can("tickets") && ["ready", "payment_problem"].includes(o.status))}${n ? `<p class="hint">De laatste 30 dagen: ${(Math.floor((goed / n) * 1000) / 10).toLocaleString("nl-NL")}% van de meldingen was gezond${mis ? (mis === 1 ? ", met op 1 dag een probleem" : `, met op ${mis} dagen een probleem`) : ""}.</p>` : ""}
      ${can("customers.act") && r.groepen.length ? `<label>Klantgroep<select id="kg"><option value="">Geen</option>${r.groepen.map((x) => `<option value="${esc(x.id)}"${x.id === r.groep?.id ? " selected" : ""}>${esc(x.naam)}</option>`).join("")}</select></label>` : r.groep ? `<p>${esc(r.groep.naam)}</p>` : ""}
      <ul class="list">${notities.map((x) => `<li><div class="item"><span class="sub" style="white-space:pre-wrap">${esc(x.body)}</span><span class="end"><small class="muted">${esc(x.door ?? "")} ${dt(x.at)}</small>${can("tickets") && (x.staffId === g.me().staff.id || g.me().staff.role === "eigenaar") ? `<button class="btn small" data-nweg="${x.id}">Verwijderen</button>` : ""}</span></div></li>`).join("")}</ul>
      ${can("tickets") ? `<form class="fields" id="nf" style="margin-top:10px"><label>Nieuwe notitie <small>(de klant ziet dit niet, maar mag het wel opvragen)</small><textarea name="body" required maxlength="2000"></textarea></label><div class="row"><button class="btn">Notitie bewaren</button></div></form>` : ""}`;
    meekijkKnop(g, el, `/v1/admin/clouds/${encodeURIComponent(o.id)}/meekijken`);
    const kg = $("#kg", el), nf = $("#nf", el);
    if (kg) kg.onchange = () => busy(null, async () => { await api("/v1/admin/clouds/groep", { body: { groepId: kg.value || null, orderIds: [o.id] } }); toast("Opgeslagen"); });
    if (nf) nf.onsubmit = (e) => { e.preventDefault(); busy(e.submitter, async () => teken((await api(`/v1/admin/klanten/${o.customer.id}/notities`, { body: formObj(nf) })).notities)); };
    $$("[data-nweg]", el).forEach((b) => b.onclick = async () => {
      if (await confirmDlg("Notitie verwijderen?", "", "Verwijderen", true)) busy(b, async () => teken((await api(`/v1/admin/klanten/${o.customer.id}/notities/${b.dataset.nweg}`, { method: "DELETE" })).notities));
    });
  };
  teken(r.notities);
}
