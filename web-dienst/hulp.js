// Hulpvragen: verdelen over medewerkers, voorrang, notities die de klant niet ziet, en vaste antwoorden.

const VOORRANG = { hoog: "Hoog", gewoon: "Gewoon", laag: "Kan wachten" };
const datum = (d) => new Date(`${d}T12:00:00`).toLocaleDateString("nl-NL", { day: "numeric", month: "long" });

/** Hoe lang iets duurde, in gewone woorden. */
function duur(ms) {
  const min = Math.max(1, Math.round(ms / 60_000)), uur = Math.round(min / 60), dagen = Math.round(uur / 24);
  if (min < 60) return min === 1 ? "1 minuut" : `${min} minuten`;
  if (uur < 48) return uur === 1 ? "1 uur" : `${uur} uur`;
  return `${dagen} dagen`;
}

export async function hulpvragen(g) {
  const { esc, root, api, dt } = g;
  const q = new URLSearchParams(location.hash.split("?")[1] ?? ""), status = q.get("status") ?? "active";
  const [r, h] = await Promise.all([api(`/v1/admin/tickets?status=${encodeURIComponent(status === "mijn" || status === "vrij" ? "active" : status)}`), api("/v1/admin/hulp")]);
  const tabs = [["active", "Lopend"], ["mijn", "Van mij"], ["vrij", "Van niemand"], ["answered", "Beantwoord"], ["closed", "Gesloten"], ["all", "Alle"]];
  const rang = { hoog: 0, gewoon: 1, laag: 2 };
  const lijst = r.tickets.filter((t) => (status === "mijn" ? t.werk.van?.id === h.ik : status === "vrij" ? !t.werk.van : true));
  // Lopend: eerst wat op ons wacht, daarbinnen op voorrang en dan wat het eerst antwoord moet krijgen.
  if (["active", "mijn", "vrij"].includes(status)) lijst.sort((a, b) => (b.status === "open") - (a.status === "open") || rang[a.werk.voorrang] - rang[b.werk.voorrang] || a.updatedAt - b.updatedAt);
  const c = h.cijfers;
  const kaart = (label, big, sub) => `<div class="card"><span class="muted">${label}</span><span class="big">${big}</span><small class="muted">${sub}</small></div>`;
  root.innerHTML = `<h1>Hulpvragen</h1><p class="lead">Vragen van klanten uit de app. Je antwoord gaat per mail naar de klant en staat in de app. <a class="link" href="#/antwoorden">Vaste antwoorden</a></p>
    <nav class="tabs" aria-label="Filter">${tabs.map(([k, l]) => `<a href="#/hulpvragen?status=${k}"${k === status ? ' aria-current="page"' : ""}>${l}</a>`).join("")}</nav>
    <ul class="list">${lijst.map((t) => `<li><a href="#/hulpvraag/${esc(t.id)}"><span class="title">${esc(t.subject)}</span>
      <span class="sub">${esc(t.customer.email)}${t.domain ? ` · ${esc(t.domain)}` : ""} · ${dt(t.updatedAt)}${t.werk.van ? ` · ${esc(t.werk.van.naam)}` : ""}${t.wederverkoper ? ` · ${esc(t.wederverkoper)} helpt` : ""}</span>
      <span class="end"><span class="chip ${t.status === "open" ? "warn" : t.status === "answered" ? "ok" : ""}">${esc(t.statusLabel)}</span>${t.teLaat ? `<span class="chip bad">Te laat</span>` : t.werk.voorrang === "hoog" ? `<span class="chip bad">Voorrang</span>` : t.werk.uiterlijk ? `<small class="muted">uiterlijk ${datum(t.werk.uiterlijk)}</small>` : ""}</span></a></li>`).join("") || `<li class="empty">Geen hulpvragen.</li>`}</ul>
    ${c.vragen ? `<h2>De laatste drie maanden</h2><div class="cards">
      ${kaart("Vragen", c.vragen, c.beantwoord === c.vragen ? "allemaal beantwoord" : `${c.beantwoord} beantwoord`)}
      ${c.wachtMs !== null ? kaart("Tot het eerste antwoord", duur(c.wachtMs), "de helft ging sneller") : ""}
      ${c.opTijdPct !== null ? kaart("Op tijd", `${c.opTijdPct}%`, c.afspraak === 1 ? "binnen 1 werkdag" : `binnen ${c.afspraak} werkdagen`) : ""}
      ${c.goedPct !== null ? kaart("Goed geholpen", `${c.goedPct}%`, c.oordelen === 1 ? "1 klant antwoordde" : `${c.oordelen} klanten antwoordden`) : ""}</div>` : ""}`;
}

