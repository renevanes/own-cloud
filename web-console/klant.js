/**
 * Een cloud nemen bij een aanbieder, in vier stappen: inloggen met je e-mailadres, je adres, je pakket met betalen, en dan gaat de rest vanzelf:
 * klaarzetten en starten. Wat er al in de kluis staat bepaalt waar je bent, dus na een onderbreking ga je gewoon verder. Alles zelf regelen staat
 * in regelen.js.
 */
import { veiligheidLink } from "/shared/hulplink.js";
import { aanbiederBrands, aanbiederChoice, applyBrand, zoekCode } from "./aanbieders.js";
import { bedenktijdRegel } from "./abonnement.js";
import { $, $$, api, busy, esc, eurStr, formMsg, NATIVE, openCheckout, root } from "./basis.js";
import { beheerKeuze } from "./beheer.js";
import { launchView, renderDash } from "./dashboard.js";
import { inlogVak } from "./inloggen.js";
import { jaarKeuze } from "./jaar.js";
import { enrollAfterCreate, vaultBody, vaultFields } from "./kluis.js";
import { domeinRegel, geldHtml, metDomeinnaam } from "./prijs.js";
import { boot, render } from "./scherm.js";
import { config, dienstTimer, state, zetConfig, zetDienstTimer } from "./stand.js";
import { go, stappenbalk, stepKey } from "./stappen.js";
import { goHash } from "./terug.js";
import { eerstWachtlijst, wachtlijstRegel } from "./wachtlijst.js";
import { mailboxVoorstel, makePassword, naamVoorstel } from "./wachtwoorden.js";

const STAPPEN = ["Je e-mailadres", "Je adres", "Je pakket", "Je cloud"];
/** Wie de aanbieder is, wat je onderweg koos en welk scherm je zelf opende. De keuzes gaan pas bij het bestellen mee; daarna staan ze bij de aanbieder. */
let info = null, keuze = {}, naar = null;
/** Bij wie, zolang er nog geen kluis is. */
let gekozen = null;

const merk = (url) => api(`/api/aanbieder/brand?url=${encodeURIComponent(url)}`).catch(() => null);
const vernieuw = async () => zetConfig(await api("/api/config"));

/** Is iemand bezig een cloud bij een aanbieder te nemen? Met alleen hulp van een aanbieder regel je je cloud zelf. */
export const alsKlant = () => !state?.done && (state?.step === "klant" || (!!config?.dienst?.orderId && !config.dienst.alleenHulp));

// ───────── Uitnodiging ─────────

/** De uitnodigingslink die op de telefoon is geopend. */
export function uitnodiging() {
  try { const u = NATIVE?.pendingInvite ? JSON.parse(NATIVE.pendingInvite()) : null; return u?.dienst && u.code ? u : null; } catch { return null; }
}
const uitnodigingKlaar = () => NATIVE?.clearInvite?.();
/** Er is al een kluis: bij de aanbieder van de uitnodiging verdergaan. */
export async function neemUitnodiging() {
  const u = uitnodiging();
  if (!u || state.done || config.dienst?.orderId || (config.alleenDienst && state.step !== "klant")) return;
  uitnodigingKlaar();
  try { await api("/api/dienst/select", { method: "POST", body: { url: u.dienst, invite: u.code } }); await vernieuw(); await api("/api/step", { method: "POST", body: { step: "klant" } }); state.step = "klant"; }
  catch (err) { alert(`De uitnodiging werkt niet: ${err.message}`); }
}

// ───────── Het begin, zonder kluis ─────────

