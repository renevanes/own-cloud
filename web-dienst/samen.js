// Klussen (meedenken, overzetten, bouwen) en het collectief (wensen, stemmen, jaarcijfers). Zie src/broker/samen.

const KLEUR = { gevraagd: "warn", aangeboden: "", akkoord: "ok", klaar: "warn", betaald: "ok", vervallen: "" };
const kwartieren = (n) => (n === 1 ? "1 kwartier" : `${n} kwartieren`);
const komma = (v) => String(v ?? "").replace(".", ",");
const datum = (s) => new Date(`${s}T12:00:00`).toLocaleDateString("nl-NL", { day: "numeric", month: "long", year: "numeric" });

export async function klussen(g) {
  const { $, esc, root, api, can, busy, toast, euro, formObj, rerender } = g;
  const r = await api("/v1/admin/klussen"), i = r.instelling;
  root.innerHTML = `<h1>Klussen</h1><p class="lead">Meedenken, overzetten of iets bouwen, los van het abonnement. De klant geeft eerst akkoord en betaalt als het klaar is.</p>
    <ul class="list">${r.klussen.map((k) => `<li><a href="#/klus/${esc(k.id)}"><span class="title">${esc(k.titel)}</span><span class="sub">${esc(k.soortLabel)} · ${esc(k.domein)}</span>
      <span class="end"><span class="chip ${KLEUR[k.stand]}">${esc(k.statusLabel)}</span>${k.teBetalen ?? k.hooguit ? `<small class="muted">${euro(k.teBetalen ?? k.hooguit)}</small>` : ""}</span></a></li>`).join("") || `<li class="empty">Nog geen klussen.</li>`}</ul>
    ${can("offering") ? `<h2>Instelling</h2><form class="panel fields" id="f"><label class="check"><input type="checkbox" name="aan"${i.aan ? " checked" : ""}> <span>Klanten kunnen een klus aanvragen</span></label>
      <label>Tarief per uur, zonder btw<input name="tarief" inputmode="decimal" required value="${esc(komma(i.tarief))}" style="max-width:160px"></label>
      <p class="hint">Je rekent per kwartier. Een nieuw tarief geldt voor nieuwe voorstellen.</p><div class="row"><button class="btn primary">Opslaan</button></div></form>` : ""}`;
  const f = $("#f");
  if (f) f.onsubmit = (e) => { e.preventDefault(); const v = formObj(f); busy(e.submitter, async () => { await api("/v1/admin/klussen/instelling", { method: "PUT", body: { aan: v.aan === "on", tarief: v.tarief } }); toast("Opgeslagen"); rerender(); }); };
}

