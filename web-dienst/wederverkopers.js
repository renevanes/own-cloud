// Wederverkopers, gezien door de Dienst: wie het zijn, welke klanten bij ze horen, wie er mag inloggen, en hun aandeel per maand.

/** Percentage zoals je het zegt: 12,5%. */
export const pct = (n) => `${Number(n).toLocaleString("nl-NL")}%`;

/** Waarover het aandeel gaat; oude afspraken kunnen nog over de omzet gaan. */
export const waarvan = (over) => (over === "omzet" ? "van wat klanten betalen, excl. btw" : "van de vergoeding");

/** De maanden met het aandeel; `knop` maakt de knop om een maand als betaald vast te leggen (alleen bij de Dienst). */
export const maandLijst = (g, a, knop = () => "") => `<ul class="list">${a.maanden.map((m) => `<li><div class="item"><span class="title">${g.monthName(m.maand)}</span>
  <span class="sub">${g.euro(m.excl)} betaald door klanten, excl. btw${m.vergoeding === null ? "" : `<br>Waarvan ${g.euro(m.vergoeding)} vergoeding`}${m.onbekend ? `<br><span class="chip warn">Kosten nog niet ingevuld</span>` : ""}${m.betaald ? `<br>Betaald op ${g.dt(m.betaald.at)}${m.betaald.kenmerk ? ` · ${g.esc(m.betaald.kenmerk)}` : ""}` : ""}</span>
  <span class="end" style="max-width:205px"><b>${g.euro(m.deel)}</b>${m.loopt ? `<span class="chip">Loopt nog</span>` : m.betaald ? `<span class="chip ok">Betaald</span>` : ""}<span class="row" style="gap:6px;flex-wrap:wrap;justify-content:flex-end">${Number(m.excl) || Number(m.deel) ? `<button class="btn small" data-csv="${m.maand}">Regels downloaden</button>` : ""}${knop(m)}</span></span></div></li>`).join("")}</ul>`;

/** Een maand als bestand voor de boekhouding. In de app kan een webpagina geen bestand maken; daar gaat het naar het klembord. */
export function koppelCsv(g, pad) {
  g.$$("[data-csv]").forEach((b) => b.onclick = () => g.busy(b, async () => {
    const tekst = await (await g.api(`${pad}/${b.dataset.csv}`, { raw: true })).text();
    if (window.EigenNative) { await navigator.clipboard.writeText(tekst); g.toast("Gekopieerd"); return; }
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([tekst], { type: "text/csv" }));
    a.download = "aandeel-" + b.dataset.csv + ".csv";
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
  }));
}

const VELDEN = (g, w = {}) => `<div class="row"><label>Naam van het bedrijf<input name="naam" required maxlength="80" value="${g.esc(w.naam)}"></label>
    <label>Aandeel in procenten <small>(${waarvan(w.overStraks ?? w.over)})</small><input name="aandeel" inputmode="decimal" required value="${g.esc(String(w.aandeelStraks ?? w.aandeel ?? 25).replace(".", ","))}"></label></div>
  ${(w.overStraks ?? w.over) === "omzet" ? `<label class="check"><input type="checkbox" name="overVergoeding"> <span>Voortaan over de vergoeding <small>(kies dan ook een passend percentage)</small></span></label>` : ""}
  <p class="hint">De vergoeding is wat jij overhoudt van de prijs, na btw en de geschatte kosten. <span id="perbundel"></span></p>
  <div class="row"><label>E-mailadres voor klanten<input name="email" type="email" maxlength="254" value="${g.esc(w.email)}"></label><label>Telefoon<input name="telefoon" type="tel" maxlength="40" value="${g.esc(w.telefoon)}"></label></div>
  <div class="row"><label>Website<input name="website" type="url" placeholder="https://" maxlength="500" value="${g.esc(w.website)}"></label><label>Kleur<input name="accent" type="color" value="${g.esc(w.accent ?? "#0c6b4e")}"></label></div>
  <label class="check"><input type="checkbox" name="hulp"${w.hulp === false ? "" : " checked"}> <span>Helpt zijn klanten zelf <small>(vragen gaan eerst naar hem; hij kan ze doorzetten)</small></span></label>`;
