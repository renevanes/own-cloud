/** Overstappen naar een andere aanbieder of naar zelf beheren. */
import { bedenktijdRegel, renderAbo } from "./abonnement.js";
import { $, api, busy, day, DEVICE, esc, eurStr, mbStr, NATIVE, openCheckout } from "./basis.js";
import { launchView, renderDash } from "./dashboard.js";
import { aanbiederBrands, aanbiederChoice, brandLine } from "./aanbieders.js";
import { domeinRegel, metDomeinnaam } from "./prijs.js";
import { config, overstapTimer, state, zetConfig, zetOverstapTimer } from "./stand.js";

/** Kiezen waar je cloud heen gaat: een andere aanbieder van de lijst, of zelf beheren. */
export async function overstapKiezen(box) {
  const { aanbieders: all, gekozen } = await api("/api/aanbieders").catch(() => ({ aanbieders: [] }));
  const cur = gekozen ?? state.aanbieder ?? null;
  const list = all.filter((a) => a.url !== cur && a.url !== config.dienst?.url);
  box.innerHTML = `<h2>Overstappen</h2><div class="panel">
    <p style="margin:0">Je cloud verhuist met al je mail, agenda's en foto's. Hij gaat daarvoor even slapen, je gegevens gaan versleuteld naar de nieuwe plek en daar wordt hij weer wakker. Je huidige abonnement wordt daarna opgezegd.</p>
    <div class="choices" id="olist">${list.map((a, i) => aanbiederChoice(a, i, "o")).join("")}
      <button class="choice" data-zelf="1"><span><b>Zelf beheren</b><span class="muted">Met je eigen account bij Scaleway (één sleutel) en je eigen DNS bij deSEC. Je betaalt Scaleway rechtstreeks.</span></span></button></div>
    <p class="msg" id="omsg"></p>
    <div><button class="link" id="oback">Terug naar je abonnement</button></div></div>`;
  aanbiederBrands(list, "o");
  $("#oback").onclick = () => renderAbo();
  $("#olist").onclick = async (e) => {
    const el = e.target.closest?.("[data-i]:not([disabled]),[data-zelf]");
    if (!el) return;
    const naar = el.dataset.zelf ? "zelf" : list[Number(el.dataset.i)].url;
    try {
      await busy(el, () => api("/api/overstap/start", { method: "POST", body: { naar } }));
      zetConfig(await api("/api/config"));
      renderOverstap();
    } catch (err) { $("#omsg").textContent = err.message; $("#omsg").className = "msg err"; }
  };
}

/** Wat er gebeurt en hoe lang je cloud offline is. */
function overstapUitleg(v) {
  const naar = v.naar === "zelf" ? "je eigen account bij Scaleway" : esc(v.naarNaam);
  const min = v.schatting?.minuten;
  const dns = v.van.central
    ? `<li>Je adres <b>${esc(v.van.domain)}</b> gaat mee met de overdrachtscode; er verandert niets aan. Zodra ${naar} klaarstaat, beheert ${naar} je adres al: zet daarna niet te lang over.</li>`
    : v.van.mode === "own"
      ? `<li>Je domein <b>${esc(v.van.domain)}</b> blijft bij je eigen registrar. De DNS verhuist naar ${naar}; de nameservers blijven hetzelfde. <b>Gebruik je DNSSEC?</b> Haal dan vóór het overzetten bij je registrar de DS-records weg; na het overzetten krijg je de nieuwe om in te vullen. Anders is je domein tussendoor voor sommige netwerken onbereikbaar.</li>`
      : v.naar === "zelf"
        ? `<li>Je domein <b>${esc(v.van.domain)}</b> staat geregistreerd via ${esc(v.van.naam)}. De DNS komt in je eigen deSEC-account; DNSSEC gaat bij het register even uit. Daarna krijg je de verhuiscode om je domein naar een registrar naar keuze te verhuizen.</li>`
        : `<li>Je domein <b>${esc(v.van.domain)}</b> verhuist met de verhuiscode naar ${naar}. DNSSEC gaat even uit en ${naar} zet het daarna weer aan.</li>`;
  return `<ul class="results">
    <li>Je cloud gaat slapen bij ${esc(v.van.naam)}: alles wordt versleuteld weggeschreven en gecontroleerd.</li>
    <li>Je gegevens gaan versleuteld naar ${naar}${v.schatting ? ` (${v.schatting.objects} bestanden, ${mbStr(v.schatting.bytes)})` : ""}. Laat ${DEVICE} aan staan en verbonden tot het klaar is.</li>
    <li>Daarna wordt je cloud wakker bij ${naar} en zegt de console je abonnement bij ${esc(v.van.naam)} op. Je oude opslag ruimt ${esc(v.van.naam)} daarna op.</li>
    ${dns}
    <li><b>Je cloud is ${min ? `ongeveer ${min} minuten` : "een tijdje"} offline.</b> Mail die in die tijd binnenkomt, wordt door de afzenders later opnieuw aangeboden.</li>
  </ul>`;
}