export async function klus(g, id) {
  const { $, $$, esc, root, api, busy, toast, euro, icoon, formObj, formDlg, confirmDlg, rerender } = g;
  const pad = `/v1/admin/klussen/${encodeURIComponent(id)}`, k = await api(pad), loopt = k.stand === "akkoord", bieden = ["gevraagd", "aangeboden"].includes(k.stand);
  const doe = (b, wat, body, klaar) => busy(b, async () => { await api(`${pad}/${wat}`, { body }); toast(klaar); rerender(); });
  root.innerHTML = `<p><a class="link" href="#/klussen">${icoon("links", "klein")} Alle klussen</a></p><h1>${esc(k.titel)}</h1>
    <p class="lead"><span class="chip ${KLEUR[k.stand]}">${esc(k.statusLabel)}</span> ${esc(k.soortLabel)} · <a class="link" href="#/klant/${esc(k.orderId)}">${esc(k.domein)}</a>${k.ticketId ? ` · <a class="link" href="#/hulpvraag/${esc(k.ticketId)}">Gesprek</a>` : ""}</p>
    ${k.voorstel && !bieden ? `<div class="panel" style="white-space:pre-wrap">${esc(k.voorstel)}</div>` : ""}
    ${k.hooguit ? `<dl class="facts"><dt>${k.reken === "vast" ? "Vaste prijs" : "Hooguit"}</dt><dd>${euro(k.hooguit)} met btw${k.kwartieren ? ` (${kwartieren(k.kwartieren)})` : ""}</dd>${k.totNu !== null && !bieden ? `<dt>Gewerkt</dt><dd>${kwartieren(k.gewerkt)}, ${euro(k.totNu)}</dd>` : ""}${k.teBetalen !== null ? `<dt>Te betalen</dt><dd>${euro(k.teBetalen)}</dd>` : ""}</dl>` : ""}
    ${k.vanaf ? `<p class="note">De klant wacht eerst de bedenktijd af. Beginnen kan op ${datum(k.vanaf)}.</p>` : ""}
    ${k.gestopt && loopt ? `<p class="note warn">De klant is gestopt. Vul bij afronden in wat er al gedaan is, naar verhouding van de prijs.</p>` : ""}
    ${k.meer ? `<p class="note">Je vroeg om ${kwartieren(k.meer.kwartieren)}. De klant heeft nog niet geantwoord.</p>` : ""}
    ${loopt ? `<div class="row" style="margin-top:14px"><button class="btn primary" id="klaar">Afronden</button>${k.reken === "uur" && !k.gestopt ? `<button class="btn" id="meer">Meer tijd vragen</button>` : ""}</div>` : ""}
    ${bieden ? `<h2>${k.stand === "aangeboden" ? "Voorstel wijzigen" : "Voorstel doen"}</h2><form class="panel fields" id="v"><label>Wat ga je doen<textarea name="voorstel" required maxlength="5000">${esc(k.voorstel)}</textarea></label>
      <div class="row"><label>Rekenen<select name="reken"><option value="uur">Per kwartier</option><option value="vast"${k.reken === "vast" || (!k.reken && k.soort === "bouwen") ? " selected" : ""}>Vaste prijs</option></select></label>
        <label id="lk">Hooguit zoveel kwartieren<input name="kwartieren" type="number" min="1" max="400" value="${k.kwartieren ?? 4}"></label><label id="lp">Prijs met btw<input name="prijs" inputmode="decimal" value="${esc(k.reken === "vast" ? komma(k.hooguit) : "")}"></label></div>
      <p class="hint">Je uurtarief is ${euro(k.tarief)} zonder btw. Een voorstel blijft 30 dagen geldig.</p>
      <div class="row"><button class="btn primary">Voorstel sturen</button><span class="grow"></span><button type="button" class="btn danger" id="nee">Niet doen</button></div></form>` : ""}
    ${k.uren.length ? `<h2>Tijd</h2><ul class="list">${k.uren.map((u) => `<li><div class="item"><span class="title">${esc(u.wat)}</span><span class="sub">${datum(u.dag)}${u.door ? ` · ${esc(u.door)}` : ""}</span><span class="end">${kwartieren(u.kwartieren)}${loopt ? `<button class="btn small danger" data-weg="${u.id}">Verwijderen</button>` : ""}</span></div></li>`).join("")}</ul>` : ""}
    ${loopt && !k.gestopt && !k.vanaf ? `<h2>Tijd schrijven</h2><form class="panel fields" id="u"><label>Wat heb je gedaan <small>(de klant leest dit)</small><input name="wat" required maxlength="300"></label>
      <div class="row"><label>Kwartieren<input name="kwartieren" type="number" min="1" max="96" value="1" required></label><label>Dag<input name="dag" type="date"></label></div><div class="row"><button class="btn primary">Opschrijven</button></div></form>` : ""}`;
  const v = $("#v"), u = $("#u"), op = (sel, fn) => { const b = $(sel); if (b) b.onclick = () => fn(b); };
  if (v) {
    const toon = () => { const vast = v.elements.reken.value === "vast"; $("#lk").hidden = vast; $("#lp").hidden = !vast; };
    v.elements.reken.onchange = toon; toon();
    v.onsubmit = (e) => { e.preventDefault(); const x = formObj(v); doe(e.submitter, "voorstel", { ...x, kwartieren: Number(x.kwartieren) }, "Verstuurd"); };
  }
  if (u) u.onsubmit = (e) => { e.preventDefault(); const x = formObj(u); doe(e.submitter, "uren", { ...x, kwartieren: Number(x.kwartieren) }, "Opgeschreven"); };
  $$("[data-weg]").forEach((b) => b.onclick = () => doe(b, "uren-weg", { nr: b.dataset.weg }, "Verwijderd"));
  op("#nee", async (b) => { if (await confirmDlg("Klus niet doen?", "De klant krijgt bericht dat het niet doorgaat.", "Niet doen", true)) doe(b, "afwijzen", {}, "Afgewezen"); });
  op("#meer", async (b) => {
    const x = await formDlg("Meer tijd vragen", "De klant moet hier opnieuw akkoord op geven.", `<label>Kwartieren in totaal<input name="kwartieren" type="number" min="${k.kwartieren + 1}" max="400" value="${k.kwartieren + 1}" required></label><label>Waarom<textarea name="reden" required maxlength="1000"></textarea></label>`, "Vragen");
    if (x) doe(b, "meer", { ...x, kwartieren: Number(x.kwartieren) }, "Gevraagd");
  });
  op("#klaar", async (b) => {
    const vol = k.reken === "vast" ? k.hooguit : k.totNu;
    const x = await formDlg("Klus afronden", "De klant krijgt bericht en betaalt in de app. Minder rekenen mag altijd.", `<label>Te betalen, met btw<input name="bedrag" inputmode="decimal" required value="${k.gestopt ? "" : esc(komma(vol))}"></label>`, "Afronden");
    if (x) doe(b, "klaar", x, "Afgerond");
  });
}

