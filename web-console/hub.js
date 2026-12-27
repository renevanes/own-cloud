/** Je dienst: één plek voor alles, met overzicht, bedrijf en accounts. */
import { icoon } from "/shared/iconen.js";
import { A_HELP, aStep, renderAanbieder } from "./aanbieder.js";
import { $, api, busy, esc, eur, formMsg, heb, NATIVE, openBeheer, readClipboard, resultItems, root, time, uitleg } from "./basis.js";
import { dnsChooser, hubAdressen, hubServer } from "./hub-adres.js";
import { hubKosten, hubLijst, hubUpdates, hubVoorwaarden } from "./hub-regels.js";
import { telefoon, vouw } from "./kort.js";
import { regelVenster, renderNodig, verhuisVenster } from "./nodig.js";
import { fillKeys } from "./regelen.js";
import { aanbiederTimer, config, state, zetAanbiederTimer } from "./stand.js";
import { keyReminder } from "./stappen.js";
import { goHash, rememberDienst } from "./terug.js";

/** Korte uitleg per onderdeel van "Je dienst" (de onderdelen zelf komen uit GET /api/aanbieder → hub). */
const HUB_TEXT = {
  overzicht: "Status, versie, klanten en omzet",
  bedrijf: "Naam, adres, KvK, btw en contact",
  accounts: "Mollie, deSEC, Scaleway, Openprovider en mail",
  aanbod: "Bundels, prijzen en waar de servers staan",
  huisstijl: "Naam, logo, kleur en contact",
  voorwaarden: "Voorwaarden, privacy en verwerkersovereenkomst",
  medewerkers: "Wie mag wat in het beheer",
  klanten: "Zoeken, opschorten, hervatten en opruimen",
  wachtlijst: "Wie klant wil worden, en wie je toelaat",
  hulpvragen: "Vragen van je klanten beantwoorden",
  berichten: "Meldingen en storingen aan je klanten",
  adressendienst: "Gratis adressen voor alle aanbieders",
  lijst: "Je regel op de lijst van aanbieders, via GitHub",
  server: "Plek, adres, DNS, back-ups en hersteltest",
  kosten: "Wat je Dienst en je klanten kosten",
  updates: "Versie en automatisch bijwerken",
};
/** Het icoon bij een onderdeel van "Je dienst". */
const HUB_ICON = { overzicht: "overzicht", nodig: "lijst", bedrijf: "bedrijf", accounts: "sleutel", aanbod: "pakket", huisstijl: "palet", voorwaarden: "recht", medewerkers: "personen", klanten: "persoon", wachtlijst: "personen", hulpvragen: "vraag", berichten: "bericht", adressendienst: "wereld", lijst: "lijst", server: "server", kosten: "kosten", updates: "ververs" };
/** Waar de gegevens van een onderdeel staan. */
const WAAR = { console: "In je kluis", dienst: "In het beheer", beide: "Hier en in het beheer" };
HUB_TEXT.nodig = "Alles om aanbieder te zijn, met wat nog moet";

/** Wat nodig.js van de console gebruikt (zie renderNodig). */
export function nodigCtx(a) {
  return { api, esc, busy, formMsg, resultItems, openBeheer, NATIVE, readClipboard, fillKeys, dnsChooser, config, a, aStep, goHash,
    openUrl: (u) => (NATIVE ? NATIVE.openUrl(u) : window.open(u, "_blank", "noopener")) };
}

/** Knop "Laat de app het regelen" bij een account (stap Accounts, Je dienst → Accounts en sleutels): opent het paneel uit Wat je nodig hebt. */
export const regelKnop = (id, label) => `<div><button type="button" class="btn" data-regel="${esc(id)}">${esc(label)}</button></div>`;
export function wireRegel(form, a, onDone) {
  form.querySelectorAll("[data-regel]").forEach((b) => b.onclick = () => regelVenster(b.dataset.regel, nodigCtx(a), onDone));
}