/** Het overstappen zelf: inloggen en bestellen bij de nieuwe aanbieder, betalen, overzetten, en de voortgang. */
export async function renderOverstap(msg) {
  const box = $("#abo");
  if (!box) return;
  clearTimeout(overstapTimer);
  let v;
  try { v = await api("/api/overstap"); } catch (err) { box.innerHTML = `<h2>Overstappen</h2><p class="msg err">${esc(err.message)}</p>`; return; }
  if (!v.actief) { zetConfig(await api("/api/config")); return renderAbo(); }
  const brand = v.naar !== "zelf" ? await api(`/api/aanbieder/brand?url=${encodeURIComponent(v.naar)}`).catch(() => null) : null;
  const title = v.stap === "klaar" ? `Je cloud draait nu ${v.naar === "zelf" ? "in je eigen account" : `bij ${esc(v.naarNaam)}`}` : v.naar === "zelf" ? "Overstappen naar zelf beheren" : `Overstappen naar ${esc(v.naarNaam)}`;
  const stop = ["inloggen", "bestellen", "betalen", "zelf", "gereed"].includes(v.stap) ? `<p style="margin:0"><button class="link" id="oStop">Stoppen met overstappen</button></p>` : "";
  let inner = "";
  if (v.stap === "inloggen") {
    inner = `${overstapUitleg(v)}<form class="fields" id="of"><label>Je e-mailadres voor ${esc(v.naarNaam)}<input type="email" name="email" required value="${esc(v.email ?? config.alertEmail ?? "")}"></label><div><button class="btn primary">Stuur de code</button></div></form>
      <form class="fields" id="og" hidden><label>Code uit de mail<input name="code" inputmode="numeric" autocomplete="one-time-code" maxlength="7" required></label><div><button class="btn primary">Inloggen</button></div></form>`;
  } else if (v.stap === "bestellen") {
    const reg = v.van.mode === "register" || v.van.mode === "transfer";
    inner = `${overstapUitleg(v)}<form class="fields" id="of"><fieldset class="radios">${metDomeinnaam(brand?.bundles ?? [], reg ? "transfer" : "own").map((x, i) => `<label class="check"><input type="radio" name="bundle" value="${esc(x.id)}" ${i === 0 ? "checked" : ""}><span>${esc(x.title)} — ${eurStr(x.monthly)} per maand</span></label>`).join("")}</fieldset>
      ${reg ? `<div class="reg"><h3 style="margin:0">Houder van het domein</h3><p class="muted" style="margin:0"><small>Nodig om je domein te verhuizen.</small>${domeinRegel(brand, "transfer")}</p>
        <div class="row"><label>Voornaam<input name="firstName" required></label><label>Achternaam<input name="lastName" required></label></div>
        <label>Bedrijf (optioneel)<input name="company"></label>
        <div class="row"><label>Straat<input name="street" required></label><label style="flex:0 0 110px">Nummer<input name="number" required></label></div>
        <div class="row"><label style="flex:0 0 140px">Postcode<input name="zipcode" required></label><label>Plaats<input name="city" required></label></div>
        <div class="row"><label>Land<input name="country" value="NL" maxlength="2" required></label><label>Telefoon<input name="phone" type="tel" placeholder="Bijv. +31 6 12345678" required></label></div>
        <label>E-mailadres<input name="email" type="email" required value="${esc(v.email ?? "")}"></label></div>` : ""}
      <label class="check"><input type="checkbox" name="terms" required><span>Ik ga akkoord met de ${brand?.termsUrl ? `<a href="${esc(brand.termsUrl)}" target="_blank" rel="noopener">algemene voorwaarden</a>` : "algemene voorwaarden"} van ${esc(v.naarNaam)}</span></label>
      ${bedenktijdRegel(v.naar)}
      <div><button class="btn primary">Afrekenen met iDEAL</button></div></form>`;
  } else if (v.stap === "betalen") {
    const s = v.bestelling;
    inner = `<p style="margin:0">${!s || s.status === "awaiting_payment" ? "Rond de betaling af. Daarna zet " + esc(v.naarNaam) + " alles voor je klaar." : s.status === "failed" ? `Er ging iets mis bij ${esc(v.naarNaam)}: ${esc(s.error ?? "")}` : `${esc(v.naarNaam)} zet alles voor je klaar.`}</p>
      ${s?.steps?.length ? launchView(s) : ""}
      ${v.checkoutUrl && (!s || s.status === "awaiting_payment") ? `<p><button class="btn" id="oPay">Naar de betaalpagina</button></p>` : ""}`;
  } else if (v.stap === "zelf") {
    inner = `${overstapUitleg(v)}<form class="fields" id="of">
      <p class="muted" style="margin:0">Maak bij Scaleway een API-sleutel voor jezelf (zie <button type="button" class="link" data-open="${esc(state.scaleway.keys)}">de sleutelpagina</button>) en bij deSEC een token dat domeinen mag aanmaken (<button type="button" class="link" data-open="https://desec.io/tokens">tokens bij deSEC</button>).</p>
      <label>Toegangssleutel (access key)<input name="accessKey" placeholder="SCW…" autocomplete="off" autocapitalize="characters" spellcheck="false" required></label>
      <label>Geheime sleutel (secret key)<input name="secretKey" type="password" autocomplete="off" spellcheck="false" required></label>
      <details class="adv"><summary>Project kiezen (meestal niet nodig)</summary><label>Project-ID<input name="projectId" autocomplete="off" spellcheck="false"></label></details>
      <label>Token van deSEC<input name="desecToken" autocomplete="off" spellcheck="false" required></label>
      <div><button class="btn primary">Controleren</button></div></form>`;
  } else if (v.stap === "gereed") {
    inner = `${overstapUitleg(v)}${v.preview?.destination.monthly ? `<p>Nieuwe maandprijs: <b>${esc(v.preview.destination.monthly.value)} ${esc(v.preview.destination.monthly.currency)}</b>, inclusief btw. De oude cloud blijft actief tot je hieronder begint. Elk overgezet bestand wordt met SHA-256 gecontroleerd.</p>` : `<p>Elk overgezet bestand wordt met SHA-256 gecontroleerd. De kosten voor zelf beheren volgen uit de gekozen servers en opslag.</p>`}<p class="note" style="margin:0">${v.naar === "zelf" ? "Je sleutels werken." : `${esc(v.naarNaam)} staat klaar${v.bestelling?.status === "ready" ? "" : " en wacht op je DNS"}.`} Kies een rustig moment: tijdens het overzetten is je cloud offline.</p>
      <div><button class="btn primary big" id="oNu">Nu overzetten</button></div>`;
  } else if (v.stap === "klaar") {
    const k = v.klaar ?? {};
    inner = `<p style="margin:0">Je mail, agenda's en foto's zijn mee. Je abonnement bij ${esc(v.van.naam)} is opgezegd${k.endsAt ? ` (loopt af op ${day(k.endsAt)})` : ""}; zij ruimen je oude opslag op.</p>
      ${k.ds?.length ? `<p class="note warn" style="margin:0"><b>Nog één ding:</b> zet bij je registrar de nieuwe DNSSEC-gegevens (DS-records) voor ${esc(v.van.domain)}:</p><div class="ns">${k.ds.map((x) => `<code>${esc(x)}</code>`).join("")}</div>` : ""}
      ${k.authCode ? `<p style="margin:0">Verhuiscode voor <b>${esc(v.van.domain)}</b> (om je domein bij ${esc(v.van.naam)} weg te halen):</p><div class="ns"><code>${esc(k.authCode)}</code></div>` : ""}
      <div><button class="btn primary" id="oClose">Sluiten</button></div>`;
  } else if (v.stap === "teruggezet") {
    inner = `<p style="margin:0">Je cloud draait weer bij ${esc(v.van.naam)}, met al je gegevens.${v.klaar?.ds?.length ? "" : ""}</p>
      ${v.klaar?.ds?.length ? `<p class="note warn" style="margin:0">Zet bij je registrar deze DNSSEC-gegevens (DS-records):</p><div class="ns">${v.klaar.ds.map((x) => `<code>${esc(x)}</code>`).join("")}</div>` : ""}
      <div><button class="btn primary" id="oClose">Sluiten</button></div>`;
  } else {
    // overzetten, mislukt, terug
    inner = `${launchView({ steps: v.stappen })}
      ${v.fout ? `<p class="note warn" style="margin:0">${esc(v.fout)}</p>
        <div class="actions" style="margin:0">${v.stap === "mislukt" ? `<button class="btn primary" id="oNu">Opnieuw proberen</button>` : ""}${v.kanTerug ? `<button class="btn" id="oTerug">Terug naar ${esc(v.van.naam)}</button>` : ""}</div>` : `<p class="muted" style="margin:0"><small>Laat ${DEVICE} aan staan tot het klaar is. Je kunt dit scherm sluiten; de console gaat verder waar hij was.</small></p>`}`;
  }
  box.innerHTML = `<h2>${title}</h2>${brandLine(brand)}<div class="panel">${inner}${stop}<p class="msg ${msg?.ok ? "ok" : msg ? "err" : ""}" id="omsg">${esc(msg?.text ?? "")}</p></div>`;
  const fail = (err) => { $("#omsg").textContent = err.message; $("#omsg").className = "msg err"; };
  box.onclick = null;
  box.querySelectorAll("[data-open]").forEach((b) => b.onclick = () => (NATIVE ? NATIVE.openUrl(b.dataset.open) : window.open(b.dataset.open, "_blank", "noopener")));
  $("#oStop")?.addEventListener("click", async (e) => {
    if (!confirm(v.orderId ? `Stoppen met overstappen?\n\nJe bestelling bij ${v.naarNaam} wordt opgezegd. Je cloud blijft bij ${v.van.naam}.` : "Stoppen met overstappen?")) return;
    try { await busy(e.target, () => api("/api/overstap/stoppen", { method: "POST" })); zetConfig(await api("/api/config")); renderAbo(); } catch (err) { fail(err); }
  });
  $("#oClose")?.addEventListener("click", async (e) => { try { await busy(e.target, () => api("/api/overstap/stoppen", { method: "POST" })); zetConfig(await api("/api/config")); renderDash(); } catch (err) { fail(err); } });
  // Is de vorige betaalpagina verlopen of afgebroken, dan maakt de aanbieder een nieuwe.
  $("#oPay")?.addEventListener("click", async (e) => { try { openCheckout((await busy(e.target, () => api("/api/overstap/betalen", { method: "POST" }))).checkoutUrl); } catch (err) { fail(err); } });
  $("#oNu")?.addEventListener("click", async (e) => {
    if (!confirm(`Nu overzetten?\n\nJe cloud gaat slapen en is ${v.schatting?.minuten ? `ongeveer ${v.schatting.minuten} minuten` : "een tijdje"} offline. Daarna draait hij ${v.naar === "zelf" ? "in je eigen account" : `bij ${v.naarNaam}`}.`)) return;
    try { await busy(e.target, () => api("/api/overstap/nu", { method: "POST", body: { confirm: true } })); renderOverstap(); } catch (err) { fail(err); }
  });
  $("#oTerug")?.addEventListener("click", async (e) => {
    if (!confirm(`Terug naar ${v.van.naam}?\n\nJe cloud wordt weer wakker bij ${v.van.naam}, met je gegevens van vóór het overstappen.`)) return;
    try { await busy(e.target, () => api("/api/overstap/terug", { method: "POST" })); renderOverstap(); } catch (err) { fail(err); }
  });
  const f = $("#of"), g = $("#og");
  if (f && v.stap === "inloggen") {
    f.onsubmit = async (e) => {
      e.preventDefault();
      try { await busy($("button", f), () => api("/api/overstap/login", { method: "POST", body: { email: f.email.value } })); f.hidden = true; g.hidden = false; g.code.focus(); }
      catch (err) { fail(err); }
    };
    g.onsubmit = async (e) => {
      e.preventDefault();
      try { await busy($("button", g), () => api("/api/overstap/verify", { method: "POST", body: { code: g.code.value } })); renderOverstap(); }
      catch (err) { fail(err); }
    };
  }
  if (f && v.stap === "bestellen") {
    f.onsubmit = async (e) => {
      e.preventDefault();
      const reg = f.firstName ? Object.fromEntries(["firstName", "lastName", "company", "street", "number", "zipcode", "city", "country", "phone", "email"].map((k) => [k, f[k].value.trim()])) : undefined;
      try {
        const r = await busy($("button.primary", f), () => api("/api/overstap/order", { method: "POST", body: { bundle: f.bundle?.value, acceptTerms: f.terms.checked, ...(reg ? { registrant: reg, domeinPrijs: brand?.domeinPrijs ?? undefined } : {}) } }));
        openCheckout(r.checkoutUrl);
        renderOverstap();
      } catch (err) { fail(err); }
    };
  }
  if (f && v.stap === "zelf") {
    f.onsubmit = async (e) => {
      e.preventDefault();
      try { await busy($("button.primary", f), () => api("/api/overstap/zelf", { method: "POST", body: { accessKey: f.accessKey.value, secretKey: f.secretKey.value, projectId: f.projectId.value, desecToken: f.desecToken.value } })); renderOverstap({ ok: true, text: "Je sleutels werken." }); }
      catch (err) { fail(err); }
    };
  }
  // Bijwerken zolang er iets loopt (betalen, klaarzetten, overzetten, terug).
  if (["betalen", "overzetten", "terug"].includes(v.stap) && !v.fout) zetOverstapTimer(setTimeout(() => { if ($("#abo")) renderOverstap(); }, 2500));
}