export async function collectief(g) {
  const { $, $$, esc, root, api, busy, toast, euro, formObj, formDlg } = g;
  let r = await api("/v1/admin/collectief");
  const doe = (b, pad, method, body, klaar) => busy(b, async () => { r = await api(`/v1/admin/collectief${pad}`, { method, body }); toast(klaar); teken(); });
  const JAAR = (j) => [["Klanten", j.klanten], ["Leden", j.leden], ["Ontvangen voor abonnementen", euro(j.ontvangen)], ["Geschatte kosten", euro(j.kosten)], ["Vergoeding", euro(j.vergoeding)], ["Ontvangen voor klussen", euro(j.klussen)]];
  const vorig = r.ditJaar.jaar - 1;
  function teken() {
    const i = r.instelling, j = r.ditJaar, was = r.jaren.find((x) => x.jaar === vorig);
    root.innerHTML = `<h1>Collectief</h1><p class="lead">Klanten worden gratis lid, stemmen mee over wat er gebouwd wordt en zien elk jaar de cijfers. Het is een afspraak, geen vereniging of coöperatie.</p>
      <h2>Wensen</h2><ul class="list">${r.wensen.map((w) => `<li><div class="item"><span class="title">${esc(w.titel)}</span><span class="sub">${w.stemmen === 1 ? "1 stem" : `${w.stemmen} stemmen`}${w.doel ? ` · ${euro(w.toegezegd)} van ${euro(w.doel)} toegezegd` : ""}${w.van ? ` · ${esc(w.van)}` : ""}</span>
        <span class="end"><span class="chip ${w.stand === "ingestuurd" ? "warn" : w.stand === "klaar" ? "ok" : ""}">${esc(w.statusLabel)}</span>${w.naar.length ? `<button class="btn small" data-w="${esc(w.id)}">Bewerken</button>` : ""}</span></div></li>`).join("") || `<li class="empty">Nog geen wensen.</li>`}</ul>
      <form class="panel fields" id="n" style="margin-top:12px"><label>Nieuwe wens<input name="titel" required maxlength="120"></label><label>Uitleg<textarea name="tekst" required maxlength="2000"></textarea></label><div class="row"><button class="btn">Toevoegen</button></div></form>
      <h2>Cijfers</h2><p class="hint">Stand van ${j.jaar}, zonder btw. Leden zien pas iets als je een afgelopen jaar publiceert.</p>
      <dl class="facts">${JAAR(j).map(([k, v]) => `<dt>${k}</dt><dd>${v}</dd>`).join("")}</dl>${j.onbekend ? `<p class="note warn">Van een server is de prijs nog niet ingevuld. Vul die in bij <a class="link" href="#/kosten">Kosten</a>.</p>` : ""}
      ${r.jaren.map((x) => `<p class="note">${x.jaar} is gepubliceerd.</p>`).join("")}
      <div class="row"><button class="btn" id="jaar">${was ? `Cijfers van ${vorig} wijzigen` : `Cijfers van ${vorig} publiceren`}</button></div>
      <h2>Instelling</h2><form class="panel fields" id="f"><label class="check"><input type="checkbox" name="aan"${i.aan ? " checked" : ""}> <span>Klanten kunnen lid worden</span></label>
        <label>Uitleg voor klanten <small>(mag leeg blijven)</small><textarea name="uitleg" maxlength="2000">${esc(i.uitleg)}</textarea></label><p class="hint">Nu ${r.leden === 1 ? "1 lid" : `${r.leden} leden`}.</p><div class="row"><button class="btn primary">Opslaan</button></div></form>`;
    const f = $("#f"), n = $("#n");
    f.onsubmit = (e) => { e.preventDefault(); const v = formObj(f); doe(e.submitter, "", "PUT", { aan: v.aan === "on", uitleg: v.uitleg }, "Opgeslagen"); };
    n.onsubmit = (e) => { e.preventDefault(); doe(e.submitter, "/wensen", "POST", formObj(n), "Toegevoegd"); };
    $("#jaar").onclick = async (e) => {
      const b = e.target, x = await formDlg(`Cijfers van ${vorig}`, "Alle leden zien dit. De rest van de cijfers rekent de Dienst zelf uit.", `<label>Vaste lasten zonder btw<input name="vast" inputmode="decimal" value="${esc(komma(was?.vast))}"></label><label>Inkoopvoordeel voor leden<input name="voordeel" inputmode="decimal" value="${esc(komma(was?.voordeel))}"></label><label>Toelichting<textarea name="toelichting" maxlength="3000">${esc(was?.toelichting)}</textarea></label>`, "Publiceren");
      if (x) doe(b, `/jaren/${vorig}`, "PUT", x, "Gepubliceerd");
    };
    $$("[data-w]").forEach((b) => b.onclick = async () => {
      const w = r.wensen.find((x) => x.id === b.dataset.w);
      const x = await formDlg("Wens bewerken", "Gaat de wens op klaar, dan krijgt iedereen die meebetaalt zijn deel te betalen. Dat kun je niet terugdraaien.", `<label>Titel<input name="titel" required maxlength="120" value="${esc(w.titel)}"></label><label>Uitleg<textarea name="tekst" required maxlength="2000">${esc(w.tekst)}</textarea></label>
        <label>Stand<select name="stand"><option value="${w.stand}">${esc(w.statusLabel)}</option>${w.naar.map((s) => `<option value="${s.stand}">${esc(s.statusLabel)}</option>`).join("")}</select></label>
        <label>Prijs om samen te betalen, met btw <small>(leeg: niet nodig)</small><input name="doel" inputmode="decimal" value="${esc(komma(w.doel))}"></label><label>Antwoord aan de leden<textarea name="antwoord" maxlength="2000">${esc(w.antwoord)}</textarea></label>`, "Opslaan");
      if (x) doe(b, `/wensen/${encodeURIComponent(w.id)}`, "PUT", x, "Opgeslagen");
    });
  }
  teken();
}
