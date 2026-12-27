/** Je cloud via de Eigen Cloud Dienst: inloggen, bestellen en volgen hoe het gaat. */
import { bedenktijdRegel } from "./abonnement.js";
import { $, $$, api, busy, esc, eurStr, formMsg, openCheckout, root } from "./basis.js";
import { beheerKeuze } from "./beheer.js";
import { launchView } from "./dashboard.js";
import { inlogVak } from "./inloggen.js";
import { dienstInfoCache, stepRegelen } from "./regelen.js";
import { config, dienstTimer, nextOf, zetConfig, zetDienstTimer } from "./stand.js";
import { go, wizardShell } from "./stappen.js";
import { eerstWachtlijst } from "./wachtlijst.js";
import { aanname } from "./wachtwoorden.js";

/** Beheert de aanbieder de cloud? Vooraf ingevuld met wat iemand op de wachtlijst koos; dat blijft staan als het adres nog wijzigt. */
let beheerd = true;

function dienstShell(inner) {
  // Loopt er een bestelling, dan is er niets om naar terug te gaan: "Iets anders kiezen" laat hem los.
  const keuze = !config.dienst?.orderId;
  root.innerHTML = wizardShell("regelen", `${inner}${keuze ? `<p style="margin-top:22px"><button class="link" id="dienstBack">Terug naar de keuze</button></p>` : ""}`);
  if (keuze) $("#dienstBack").onclick = () => { clearTimeout(dienstTimer); stepRegelen(); };
}

export function dienstLogin(bundle) {
  const verder = () => eerstWachtlijst(dienstInfoCache, bundle, dienstShell, (hoe) => { beheerd = hoe !== "zelf"; dienstOrder(bundle); });
  if (config.dienst?.loggedIn) return verder();
  dienstShell(`<h1>Inloggen bij de dienst</h1><p class="lead">We sturen je een code van zes cijfers. Een wachtwoord heb je niet nodig.</p><div id="inlog"></div>`);
  inlogVak($("#inlog"), verder);
}