/** Hulpvragen aan je aanbieder: nieuwe vraag, eerdere vragen en antwoorden. */
export async function helpPanel(box, fail) {
  let list, hulp;
  try { const r = await api("/api/dienst/tickets"); list = r.tickets ?? []; hulp = r.hulp; } catch (err) { return fail(err); }
  const STATUS = { open: "wacht op antwoord", beantwoord: "beantwoord", answered: "beantwoord", closed: "is afgesloten", gesloten: "is afgesloten" };
  box.innerHTML = `<form class="fields" id="tf"><h3 style="margin:0">Nieuwe vraag</h3>
      ${hulp?.antwoordDagen ? `<p class="muted" style="margin:0">${hulp.antwoordDagen === 1 ? "Je krijgt binnen 1 werkdag antwoord." : `Je krijgt binnen ${hulp.antwoordDagen} werkdagen antwoord.`}</p>` : ""}
      ${hulp?.contact ? `<p class="muted" style="margin:0">${esc(hulp.contact.naam)} helpt je.${hulp.contact.email ? ` <a href="mailto:${esc(hulp.contact.email)}">${esc(hulp.contact.email)}</a>` : ""}${hulp.contact.telefoon ? ` · <a href="tel:${esc(hulp.contact.telefoon.replace(/[^+0-9]/g, ""))}">${esc(hulp.contact.telefoon)}</a>` : ""}</p>` : ""}
      <label>Onderwerp<input name="subject" maxlength="120" required></label>
      <label>Je vraag<textarea name="message" rows="4" maxlength="5000" required></textarea></label>
      <div><button class="btn primary">Versturen</button></div></form>
    ${list.length ? `<h3>Eerdere vragen</h3><ul class="items">${list.map((t) => `<li><b>${esc(t.subject)}</b><span class="sub">${esc(t.statusLabel ?? STATUS[t.status] ?? t.status ?? "")}${t.updatedAt ? " · " + day(t.updatedAt) : ""}</span><span class="end"><button class="link" data-t="${esc(t.id)}">Openen</button></span></li>`).join("")}</ul>` : ""}
    <div id="tview"></div>`;
  $("#tf").onsubmit = async (e) => {
    e.preventDefault();
    try { await busy($("#tf button"), () => api("/api/dienst/tickets", { method: "POST", body: { subject: e.target.subject.value, message: e.target.message.value } })); helpPanel(box, fail); }
    catch (err) { fail(err); }
  };
  box.querySelectorAll("[data-t]").forEach((btn) => btn.onclick = async () => {
    try {
      const t = await api(`/api/dienst/ticket?id=${encodeURIComponent(btn.dataset.t)}`);
      $("#tview").innerHTML = `<div class="panel"><b>${esc(t.subject)}</b>${(t.messages ?? []).map((m) => `<div class="tmsg ${m.from === "customer" ? "me" : ""}"><small class="muted">${esc(m.name ?? (m.from === "customer" ? "Jij" : "Aanbieder"))} · ${day(m.at)}</small><p>${esc(m.body ?? "")}</p></div>`).join("")}
        <form class="fields" id="rf"><label>Reageren<textarea name="message" rows="3" required></textarea></label><div><button class="btn">Versturen</button></div></form></div>`;
      $("#rf").onsubmit = async (e) => {
        e.preventDefault();
        try { await busy($("#rf button"), () => api("/api/dienst/ticket/reply", { method: "POST", body: { id: t.id, message: e.target.message.value } })); btn.click(); }
        catch (err) { fail(err); }
      };
    } catch (err) { fail(err); }
  });
}
