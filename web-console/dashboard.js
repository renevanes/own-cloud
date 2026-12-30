/** Het overzicht van je cloud: wat er draait, wat er nog moet en wat het kost. */
import { europeMap } from "/shared/europe.js";
import { icoon } from "/shared/iconen.js";
import { inGebruik, nuHtml } from "/shared/soevereiniteit.js";
import { adresNoot, koppelAdres } from "./adreswijzer.js";
import { kijkVanzelf, nakijkNoot, nakijkRegel } from "./nakijken.js";
import { nieuwNoot } from "./nieuwesleutels.js";
import { bedenktijdRegel, renderAbo } from "./abonnement.js";
import { $, api, busy, checkButton, esc, eur, eurStr, FLAGS, mbStr, NATIVE, openCheckout, placeName, root, time } from "./basis.js";
import { renderAanbiederTeaser } from "./hub-regels.js";
import { hulpBlok } from "./hulp.js";
import { renderHuur } from "./huur.js";
import { telefoon } from "./kort.js";
import { config, state, zetConfig, zetTimer } from "./stand.js";
import { keyReminder } from "./stappen.js";

/**
 * "Nog af te maken": wat bij het opzetten naar later is geschoven (domein koppelen, mail versturen, meldadres).
 * Het lijstje verdwijnt vanzelf als alles af is.
 */
const TODO = {
  dns: { label: "Domein koppelen", text: "Nodig om mail van buiten te ontvangen en je adres te laten werken.", href: "#domein" },
  mail: { label: "Mail versturen via een relay", text: "Dan komt je mail beter aan. Zonder relay verstuurt je server hem zelf.", href: "#mail" },
  meldingen: { label: "Adres voor meldingen bij problemen", text: "Een mailadres buiten je cloud. Je stelt het in je cloud in, bij Instellingen, Mijn cloud, Domein en mail." },
};
async function renderTodo() {
  const box = $("#todo");
  if (!box || config?.alleenDienst) return;
  let list;
  try { list = await api("/api/checklist"); } catch { return; }
  const open = list.filter((x) => TODO[x.id] && !x.ok);
  if (!open.length || !$("#todo")) return;
  const tel = telefoon();
  box.innerHTML = `${tel ? `<h2>Nog af te maken (${open.length})</h2>` : ""}<div class="panel todo">${tel ? "" : `<h2>Nog af te maken</h2>`}<p class="muted" style="margin:0">Je cloud werkt al. Dit kan later.</p><ul class="todo-list">${open.map((x) => {
    const t = TODO[x.id];
    return `<li>${t.href ? `<a href="${t.href}">` : "<div>"}<b>${esc(t.label)}</b><span class="muted">${esc(t.text)}</span>${t.href ? "</a>" : "</div>"}</li>`;
  }).join("")}</ul></div>`;
  foldPhone(box);
}

/**
 * Korte schermen in de app: elk kopje (h2) in {@code root} met wat eronder staat wordt een uitklapblok, en op het
 * overzicht staat er steeds hooguit één open. Op de computer verandert er niets. Welk blok open stond, blijft
 * onthouden ({@code dashFold}), ook als het overzicht zichzelf elke paar seconden opnieuw tekent.
 */
const dashFold = { open: null };
export function foldPhone(root, skip = []) {
  if (!telefoon() || !root) return;
  for (const h of [...root.children].filter((e) => e.tagName === "H2" && !skip.includes(e.textContent))) {
    const d = document.createElement("details"); d.className = "fold";
    const sm = document.createElement("summary"); sm.textContent = h.textContent; d.append(sm);
    for (let n = h.nextSibling; n && !(n.nodeType === 1 && n.tagName === "H2");) { const next = n.nextSibling; d.append(n); n = next; }
    h.replaceWith(d);
    if (dashFold.open === sm.textContent) d.open = true;
    d.addEventListener("toggle", () => {
      if (!d.open) { if (dashFold.open === sm.textContent) dashFold.open = null; return; }
      dashFold.open = sm.textContent;
      document.querySelectorAll(".dash details.fold[open]").forEach((o) => { if (o !== d) o.open = false; });
    });
  }
}