function dienstOrder(bundle) {
  const info = dienstInfoCache;
  const b = info?.bundles.find((x) => x.id === bundle);
  const mode = config.domainMode;
  if (mode === "free" || (mode === "sub" && !config.domain?.endsWith(`.${info?.freeZone}`))) {
    const zone = info?.freeZone;
    const label = (config.domain ?? "").split(".")[0];
    dienstShell(`
      <h1>Kies je adres</h1>
      <p class="lead">${zone ? `Neem een gratis adres van de dienst, of een eigen domein zoals vanes.nl.` : `Bij de dienst hoort een eigen domein, zoals vanes.nl, in plaats van ${esc(config.domain)}. De registratie zit in je abonnement.`}</p>
      <form class="fields" id="f">
        ${zone ? `<fieldset class="radios">
          <label class="check"><input type="radio" name="kind" value="sub" checked><span>Gratis adres van de dienst</span></label>
          <label class="check"><input type="radio" name="kind" value="domain"><span>Eigen domein</span></label>
        </fieldset>` : `<input type="hidden" name="kind" value="domain">`}
        <label class="sub"><span>Naam</span><div class="suffix"><input name="label" value="${esc(label)}" autocapitalize="off" autocomplete="off"><span>.${esc(zone ?? "")}</span></div><small>Je mail wordt dan bijvoorbeeld ${esc(config.mailFrom?.split("@")[0] ?? "post")}@<b id="subPreview">${esc(label)}.${esc(zone ?? "")}</b></small></label>
        <label class="dom">Domeinnaam<input name="domain" placeholder="Bijvoorbeeld jouwnaam.nl" autocapitalize="off"></label>
        <label class="check dom"><input type="checkbox" name="mine"> Dit domein heb ik al</label>
        <p class="msg"></p><div><button class="btn primary">Verder</button></div></form>`);
    const f = $("#f");
    const upd = () => { const sub = f.kind.value === "sub"; $(".sub", f).hidden = !sub; $$(".dom", f).forEach((x) => (x.hidden = sub)); f.domain.required = !sub; f.label.required = sub; if ($("#subPreview")) $("#subPreview").textContent = `${f.label.value.trim().toLowerCase() || "naam"}.${zone}`; };
    f.oninput = upd; f.onchange = upd; upd();
    f.onsubmit = async (e) => {
      e.preventDefault();
      try {
        if (f.kind.value === "sub") {
          const r = await api(`/api/dienst/check?name=${encodeURIComponent(f.label.value)}`);
          if (!r.available) return formMsg(f, `${r.domain} is al in gebruik. Kies een andere naam.`);
          await busy($("button", f), () => api("/api/setup/domain", { method: "POST", body: { domain: r.domain, domainMode: "sub" } }));
        } else {
          if (!f.mine.checked) {
            const r = await api(`/api/dienst/check?name=${encodeURIComponent(f.domain.value)}`);
            if (!r.available) return formMsg(f, `${r.domain} is al bezet. Kies een andere naam, of vink aan dat hij van jou is.`);
          }
          await busy($("button", f), () => api("/api/setup/domain", { method: "POST", body: { domain: f.domain.value, domainMode: f.mine.checked ? "own" : "buy" } }));
        }
        zetConfig(await api("/api/config"));
        dienstOrder(bundle);
      } catch (err) { formMsg(f, err.message); }
    };
    return;
  }
  const countries = { NL: "Nederland", BE: "België", DE: "Duitsland", FR: "Frankrijk", LU: "Luxemburg" };
  dienstShell(`
    <h1>${esc(b?.title ?? "Abonnement")} — ${eurStr(b?.monthly)} per maand</h1>
    <p class="lead">${mode === "sub" ? "Ga akkoord met de voorwaarden" : "Nog een paar gegevens"}, dan reken je af met iDEAL. Daarna wordt alles voor ${esc(config.domain)} klaargezet.</p>
    <form class="fields" id="f">
      ${mode === "sub" ? `<input type="hidden" name="dmode" value="sub"><p class="note" style="margin:0">Je adres wordt <b>${esc(config.domain)}</b>. Geen domein nodig, geen gegevens voor een register. <button type="button" class="link" id="otherName">Andere naam</button></p>`
      : mode === "own" ? `<fieldset class="radios">
          <label class="check"><input type="radio" name="dmode" value="transfer" checked><span>Domein verhuizen naar de dienst (dan regelt de dienst ook de verlenging)</span></label>
          <label class="check"><input type="radio" name="dmode" value="own"><span>Domein blijft waar hij staat; ik zet zelf de nameservers om</span></label>
        </fieldset>
        <label class="auth">Verhuiscode (auth-code)<input name="authCode" autocomplete="off"><small>Vraag je op bij de partij waar je domein nu staat.</small></label>`
      : `<input type="hidden" name="dmode" value="register"><p class="note" style="margin:0">${esc(config.domain)} wordt op jouw naam geregistreerd.</p>`}
      <div class="reg">
        <h2 style="margin:6px 0 0">Houder van het domein</h2>
        <p class="muted" style="margin:0"><small>Verplicht voor elke domeinregistratie; deze gegevens gaan naar het register (bij .nl: SIDN).</small></p>
        <div class="row"><label>Voornaam<input name="firstName" autocomplete="given-name"></label><label>Achternaam<input name="lastName" autocomplete="family-name"></label></div>
        <label>Bedrijf (optioneel)<input name="company" autocomplete="organization"></label>
        <div class="row"><label>Straat<input name="street" autocomplete="address-line1"></label><label style="flex:0 0 110px">Nummer<input name="number"></label></div>
        <div class="row"><label style="flex:0 0 140px">Postcode<input name="zipcode" autocomplete="postal-code"></label><label>Plaats<input name="city" autocomplete="address-level2"></label></div>
        <div class="row"><label>Land<select name="country">${Object.entries(countries).map(([k, v]) => `<option value="${k}">${v}</option>`).join("")}</select></label><label>Telefoon<input name="phone" type="tel" autocomplete="tel" placeholder="Bijv. +31 6 12345678"></label></div>
        <label>E-mailadres<input name="email" type="email" value="${esc(config.dienst?.email ?? "")}"></label>
        <p class="muted" style="margin:0"><small>Naam, adres en telefoon vullen we niet voor je in: het register wil echte gegevens van de houder.</small></p>
      </div>
      ${info?.beheer ? beheerKeuze(beheerd) : ""}
      <label class="check"><input type="checkbox" name="terms" required><span>Ik ga akkoord met de ${info?.termsUrl ? `<a href="${esc(info.termsUrl)}" target="_blank" rel="noopener">algemene voorwaarden</a>` : "algemene voorwaarden"}${info?.privacyUrl ? ` en de <a href="${esc(info.privacyUrl)}" target="_blank" rel="noopener">privacyverklaring</a>` : ""}</span></label>
      ${bedenktijdRegel(config.dienst?.url ?? info?.url)}
      <p class="msg"></p>
      <div class="next"><button class="btn primary big">Afrekenen met iDEAL</button></div>
    </form>`);
  const f = $("#f");
  const upd = () => {
    const m = f.dmode.value;
    if (f.beheerd) beheerd = f.beheerd.checked;
    const auth = $(".auth", f); if (auth) auth.hidden = m !== "transfer";
    $(".reg", f).hidden = m === "own" || m === "sub";
    $$(".reg input:not([name=company])", f).forEach((i) => (i.required = m !== "own" && m !== "sub"));
  };
  f.onchange = upd;
  upd();
  aanname(f.email, config.alertEmail, "Je meldadres.");
  $("#otherName")?.addEventListener("click", async () => { await api("/api/setup/domain", { method: "POST", body: { domain: `${(config.domain ?? "naam").split(".")[0]}.dedyn.io`, domainMode: "free" } }); zetConfig(await api("/api/config")); dienstOrder(bundle); });
  f.onsubmit = async (e) => {
    e.preventDefault();
    const m = f.dmode.value;
    const registrant = Object.fromEntries(["firstName", "lastName", "company", "street", "number", "zipcode", "city", "country", "phone", "email"].map((k) => [k, f[k].value.trim()]));
    try {
      const r = await busy($("button", f), () => api("/api/dienst/order", { method: "POST", body: { bundle, mode: m, authCode: f.authCode?.value, registrant, acceptTerms: f.terms.checked, beheerd: f.beheerd?.checked } }));
      zetConfig(await api("/api/config"));
      openCheckout(r.checkoutUrl);
      dienstProgress();
    } catch (err) { formMsg(f, err.message); }
  };
}