/** Je dienst → Wat je nodig hebt: dezelfde lijst als bij het opzetten. */
function hubNodig(pane, a) {
  pane.innerHTML = `${sectionHead(a, "nodig")}<div id="nodigBox"></div>`;
  renderNodig($("#nodigBox"), nodigCtx(a), { open: location.hash.split("/")[2] ?? null });
}
let lastChecks = null;

const cloudLater = () => `<p class="muted cloudlater"><small>Ook zelf een cloud voor je mail, agenda en foto's? <a href="#jij">Eigen cloud maken</a></small></p>`;

/** Wat er nog niet op de Dienst staat, met de knop om het toe te passen (of naar Opnieuw opzetten). */
function pendingBar(a) {
  const label = (id) => a.hub.find((x) => x.id === id)?.label ?? id;
  const others = a.pending.filter((x) => x !== "server");
  if (a.wijzigingen === "toepassen") return `<div class="note pendingbar"><div><b>Nog niet op je Dienst</b><br><small>${others.length ? `Gewijzigd: ${esc(others.map(label).join(", "))}. ` : "Je hebt instellingen gewijzigd. "}Je Dienst start daarvoor even opnieuw, zonder nieuwe server.</small></div><button class="btn primary" id="hApply">Wijzigingen toepassen</button></div>`;
  if (a.wijzigingen === "opnieuw") return `<div class="note warn pendingbar"><div><b>Nieuwe server nodig</b><br><small>Je hebt het adres, de plek van de server of de adressendienst gewijzigd${others.length ? ` (en ${esc(others.map(label).join(", "))})` : ""}. Dat gaat in met Opnieuw opzetten.</small></div><a class="btn" href="#aanbieder/server">Bekijken</a></div>`;
  return "";
}

/**
 * Server op starttegoed (Zo gratis mogelijk beginnen): loopt de proef bijna af of is het tegoed bijna op, dan een
 * melding met "Verhuizen naar een betaalde server" (bovenaan Je dienst en op het overzicht van je cloud).
 */
export function proefBar(a, extra = "") {
  const p = a.proef;
  if (!p?.waarschuwing) return "";
  return `<div class="note warn pendingbar proefbar"><div><b>${esc(p.titel)}</b><br><small>${esc(p.waarschuwing)}</small></div>
    <div class="actions" style="margin:0"><button class="btn primary" data-verhuis>Verhuizen naar een betaalde server</button>${extra}</div></div>`;
}
export function wireVerhuis(el, a, after) {
  el.querySelectorAll("[data-verhuis]").forEach((b) => b.onclick = () => verhuisVenster(nodigCtx(a), () => after()));
}

