/** Je abonnement bij de dienst, met facturen en betalen. */
import { icoon } from "/shared/iconen.js";
import { $, api, busy, day, esc, eurStr, NATIVE, openCheckout, PAY_STATUS } from "./basis.js";
import { beheerPaneel, beheerRegel } from "./beheer.js";
import { foldPhone, renderHulp } from "./dashboard.js";
import { inlogVak } from "./inloggen.js";
import { volg } from "./klant.js";
import { jaarOpzeggen, jaarRegel } from "./jaar.js";
import { opslagPaneel } from "./opslag.js";
import { helpPanel, overstapKiezen, renderOverstap } from "./overstap.js";
import { geldHtml } from "./prijs.js";
import { applyBrand, brandLine } from "./aanbieders.js";
import { samenPaneel } from "./samen.js";
import { config, zetConfig } from "./stand.js";

window.__eigenPaid = () => { if (config?.dienst?.orderId) (config.dienst.alleenHulp && !document.querySelector("#abo .abo") ? renderHulp() : document.querySelector("#abo") ? renderAbo() : volg()); };

async function showInvoice(id) {
  const { html } = await api(`/api/dienst/invoice?id=${encodeURIComponent(id)}`);
  if (NATIVE?.printHtml) return NATIVE.printHtml(`Factuur ${id}`, html);
  const dlg = document.createElement("dialog");
  dlg.className = "invoice";
  dlg.innerHTML = `<iframe title="Factuur" sandbox="allow-same-origin allow-modals"></iframe><div class="row"><button class="btn primary" id="ip">Afdrukken of opslaan als pdf</button><button class="btn" id="ic">Sluiten</button></div>`;
  document.body.append(dlg);
  dlg.querySelector("iframe").srcdoc = html;
  dlg.querySelector("#ip").onclick = () => dlg.querySelector("iframe").contentWindow.print();
  dlg.querySelector("#ic").onclick = () => { dlg.close(); dlg.remove(); };
  dlg.showModal();
}

/** Vóór het bestellen: dat je je kunt bedenken en waar de knop daarvoor staat (verplicht). */
export const bedenktijdRegel = (url) => `<p class="muted" style="margin:0"><small>Je kunt je 14 dagen bedenken en krijgt dan alles terug. De knop daarvoor staat in je abonnement${/^https?:/.test(url ?? "") ? ` en op <a href="${esc(url)}/herroepen" target="_blank" rel="noopener">deze pagina</a>` : ""}.</small></p>`;

/** Hoe het met betalen staat en wat je eraan doet. */
function geldStand(b, cancelled) {
  const open = b.outstanding ? eurStr(b.outstanding) : null, terug = b.payments?.[0]?.status === "charged_back";
  const weer = b.incassoStil ? " Afschrijven is een paar keer niet gelukt en daarom gestopt; na deze betaling gaat dat weer vanzelf." : "";
  const tekst = b.status === "suspended" ? (open ? `Je abonnement is opgeschort: je servers staan uit. Je gegevens zijn er nog. Reken ${open} af, dan gaat je cloud vanzelf weer aan.${weer}` : "Je abonnement is opgeschort: je servers staan uit. Je gegevens zijn er nog. Je aanbieder zet hem weer aan; vraag het bij Hulp vragen.")
    : open && cancelled ? `Er staat nog ${open} open van vóór je opzegging.`
    : open ? `${terug ? "Je laatste betaling is teruggeboekt" : "De laatste betaling is niet gelukt"} (${open} staat open). Je cloud draait gewoon door; reken het openstaande bedrag af of kies een andere betaalmethode.${weer}`
    : b.incassoStil && !cancelled ? "Afschrijven is een paar keer niet gelukt en daarom gestopt. Er staat niets open. Kies opnieuw een betaalmethode, dan loopt je abonnement gewoon door." : "";
  return tekst ? `<p class="note warn" style="margin:0">${tekst}</p>${open ? `<div><button class="btn primary" data-a="settle">Nu betalen</button></div>` : ""}` : "";
}

/** Opgezegd: tot wanneer je je kunt bedenken, en hoe je meeneemt wat je wilt houden. */
function opgezegd(b) {
  if (!b.canResume || b.alleenHulp) return "";
  return `<p class="note" style="margin:0">Je gegevens blijven staan tot en met ${day(b.doorTot)}. Tot dan kun je toch doorgaan. Wil je weg, <a href="https://cloud.${esc(b.domain)}/#instellingen/gegevens" target="_blank" rel="noopener" data-cloud>download dan eerst alles uit je cloud</a>.</p>`;
}