const metDeze = (bij) => { gekozen = bij; return renderKlantStart(); };
export async function renderKlantStart() {
  const u = uitnodiging();
  if (u) gekozen = { url: u.dienst, invite: u.code };
  if (!gekozen) {
    const lijst = (await api("/api/aanbieders").catch(() => ({ aanbieders: [] }))).aanbieders, kan = lijst.filter((a) => a.bereikbaar !== false);
    if (kan.length !== 1) return kies(lijst, kan.length, metDeze, () => goHash(""));
    gekozen = { url: kan[0].url };
  }
  info = await merk(gekozen.url);
  const terug = () => { gekozen = null; applyBrand(null); uitnodigingKlaar(); goHash(""); };
  if (!info) {
    root.innerHTML = `<section class="center"><h1>Even geen verbinding</h1><p class="lead">We kunnen de aanbieder nu niet bereiken. Probeer het zo nog eens.</p><div class="actions"><button class="btn primary" id="weer">Opnieuw proberen</button><button class="btn quiet" id="back">Terug</button></div></section>`;
    $("#weer").onclick = renderKlantStart; $("#back").onclick = terug;
    return;
  }
  applyBrand(info);
  const naam = esc(info.name), vanaf = info.bundles.map((b) => Number(b.monthly?.value)).filter((n) => n > 0).sort((a, b) => a - b)[0];
  root.innerHTML = `<section class="center">
    ${info.logo ? `<img src="${esc(info.logo)}" alt="" class="blogo">` : ""}
    <h1>${gekozen.invite ? `Welkom bij ${naam}` : `Je eigen cloud bij ${naam}`}</h1>
    <p class="lead">Mail, agenda en foto's op servers in Europa. ${naam} regelt de techniek.${vanaf ? ` Vanaf ${eurStr({ value: vanaf.toFixed(2) })} per maand, elke maand opzegbaar.` : ""}</p>
    ${gekozen.invite && info.wie === "wachtlijst" ? "" : wachtlijstRegel(info)}
    <div class="panel" style="margin:0 0 18px"><b>Zo gaat het</b><ol style="margin:0;padding-left:1.3em">
      <li>Je logt in met je e-mailadres.</li><li>Je kiest je adres en je pakket, en betaalt met iDEAL.</li><li>Je bewaart je herstelsleutel. Je cloud start dan vanzelf.</li></ol></div>
    <form class="fields" id="f">${vaultFields("Beveilig je gegevens")}<p class="msg"></p>
      <div class="actions" style="margin:0"><button class="btn primary">Beginnen</button><button type="button" class="btn quiet" id="back">Terug</button></div></form>
    ${gekozen.invite ? "" : `<p style="margin-top:18px"><button class="link" id="code">Ik heb een uitnodigingscode</button></p>`}</section>`;
  $("#back").onclick = terug;
  $("#code")?.addEventListener("click", () => kies([], 1, metDeze, renderKlantStart));
  const f = $("#f");
  f.onsubmit = async (e) => {
    e.preventDefault();
    try {
      const sleutel = vaultBody(f);
      await busy($("button.primary", f), async () => { await api("/api/setup/klant", { method: "POST", body: { ...sleutel, ...gekozen } }); await enrollAfterCreate(sleutel); });
      uitnodigingKlaar(); keuze = {}; naar = null;
      if (location.hash !== "#klant") location.hash = "klant";
      boot();
    } catch (err) { formMsg(f, err.message); }
  };
}