/** Doorgeven wat er mis is; web-console/probleem.js doet de rest. */
const KOPIE = `<button type="button" class="probleem-knop" data-probleem>Probleem kopiëren</button>`;

export function launchView(l) {
  return `<ol class="progress">${l.steps.map((s) => `<li class="${s.state}"><span class="pip">${s.state === "done" ? icoon("vink", "klein") : s.state === "fail" ? "!" : ""}</span><span class="lbl">${esc(s.label)}</span>${s.detail ? `<span class="det">${esc(s.detail)}</span>` : ""}</li>`).join("")}</ol>${l.steps.some((s) => s.state === "fail") ? KOPIE : ""}`;
}

/** Op het overzicht: alle gekoppelde sleutels (servers, DNS, opslag), elk met "Sleutels controleren". */
function keysSection() {
  if (!config) return "";
  const servers = (state.offers.servers ?? []).filter((o) => config.providers[o.id]);
  const dns = (state.offers.dns ?? []).find((o) => o.id === config.dnsMode);
  const stores = config.stores.filter((s) => s.type === "s3");
  if (!servers.length && !dns && !stores.length) return "";
  const li = (flag, name, sub, btn) => `<li><span class="flag">${flag}</span><b>${esc(name)}</b><span class="sub">${esc(sub)}</span><span class="end">${btn}</span></li>`;
  return `<div id="keys"><h2>Sleutels</h2><ul class="items">
    ${servers.map((o) => li(FLAGS[o.home] ?? icoon("server"), o.name, "Servers", checkButton("servers", o.id, o.name))).join("")}
    ${dns ? li(FLAGS[dns.home] ?? icoon("wereld"), dns.name.replace(/ \(.*\)$/, ""), "DNS", checkButton("dns", dns.id, dns.name.replace(/ \(.*\)$/, ""))) : ""}
    ${stores.map((s) => li(FLAGS[s.country] ?? icoon("opslag"), s.name, s.purpose === "backup" ? "Opslag, back-up" : "Opslag, werkkopie", checkButton("storage", s.name, s.name))).join("")}
  </ul><div id="checkBox"></div></div>`;
}

/** Op het overzicht (zelf regelen): geschatte kosten per aanbieder en in totaal per maand, met een budget. */
async function renderKosten(msg) {
  const box = $("#kosten");
  if (!box) return;
  let k;
  try { k = await api("/api/costs"); } catch (err) { box.innerHTML = `<h2>Kosten</h2><p class="msg err">${esc(err.message)}</p>`; return; }
  const home = (id) => [...(state.offers.servers ?? []), ...(state.offers.stores ?? [])].find((o) => o.id === id)?.home;
  const part = (n) => (n == null ? "onbekend" : eur(n));
  const sub = (p) => [
    k.sleeping && (state.offers.servers ?? []).some((o) => o.id === p.id) ? "servers € 0,00 (slaapt)" : p.servers === 0 ? "" : `servers ${part(p.servers)}`,
    p.storage === 0 && !p.bytes ? "" : `opslag ${part(p.storage)}${p.bytes ? ` (${mbStr(p.bytes)})` : ""}`,
  ].filter(Boolean).join(" · ");
  box.innerHTML = `<h2>Kosten</h2>
    <p class="muted" style="margin-top:0"><small>Geschat per maand, met de prijslijsten van de aanbieders. Verkeer naar buiten, oude versies en btw tellen hier niet mee; in de app staan ze bij Kosten. Opslag gemeten om ${time(k.updatedAt)}.</small></p>
    ${k.sleeping ? `<p class="note">Je cloud slaapt: de servers kosten nu niets, de opslag wel.</p>` : ""}
    ${k.overBudget ? `<p class="note warn">De geschatte kosten (${eur(k.total)}) zijn hoger dan je budget van ${eur(k.budget)} per maand.</p>` : ""}
    <ul class="items">${k.providers.length ? k.providers.map((p) => `<li><span class="flag">${FLAGS[home(p.id)] ?? icoon("bon")}</span><b>${esc(p.name)}</b><span class="sub">${esc(sub(p))}</span><span class="end">${eur(p.total)}</span></li>`).join("") : `<li><span></span><span class="muted">Nog niets dat geld kost</span></li>`}
      <li><span></span><b>Totaal per maand</b><span class="sub">${k.complete ? "" : "Van een deel is de prijs onbekend; dat telt niet mee. "}${k.budget != null ? `Budget ${eur(k.budget)}` : "Geen budget ingesteld"}</span><span class="end"><b>${eur(k.total)}</b></span></li></ul>
    <form class="fields" id="budgetForm"><label>Budget per maand in euro<input name="budget" inputmode="decimal" autocomplete="off" placeholder="Bijvoorbeeld 25" value="${k.budget != null ? esc(String(k.budget).replace(".", ",")) : ""}"><small class="muted">Kom je erboven, dan krijg je een melding per mail. Leeg laten: geen budget.</small></label>
      <div><button class="btn">Budget opslaan</button></div></form>
    <p class="msg ${msg?.ok ? "ok" : ""}" id="kmsg">${esc(msg?.text ?? "")}</p>`;
  foldPhone(box);
  $("#budgetForm").onsubmit = async (ev) => {
    ev.preventDefault();
    const v = ev.target.budget.value.trim();
    try {
      await busy($("#budgetForm button"), () => api("/api/costs/budget", { method: "POST", body: { budget: v === "" ? null : v } }));
      renderKosten({ ok: true, text: v === "" ? "Budget weggehaald." : "Budget opgeslagen." });
    } catch (err) { $("#kmsg").textContent = err.message; $("#kmsg").className = "msg err"; }
  };
}