const waarden = (v) => ({ ...v, hulp: v.hulp === "on", overVergoeding: v.overVergoeding === "on" });
/** Laat bij het percentage meteen zien wat het per klant per maand oplevert. */
function voorbeeld(g, bundels, w = {}) {
  const f = g.$("#f"), uit = g.$("#perbundel");
  if (!f || !uit) return;
  const toon = () => {
    const n = Number(f.elements.aandeel.value.replace(",", ".")), over = (w.overStraks ?? w.over) !== "omzet" || f.elements.overVergoeding?.checked;
    uit.textContent = over && n >= 0 && n <= 100 ? `Per klant per maand nu: ${bundels.map((b) => `${b.titel} ${b.vergoeding === null ? "onbekend" : g.euro((Number(b.vergoeding) * n / 100).toFixed(2))}`).join(", ")}.` : "";
  };
  f.addEventListener("input", toon); toon();
}

export async function wederverkopers(g) {
  const { $, esc, root, api, can, busy, toast, formObj } = g;
  const { wederverkopers: lijst, bundels } = await api("/v1/admin/wederverkopers");
  root.innerHTML = `<h1>Wederverkopers</h1><p class="lead">Bedrijven die Eigen Cloud aan hun eigen klanten aanbieden. Ze zien alleen die klanten. Jij levert de clouds en stuurt de facturen.</p>
    <ul class="list">${lijst.map((w) => `<li><a href="#/wederverkoper/${esc(w.id)}"><span class="title">${esc(w.naam)}</span><span class="sub">${w.clouds === 1 ? "1 cloud" : `${w.clouds} clouds`} · aandeel ${pct(w.aandeel)} ${waarvan(w.over)}</span>
      <span class="end">${w.actief ? "" : `<span class="chip warn">Staat uit</span>`}</span></a></li>`).join("") || `<li class="empty">Nog geen wederverkopers.</li>`}</ul>
    ${can("customers.act") ? `<h2>Nieuwe wederverkoper</h2><form class="panel fields" id="f">${VELDEN(g)}<div class="row"><button class="btn primary">Toevoegen</button></div></form>` : ""}`;
  voorbeeld(g, bundels);
  const f = $("#f");
  if (f) f.onsubmit = (e) => { e.preventDefault(); busy(e.submitter, async () => { const w = await api("/v1/admin/wederverkopers", { body: waarden(formObj(f)) }); toast("Toegevoegd"); location.hash = `#/wederverkoper/${w.id}`; }); };
}