/** Meer aanbieders, of een code: bij wie neem je je cloud? `klaar` krijgt { url, invite? }. */
function kies(lijst, kan, klaar, terug) {
  root.innerHTML = `<section class="center"><h1>${lijst.length ? "Kies een aanbieder" : "Je uitnodigingscode"}</h1>
    ${lijst.length ? `<p class="lead">Een aanbieder regelt je servers, opslag, adres en mail voor een vast bedrag per maand. Je kunt later overstappen.</p><div class="choices" id="alist">${lijst.map((a, i) => aanbiederChoice(a, i, "k")).join("")}</div>`
      : kan ? "" : `<p class="lead">Er is nu geen aanbieder te bereiken. Heb je een uitnodiging? Open dan de link daaruit op deze telefoon.</p>`}
    <form class="fields" id="cf" style="margin-top:18px" ${kan ? "" : "hidden"}><label>${lijst.length ? "Of vul je uitnodigingscode in" : "Code"}<div class="paste"><input name="code" autocomplete="off" autocapitalize="characters" spellcheck="false" required placeholder="Bijvoorbeeld ABCD-1234"><button class="btn">Gebruiken</button></div></label><p class="msg"></p></form>
    <p><button class="btn quiet" id="back">Terug</button></p></section>`;
  $("#back").onclick = terug;
  aanbiederBrands(lijst, "k");
  const f = $("#cf"), neem = async (knop, wat) => { try { await busy(knop, async () => klaar(await wat())); } catch (err) { formMsg(f, err.message); } };
  $("#alist")?.addEventListener("click", (e) => { const b = e.target.closest?.("[data-i]:not([disabled])"); if (b) void neem($("button", f), () => ({ url: lijst[Number(b.dataset.i)].url })); });
  f.onsubmit = (e) => { e.preventDefault(); void neem($("button", f), () => zoekCode(f.code.value)); };
}

/** Je was het zelf aan het regelen en laat het toch doen: wat je al invulde blijft staan. */
export async function bijAanbieder(kan) {
  const klaar = async (bij) => { await api("/api/dienst/select", { method: "POST", body: bij }); keuze = {}; naar = null; await go("klant"); };
  const url = config.dienst?.url ?? (kan.length === 1 ? kan[0].url : null);
  if (url) await klaar({ url }); else kies(kan, kan.length, klaar, render);
}

// ───────── De vier stappen ─────────

const hulp = () => (info?.contact?.email ? `<p class="muted" style="margin-top:18px"><small>Hulp nodig? Mail <a href="mailto:${esc(info.contact.email)}">${esc(info.contact.email)}</a>${info.contact.phone ? ` of bel ${esc(info.contact.phone)}` : ""}.</small></p>` : "");

/** `terug`: wat Vorige stap doet. Loopt er een bestelling, dan is er niets om naar terug te gaan. */
export function toon(stap, inhoud, terug) {
  clearTimeout(dienstTimer);
  const los = !config?.dienst?.orderId;
  root.innerHTML = `<div class="wizard solo"><section class="pane">${stappenbalk(stap, STAPPEN)}${inhoud}${hulp()}
    ${los ? `<nav class="wiz-nav">${terug ? `<button type="button" class="link" data-back>Vorige stap</button>` : "<span></span>"}<button type="button" class="link quiet" data-wiz="reset">Opnieuw beginnen</button></nav>` : ""}</section></div>`;
  const b = $("[data-back]", root);
  if (b) b.onclick = terug;
}
/** Naar een eerder scherm, en daarna vanzelf weer verder. */
const ga = (scherm) => () => { naar = scherm; renderKlant(); };

export async function renderKlant() {
  const d = config.dienst ?? {};
  if (d.url && info?.url !== d.url) { info = await merk(d.url); applyBrand(info); }
  if (d.orderId) return volg();
  // Zonder adres is er nog geen cloud om zelf te regelen; dan is er ook geen weg terug naar die keuze.
  const zelf = config.alleenDienst ? null : () => go("regelen");
  if (!info) {
    toon(0, `<h1>Even geen verbinding</h1><p class="lead">We kunnen de aanbieder nu niet bereiken. Wat je al invulde, is bewaard.</p><div class="next"><button class="btn primary" id="weer">Opnieuw proberen</button></div>`, zelf);
    $("#weer").onclick = renderKlant;
    return;
  }
  if (!d.loggedIn || naar === "inloggen") return inloggen(zelf);
  const anderAdres = ga("inloggen");
  await eerstWachtlijst(info, keuze.bundel, (html) => { toon(0, `${html}<p><button class="link" id="anderAdres">Met een ander e-mailadres inloggen</button></p>`, zelf); $("#anderAdres").onclick = anderAdres; }, async (s) => {
    keuze.beheerd ??= s?.hoe !== "zelf";
    keuze.bundel ??= s?.bundel ?? (d.invite ? (await api(`/api/aanbieder/invite?url=${encodeURIComponent(d.url)}&code=${encodeURIComponent(d.invite)}`).catch(() => null))?.bundle?.id : null) ?? null;
    if (config.alleenDienst || naar === "adres" || !past()) return adres(anderAdres);
    if (houderNodig() && (!keuze.houder || naar === "houder")) return houder();
    pakket();
  });
}