/** "#aanbieder" / "#aanbieder/<onderdeel>": nog niet opgezet → de stappen; daarna "Je dienst" met alle onderdelen. */
export async function renderHub(hash, msg) {
  clearInterval(aanbiederTimer);
  const section = hash.split("/")[1] ?? "";
  let a;
  try { a = await api("/api/aanbieder"); } catch (err) { root.innerHTML = `<section class="center"><p class="msg err">${esc(err.message)}</p></section>`; return; }
  rememberDienst(a);
  const back = config?.alleenDienst ? "" : `<a class="link" href="#">${state.done ? "Naar je cloud" : "Terug naar je cloud opzetten"}</a>`;
  if (!a.hub || a.step !== "klaar") {
    const exists = a.server || a.removed;
    root.innerHTML = `<div class="hubwrap setup${a.started ? " bezig" : ""}"><header class="hubhead"><div><h1>${exists ? "Je dienst wijzigen" : a.started ? "Je dienst opzetten" : "Aanbieder worden"}</h1>
        ${a.started ? "" : `<p class="lead">Je eigen Eigen Cloud Dienst, met je eigen naam en prijzen. Een eigen cloud is niet nodig.</p>`}</div>
        <div class="actions" style="margin:0">${exists ? `<button class="btn" id="hBack">Terug naar je dienst</button>` : ""}${back}</div></header>
      ${config?.alleenDienst ? keyReminder() : ""}<div id="aanbieder"></div>${config?.alleenDienst && !a.started ? cloudLater() : ""}</div>`;
    $("#hBack")?.addEventListener("click", () => aStep("klaar").catch(() => {}));
    return renderAanbieder(msg);
  }
  const cur = section === "nodig" || a.hub.some((x) => x.id === section && x.waar !== "dienst") ? section : "overzicht";
  // "Wat je nodig hebt" staat in de console zelf (niet in de onderdelen van de server): na het Overzicht.
  a.hub = [...a.hub.slice(0, 1), { id: "nodig", label: "Wat je nodig hebt", waar: "console", link: null, pending: false }, ...a.hub.slice(1)];
  const host = (a.url ?? "").replace(/^https:\/\//, "");
  root.innerHTML = `<div class="hubwrap${cur === "overzicht" ? " begin" : " deel"}">
    <header class="hubhead">
      <div><small class="muted">Je dienst</small><h1>${esc(a.company?.name ?? "Je dienst")}</h1><span class="muted">${esc(host)}${a.server ? "" : " · verwijderd"}</span></div>
      <div class="actions" style="margin:0">${a.server ? `<button class="btn primary" id="hOpen">Beheer openen</button>` : ""}<a class="btn" href="#wachtwoorden">Wachtwoorden</a>${back}</div>
    </header>
    ${proefBar(a, `<a class="btn" href="#aanbieder/server">Bekijken</a>`)}${pendingBar(a)}
    <p class="msg ${msg?.ok ? "ok" : msg ? "err" : ""}" id="hmsg">${esc(msg?.text ?? "")}</p>
    <div class="hub">
      <nav class="hubnav" aria-label="Onderdelen van je dienst">${a.hub.map((x) => x.waar === "dienst"
        ? `<button type="button" class="hubitem" data-link="${esc(x.link ?? "")}" ${x.link ? "" : "disabled"}>${icoon(HUB_ICON[x.id])}${esc(x.label)}<span class="ext" role="img" aria-label="opent het beheer">${icoon("extern", "klein")}</span></button>`
        : `<a class="hubitem${x.id === cur ? " now" : ""}" href="#aanbieder/${esc(x.id)}" ${x.id === cur ? 'aria-current="page"' : ""}>${icoon(HUB_ICON[x.id])}${esc(x.label)}${x.pending ? `<i class="dot" title="Nog niet toegepast"></i>` : ""}</a>`).join("")}</nav>
      <section class="hubpane" id="hubPane"></section>
    </div></div>`;
  $("#hOpen")?.addEventListener("click", () => openBeheer(a.beheerUrl));
  root.querySelectorAll(".hubnav [data-link]").forEach((b) => b.onclick = () => openBeheer(b.dataset.link));
  wireVerhuis(root.querySelector(".proefbar") ?? document.createElement("div"), a, () => renderHub("aanbieder/server", { ok: true, text: "Verhuisd. De nieuwe server start op; over een paar minuten is je Dienst weer bereikbaar." }));
  $("#hApply")?.addEventListener("click", async (e) => {
    try {
      const r = await busy(e.target, () => api("/api/aanbieder/toepassen", { method: "POST" }));
      renderHub(hash, { ok: true, text: r.restart ? "Toegepast. Je Dienst start nu opnieuw met de nieuwe instellingen (een halve minuut)." : "Toegepast. De nieuwe instellingen gaan in bij de volgende herstart van je Dienst." });
    } catch (err) { hubMsg(err.message); }
  });
  const pane = $("#hubPane");
  const fn = new Map(Object.entries({ overzicht: hubOverzicht, nodig: hubNodig, bedrijf: hubBedrijf, accounts: hubAccounts, adressendienst: hubAdressen, voorwaarden: hubVoorwaarden, lijst: hubLijst, server: hubServer, kosten: hubKosten, updates: hubUpdates })).get(cur);
  if (typeof fn === "function") fn(pane, a); else hubOverzicht(pane, a);
  // Op de telefoon: het gekozen onderdeel in beeld schuiven.
  root.querySelector(".hubitem.now")?.scrollIntoView?.({ block: "nearest", inline: "center" });
}

export function hubMsg(text, ok = false) {
  const m = $("#hmsg");
  if (!m) return;
  m.textContent = text;
  m.className = "msg " + (ok ? "ok" : "err");
  m.scrollIntoView({ block: "nearest" });
}

export const sectionHead = (a, id, extra = "") => {
  const x = a.hub.find((y) => y.id === id);
  return `<h2 class="hubtitle">${esc(x?.label ?? id)}${x?.pending ? ` <span class="chip">nog niet toegepast</span>` : ""}</h2><p class="muted hubsub">${esc(HUB_TEXT[id] ?? "")} · ${esc(WAAR[x?.waar] ?? "")}${extra}</p>`;
};

/** De status van de Dienst (bereikbaar, versie, back-up, DNS, adressendienst). */
function statusList(a, s) {
  const dot = !s ? "" : s.reachable ? (s.closing ? "verhuist" : "bereikbaar") : "niet bereikbaar";
  const dnsHint = (d) => d.error ? d.error : d.mode === "eigen" ? "De console zet dit record; DNS-wijzigingen kunnen tot een uur duren." : d.mode === "cloud" ? "Je cloud zet dit record zelf; DNS-wijzigingen kunnen tot een uur duren." : `Zet bij je DNS een A-record: ${d.host} → ${d.want ?? ""}`;
  return `<ul class="results">
    <li class="${s?.reachable ? "" : "meh"}">${esc((a.url ?? "").replace(/^https:\/\//, ""))} ${esc(dot)}${s?.version ? `<small>Versie ${esc(s.version)}${s.uptime != null ? ` · draait ${s.uptime < 3600 ? Math.max(1, Math.round(s.uptime / 60)) + " minuten" : Math.round(s.uptime / 3600) + " uur"}` : ""}</small>` : s?.error ? `<small>${esc(s.error === "Nog niet bereikbaar" ? "Even geduld, of kijk of de server draait" : s.error)}${a.server?.createdAt && Date.now() - a.server.createdAt < 15 * 60_000 ? " — de server start nog op" : ""}</small>` : ""}</li>
    <li class="${s?.lastBackupAt ? (s.backup === "fout" ? "bad" : "") : "meh"}">Back-up${s?.lastBackupAt ? `: ${time(s.lastBackupAt)}` : ": nog geen"}${s?.backup === "fout" ? "<small>De laatste poging mislukte</small>" : ""}</li>
    ${s?.dns ? `<li class="${s.dns.ok && !s.dns.error ? "" : s.dns.error ? "bad" : "meh"}">${esc(s.dns.host)} wijst ${s.dns.ok ? "naar je server" : s.dns.have?.length ? `naar ${esc(s.dns.have.join(", "))}` : "nog nergens heen"}${s.dns.ok && !s.dns.error ? "" : `<small>${esc(dnsHint(s.dns))}</small>`}</li>` : ""}
    ${a.proef?.actief ? `<li class="${a.proef.waarschuwing ? "meh" : ""}">Proef bij ${esc(a.proef.naam)}${a.proef.eindTekst ? ` tot ${esc(a.proef.eindTekst)}` : ""}<small>${a.proef.tegoedTekst ? `Tegoed ${esc(a.proef.tegoedTekst)} (volgens ${esc(a.proef.naam)})` : "Tegoed nog niet gelezen"}${a.proef.waarschuwing ? ` · ${esc(a.proef.titel)}` : ""}</small></li>` : ""}
    ${s?.adressen ? `<li class="${s.adressen.ok ? "" : "meh"}">Gratis-adressendienst ${esc(s.adressen.url.replace(/^https:\/\//, ""))} ${s.adressen.reachable ? (s.adressen.ok ? "werkt" : `geeft zone ${esc(s.adressen.zone ?? "")}`) : "niet bereikbaar"}${s.adressen.error ? `<small>${esc(s.adressen.error)}</small>` : ""}</li>` : ""}
  </ul>`;
}

/** Kerncijfers uit de Dienst (GET /v1/status/overzicht via de console). */
function cards(o) {
  if (!o) return `<p class="muted wide" style="margin:0"><small>Kerncijfers verschijnen zodra je Dienst bereikbaar is.</small></p>`;
  const card = (label, big, sub = "") => `<div class="card"><span class="muted">${esc(label)}</span><b>${esc(big)}</b>${sub ? `<small class="muted">${esc(sub)}</small>` : ""}</div>`;
  return card("Klanten", String(o.actief ?? 0), `${o.klanten ?? 0} ${o.klanten === 1 ? "account" : "accounts"}`)
    + card("Omzet deze maand", eur(Number(o.omzetMaand?.net ?? 0)), `${o.omzetMaand?.count ?? 0} ${o.omzetMaand?.count === 1 ? "betaling" : "betalingen"}, incl. btw`)
    + card("Open hulpvragen", String(o.openHulpvragen ?? 0))
    + card("Achterstanden", String(o.achterstanden ?? 0));
}

const tile = (x) => x.waar === "dienst"
  ? `<button type="button" class="tile" data-link="${esc(x.link ?? "")}" ${x.link ? "" : "disabled"}><span class="tegel">${icoon(HUB_ICON[x.id])}</span><b>${esc(x.label)} ${icoon("extern", "klein ext")}</b><small>${esc(HUB_TEXT[x.id] ?? "")}</small></button>`
  : `<a class="tile" href="#aanbieder/${esc(x.id)}"><span class="tegel">${icoon(HUB_ICON[x.id])}</span><b>${esc(x.label)}${x.pending ? `<i class="dot" title="Nog niet toegepast"></i>` : ""}</b><small>${esc(HUB_TEXT[x.id] ?? "")}</small></a>`;

function hubOverzicht(pane, a) {
  pane.innerHTML = `${sectionHead(a, "overzicht")}
    ${keyReminder()}
    <div id="aStatus">${a.lastHealth ? statusList(a, a.lastHealth) : `<p class="muted" style="margin:0">Status ophalen…</p>`}</div>
    <h2 class="hubtitle small alleen-tel">Cijfers</h2>
    <div class="cards" id="hCards">${cards(null)}</div>
    <h2 class="hubtitle small">Alles voor je dienst</h2>
    <p class="muted hubsub blijf">Met ${icoon("extern", "klein ext")} open je het beheer van je Dienst op die pagina${NATIVE ? " (met je vingerafdruk)" : ""}.</p>
    <div class="tiles">${a.hub.filter((x) => x.id !== "overzicht").map(tile).join("")}</div>
    ${config?.alleenDienst ? cloudLater() : ""}`;
  vouw(pane, "h2.small", { open: 1, stop: ".cloudlater" });
  pane.querySelectorAll(".tiles [data-link]").forEach((b) => b.onclick = () => openBeheer(b.dataset.link));
  if (!a.server) { $("#aStatus").innerHTML = `<p style="margin:0">Je Dienst is verwijderd. De back-ups staan nog in <b>${esc(a.backup?.bucket ?? "je opslag")}</b>; met <a href="#aanbieder/server">Opnieuw opzetten</a> komt alles terug op een nieuwe server.</p>`; return; }
  const refresh = async () => {
    try {
      const s = await api("/api/aanbieder/status");
      if (!$("#aStatus")) return;
      $("#aStatus").innerHTML = statusList(a, s);
      $("#hCards").innerHTML = cards(s.overzicht);
    } catch { /* volgende keer */ }
  };
  refresh();
  zetAanbiederTimer(setInterval(refresh, 30_000));
}

/** Opslaan en "Je dienst" opnieuw tonen (met wat er nu nog toegepast moet worden). */
const savedMsg = (a) => ({ ok: true, text: a.server ? "Opgeslagen. Pas het toe met Wijzigingen toepassen (bovenaan)." : "Opgeslagen." });

function hubBedrijf(pane, a) {
  const co = a.company ?? {};
  pane.innerHTML = `${sectionHead(a, "bedrijf")}
    <form class="fields" id="hf"><h3 style="margin:0">Naam en eigenaar</h3>
      <label>Bedrijfsnaam<input name="name" required value="${esc(co.name ?? "")}"><small>Ook de naam van je Dienst in de app en in mails.</small></label>
      <label>E-mailadres van de eigenaar<input type="email" name="email" required value="${esc(co.email ?? "")}"><small>Krijgt meldingen en logt in op het beheer.</small></label>
      <h3 style="margin:0">Voor je facturen</h3>
      <label>Adres<textarea name="address" rows="2" placeholder="Bijvoorbeeld:&#10;Blaak 10&#10;3011 TA Rotterdam">${esc((co.address ?? []).join("\n"))}</textarea></label>
      <div class="row"><label>KvK-nummer<input name="kvk" inputmode="numeric" value="${esc(co.kvk ?? "")}"></label><label>Btw-nummer<input name="vat" placeholder="Bijv. NL001234567B01" value="${esc(co.vat ?? "")}"></label></div>
      <div class="row"><label>Btw-percentage op je facturen<input name="vatPercent" inputmode="decimal" value="${esc(co.vatPercent ?? "21")}"><small>Je prijzen zijn inclusief deze btw.</small></label></div>
      <label class="check"><input type="checkbox" name="enforce" ${co.enforce ? "checked" : ""}> Extra servers van klanten echt uitzetten</label>
      <p class="msg"></p><div><button class="btn primary">Opslaan</button></div></form>`;
  vouw($("#hf"), "h3");
  $("#hf").onsubmit = async (e) => {
    e.preventDefault();
    const f = e.target;
    try {
      await busy($("button.primary", f), () => api("/api/aanbieder/bedrijf", { method: "POST", body: { name: f.elements.name.value, address: f.address.value, kvk: f.kvk.value, vat: f.vat.value, email: f.email.value, vatPercent: f.vatPercent.value, enforce: f.enforce.checked } }));
      renderHub("aanbieder/bedrijf", savedMsg(a));
    } catch (err) { formMsg(f, err.message); }
  };
}

function hubAccounts(pane, a) {
  const ac = a.accounts ?? {};
  const field = (name, label, value, extra = "") => `<label>${label}<input name="${name}" value="${esc(value ?? "")}" autocomplete="off" autocapitalize="off" spellcheck="false" ${extra}></label>`;
  pane.innerHTML = `${sectionHead(a, "accounts")}
    <form class="fields" id="hf"><p class="muted" style="margin:0">Je sleutels staan versleuteld in je kluis; je ziet alleen de laatste vier tekens.</p>
      <h3 style="margin:0">Mollie <small class="muted">${ac.mollieMode === "live" ? "· live: echte betalingen" : ac.mollieMode === "test" ? "· testsleutel" : ""}</small></h3><small class="muted">${A_HELP.mollie}</small>
      ${field("mollieKey", "API-sleutel", ac.mollieKey, 'placeholder="test_… of live_…"')}
      ${regelKnop("mollie", "Nagaan wat er bij Mollie nog aan moet")}
      <h3 style="margin:0">deSEC${heb(ac.desecToken)}</h3>${uitleg(A_HELP.desec)}
      ${ac.desecToken ? "" : regelKnop("desec", "Nog geen deSEC-account? Laat de app er een maken")}
      ${field("desecToken", "Token", ac.desecToken)}
      <h3 style="margin:0">Scaleway${heb(ac.scalewaySecretKey)}</h3><small class="muted">${A_HELP.scaleway}</small>
      ${regelKnop("scaleway", ac.scalewaySecretKey ? "Opnieuw regelen met één sleutel" : "Regel het met één sleutel")}
      <details ${ac.scalewaySecretKey && !telefoon() ? "open" : ""}><summary>Of vul de Scaleway-sleutel zelf in</summary><div class="fields" style="margin-top:10px">${uitleg(A_HELP.scalewayHand)}
      <div class="row">${field("scalewaySecretKey", "Geheime sleutel", ac.scalewaySecretKey)}${field("scalewayOrgId", "Organisatie-ID", ac.scalewayOrgId)}</div></div></details>
      <h3 style="margin:0">Mail versturen${heb(ac.smtp)}</h3>${uitleg(config?.mailRelay ? A_HELP.smtp : A_HELP.smtpZelf)}
      ${regelKnop("mail", "Regel de mail via Scaleway")}
      <div class="row">${field("smtpUrl", "Mailserver", "", `placeholder="${ac.smtp ? `Nu ${esc(ac.smtp)}; leeg = zo laten` : "Bijv. smtp://gebruiker:wachtwoord@server:587"}"`)}${field("mailFrom", "Afzender", ac.mailFrom, 'type="email"')}</div>
      <h3 style="margin:0">Openprovider <small class="muted">· optioneel</small></h3><small class="muted">${A_HELP.openprovider}</small>
      <div class="row">${field("openproviderUser", "Gebruiker", ac.openproviderUser)}${field("openproviderPass", "Wachtwoord", ac.openproviderPass, 'type="password"')}</div>
      <h3 style="margin:0">Gratis adressen <small class="muted">· optioneel</small></h3><small class="muted">${A_HELP.adres}</small>
      ${field("adresUrl", "Adressendienst", ac.adresUrl, 'placeholder="Bijvoorbeeld https://adressen.eigencloud.nl"')}
      <h3 style="margin:0">Servers bij UpCloud of Hetzner <small class="muted">· optioneel</small></h3>${uitleg(A_HELP.servers)}
      <div class="row">${field("upcloudToken", "UpCloud-token", ac.upcloudToken)}${field("hetznerToken", "Hetzner-token", ac.hetznerToken)}</div>
      <ul class="results" id="hChecks">${lastChecks ? resultItems(lastChecks) : ""}</ul>
      <p class="msg"></p><div><button class="btn primary">Opslaan en controleren</button></div></form>`;
  lastChecks = null;
  vouw($("#hf"), "h3", { open: -1 });
  wireRegel($("#hf"), a, (flash) => renderHub("aanbieder/accounts", flash ? { ok: true, text: "Geregeld." } : null));
  $("#hf").onsubmit = async (e) => {
    e.preventDefault();
    const f = e.target;
    const body = Object.fromEntries(["scalewaySecretKey", "scalewayOrgId", "mollieKey", "desecToken", "mailFrom", "openproviderUser", "openproviderPass", "adresUrl", "upcloudToken", "hetznerToken"].map((n) => [n, f[n].value]));
    if (f.smtpUrl.value.trim()) body.smtpUrl = f.smtpUrl.value;
    try {
      const r = await busy($("button.primary", f), () => api("/api/aanbieder/accounts", { method: "POST", body }));
      lastChecks = r.checks;
      renderHub("aanbieder/accounts", r.ok ? savedMsg(a) : { ok: false, text: "Opgeslagen, maar niet alles werkt. Pas aan wat rood is; zolang kan je Dienst de wijziging niet krijgen." });
    } catch (err) { formMsg(f, err.message); }
  };
}