export async function hulpvraag(g, id) {
  const { $, esc, root, api, dt, icoon, busy, toast, formObj, rerender } = g;
  const pad = `/v1/admin/tickets/${encodeURIComponent(id)}`;
  const [t, w, h] = await Promise.all([api(pad), api(`${pad}/werk`), api("/v1/admin/hulp")]);
  root.innerHTML = `<p><a class="link" href="#/hulpvragen">${icoon("links", "klein")} Alle hulpvragen</a></p><h1>${esc(t.subject)}</h1>
    <p class="lead"><span class="chip ${t.status === "open" ? "warn" : ""}">${esc(t.statusLabel)}</span> ${esc(t.customer.email)}${t.orderId ? ` · <a class="link" href="#/klant/${esc(t.orderId)}">${esc(t.domain ?? t.orderId)}</a>` : ""}${w.uiterlijk ? ` · antwoord uiterlijk ${datum(w.uiterlijk)}` : ""}${w.oordeel ? ` · ${w.oordeel === "goed" ? "goed geholpen" : "niet goed geholpen"}` : ""}</p>
    <div class="row" style="margin-bottom:14px"><label>Wie pakt dit op<select id="van"><option value="">Niemand</option>${h.helpers.map((x) => `<option value="${esc(x.id)}"${x.id === w.van?.id ? " selected" : ""}>${esc(x.naam)}</option>`).join("")}</select></label>
      <label>Voorrang<select id="voorrang">${Object.entries(VOORRANG).map(([k, l]) => `<option value="${k}"${k === w.voorrang ? " selected" : ""}>${l}</option>`).join("")}</select></label></div>
    <ul class="thread" data-per="3" data-eind>${t.messages.map((m) => `<li class="${m.from}"><span class="who">${esc(m.name || (m.from === "customer" ? "Klant" : "Medewerker"))} · ${dt(m.at)}</span>${esc(m.body)}</li>`).join("")}</ul>
    <form class="panel fields" id="f">${h.antwoorden.length ? `<label>Vast antwoord<select id="vast"><option value="">Kies een antwoord om mee te beginnen</option>${h.antwoorden.map((a) => `<option value="${esc(a.id)}">${esc(a.titel)}</option>`).join("")}</select></label>` : ""}
      <label>Je antwoord<textarea name="message" required maxlength="5000"></textarea></label>
      <div class="row"><button class="btn primary" name="go" value="send">Versturen</button><button class="btn" name="go" value="close">Versturen en sluiten</button>
      <span class="grow"></span>${t.status === "closed" ? `<button type="button" class="btn small" id="reopen">Heropenen</button>` : `<button type="button" class="btn small" id="close">Sluiten zonder antwoord</button>`}</div></form>
    ${t.orderId ? `<div class="row" style="margin-top:12px"><button class="btn" id="klus">Betaalde klus van maken</button></div>` : ""}
    <h2>Notities voor collega's</h2><p class="hint">De klant ziet dit niet.</p>
    <ul class="list">${w.notities.map((n) => `<li><div class="item"><span class="sub" style="white-space:pre-wrap">${esc(n.body)}</span><span class="end"><small class="muted">${esc(n.door ?? "")} ${dt(n.at)}</small></span></div></li>`).join("")}</ul>
    <form class="fields" id="nf" style="margin-top:10px"><label>Notitie<textarea name="body" required maxlength="5000"></textarea></label><div class="row"><button class="btn">Notitie bewaren</button></div></form>`;
  const f = $("#f"), nf = $("#nf"), vast = $("#vast");
  for (const veld of ["van", "voorrang"]) $(`#${veld}`).onchange = (e) => busy(null, async () => { await api(`${pad}/werk`, { method: "PUT", body: { [veld]: e.target.value } }); toast("Opgeslagen"); });
  // Een vast antwoord komt onder wat je al typte, zodat er niets verloren gaat.
  if (vast) vast.onchange = () => {
    const a = h.antwoorden.find((x) => x.id === vast.value), ta = f.elements.message;
    if (a) ta.value = ta.value.trim() ? `${ta.value.trimEnd()}\n\n${a.tekst}` : a.tekst;
    vast.value = ""; ta.focus();
  };
  f.onsubmit = async (e) => {
    e.preventDefault();
    const close = e.submitter?.value === "close";
    await busy(e.submitter, async () => { await api(`${pad}/messages`, { body: { message: formObj(f).message, close } }); toast("Verstuurd"); rerender(); });
  };
  nf.onsubmit = (e) => { e.preventDefault(); busy(e.submitter, async () => { await api(`${pad}/notities`, { body: formObj(nf) }); rerender(); }); };
  const kl = $("#klus");
  if (kl) kl.onclick = async () => {
    const v = await g.formDlg("Betaalde klus van maken", "Je doet daarna een voorstel met een prijs. De klant betaalt niets voordat hij akkoord geeft.", `<label>Soort<select name="soort"><option value="meedenken">Meedenken</option><option value="overzetten">Overzetten</option><option value="bouwen">Laten bouwen</option></select></label>`, "Maken");
    if (v) busy(kl, async () => { const k = await api("/v1/admin/klussen", { body: { ticketId: t.id, soort: v.soort } }); location.hash = `#/klus/${k.id}`; });
  };
  const c = $("#close"), ro = $("#reopen");
  if (c) c.onclick = () => busy(c, async () => { await api(`${pad}/close`, { body: {} }); rerender(); });
  if (ro) ro.onclick = () => busy(ro, async () => { await api(`${pad}/reopen`, { body: {} }); rerender(); });
}