// ───────── Stukken van het overzicht, ook voor wie zijn cloud bij een aanbieder heeft (huur.js) ─────────

export const TITEL = { awake: "Je cloud draait", asleep: "Je cloud slaapt", "falling-asleep": "Je cloud gaat slapen", starting: "Je cloud start op", unreachable: "Je cloud is niet bereikbaar", blocked: "Beheer kan niet bij je cloud", new: "Nog niet gestart" };
/** De servers, zoals de cloud ze nu meldt of zoals ze het laatst bekend waren. */
export const serversVan = (s) => s.live?.nodes ?? s.manifest?.nodes?.map((n) => ({ ...n, status: s.state === "asleep" ? "asleep" : n.status })) ?? [];
function zin(s, nodes) {
  const landen = [...new Set(nodes.map((n) => n.country).filter(Boolean))], kost = nodes.reduce((a, n) => a + (n.monthly_cost ?? 0), 0);
  const n = nodes.filter((x) => x.status === "ready").length, waar = landen.map((c) => FLAGS[c] ?? c).join(" "), prijs = kost ? `, voor ongeveer ${eur(kost)} per maand` : "";
  const op = waar ? (n === 1 ? `Op 1 server in ${waar}${prijs}.` : `Op ${n} servers in ${waar}${prijs}.`) : n === 1 ? `Op 1 server${prijs}.` : `Op ${n} servers${prijs}.`;
  return s.state === "awake" ? op
    : s.state === "asleep" ? "Alles staat versleuteld in je opslag. Je betaalt nu alleen voor opslag. Mail die binnenkomt, wordt door de afzenders een paar dagen opnieuw aangeboden."
    : s.state === "blocked" ? "Je cloud draait, maar Beheer komt er via dit netwerk niet bij. Openen kan gewoon. Probeer voor Beheer een ander netwerk, bijvoorbeeld de mobiele verbinding van je telefoon."
    : s.half ? "Er reageert nog een server, maar die kan niet alleen verder. Dat kan een storing zijn. Je kunt je cloud vanuit de back-up opnieuw starten."
    : s.state === "unreachable" ? `Geen enkele server reageert${s.manifest ? ` (laatst gezien ${time(s.manifest.updated)})` : ""}. Dat kan een storing zijn. Je kunt je cloud vanuit de back-up opnieuw starten.`
    : s.state === "starting" ? "Even geduld; dit duurt meestal 5 à 10 minuten."
    : s.state === "falling-asleep" ? "Alles wordt weggeschreven en gecontroleerd. Daarna gaan de servers uit." : "";
}
export const openKnop = (s) => (["awake", "blocked"].includes(s.state) && s.appUrl ? `<a class="btn primary" href="${esc(s.appUrl)}" target="_blank" rel="noopener" data-cloud>Open mijn cloud</a>` : "");
export const wekKnop = (s) => (s.state === "asleep" || s.state === "unreachable" ? `<button class="btn primary" id="wake">Wakker maken</button>` : "");
export const opstarten = (s) => (s.launch && (!s.launch.done || s.state !== "awake") ? `<h2>Opstarten</h2>${launchView(s.launch)}` : "");
export const onderhoud = (s) => `${s.state === "awake" ? `<button class="btn" id="drillNow">Back-up testen</button><button class="btn" id="sleep">Laten slapen</button>${s.live?.update?.terug?.length && !s.live.update.running ? `<button class="btn" id="terug" data-versie="${esc(s.live.update.terug[0].version)}">Terug naar versie ${esc(s.live.update.terug[0].version)}</button>` : ""}` : ""}
        <a class="btn" href="#herstelsleutel">Herstelblad</a>`;