function inloggen(terug) {
  toon(0, `<h1>Wat is je e-mailadres?</h1><p class="lead">We sturen je een code om in te loggen. Een wachtwoord heb je niet nodig.${info.wie === "wachtlijst" ? " Gebruik het adres waarmee je op de wachtlijst staat." : ""}</p><div id="inlog"></div>`, terug);
  inlogVak($("#inlog"), () => { naar = null; return renderKlant(); });
}

// ── Je adres ──

/** Welke soorten adres deze aanbieder kan leveren. */
const soorten = () => [info.freeZone && ["sub", `Een adres van ${info.name}`], info.domeinen !== false && ["buy", "Een nieuwe domeinnaam"], ["own", "Een domeinnaam die ik al heb"]].filter(Boolean);
/** Kan deze aanbieder het adres leveren dat er staat? */
const past = () => !!config.domain && (config.domainMode === "sub" ? !!info.freeZone && config.domain.endsWith(`.${info.freeZone}`) : soorten().some(([k]) => k === config.domainMode));
/** Voor een register zijn gegevens van de houder nodig: bij een nieuwe domeinnaam, en als hij verhuist. */
const houderNodig = () => config.domainMode === "buy" || (config.domainMode === "own" && keuze.verhuis);

function adres(terug) {
  const email = config.dienst?.email ?? "", keuzes = soorten(), zone = info.freeZone, nu = past() && !config.alleenDienst ? config.domainMode : keuzes[0][0], alleen = keuzes.length === 1;
  const vrij = `<p class="msg" id="vrij" role="status" style="margin:-4px 0 0"></p>`;
  toon(1, `<h1>Kies je adres</h1>
    <p class="lead">${alleen ? `Bij ${esc(info.name)} gebruik je een eigen domeinnaam, zoals jouwnaam.nl. Heb je er nog geen? Je koopt er een bij een domeinbedrijf, voor een paar euro per jaar.` : "Hier staat straks je cloud, en je krijgt er een mailadres bij."}</p>
    <form class="fields" id="f">
      <fieldset class="radios onder" aria-label="Soort adres" ${alleen ? "hidden" : ""}>${keuzes.map(([k, t]) => `<label class="check"><input type="radio" name="soort" value="${k}"${k === nu ? " checked" : ""}><span>${esc(t)}</span></label>`).join("")}</fieldset>
      <label data-bij="sub">Naam<div class="suffix"><input name="naam" autocapitalize="off" autocomplete="off" spellcheck="false" value="${nu === "sub" && config.domain ? esc(config.domain.slice(0, -zone.length - 1)) : ""}"><span>.${esc(zone ?? "")}</span></div></label>
      <label data-bij="buy own">Domeinnaam<input name="domein" inputmode="url" autocapitalize="off" autocomplete="off" spellcheck="false" placeholder="Bijvoorbeeld jouwnaam.nl" value="${nu !== "sub" ? esc(config.domain ?? "") : ""}"></label>
      ${vrij}
      <label>Je mailadres wordt<div class="suffix"><input name="mailbox" autocapitalize="off" autocomplete="off" spellcheck="false" required value="${esc((config.mailFrom ?? "").split("@")[0] || mailboxVoorstel(email))}"><span id="at">@…</span></div></label>
      ${info.domeinen !== false ? `<label class="check" data-bij="own"><input type="checkbox" name="verhuis"${keuze.verhuis === false ? "" : " checked"}><span>Verhuis hem naar ${esc(info.name)}, dan hoef ik niets in te stellen</span></label>` : ""}
      <p class="note" data-bij="own" style="margin:0"><span data-zelf>Na het bestellen pas je één instelling aan bij het bedrijf waar je domeinnaam staat. We laten zien welke. </span><b>Staat er al een website of mail op deze naam?</b> Die werkt daarna niet meer. Neem dan een andere naam, of vraag eerst hulp.</p>
      <p class="msg"></p><div class="next"><button class="btn primary">Verder</button></div></form>`, terug);
  const f = $("#f"), melding = $("#vrij"), soort = () => f.soort.value, vol = () => (soort() === "sub" ? `${f.naam.value.trim().toLowerCase()}.${zone}` : f.domein.value.trim().toLowerCase());
  let wacht = null, ronde = 0;
  const kijk = async (naam) => api(`/api/dienst/check?name=${encodeURIComponent(naam)}`);
  const beeld = () => {
    const s = soort();
    $$("[data-bij]", f).forEach((x) => { x.hidden = !x.dataset.bij.split(" ").includes(s); });
    f.naam.required = s === "sub"; f.domein.required = s !== "sub";
    if (f.verhuis) $("[data-zelf]", f).hidden = f.verhuis.checked;
    $("#at").textContent = `@${(s === "sub" ? f.naam.value.trim() && vol() : vol()) || "…"}`;
  };
  /** Zegt tijdens het typen of een naam vrij is. */
  const controleer = () => {
    clearTimeout(wacht); melding.textContent = ""; const r = ++ronde;
    if (soort() === "own" || (soort() === "sub" ? !f.naam.value.trim() : !/\.[a-z]{2,}$/.test(vol()))) return;
    wacht = setTimeout(async () => {
      let ok = false, tekst;
      try { const x = await kijk(vol()); ok = x.available; tekst = ok ? `${x.domain} is vrij.` : `${x.domain} is al bezet. Kies een andere naam.`; } catch (err) { tekst = err.message; }
      if (r === ronde && melding.isConnected) { melding.textContent = tekst; melding.className = `msg ${ok ? "ok" : "err"}`; }
    }, 400);
  };
  f.oninput = () => { beeld(); };
  for (const n of ["naam", "domein"]) f[n].addEventListener("input", controleer);
  $$("[name=soort]", f).forEach((x) => x.addEventListener("change", controleer));
  f.onchange = beeld;
  beeld();
  // Alvast een naam invullen: het begin van je mailadres, of met een paar letters erachter als die bezet is.
  if (zone && !f.naam.value) void (async () => {
    const kort = mailboxVoorstel(email).replace(/[^a-z0-9-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 30), x = kort.length > 2 ? await kijk(`${kort}.${zone}`).catch(() => null) : null;
    if (!f.isConnected || f.naam.value) return;
    f.naam.value = x?.available ? kort : naamVoorstel(email); beeld(); controleer();
  })();
  f.onsubmit = async (e) => {
    e.preventDefault();
    try {
      await busy($("button.primary", f), async () => {
        const s = soort();
        if (s !== "own") { const x = await kijk(vol()); if (!x.available) throw new Error(`${x.domain} is al bezet. Kies een andere naam.`); }
        const body = { domain: vol(), domainMode: s, mailbox: f.mailbox.value.trim() };
        // Het wachtwoord van je cloud maken we zelf; het staat in de kluis, bij Wachtwoorden.
        if (config.alleenDienst) await api("/api/setup/cloud", { method: "POST", body: { ...body, bij: "aanbieder", appPassword: makePassword(), bewaarWachtwoord: true } });
        else await api("/api/setup/domain", { method: "POST", body });
        keuze.verhuis = s === "own" && !!f.verhuis?.checked;
        await vernieuw();
      });
      naar = null; renderKlant();
    } catch (err) { formMsg(f, err.message); }
  };
}

// ── De houder van een domeinnaam ──

const LANDEN = { NL: "Nederland", BE: "België", DE: "Duitsland", FR: "Frankrijk", LU: "Luxemburg" };
function houder() {
  const h = keuze.houder ?? {}, v = (k) => esc(h[k] ?? "");
  toon(1, `<h1>Op wiens naam?</h1><p class="lead">${keuze.verhuis ? `Om ${esc(config.domain)} te verhuizen, moet het register weten van wie de naam is.` : `Om ${esc(config.domain)} vast te leggen, moet het register weten van wie de naam is.`}</p>
    <form class="fields" id="f">
      ${keuze.verhuis ? `<label>Verhuiscode<input name="authCode" autocomplete="off" required value="${esc(keuze.authCode ?? "")}"><small>Die vraag je op bij het bedrijf waar je domeinnaam nu staat.</small></label>` : ""}
      <div class="row"><label>Voornaam<input name="firstName" autocomplete="given-name" required value="${v("firstName")}"></label><label>Achternaam<input name="lastName" autocomplete="family-name" required value="${v("lastName")}"></label></div>
      <label>Bedrijf (hoeft niet)<input name="company" autocomplete="organization" value="${v("company")}"></label>
      <div class="row"><label>Straat<input name="street" autocomplete="address-line1" required value="${v("street")}"></label><label style="flex:0 0 100px">Nummer<input name="number" required value="${v("number")}"></label></div>
      <div class="row"><label style="flex:0 0 120px">Postcode<input name="zipcode" autocomplete="postal-code" required value="${v("zipcode")}"></label><label>Plaats<input name="city" autocomplete="address-level2" required value="${v("city")}"></label></div>
      <div class="row"><label>Land<select name="country">${Object.entries(LANDEN).map(([k, n]) => `<option value="${k}"${k === h.country ? " selected" : ""}>${n}</option>`).join("")}</select></label><label>Telefoon<input name="phone" type="tel" autocomplete="tel" required placeholder="Bijv. +31 6 12345678" value="${v("phone")}"></label></div>
      <p class="msg"></p><div class="next"><button class="btn primary">Verder</button></div></form>`, ga("adres"));
  const f = $("#f");
  f.onsubmit = (e) => {
    e.preventDefault();
    const { authCode, ...rest } = Object.fromEntries([...new FormData(f)].map(([k, x]) => [k, String(x).trim()]));
    Object.assign(keuze, { authCode, houder: { ...rest, email: config.dienst.email } }); naar = null; renderKlant();
  };
}

// ── Je pakket ──

const HOE = { sub: "", register: "Wordt op jouw naam geregistreerd.", transfer: "Verhuist mee.", own: "Je past zelf één instelling aan. We laten zien welke." };
function pakket() {
  const m = { sub: "sub", buy: "register", own: keuze.verhuis ? "transfer" : "own" }[config.domainMode], b = metDomeinnaam(info.bundles, m), nu = b.find((x) => x.id === keuze.bundel) ?? b[0], een = b.length === 1;
  const link = (url, tekst) => (url ? `<a href="${esc(url)}" target="_blank" rel="noopener">${tekst}</a>` : tekst);
  toon(2, `<h1>${een ? "Klopt dit?" : "Kies je pakket"}</h1>
    <form class="fields" id="f">
      <fieldset class="radios onder" aria-label="Pakket">${b.map((x) => `<label class="check pakket"><input type="radio" name="bundel" value="${esc(x.id)}"${x === nu ? " checked" : ""}><span><b>${esc(x.title)}</b> · ${eurStr(x.monthly)} per maand<small>${esc(x.description)}${x.nietErbij?.length ? ` Zonder ${esc(x.nietErbij.join(", "))}.` : ""}</small></span></label>`).join("")}</fieldset>
      <div id="termijn">${jaarKeuze(nu, keuze.jaar)}</div>
      <p class="note" style="margin:0">Je adres: <b>${esc(config.domain)}</b> <button type="button" class="link" id="wijzig">Wijzigen</button>${HOE[m] ? `<br><small>${HOE[m]}</small>` : ""}${domeinRegel(info, m)}</p>
      ${info.beheer ? beheerKeuze(keuze.beheerd) : ""}
      <label class="check"><input type="checkbox" name="terms" required><span>Ik ga akkoord met de ${link(info.termsUrl, "voorwaarden")} en heb de ${link(info.privacyUrl, "privacyverklaring")} gelezen</span></label>
      ${bedenktijdRegel(info.url)}
      <p class="muted" style="margin:0"><small><a href="${veiligheidLink()}" target="_blank" rel="noopener">Tot wanneer er veiligheidsupdates komen</a></small></p>
      <p class="msg"></p><div class="next"><button class="btn primary">Betalen met iDEAL</button></div>
      ${geldHtml(b, esc)}</form>`, ga(houderNodig() ? "houder" : "adres"));
  const f = $("#f");
  $("#wijzig").onclick = ga("adres");
  // Onthouden, ook als je het adres nog wijzigt.
  f.onchange = (e) => {
    keuze.bundel = f.bundel.value; if (f.beheerd) keuze.beheerd = f.beheerd.checked;
    if (f.termijn) keuze.jaar = f.termijn.value === "jaar";
    if (e.target.name === "bundel") $("#termijn").innerHTML = jaarKeuze(b.find((x) => x.id === keuze.bundel), keuze.jaar);
  };
  f.onsubmit = async (e) => {
    e.preventDefault();
    try {
      const r = await busy($("button.primary", f), () => api("/api/dienst/order", { method: "POST", body: { bundle: f.bundel.value, termijn: f.termijn?.value, mode: m, domeinPrijs: info.domeinPrijs, authCode: keuze.authCode, registrant: keuze.houder, acceptTerms: f.terms.checked, beheerd: f.beheerd?.checked } }));
      await vernieuw();
      openCheckout(r.checkoutUrl);
      volg();
    } catch (err) { if (err.data?.inloggen) ga("inloggen")(); else formMsg(f, err.message); }
  };
}

// ───────── Betalen, klaarzetten en starten ─────────

const KOP = { awaiting_payment: "Wacht op je betaling", failed: "Er ging iets mis", payment_problem: "Probleem met de betaling", cancelled: "Deze bestelling is gestopt", suspended: "Je abonnement is opgeschort" };
const mislukt = (st) => st.steps?.find((x) => x.id === "payment")?.state === "fail";
const uitleg = (st) => st.status === "awaiting_payment" ? (mislukt(st) ? "Er is niets afgeschreven. Je bestelling staat nog klaar: betaal opnieuw, of kies iets anders." : "Rond de betaling af op de betaalpagina. Daarna gaat het hier vanzelf verder.")
  : st.status === "failed" ? `${esc(st.error ?? "")} We proberen het opnieuw of nemen contact met je op. Je betaling is niet verloren.`
  : st.status === "cancelled" ? "Er wordt niets meer afgeschreven. Je kunt opnieuw een pakket kiezen."
  : st.status === "payment_problem" || st.status === "suspended" ? "Er staat nog een bedrag open. Reken het af, dan kun je verder."
  : "Dit duurt meestal een paar minuten. Daarna start je cloud vanzelf. Je mag de app intussen sluiten.";

/** Waar je bestelling staat. Na het betalen bewaar je eerst je herstelsleutel; intussen zet de aanbieder alles klaar. */
export async function volg() {
  clearTimeout(dienstTimer);
  let st;
  try { st = await api("/api/dienst/status"); }
  catch (err) {
    if (err.data?.inloggen) { toon(3, `<h1>Log opnieuw in</h1><p class="lead">Het is een tijd geleden dat je bij je aanbieder was. Daarna ga je verder waar je was.</p><div id="inlog"></div>`); return inlogVak($("#inlog"), volg); }
    toon(3, `<h1>Even geen verbinding</h1><p class="note warn">${esc(err.message)}</p><div class="next"><button class="btn primary" id="weer">Opnieuw proberen</button></div>`); $("#weer").onclick = volg;
    return;
  }
  const betaald = ["paid", "provisioning", "ready"].includes(st.status);
  if (betaald && config.keyCheck === "open") return stepKey();
  const betaal = { awaiting_payment: "betalen", payment_problem: "settle", suspended: "settle" }[st.status], los = ["awaiting_payment", "cancelled"].includes(st.status), nogEens = st.status === "awaiting_payment" && mislukt(st);
  toon(los || betaal ? 2 : 3, `<h1>${nogEens ? "De betaling is niet afgerond" : KOP[st.status] ?? "We zetten je cloud klaar"}</h1><p class="lead">${uitleg(st)}</p>
    ${st.steps?.length && !los ? launchView(st) : ""}
    ${betaal || los ? `<div class="next">${betaal ? `<button class="btn primary" id="betaal">${betaal === "settle" ? "Nu betalen" : nogEens ? "Opnieuw betalen" : "Naar de betaalpagina"}</button>` : ""}${los ? `<button class="btn" id="anders">Iets anders kiezen</button>` : ""}</div>` : ""}
    <p class="msg" id="dmsg" role="status"></p>`);
  const fout = (err) => { const m = $("#dmsg"); if (m) { m.textContent = err.message; m.className = "msg err"; } };
  $("#betaal")?.addEventListener("click", async (e) => { try { openCheckout((await busy(e.target, () => api(`/api/dienst/${betaal}`, { method: "POST" }))).checkoutUrl); } catch (err) { fout(err); } });
  $("#anders")?.addEventListener("click", async (e) => {
    if (st.status === "awaiting_payment" && !confirm("Iets anders kiezen?\n\nDeze bestelling vervalt. Er is niets afgeschreven.")) return;
    try { await busy(e.target, () => api("/api/dienst/anders", { method: "POST" })); clearTimeout(dienstTimer); await vernieuw(); naar = null; await go("klant"); render(); } catch (err) { fout(err); }
  });
  if (st.status === "ready") return start(fout);
  if (st.status === "cancelled") return;
  // Alleen opnieuw tekenen als er iets veranderde: anders verdwijnt een knop of melding onder je vinger.
  const was = JSON.stringify(st), kijk = async () => {
    const nu = await api("/api/dienst/status").catch(() => null);
    if (!$("#dmsg")) return;
    if (nu && JSON.stringify(nu) !== was) return volg();
    zetDienstTimer(setTimeout(kijk, 3000));
  };
  zetDienstTimer(setTimeout(kijk, 3000));
}

/** Alles staat klaar: het pakket overnemen en de cloud starten. Lukt het niet meteen, dan probeert het scherm het zelf nog eens. */
async function start(fout) {
  try {
    if (!config.dienst.applied) { await api("/api/dienst/apply", { method: "POST" }); await vernieuw(); }
    await api("/api/launch", { method: "POST" });
  } catch (err) {
    // Even geen servers over (503): rustig aan opnieuw, en zeggen dat wachten genoeg is.
    fout(err.status === 503 ? new Error(`${err.message}. Dat gaat vanzelf voorbij. We proberen het om de paar minuten opnieuw; sluit je de app, dan gaan we verder als je hem weer opent.`) : err);
    if ($("#dmsg")) zetDienstTimer(setTimeout(volg, err.status === 503 ? 150_000 : 15_000));
    return;
  }
  state.done = true; keuze = {};
  if (location.hash.slice(1)) location.hash = ""; else renderDash();
}