export async function wederverkoper(g, id) {
  const { $, $$, esc, root, api, can, busy, toast, formObj, formDlg, confirmDlg, icoon, dt, euro, monthName, rerender } = g;
  const pad = `/v1/admin/wederverkopers/${encodeURIComponent(id)}`, w = await api(pad), doe = can("customers.act"), staf = can("staff");
  const eigen = w.clouds.filter((c) => c.eigen);
  root.innerHTML = `<p><a class="link" href="#/wederverkopers">${icoon("links", "klein")} Alle wederverkopers</a></p><h1>${esc(w.naam)}</h1>
    <p class="lead">Aandeel ${pct(w.aandeel)} ${waarvan(w.over)}${w.aandeelStraks !== undefined ? `, vanaf volgende maand ${pct(w.aandeelStraks)} ${waarvan(w.overStraks)}` : ""}${w.actief ? "" : ` · <span class="chip warn">Staat uit</span>`}</p>
    <h2>Klanten</h2><ul class="list">${eigen.map((c) => `<li><a href="#/klant/${esc(c.id)}"><span class="title">${esc(c.domain)}</span></a></li>`).join("") || `<li class="empty">Nog geen klanten. Ze komen er vanzelf bij met een uitnodiging van deze wederverkoper.</li>`}</ul>
    ${doe ? `<div class="row" style="margin-top:10px"><button class="btn" id="kies">Klanten kiezen</button></div>` : ""}
    ${w.afrekening ? `<h2>Aandeel per maand</h2><p class="hint">Nog te betalen: <b>${euro(w.afrekening.open)}</b>. De Dienst maakt niets vanzelf over. Betaal zelf, op een factuur van de wederverkoper, en leg het hier vast.</p>
      ${maandLijst(g, w.afrekening, (m) => (!m.loopt && !m.betaald && Number(m.deel) ? `<button class="btn small" data-betaald="${m.maand}" data-bedrag="${m.deel}">Betaald</button>` : ""))}` : ""}
    <h2>Wie kan inloggen</h2><ul class="list">${w.medewerkers.map((m) => `<li><div class="item"><span class="title">${esc(m.name || m.email)}</span><span class="sub">${esc(m.email)}${m.lastLoginAt ? ` · laatst ${dt(m.lastLoginAt)}` : " · nog niet ingelogd"}</span>
      ${staf ? `<span class="end"><span class="row" style="gap:6px"><button class="btn small" data-reset="${esc(m.id)}">Tweede stap wissen</button><button class="btn small danger" data-weg="${esc(m.id)}">Verwijderen</button></span></span>` : ""}</div></li>`).join("") || `<li class="empty">Nog niemand.</li>`}</ul>
    ${staf ? `<form class="row" id="mf" style="margin-top:12px"><label>E-mailadres<input name="email" type="email" required></label><label>Naam<input name="name" maxlength="80"></label><button class="btn">Toegang geven</button></form>` : ""}
    ${doe ? `<h2>Gegevens</h2><form class="panel fields" id="f">${VELDEN(g, w)}<p class="hint">Een ander aandeel geldt vanaf de volgende maand.</p>
      <div class="row"><button class="btn primary">Opslaan</button><span class="grow"></span><button type="button" class="btn ${w.actief ? "danger" : ""}" id="aanuit">${w.actief ? "Uitzetten" : "Weer aanzetten"}</button></div></form>` : ""}`;
  koppelCsv(g, `${pad}/afrekening`); voorbeeld(g, w.bundels, w);
  const op = (sel, fn) => { const el = $(sel); if (el) el.onclick = () => fn(el); }, stuur = (b, p, opts, tekst) => busy(b, async () => { await api(p, opts); if (tekst) toast(tekst); rerender(); });
  const f = $("#f"), mf = $("#mf"), mens = (m) => `${pad}/medewerkers/${m}`;
  if (f) f.onsubmit = (e) => { e.preventDefault(); stuur(e.submitter, pad, { method: "PUT", body: waarden(formObj(f)) }, "Opgeslagen"); };
  if (mf) mf.onsubmit = (e) => { e.preventDefault(); stuur(e.submitter, `${pad}/medewerkers`, { body: formObj(mf) }, "Toegang gegeven"); };
  op("#aanuit", async (b) => {
    if (w.actief && !(await confirmDlg("Wederverkoper uitzetten?", "Zijn medewerkers kunnen er dan niet meer in, zijn codes werken niet meer en nieuwe vragen gaan naar jou. De klanten zelf merken er niets van.", "Uitzetten", true))) return;
    stuur(b, pad, { method: "PUT", body: { actief: !w.actief } });
  });
  op("#kies", async (b) => {
    const v = await formDlg("Klanten kiezen", "Het aandeel telt vanaf het moment dat een klant erbij komt.", `<div class="picklist">${w.clouds.map((c) => `<label class="check"><input type="checkbox" name="c:${esc(c.id)}"${c.eigen ? " checked" : ""}> ${esc(c.domain)}${c.bij && !c.eigen ? ` <small>${esc(c.bij)}</small>` : ""}</label>`).join("") || `<p class="muted">Nog geen lopende clouds.</p>`}</div>`, "Opslaan");
    if (!v) return;
    const nu = new Set(Object.keys(v).map((k) => k.slice(2)));
    stuur(b, `${pad}/clouds`, { method: "PUT", body: { erbij: w.clouds.filter((c) => nu.has(c.id) && !c.eigen).map((c) => c.id), eraf: eigen.filter((c) => !nu.has(c.id)).map((c) => c.id) } }, "Opgeslagen");
  });
  $$("[data-betaald]").forEach((b) => b.onclick = async () => {
    const v = await formDlg(monthName(b.dataset.betaald), "Leg vast dat je dit zelf hebt overgemaakt.", `<p><b>${euro(b.dataset.bedrag)}</b> aan ${esc(w.naam)}</p><label>Factuurnummer of kenmerk<input name="kenmerk" maxlength="80"></label>`, "Vastleggen");
    if (v) stuur(b, `${pad}/uitbetaald`, { body: { maand: b.dataset.betaald, ...v } }, "Vastgelegd");
  });
  $$("[data-reset]").forEach((b) => b.onclick = async () => { if (await confirmDlg("Tweede stap wissen?", "Diegene wordt uitgelogd en stelt bij de volgende keer inloggen een nieuwe tweede stap in.", "Wissen", true)) stuur(b, `${mens(b.dataset.reset)}/reset`, { body: {} }, "Gewist"); });
  $$("[data-weg]").forEach((b) => b.onclick = async () => { if (await confirmDlg("Toegang intrekken?", "Diegene kan er dan meteen niet meer in.", "Verwijderen", true)) stuur(b, mens(b.dataset.weg), { method: "DELETE" }); });
}