export const versies = (s) => `${s.live?.update ? `<p class="muted"><small>${s.live.update.running ? s.live.update.running.terug ? `Je cloud gaat terug naar versie ${esc(s.live.update.running.version)}…` : `Bezig met bijwerken naar ${esc(s.live.update.running.version ?? s.live.update.latest?.version ?? "")}…` : s.live.update.failed?.terug ? `Teruggaan naar versie ${esc(s.live.update.failed.version)} lukte niet.` : s.live.update.failed ? `Bijwerken naar ${esc(s.live.update.failed.version)} lukte niet; de vorige versie draait door.` : `Software: versie ${esc([...new Set(Object.values(s.live.update.nodes).map((n) => n.version).filter(Boolean))].join(", "))}${s.live.update.teruggegaan ? ". Automatisch bijwerken wacht, omdat je terugging naar een eerdere versie." : s.live.update.mode === "auto" ? `, wordt ${s.live.update.window?.[0] === 0 && s.live.update.window[1] === 24 ? "" : "'s nachts "}automatisch bijgewerkt` : ""}`}</small></p>${s.state === "awake" && s.appUrl ? `<p><small><a href="${esc(s.appUrl)}/#instellingen/watnieuw" target="_blank" rel="noopener" data-cloud>Wat is er nieuw per versie</a></small></p>` : ""}` : ""}
      ${s.live?.lastDrill ? `<p class="muted"><small>Laatste back-uptest: ${time(s.live.lastDrill.ts)} — ${s.live.lastDrill.level === "info" ? "geslaagd" : "niet gelukt"}</small></p>` : ""}${nakijkRegel()}`;
export const serverLijst = (nodes) => `<h2>Servers</h2>
      <ul class="items">${nodes.length ? nodes.map((n) => `<li><span class="flag">${FLAGS[n.country] ?? icoon("server")}</span><b>${esc(placeName(n))}</b>
        <span class="sub">${n.kind === "witness" ? "Witness, beslist mee bij storingen" : n.isLeader ? "Dataserver, leidt nu" : "Dataserver, houdt alles bij"}${n.status !== "ready" ? ` · ${esc({ provisioning: "wordt aangemaakt", syncing: "haalt gegevens op", removing: "wordt opgeheven", asleep: "slaapt" }[n.status] ?? n.status)}` : ""}${n.monthly_cost && !huurt() ? ` · ${eur(n.monthly_cost)} p/m` : ""}</span></li>`).join("") : `<li><span></span><span class="muted">Nog geen servers</span></li>`}</ul>`;
export const gebeurd = (s, hoeveel = 10) => (s.live?.events?.length ? `<h2>Wat er gebeurde</h2><ul class="events">${s.live.events.slice(0, hoeveel).map((e) => `<li class="${e.level}"><time>${time(e.ts)}</time>${esc(e.message)}</li>`).join("")}</ul>` : "");