const TITEL = { awaiting_payment: "Wacht op je betaling", paid: "Betaling ontvangen", provisioning: "Alles wordt klaargezet", ready: "Alles staat klaar", failed: "Er ging iets mis", payment_problem: "Probleem met de betaling", cancelled: "Deze bestelling is gestopt", suspended: "Je abonnement is opgeschort" };
const uitlegBij = (st) => st.status === "awaiting_payment" ? (st.steps?.find((x) => x.id === "payment")?.state === "fail" ? "Er is niets afgeschreven. Je bestelling staat nog klaar: betaal opnieuw, of kies iets anders." : "Rond de betaling af in het venster van Mollie. Daarna gaat het hier vanzelf verder.")
  : st.status === "ready" ? (config.dienst?.applied ? "Opslag, servers, DNS en mail zijn gekoppeld. Je kunt je cloud starten." : "De opslag wordt nu op jouw sleutel ingesteld…")
  : st.status === "failed" ? `${esc(st.error ?? "")} De dienst probeert het opnieuw of neemt contact met je op; je betaling is niet verloren.`
  : st.status === "cancelled" ? "Er wordt niets meer afgeschreven. Kies opnieuw waar je cloud komt te staan."
  : st.status === "payment_problem" || st.status === "suspended" ? "Er staat nog een bedrag open. Reken het af, dan kun je verder."
  : "Domein, DNS, servers en opslag worden aangemaakt. Dit duurt meestal een paar minuten.";