let betaalTimer = null;
/** Na het openen van een betaalpagina: kijken tot de betaling binnen is, hooguit een kwartier. */
function wachtOpBetaling(b, tekst) {
  clearTimeout(betaalTimer);
  const beeld = (x) => JSON.stringify([x.status, x.outstanding, x.mandate, x.incassoStil]), was = beeld(b), tot = Date.now() + 15 * 60_000;
  const kijk = async () => {
    if (!$("#abo .abo") || Date.now() > tot) return;
    const nu = await api("/api/dienst/billing").catch(() => null);
    if (nu && beeld(nu) !== was) return renderAbo({ ok: true, text: tekst });
    betaalTimer = setTimeout(kijk, 4000);
  };
  betaalTimer = setTimeout(kijk, 4000);
}

/** Abonnement bij de Eigen Cloud Dienst: pakket, betaalmethode, betalingen en facturen, opzeggen. */
export async function renderAbo(msg) {
  const box = $("#abo");
  if (!box) return;
  if (config?.overstap) return renderOverstap();
  let b;
  try { b = await api("/api/dienst/billing"); }
  catch (err) {
    box.onclick = null;
    if (err.data?.inloggen) { box.innerHTML = `<h2>Abonnement</h2><div class="panel"><p style="margin:0">Het is een tijd geleden dat je bij je aanbieder was. Log opnieuw in om je abonnement te zien.</p><div id="inlog"></div></div>`; foldPhone(box); return inlogVak($("#inlog"), () => renderAbo({ ok: true, text: "Je bent weer ingelogd." })); }
    box.innerHTML = `<h2>Abonnement</h2><p class="msg err">${esc(err.message)}</p>`;
    foldPhone(box);
    return;
  }
  // Net ontbonden: de Dienst stopt alles op de achtergrond; de knoppen gaan meteen weg.
  const cancelled = b.status === "cancelled" || ["uitvoeren", "verwerkt"].includes(b.herroepen?.status);
  const [brand, ann] = await Promise.all([api("/api/dienst/brand").catch(() => null), api("/api/dienst/announcements").catch(() => ({ announcements: [] }))]);
  applyBrand(brand);
  const users = b.users ?? null, geld = geldStand(b, cancelled), loopt = !cancelled && b.status !== "suspended", wijzig = loopt && !b.jaar;
  const stand = b.herroepen?.op && cancelled ? "Gestopt" : cancelled ? (b.endsAt ? `Opgezegd; loopt tot ${day(b.endsAt)}` : "Opgezegd") : b.nextPaymentDate ? `Volgende betaling ${day(b.nextPaymentDate)}` : "";
  box.innerHTML = `${(ann.announcements ?? []).map((a) => `<div class="note ${a.severity === "storing" ? "warn" : ""} bericht"><b>${esc(a.title)}</b>${a.body ? `<br>${esc(a.body)}` : ""}${a.startsAt || a.endsAt ? `<br><small class="muted">${a.startsAt ? "Vanaf " + day(a.startsAt) : ""}${a.endsAt ? " tot " + day(a.endsAt) : ""}</small>` : ""}</div>`).join("")}
    <h2>Abonnement</h2>
    ${brandLine(brand)}
    <div class="panel abo">
      <div><b>${esc(b.bundle.title)}</b> · ${eurStr(b.jaar ? { value: b.jaar.perMaand } : b.bundle.monthly)} per maand<br>
        <span class="muted">${[stand, b.mandate && esc(b.mandate.label ?? b.mandate.method), !cancelled && beheerRegel(b)].filter(Boolean).join(" · ")}</span></div>
      ${geld}${jaarRegel(b)}${opgezegd(b)}
      ${b.nieuwePrijs && !cancelled ? `<p class="note" style="margin:0">Vanaf je eerste betaling op of na ${day(b.nieuwePrijs.vanaf)} betaal je ${eurStr(b.nieuwePrijs)} per maand.</p>` : ""}
      ${geldHtml([b], esc)}
      <div class="actions" style="margin:0">
        ${wijzig && !b.alleenHulp ? `<button class="btn" data-a="bundle">Ander pakket</button>` : ""}${!cancelled || b.canResume ? `<button class="btn" data-a="payment-method">Betaalmethode wijzigen</button>` : ""}
        ${b.canResume ? `<button class="btn primary" data-a="resume">Toch doorgaan</button>` : ""}
        ${b.domainTransferable ? `<button class="btn" data-a="authcode">Verhuiscode domein</button>` : ""}
        ${loopt && !b.alleenHulp ? `<button class="btn" data-a="overstap">Overstappen</button>` : ""}
        ${users && users.extraUserMonthly && wijzig ? `<button class="btn" data-a="users">Gebruikers</button>` : ""}
        ${b.opslag && wijzig && (b.opslag.stap || b.opslag.extraGb) ? `<button class="btn" data-a="opslag">Opslag</button>` : ""}
        ${b.beheer && loopt ? `<button class="btn" data-a="beheer">Beheer</button>` : ""}
        <button class="btn" data-a="help">Hulp vragen</button>
        ${b.samen ? `<button class="btn" data-a="samen">Klussen en collectief</button>` : ""}
        ${!cancelled ? `<button class="btn danger" data-a="cancel">Opzeggen</button>` : ""}
      </div>
      ${users ? (() => { const n = (users.included ?? 1) + (users.extra ?? 0); return `<p class="muted" style="margin:0"><small>Ruimte voor ${n} ${n === 1 ? "gebruiker" : "gebruikers"} in je cloud${users.extra ? ` (waarvan ${users.extra} bijgekocht)` : ""}.</small></p>`; })() : ""}
      ${b.opslag ? `<p class="muted" style="margin:0"><small>${b.opslag.gebruikt === null ? `${b.opslag.gb} GB opslag.` : `${Math.round(b.opslag.gebruikt / 1e9)} van ${b.opslag.gb} GB opslag in gebruik.`}</small></p>` : ""}
      ${b.herroepen?.tot ? `<p style="margin:0"><small class="muted">Bedenktijd tot en met ${day(b.herroepen.tot)}.</small><br><button class="btn" data-a="herroepen">Hier de overeenkomst ontbinden</button></p>` : ""}
      ${b.herroepen?.op ? `<p class="note" style="margin:0">Je hebt de overeenkomst ontbonden op ${day(b.herroepen.op)}. ${b.herroepen.status === "verwerkt" ? (Number(b.herroepen.terug?.value) ? `We hebben ${eurStr(b.herroepen.terug)} teruggestuurd.` : "Je had nog niets betaald.") : "We betalen alles terug wat je hebt betaald."}<br><small class="muted">Kenmerk: ${esc(b.herroepen.kenmerk)}</small></p>` : ""}
      <div id="aboExtra"></div>
      <p class="msg ${msg?.ok ? "ok" : msg ? "err" : ""}" id="amsg">${esc(msg?.text ?? "")}</p>
    </div>
    ${b.payments?.length ? `<h2>Betalingen</h2><ul class="items">${b.payments.map((p) => `<li><span class="flag">${p.status === "paid" ? icoon("vink") : p.status === "failed" ? icoon("sluit") : "·"}</span>
      <b>${eurStr(p.amount)}</b><span class="sub">${day(p.date)} · ${esc(PAY_STATUS[p.status] ?? p.status)}${p.terug ? ` · ${eurStr(p.terug)} teruggestort` : ""}${p.description ? " · " + esc(p.description) : ""}</span>
      <span class="end">${p.invoiceId ? `<button class="link" data-invoice="${esc(p.invoiceId)}">Factuur</button>` : ""}</span></li>`).join("")}</ul>` : ""}`;
  foldPhone(box);
  // Op de telefoon zit dit achter een tik; is er iets met betalen of een melding, dan staat het open.
  if (msg || (geld && !document.querySelector(".dash details.fold[open]"))) { const d = $("details.fold", box); if (d) d.open = true; }
  const extra = $("#aboExtra"), amsg = $("#amsg");
  const fail = (err) => { amsg.textContent = err.message; amsg.className = "msg err"; };
  box.onclick = async (e) => {
    const inv = e.target.closest?.("[data-invoice]")?.dataset.invoice;
    if (inv) return showInvoice(inv).catch(fail);
    const a = e.target.closest?.("[data-a]")?.dataset.a;
    if (!a) return;
    if (a === "users") {
      const price = users.extraUserMonthly;
      extra.innerHTML = `<form class="fields" id="uf"><label>Extra gebruikers bovenop de ${users.included} in je pakket<input type="number" name="count" min="0" max="100" value="${users.extra ?? 0}"></label>
        <p class="muted" style="margin:0"><small>${eurStr(price)} per extra gebruiker per maand. Je kunt ze meteen toevoegen in je cloud (Instellingen → Gebruikers).</small></p>
        <div><button class="btn primary">Opslaan</button></div></form>`;
      $("#uf").onsubmit = async (ev) => {
        ev.preventDefault();
        try { const r = await busy($("#uf button"), () => api("/api/dienst/users", { method: "POST", body: { count: Number($("#uf").count.value) } })); zetConfig(await api("/api/config")); renderAbo({ ok: true, text: `Je cloud heeft nu ruimte voor ${r.maxUsers} gebruikers.` }); }
        catch (err) { fail(err); }
      };
      return;
    }
    if (a === "opslag") return opslagPaneel(extra, b.opslag, { api, busy, fail, eurStr, klaar: (r) => renderAbo({ ok: true, text: `Je cloud heeft nu ${r.opslag.gb} GB opslag. Vanaf ${day(r.effective)} betaal je ${eurStr(r.amount)} per maand.` }) });
    if (a === "beheer") return beheerPaneel(extra, b.beheer, { api, busy, fail, klaar: (text) => renderAbo({ ok: true, text }) });
    if (a === "help") return helpPanel(extra, fail);
    if (a === "samen") return samenPaneel(extra, { api, esc, busy, fail, day, openCheckout });
    if (a === "herroepen") {
      extra.innerHTML = `<form class="fields" id="hf"><p style="margin:0">${b.alleenHulp ? "De hulp stopt meteen en je krijgt alles terug wat je hebt betaald. Je cloud blijft gewoon draaien." : "Je cloud stopt meteen en je krijgt alles terug wat je hebt betaald. Haal eerst uit je cloud wat je wilt bewaren."}</p>
        <label>Je naam<input name="naam" autocomplete="name" required maxlength="100" value="${esc(b.herroepen.naam ?? "")}"></label>
        <p class="muted" style="margin:0"><small>De bevestiging gaat naar ${esc(config.dienst?.email ?? "je e-mailadres")}.</small></p>
        <div class="actions" style="margin:0"><button class="btn danger">Ontbinding bevestigen</button><button type="button" class="btn" id="hn">Toch niet</button></div></form>`;
      $("#hn").onclick = () => { extra.innerHTML = ""; };
      $("#hf").onsubmit = async (ev) => {
        ev.preventDefault();
        try { await busy($("#hf button"), () => api("/api/dienst/herroepen", { method: "POST", body: { naam: $("#hf").naam.value } })); renderAbo({ ok: true, text: "Ontbonden. Je krijgt een bevestiging per mail." }); }
        catch (err) { fail(err); }
      };
      return;
    }
    if (a === "overstap") return overstapKiezen(box);
    if (a === "bundle") {
      extra.innerHTML = `<form class="fields" id="bf"><fieldset class="radios">${b.bundles.map((x) => `<label class="check"><input type="radio" name="bundle" value="${esc(x.id)}" ${x.current ? "checked" : ""}><span>${esc(x.title)} — ${eurStr(x.monthly)} per maand${x.current ? " (nu)" : ""}</span>${x.nietErbij?.length ? ` <small>Zonder ${esc(x.nietErbij.join(", "))}</small>` : ""}</label>`).join("")}</fieldset>
        <p class="muted" style="margin:0"><small>Meer servers kun je meteen gebruiken; het nieuwe bedrag geldt vanaf de volgende betaling.</small></p>
        <div><button class="btn primary">Pakket wijzigen</button></div></form>`;
      $("#bf").onsubmit = async (ev) => {
        ev.preventDefault();
        try { const r = await busy($("#bf button"), () => api("/api/dienst/bundle", { method: "POST", body: { bundle: $("#bf").bundle.value } })); zetConfig(await api("/api/config")); renderAbo({ ok: true, text: `Gewijzigd naar ${r.bundle.title}; het nieuwe bedrag geldt vanaf ${day(r.effective)}. Je cloud past het aantal servers zelf aan.` }); }
        catch (err) { fail(err); }
      };
      return;
    }
    if (a === "cancel" && !confirm(b.alleenHulp ? "De hulp opzeggen?\n\nJe kunt om hulp vragen tot het einde van de betaalde periode. Je cloud blijft daarna gewoon draaien." : b.jaar ? jaarOpzeggen(b) : "Je abonnement opzeggen?\n\nJe betaalt niets meer. Na het einde van de betaalde periode blijft je cloud nog 30 dagen staan. In die tijd kun je je bedenken, of alles downloaden wat je wilt houden. Daarna wissen we hem.")) return;
    try {
      const r = await busy(e.target, () => api(a === "authcode" ? "/api/dienst/authcode" : `/api/dienst/${a}`, a === "authcode" ? {} : { method: "POST" }));
      if (r.checkoutUrl) { openCheckout(r.checkoutUrl); wachtOpBetaling(b, a === "settle" ? "Je betaling is binnen." : "Je betaalmethode is bijgewerkt."); amsg.textContent = "Rond de betaling af; daarna wordt dit vanzelf bijgewerkt."; amsg.className = "msg ok"; return; }
      if (a === "authcode") { extra.innerHTML = `<p style="margin:0">Verhuiscode voor <b>${esc(r.domain)}</b>:</p><div class="ns"><code>${esc(r.authCode)}</code></div><p class="muted" style="margin:0"><small>Geef deze code aan je nieuwe registrar. Het verhuizen kost daar meestal een jaar registratie.</small></p>`; return; }
      renderAbo({ ok: true, text: a === "cancel" ? b.alleenHulp ? `Opgezegd. Je kunt nog om hulp vragen tot ${r.endsAt ? day(r.endsAt) : "het einde van de periode"}.` : `Opgezegd. Je cloud loopt door tot ${r.endsAt ? day(r.endsAt) : "het einde van de periode"}.` : a === "resume" ? "Je abonnement loopt weer door." : "Gelukt." });
    } catch (err) { fail(err); }
  };
}