/** Ook als je cloud gewoon draait: dan ga je ergens anders verder met een back-up van ervoor (verder.js). */
const inbraak = (s) => (["awake", "blocked"].includes(s.state) ? `<a class="btn" href="#verder">Er is ingebroken</a>` : "");

let sawLaunching = false;
/** Op de telefoon: zodra de nieuwe cloud klaar is meteen erheen, ingelogd en op Mail (de app logt zelf in). */
export function openAlsKlaar(s) {
  if (s.launch && !s.launch.done) sawLaunching = true;
  else if (NATIVE && sawLaunching && s.launch?.done && s.state === "awake" && s.appUrl) { sawLaunching = false; NATIVE.openCloud(s.appUrl); }
}

/** De knoppen uit deze stukken; `draw` tekent het overzicht opnieuw. Wat eruit komt staat in #dmsg. */
export function koppelKnoppen(draw) {
  const zeg = (tekst, soort = "ok") => { const m = $("#dmsg"); if (m) { m.textContent = tekst; m.className = `msg ${soort}`; } };
  const bij = (id, vraag, doe, klaar) => $(id)?.addEventListener("click", async (e) => {
    const zeker = vraag?.(e.target);
    if (zeker && !confirm(zeker)) return;
    try { await busy(e.target, () => doe(e.target)); if (klaar) zeg(klaar); else draw(); } catch (err) { zeg(err.message, "err"); }
  });
  const actie = (type, params) => api("/api/action", { method: "POST", body: { type, ...(params ? { params } : {}) } });
  bij("#wake", null, () => api("/api/wake", { method: "POST" }));
  bij("#upd", null, () => actie("update"), "Bijwerken gestart: één server tegelijk.");
  bij("#terug", (b) => `Terug naar versie ${b.dataset.versie}?\n\nEerst komt er een back-up. Daarna gaan je servers één voor één terug. Je gegevens blijven staan. Nieuwe versies wachten daarna een week.`, (b) => actie("update", { terug: b.dataset.versie }), "Je cloud gaat terug. Dat duurt een paar minuten.");
  bij("#drillNow", null, () => actie("drill"), "Back-uptest gestart; het resultaat verschijnt hier vanzelf.");
  bij("#sleep", () => huurt() ? "Je cloud laten slapen?\n\nAlles wordt versleuteld weggeschreven en gecontroleerd. Daarna gaan de servers uit. Je abonnement loopt door. Mail en je cloud zijn niet bereikbaar tot je hem wakker maakt."
    : "Je cloud laten slapen?\n\nAlles wordt versleuteld weggeschreven en gecontroleerd. Daarna worden alle servers verwijderd en betaal je alleen voor opslag. Mail en je cloud zijn dan niet bereikbaar tot je hem wakker maakt.", () => actie("sleep"), "Gaat slapen…");
}

/** Huur je deze cloud? Met alleen hulp van een aanbieder is het je eigen cloud. */
export const huurt = () => !!config?.dienst?.orderId && !config.dienst.alleenHulp;
export const renderHulp = () => $("#abo") && hulpBlok($("#abo"), { api, esc, busy, eurStr, openCheckout, bedenktijd: bedenktijdRegel, config, klaar: async () => { zetConfig(await api("/api/config")); return renderAbo().then(naarAbo); } });

/** Vanuit de cloud zelf (Mijn cloud, Abonnement en Hulp, Vraag je aanbieder) meteen naar de goede plek. */
export function naarAbo() {
  const hash = location.hash.slice(1), box = $("#abo"); if (!box || !["abonnement", "hulpvraag"].includes(hash)) return;
  if (hash === "hulpvraag") $("[data-a=help]", box)?.click();
  box.scrollIntoView({ block: "start" });
}