export async function antwoorden(g) {
  const { $, $$, esc, root, api, icoon, busy, toast, formObj, formDlg, confirmDlg, rerender } = g;
  const { antwoorden: rows } = await api("/v1/admin/hulp");
  root.innerHTML = `<p><a class="link" href="#/hulpvragen">${icoon("links", "klein")} Alle hulpvragen</a></p><h1>Vaste antwoorden</h1><p class="lead">Voor vragen die vaak terugkomen. Je kiest ze bij een hulpvraag en past ze aan voordat je verstuurt.</p>
    <ul class="list">${rows.map((a) => `<li><div class="item"><span class="title">${esc(a.titel)}</span><span class="sub">${esc(a.tekst.slice(0, 160))}</span>
      <span class="end"><span class="row" style="gap:6px;flex-wrap:nowrap"><button class="btn small" data-wijzig="${esc(a.id)}">Wijzigen</button><button class="btn small danger" data-weg="${esc(a.id)}">Verwijderen</button></span></span></div></li>`).join("") || `<li class="empty">Nog geen vaste antwoorden.</li>`}</ul>
    <h2>Nieuw antwoord</h2><form class="panel fields" id="af"><label>Titel<input name="titel" required maxlength="80"></label><label>Tekst<textarea name="tekst" required maxlength="5000"></textarea></label><div class="row"><button class="btn primary">Bewaren</button></div></form>`;
  $("#af").onsubmit = (e) => { e.preventDefault(); busy(e.submitter, async () => { await api("/v1/admin/antwoorden", { body: formObj($("#af")) }); toast("Bewaard"); rerender(); }); };
  $$("[data-wijzig]").forEach((b) => b.onclick = async () => {
    const a = rows.find((x) => x.id === b.dataset.wijzig);
    const v = await formDlg("Antwoord wijzigen", "", `<label>Titel<input name="titel" required maxlength="80" value="${esc(a.titel)}"></label><label>Tekst<textarea name="tekst" required maxlength="5000">${esc(a.tekst)}</textarea></label>`, "Opslaan");
    if (v) await busy(b, async () => { await api(`/v1/admin/antwoorden/${a.id}`, { method: "PUT", body: v }); toast("Opgeslagen"); rerender(); });
  });
  $$("[data-weg]").forEach((b) => b.onclick = async () => {
    if (await confirmDlg("Antwoord verwijderen?", "", "Verwijderen", true)) await busy(b, async () => { await api(`/v1/admin/antwoorden/${b.dataset.weg}`, { method: "DELETE" }); rerender(); });
  });
}