export async function dienstProgress() {
  clearTimeout(dienstTimer);
  let st;
  try { st = await api("/api/dienst/status"); }
  catch (err) {
    dienstShell(`<h1>${err.data?.inloggen ? "Log opnieuw in" : "De dienst"}</h1>${err.data?.inloggen ? `<p class="lead">Het is een tijd geleden dat je bij je aanbieder was. Daarna ga je verder waar je was.</p><div id="inlog"></div>` : `<p class="note warn">${esc(err.message)}</p><div><button class="btn" id="retry">Opnieuw</button></div>`}`);
    if (err.data?.inloggen) inlogVak($("#inlog"), dienstProgress); else $("#retry").onclick = dienstProgress;
    return;
  }
  const betaal = { awaiting_payment: "betalen", payment_problem: "settle", suspended: "settle" }[st.status], mis = st.steps?.find((x) => x.id === "payment")?.state === "fail";
  dienstShell(`<h1>${mis && st.status === "awaiting_payment" ? "De betaling is niet afgerond" : TITEL[st.status] ?? "De dienst"}</h1><p class="lead">${uitlegBij(st)}</p>
    ${st.steps?.length && !["awaiting_payment", "cancelled"].includes(st.status) ? launchView(st) : ""}
    ${betaal || st.status === "cancelled" ? `<div class="next">${betaal ? `<button class="btn primary" id="betaal">${st.status !== "awaiting_payment" ? "Nu betalen" : mis ? "Opnieuw betalen" : "Naar de betaalpagina"}</button>` : ""}
      ${["awaiting_payment", "cancelled"].includes(st.status) && !config.done ? `<button class="btn" id="anders">Iets anders kiezen</button>` : ""}</div>` : ""}
    <p class="msg" id="dmsg"></p>
    ${st.status === "ready" && config.dienst?.applied ? `<div class="next"><button class="btn primary" id="nx">Verder</button></div>` : ""}`);
  const fout = (err) => { $("#dmsg").textContent = err.message; $("#dmsg").className = "msg err"; };
  $("#nx")?.addEventListener("click", () => go(nextOf("regelen")));
  $("#betaal")?.addEventListener("click", async (e) => { try { openCheckout((await busy(e.target, () => api(`/api/dienst/${betaal}`, { method: "POST" }))).checkoutUrl); } catch (err) { fout(err); } });
  $("#anders")?.addEventListener("click", async (e) => {
    if (st.status === "awaiting_payment" && !confirm("Iets anders kiezen?\n\nDeze bestelling vervalt. Er is niets afgeschreven.")) return;
    try { await busy(e.target, () => api("/api/dienst/anders", { method: "POST" })); clearTimeout(dienstTimer); zetConfig(await api("/api/config")); stepRegelen(); } catch (err) { fout(err); }
  });
  if (st.status === "ready" && !config.dienst?.applied) {
    try { await api("/api/dienst/apply", { method: "POST" }); zetConfig(await api("/api/config")); return dienstProgress(); }
    catch (err) { fout(err); zetDienstTimer(setTimeout(dienstProgress, 15000)); return; }
  }
  // Alleen opnieuw tekenen als er iets veranderde: anders verdwijnt een knop of melding onder je vinger.
  if (["ready", "cancelled"].includes(st.status)) return;
  const was = JSON.stringify(st), kijk = async () => {
    const nu = await api("/api/dienst/status").catch(() => null);
    if (!$("#dmsg")) return;
    if (nu && JSON.stringify(nu) !== was) return dienstProgress();
    zetDienstTimer(setTimeout(kijk, 3000));
  };
  zetDienstTimer(setTimeout(kijk, 3000));
}