export async function renderDash() {
  if (huurt()) return renderHuur();
  const tel = telefoon();
  root.innerHTML = `<div class="dash">${tel ? "" : `<div class="mapwrap" id="map"></div>`}<section>${keyReminder()}${tel ? "" : `<div id="todo"></div>`}<div id="side"><p class="muted">Status ophalen…</p></div>${tel ? `<div id="todo"></div><div id="kaart"><h2>Kaart</h2><div class="mapwrap" id="map"></div></div>` : ""}<div id="kosten"></div>${keysSection()}<div id="soev"></div><div id="abo"></div><div id="aanbiederTeaser"></div></section></div>`;
  foldPhone($("#keys"));
  foldPhone($("#kaart"));
  renderKosten(); void renderHulp();
  renderAanbiederTeaser();
  renderTodo();
  let soevNu = "";
  const draw = async () => {
    let s;
    try { s = await api("/api/status"); } catch { return; }
    const nodes = serversVan(s), side = $("#side");
    if (!side) return;
    // Wie er macht heeft over deze cloud (web/shared/soevereiniteit.js); alleen opnieuw tekenen als er iets verandert.
    const soev = nodes.length || config?.stores?.length ? nuHtml(inGebruik({ nodes, stores: config?.stores ?? [], dns: config?.dnsMode && !["manual", "dienst"].includes(config.dnsMode) ? [config.dnsMode] : [] })) : "";
    if (soev !== soevNu && $("#soev")) { soevNu = soev; $("#soev").innerHTML = soev ? `<h2>Soevereiniteit</h2>${soev}` : ""; foldPhone($("#soev")); }
    $("#map").className = "mapwrap" + (s.state === "asleep" ? " asleep" : "");
    $("#map").innerHTML = europeMap(nodes.map((n) => ({ ...n, status: s.state === "asleep" ? "ready" : n.status })));
    const h = Object.values(s.live?.health ?? {}), bad = h.filter((x) => x === "fail").length, warn = h.filter((x) => x === "warn").length;
    openAlsKlaar(s);
    // Op de telefoon staan onderhoud en versies in een uitklapblok, zodat het overzicht op één scherm past.
    side.innerHTML = `
      <h1>${TITEL[s.state]}</h1>${s.live?.update?.current ? `<p class="cloudversie">Cloudversie <b>${esc(s.live.update.current)}</b></p>` : ""}<p class="state">${zin(s, nodes)}</p>${nakijkNoot()}${adresNoot(s.adres)}${nieuwNoot(s)}
      <div class="actions">
        ${openKnop(s)}${wekKnop(s)}${["asleep", "unreachable"].includes(s.state) ? `<a class="btn" href="#verder">Ergens anders verder</a>` : ""}
        ${s.state === "awake" && s.live?.update?.available && !s.live.update.running ? `<button class="btn" id="upd">Bijwerken naar ${esc(s.live.update.available)}</button>` : ""}
        ${tel ? "" : onderhoud(s) + inbraak(s)}
        <a class="btn" href="#wachtwoorden">Wachtwoorden</a>
        ${NATIVE ? "" : `<a class="btn" href="/api/download-db" download>Database downloaden</a>`}
        <a class="btn" href="#opslag">Instellingen</a>
      </div>
      ${opstarten(s)}
      ${s.live ? `<div class="healthline ${bad ? "fail" : warn ? "warn" : ""}">${bad ? `${bad} ${bad === 1 ? "probleem" : "problemen"} en ${warn} ${warn === 1 ? "aandachtspunt" : "aandachtspunten"}` : warn ? `${warn} ${warn === 1 ? "aandachtspunt" : "aandachtspunten"}` : "Alle controles in orde"}${s.appUrl && (bad || warn) ? ` · <a href="${esc(s.appUrl)}/#instellingen/gezondheid" target="_blank" rel="noopener">bekijken</a>` : ""}</div>` : ""}${bad || s.state === "unreachable" ? KOPIE : ""}
      ${tel ? `<p class="msg" id="dmsg"></p>` : versies(s)}
      ${serverLijst(nodes)}
      ${gebeurd(s)}
      ${tel ? `<h2>Back-up, slapen en versie</h2><div class="actions">${onderhoud(s)}${inbraak(s)}</div>${versies(s)}` : `<p class="msg" id="dmsg"></p>`}`;
    foldPhone(side, ["Opstarten"]);
    koppelKnoppen(draw);
    koppelAdres(s.adres);
  };
  await draw();
  void kijkVanzelf();
  zetTimer(setInterval(draw, 5000));
}
