/** De stappen van het opzetten: herstelsleutel, opslag, servers en starten. */
import { europeMap } from "/shared/europe.js";
import { icoon } from "/shared/iconen.js";
import { merkKnop, zoekWoorden } from "/shared/soevereiniteit.js";
import { zoekLijst } from "/shared/zoeklijst.js";
import { $, api, busy, checkButton, checkItems, DEVICE, esc, eur, fieldInputs, FLAGS, formMsg, root } from "./basis.js";
import { storeFields, wireStoreFields } from "./beginnen.js";
import { renderDash } from "./dashboard.js";
import { alsKlant, renderKlant, toon } from "./klant.js";
import { vouw, vouwKaders } from "./kort.js";
import { stepJij, stepRegelen } from "./regelen.js";
import { boot } from "./scherm.js";
import { config, dienstTimer, MAIN_STEPS, mainOf, prevOf, state, zetConfig } from "./stand.js";
import { stepDns, stepMail } from "./stap-domein.js";
import { goHash } from "./terug.js";
import { pwLink } from "./wachtwoorden.js";

/** "Stap 2 van 4" met de streep eronder. */
export function stappenbalk(nr, namen) {
  const pct = Math.round((nr + 1) * 100 / namen.length);
  return `<div class="stepbar"><p class="steptitle">Stap ${nr + 1} van ${namen.length} · ${esc(namen[nr] ?? "")}</p>
      <div class="stepline" role="progressbar" aria-label="Hoe ver je bent" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${pct}"><i style="width:${pct}%"></i></div></div>`;
}

export function wizardShell(current, inner) {
  // Na het starten (domein of mail later regelen): geen stappen, wel een weg terug naar het overzicht.
  if (state?.done) return `<div class="wizard solo"><section class="pane"><p><a class="link" href="#" data-back>Terug naar het overzicht</a></p>${inner}</section></div>`;
  return `<div class="wizard solo"><section class="pane">
    ${stappenbalk(MAIN_STEPS.findIndex(([id]) => id === mainOf(current)), MAIN_STEPS.map(([, naam]) => naam))}
    ${inner}
    ${state?.vault && !config?.alleenDienst ? `<nav class="wiz-nav">${prevOf(current) ? `<button type="button" class="link" data-wiz="prev">Vorige stap</button>` : "<span></span>"}<button type="button" class="link quiet" data-wiz="reset">Opnieuw beginnen</button></nav>` : ""}
  </section></div>`;
}

// Vorige stap en opnieuw beginnen werken in elke stap (niet via root.onclick: dat gebruiken de stappen zelf).
document.addEventListener("click", (e) => {
  const w = e.target.closest?.("[data-wiz]")?.dataset.wiz;
  if (!w) return;
  e.preventDefault();
  clearTimeout(dienstTimer);
  if (w === "prev") { const cur = location.hash.slice(1) || state.step; const p = prevOf(cur); if (p) location.hash = p; }
  if (w === "reset") resetDialog();
});

function resetDialog() {
  const hasCloud = config?.stores?.some((s) => s.type === "s3") || !!config?.quick;
  const dlg = document.createElement("dialog");
  dlg.className = "confirm";
  dlg.innerHTML = `<h2>Opnieuw beginnen?</h2>
    <p>Alles wat je in de assistent hebt ingevuld, wordt van ${DEVICE} gewist, ook je herstelsleutel. Je begint daarna bij de eerste stap met een nieuwe sleutel.</p>
    ${hasCloud ? `<p>Wat al bij de aanbieder is aangemaakt (opslag${config?.quick ? " en het maildomein" : ""}), kan de console ook opruimen. Servers zijn er nog niet: die komen pas bij Starten.</p>` : ""}
    <p class="msg"></p>
    <div class="row">${hasCloud ? `<button class="btn danger" data-r="clean">Wissen en opruimen</button><button class="btn" data-r="local">Alleen hier wissen</button>` : `<button class="btn danger" data-r="local">Wissen</button>`}<button class="btn quiet" data-r="cancel">Annuleren</button></div>`;
  document.body.append(dlg);
  dlg.showModal();
  dlg.onclick = async (e) => {
    const r = e.target.dataset?.r;
    if (!r) return;
    if (r === "cancel") { dlg.close(); dlg.remove(); return; }
    try {
      const res = await busy(e.target, () => api("/api/setup/reset", { method: "POST", body: { cleanup: r === "clean" } }));
      if (res.left?.length) {
        dlg.innerHTML = `<h2>Gewist</h2><p>Een paar dingen bij de aanbieder konden niet weg:</p><ul>${res.left.map((x) => `<li>${esc(x)}</li>`).join("")}</ul>
          <p class="muted">Een back-up is 30 dagen beschermd tegen wissen. Hij kost vrijwel niets; daarna kun je hem in de console van de aanbieder verwijderen.</p><div class="row"><button class="btn primary" data-r="ok">Verder</button></div>`;
        dlg.onclick = (ev) => { if (ev.target.dataset?.r) { dlg.close(); dlg.remove(); location.hash = ""; boot(); } };
        return;
      }
      dlg.close(); dlg.remove(); location.hash = ""; boot();
    } catch (err) { const m = dlg.querySelector(".msg"); m.textContent = err.message; m.className = "msg err"; }
  };
  dlg.addEventListener("cancel", () => dlg.remove());
}

export async function go(step) {
  await api("/api/step", { method: "POST", body: { step } });
  state.step = step;
  location.hash = step;
}

export function renderStep(id) {
  const fn = new Map(Object.entries({ jij: stepJij, sleutel: () => stepKey(), regelen: stepRegelen, opslag: stepStores, servers: stepServers, domein: stepDns, mail: stepMail, starten: stepLaunch, klaar: renderDash })).get(id);
  if (typeof fn === "function") fn(); else stepKey();
}

/**
 * De herstelsleutel: eerst opschrijven of afdrukken (`mode` "show"), dan zonder sleutel in beeld één groep invullen ("check").
 * `dienst`: kluis alleen voor een Dienst (daarna naar "Je dienst").
 */
export async function stepKey(dienst = false, mode = "show") {
  const hier = location.hash, k = await api("/api/key"), klant = alsKlant();
  if (location.hash !== hier) return; // anders schuift de sleutel over het scherm dat je intussen opende
  const wrap = (inner) => { if (klant) return toon(3, inner); root.innerHTML = dienst || state.done ? `<section class="center keypage">${inner}</section>` : wizardShell("sleutel", inner); };
  if (mode === "check") return keyCheck(k, wrap, { dienst });
  wrap(`
    <h1>${klant ? "Bewaar je herstelsleutel" : "Je herstelsleutel"}</h1>
    <p class="lead">${klant ? "Je betaling is binnen en we zetten alles klaar. Intussen bewaar jij je sleutel. Raak je je telefoon kwijt, dan haal je hiermee alles terug. Alleen jij hebt hem: ook wij kunnen hem niet terugvinden." : dienst ? "Hiermee haal je het beheer van je Dienst terug op een ander toestel. De console bewaart een versleutelde kopie bij de back-ups van je Dienst; alleen deze sleutel opent hem." : "Alles wat je cloud opslaat, wordt hiermee versleuteld. Zonder deze sleutel kan niemand je back-ups lezen — ook jij niet."}</p>
    ${sleutelVakken(k)}
    ${state?.keyLock ? `<p><b>Je hebt geen wachtwoordzin, dus dit is ook de reservesleutel van ${DEVICE}.</b> Werkt je vingerafdruk een keer niet, dan ontgrendel je hiermee.</p>` : ""}
    <p class="muted">Bewaar hem op papier op twee plekken, niet als foto op je telefoon. Geen printer? Kies "Opslaan als pdf".</p>
    <div class="next"><a class="btn primary" href="/api/recovery-sheet" target="_blank" rel="noopener">Herstelblad opslaan of afdrukken</a><button class="btn" id="kNext">${k.confirmed ? "Verder" : "Ik heb hem bewaard"}</button></div>
    ${state.done ? `<p class="muted">Haalt je blad echt alles terug? <a class="link" href="#bladproef">Kijk het na</a></p><p class="muted">Is je blad weg, of heeft iemand anders het gezien? <a class="link" href="#nieuwblad">Maak een nieuw blad</a></p>` : ""}
    ${k.confirmed ? "" : `<p class="muted">Controleren of je hem goed hebt bewaard kan later; tot dan herinnert de app je eraan. <button type="button" class="link" id="kCheck">Nu controleren</button></p>`}`);
  // "Ik heb hem bewaard": gewoon verder. De controle (één groep overtypen) komt later, met een herinnering op het overzicht.
  $("#kNext").onclick = async (e) => {
    if (k.confirmed) return afterKey(dienst);
    try { if (config?.keyCheck !== "later") await busy(e.target, () => api("/api/key/later", { method: "POST" })); zetConfig(await api("/api/config")); afterKey(dienst); }
    catch (err) { alert(err.message); }
  };
  $("#kCheck")?.addEventListener("click", () => goHash("sleutelcontrole"));
}

export const sleutelVakken = (k) => `<div class="key">${k.groups.map((g, i) => `<div>${g}<small>groep ${i + 1}</small></div>`).join("")}</div>
    <p class="muted">Controlegetal ${k.check}</p>`;

/** Even controleren: de sleutel is niet in beeld; de server kiest welke groep we vragen. Bij een nieuw blad (blad.js) gaat het antwoord ergens anders heen. */
export function keyCheck(k, wrap, { dienst = false, stuur, goed = "Klopt. Je herstelsleutel is goed bewaard.", klaar = () => afterKey(dienst), terug } = {}) {
  const ask = k.ask;
  wrap(`
    <h1>Even controleren</h1>
    <p class="lead">Pak je herstelblad of je briefje erbij. Wat staat er bij groep ${ask}?</p>
    <form class="fields" id="f" novalidate>
      <label>Groep ${ask}<input name="v" class="keyinput" maxlength="8" inputmode="text" enterkeyhint="done" autocapitalize="off" autocorrect="off" autocomplete="off" spellcheck="false" aria-describedby="kmsg"><small>8 tekens: cijfers en de letters a tot en met f.</small></label>
      <p class="msg" id="kmsg" role="status"></p>
      <p id="kBackRow" hidden><button type="button" class="link" id="kBack">Sleutel nog eens bekijken</button></p>
      <div class="next"><button class="btn primary">Controleren</button>${k.confirmed || stuur ? "" : `<button type="button" class="link quiet" id="kLater">Later controleren</button>`}</div>
    </form>`);
  const f = $("#f"), inp = f.v, msg = $("#kmsg");
  const clean = (x) => x.replace(/\s/g, "").toLowerCase().replace(/o/g, "0").replace(/[il]/g, "1").slice(0, 8);
  let busyCheck = false;
  const check = async () => {
    if (busyCheck) return;
    if (clean(inp.value).length < 8) { msg.textContent = "Vul alle 8 tekens van de groep in."; msg.className = "msg err"; inp.focus(); return; }
    busyCheck = true;
    try {
      await (stuur ? stuur(inp.value) : api("/api/key/confirm", { method: "POST", body: { group: ask, value: inp.value } }));
      msg.textContent = goed;
      msg.className = "msg ok";
      $("#kBackRow").hidden = true;
      inp.disabled = true;
      $(".next", f).style.visibility = "hidden";
      setTimeout(klaar, 900);
    } catch (err) {
      busyCheck = false;
      msg.textContent = err.message;
      msg.className = "msg err";
      $("#kBackRow").hidden = false;
      inp.select();
    }
  };
  inp.addEventListener("paste", (e) => {
    e.preventDefault();
    inp.value = clean((e.clipboardData ?? window.clipboardData).getData("text"));
    inp.dispatchEvent(new Event("input"));
  });
  inp.addEventListener("input", () => {
    const v = clean(inp.value);
    if (v !== inp.value) inp.value = v;
    if (v.length < 8 && msg.className.includes("err")) { msg.textContent = ""; msg.className = "msg"; }
    if (v.length === 8) check();
  });
  f.onsubmit = (e) => { e.preventDefault(); check(); };
  $("#kBack").onclick = async () => { if (terug) return terug(); await api("/api/key/new-group", { method: "POST" }).catch(() => {}); goHash("herstelsleutel"); };
  $("#kLater")?.addEventListener("click", async (e) => {
    try { await busy(e.target, () => api("/api/key/later", { method: "POST" })); zetConfig(await api("/api/config")); afterKey(dienst); }
    catch (err) { msg.textContent = err.message; msg.className = "msg err"; }
  });
  inp.focus();
}

/** Na de herstelsleutel verder: in de stappen naar "Waar draait je cloud?", bij een Dienst-kluis naar "Je dienst", anders terug naar het overzicht. */
async function afterKey(dienst) {
  if (dienst) {
    if (state.step === "sleutel") { await api("/api/step", { method: "POST", body: { step: "dienst" } }); state.step = "dienst"; }
    return goHash("aanbieder");
  }
  if (alsKlant()) return location.hash.slice(1) === "klant" ? renderKlant() : goHash("klant");
  if (state.done) return goHash("");
  if (state.step === "sleutel") return go("regelen");
  goHash(state.step);
}

const AFDRUKKEN = `<a class="btn" href="/api/recovery-sheet" target="_blank" rel="noopener" data-bladaf>Afdrukken</a>`;
/** Wat er met het blad moet gebeuren (bladOud in src/console/herstelsleutel.ts). */
const BLAD = {
  geen: ["Je hebt nog geen herstelblad", "Met dat ene blad haal je op een nieuwe telefoon alles terug.", AFDRUKKEN],
  opslag: ["Druk je herstelblad opnieuw af", "De toegang tot je opslag is veranderd. Op je oude blad staat die nog niet goed.", AFDRUKKEN],
  elders: ["Je maakte op een ander toestel een nieuwer blad", "Alleen dat blad haalt alles terug. Heb je het niet meer, maak dan hier een nieuw.", `<a class="btn" href="#nieuwblad">Nieuw blad</a>`],
  vroeger: ["Er is een beter herstelblad", "Je scant het op een nieuwe telefoon, en alles is terug. Op je oude blad staat alleen de sleutel.", `<a class="btn" href="#nieuwblad">Nieuw blad</a>`],
};
const herinner = (titel, tekst, knop) => `<div class="panel keyremind"><div><b>${titel}</b><br><span class="muted">${tekst}</span></div><div>${knop}</div></div>`;
/** Herinnering op het overzicht en bij "Je dienst": het blad klopt niet meer, of de herstelsleutel is nog niet gecontroleerd. */
export const keyReminder = () => (config?.blad ? herinner(...BLAD[config.blad]) : config?.keyCheck && config.keyCheck !== "ok"
  ? herinner("Herstelsleutel nog niet gecontroleerd", `Pak je herstelblad erbij en vul één groep in. Zo weet je zeker dat je ${config.alleenDienst ? "het beheer van je Dienst" : "je cloud"} altijd kunt terughalen.`, `<a class="btn" href="#sleutelcontrole">Nu controleren</a>`) : "");
// Afgedrukt: dan is de herinnering klaar.
document.addEventListener("click", (e) => { const a = e.target.closest?.("[data-bladaf]"); if (a) setTimeout(() => a.closest(".keyremind")?.remove(), 1500); });

function storeVerdict(stores) {
  const countries = new Set(stores.map((s) => s.country));
  const backup = stores.some((s) => s.purpose === "backup");
  if (!stores.length) return { good: false, text: "Koppel minstens één opslag. Aanbevolen: een werkkopie en een back-up, bij verschillende aanbieders in verschillende landen." };
  if (stores.length >= 2 && countries.size >= 2 && backup) return { good: true, text: `Goed verspreid: ${stores.length} plekken in ${countries.size} landen, met een onveranderbare back-up.` };
  if (!backup) return { good: false, text: "Voeg nog een back-up toe (die kan niemand wissen, ook een indringer niet)." };
  return { good: false, text: "Zet de back-up bij voorkeur in een ander land dan de werkkopie." };
}

function stepStores() {
  const offers = state.offers.stores;
  const v = storeVerdict(config.stores);
  root.innerHTML = wizardShell("opslag", `
    <h1>Opslag voor back-ups</h1>
    <p class="lead">Hier staat een versleutelde kopie van alles, buiten je servers. Daaruit kan je cloud zich altijd herstellen.</p>
    ${config.stores.length ? `<ul class="items">${config.stores.map((s) => `<li><span class="flag">${FLAGS[s.country] ?? icoon("opslag")}</span><b>${esc(s.name)}</b>
      <span class="sub">${s.purpose === "backup" ? "Back-up, onveranderbaar" : "Werkkopie"} · ${esc(s.bucket ?? s.dir ?? "")}</span>
      <span class="end">${s.type === "s3" ? `${checkButton("storage", s.name, s.name)} ` : ""}<button class="link" data-del="${esc(s.name)}">Verwijderen</button></span></li>`).join("")}</ul>` : ""}
    <div id="checkBox"></div>
    <p class="verdict ${v.good ? "good" : ""}">${esc(v.text)}</p>
    <p><a class="btn" href="#opslagmaken">Opslag laten maken</a>${config.opslot ? ` <a class="btn" href="#opslot">Back-up op slot zetten</a>` : ""}${config.opruimen ? ` <a class="btn" href="#opruimen">Back-ups opruimen</a>` : ""}${config.nagekeken ? ` <a class="btn" href="#nakijken">Back-ups nakijken</a>` : ""}</p>
    <form class="panel" id="f" data-titel="Zelf gemaakte opslag koppelen">
      <b class="kop">Zelf gemaakte opslag koppelen</b>
      ${storeFields(offers)}
      <fieldset class="radios">
        <label class="check"><input type="radio" name="purpose" value="replica" ${config.stores.some((s) => s.purpose === "replica") ? "" : "checked"}> Werkkopie</label>
        <label class="check"><input type="radio" name="purpose" value="backup" ${config.stores.some((s) => s.purpose === "replica") ? "checked" : ""}> Back-up (onveranderbaar)</label>
      </fieldset>
      <p class="muted" id="help" style="margin:0"></p>
      <ul class="results" id="res"></ul>
      <p class="msg"></p>
      <div><button class="btn">Koppelen en testen</button></div>
    </form>
    <div class="next"><button class="btn primary" id="nx" ${config.stores.some((s) => s.purpose === "replica") ? "" : "disabled"}>Verder</button></div>`);
  vouwKaders($(".pane"), { open: v.good ? -1 : 0 });
  const f = $("#f");
  wireStoreFields(f, offers);
  const help = () => { const o = offers.find((x) => x.id === f.offer.value); $("#help").innerHTML = `${merkKnop(o.id)} ${esc(o.help)} ${o.signupUrl ? `<a href="${o.signupUrl}" target="_blank" rel="noopener">Naar ${esc(o.name.split(" ")[0])}</a>` : ""}`; };
  f.offer.addEventListener("change", help);
  help();
  f.onsubmit = async (e) => {
    e.preventDefault();
    $("#res").innerHTML = "";
    try {
      const r = await busy($("button", f), () => api("/api/stores", { method: "POST", body: { offer: f.offer.value, region: f.region.value, endpoint: f.endpoint.value, accessKey: f.accessKey.value, secretKey: f.secretKey.value, purpose: f.purpose.value } }));
      $("#res").innerHTML = r.steps.map((s) => `<li class="${s.ok ? "" : /Versiebeheer|Onveranderbaar/.test(s.label) ? "meh" : "bad"}">${esc(s.label)}${s.detail ? `<small>${esc(s.detail)}</small>` : ""}</li>`).join("");
      if (r.ok) { zetConfig(await api("/api/config")); setTimeout(stepStores, 1200); }
      else formMsg(f, "Niet gelukt. Controleer de gegevens hierboven.");
    } catch (err) { formMsg(f, err.message); }
  };
  root.onclick = async (e) => {
    const del = e.target.dataset?.del;
    if (del && confirm(`${del} loskoppelen? Bestaande back-ups in die opslag blijven staan.`)) { await api(`/api/stores/${encodeURIComponent(del)}`, { method: "DELETE" }); zetConfig(await api("/api/config")); stepStores(); }
  };
  $("#nx").onclick = () => go("servers");
}

/** Wat je zocht en op welke bladzijde je was, ook nadat je een aanbieder koppelde. */
const zoekServers = {};

async function stepServers() {
  // Wat je al koppelde staat bovenaan.
  const offers = [...state.offers.servers].sort((a, b) => Number(!!config.providers[b.id]) - Number(!!config.providers[a.id]));
  const { presets, chosen } = await api("/api/presets");
  root.innerHTML = wizardShell("servers", `
    <h1>Servers</h1>
    <p class="lead">Koppel één of meer aanbieders en kies daarna hoe je cloud verspreid wordt.</p>
    <h2 class="alleen-tel">Aanbieders koppelen</h2>
    <ul class="items" id="aanbod">${offers.map((o) => `<li data-zoek="${esc([zoekWoorden(o.id), ...o.regions.map((r) => r.city)].join(" "))}"><span class="flag" title="Rechtsgebied">${FLAGS[o.home] ?? ""}</span>
      <b>${esc(o.name)} ${merkKnop(o.id)}</b><span class="sub">${esc(o.owner)} <span class="alleen-pc">· servers in ${[...new Set(o.regions.filter((r) => !r.geenNieuw).map((r) => `${FLAGS[r.country] ?? ""} ${r.city}`))].map(esc).join(", ")}</span><span class="alleen-tel">· ${[...new Set(o.regions.filter((r) => !r.geenNieuw).map((r) => FLAGS[r.country] ?? r.country))].map(esc).join(" ")}</span>${o.geenNieuweData ? `<br>${esc(o.geenNieuweData)}` : ""}${o.regions.some((r) => r.geenNieuw) ? `<br>${esc(o.regions.find((r) => r.geenNieuw).geenNieuw)}` : ""}</span>
      <span class="end">${config.providers[o.id] ? `<span class="muted">${icoon("vink", "klein")} gekoppeld</span> ${checkButton("servers", o.id, o.name, "#linkForm")} <button class="link" data-unlink="${o.id}">Loskoppelen</button>` : `<button class="btn" data-link="${o.id}">Koppelen</button>`}</span></li>`).join("")}</ul>
    <div id="linkForm"></div>
    <h2>Hoe wil je je cloud verspreiden?</h2>
    <div class="presets">${presets.map((p) => `<button class="preset" data-preset="${p.id}" aria-pressed="${chosen === p.id}" ${p.placement.length ? "" : "disabled"}>
      <div class="mini">${europeMap(p.placement.map((x, i) => ({ id: `${x.kind}${i}`, kind: x.kind, provider: x.provider, region: x.region, status: "ready", isLeader: i === 0 })), { label: p.title })}</div>
      <b>${esc(p.title)}</b>
      ${p.placement.length ? `<span class="price">${p.monthly != null ? eur(p.monthly) + " per maand" : "prijs deels onbekend"}</span><p>${esc(p.description)}</p>` : `<p>${esc(p.missing)}</p>`}
    </button>`).join("")}</div>
    <p class="muted"><small>Plus opslagkosten (meestal enkele euro's per maand). Twee data-servers houden elkaar bij; de witness beslist mee bij een storing.</small></p>
    <p class="msg" id="pmsg"></p>
    <div class="next"><button class="btn primary" id="nx" ${chosen ? "" : "disabled"}>Verder</button></div>`);
  zoekLijst($("#aanbod"), { per: 6, onthoud: zoekServers });
  vouw($(".pane"), "h2", { open: Object.keys(config.providers).length ? 1 : 0 });
  root.onclick = async (e) => {
    const link = e.target.dataset?.link, unlink = e.target.dataset?.unlink, preset = e.target.closest?.("[data-preset]")?.dataset.preset;
    if (link) {
      const o = offers.find((x) => x.id === link);
      $("#linkForm").innerHTML = `<form class="panel" id="lf"><button type="button" class="link alleen-tel" data-lijst>Terug naar de aanbieders</button><b>${esc(o.name)} koppelen</b>
        ${o.keyHelp ? `<p class="muted" style="margin:0">${esc(o.keyHelp)}</p>` : ""}
        ${fieldInputs(o.fields)}
        ${o.signupUrl ? `<p class="muted" style="margin:0">Nog geen account? <a href="${esc(o.signupUrl)}" target="_blank" rel="noopener">Naar ${esc(o.name)}</a>. ${pwLink(o.name)}</p>` : ""}
        <ul class="results" id="lres"></ul><p class="msg"></p><div><button class="btn">Koppelen en prijzen ophalen</button></div></form>`;
      const lf = $("#lf");
      lf.querySelector("[data-lijst]").onclick = () => { $("#linkForm").innerHTML = ""; };
      lf.onsubmit = async (ev) => {
        ev.preventDefault();
        const fields = Object.fromEntries(o.fields.map((fl) => [fl.key, lf[fl.key].value]));
        try {
          const r = await busy($("button", lf), () => api("/api/providers", { method: "POST", body: { id: o.id, fields } }));
          $("#lres").innerHTML = `${o.geenNieuweData ? `<li class="bad">${esc(o.geenNieuweData)}</li>` : ""}${r.regions.map((x) => { const reg = o.regions.find((y) => y.id === x.region); const nee = x.error || reg.geenNieuw || o.geenNieuweData; return `<li class="${nee ? "bad" : ""}">${esc(reg.label)}: ${nee ? esc(reg.geenNieuw || o.geenNieuweData || x.error) : `${esc(x.data.size)} ${eur(x.data.monthly)}`}</li>`; }).join("")}`;
          zetConfig(await api("/api/config"));
          setTimeout(stepServers, 1200);
        } catch (err) {
          formMsg(lf, err.message);
          // Wat er precies niet klopt (alleen gelezen bij de aanbieder).
          if (err.data?.checks) $("#lres").innerHTML = checkItems(err.data.checks);
        }
      };
      lf.querySelector("input")?.focus();
    }
    if (unlink) { await api(`/api/providers/${unlink}`, { method: "DELETE" }); zetConfig(await api("/api/config")); stepServers(); }
    if (preset) {
      try { await api("/api/presets/choose", { method: "POST", body: { id: preset } }); stepServers(); }
      catch (err) { $("#pmsg").textContent = err.message; $("#pmsg").className = "msg err"; }
    }
  };
  $("#nx").onclick = () => go("starten");
}

async function stepLaunch() {
  const list = await api("/api/checklist");
  const { presets, chosen } = await api("/api/presets");
  const p = presets.find((x) => x.id === chosen);
  const ready = list.every((x) => !x.required || x.ok);
  root.innerHTML = wizardShell("starten", `
    <h1>Klaar om te starten</h1>
    <p class="lead">${p?.placement.length === 1 || (config.policy?.minDataNodes === 1 && !config.policy?.witnesses) ? "Je server wordt nu aangemaakt. Dat duurt een paar minuten." : !p && config.policy?.witnesses === 0 ? "Eén server wordt nu aangemaakt. Zodra die draait, maakt je cloud zelf de andere erbij." : `Eén server wordt nu aangemaakt. Zodra die draait, maakt je cloud zelf de tweede server en de witness erbij${p ? `, volgens "${esc(p.title)}"` : ""}.`}</p>
    <ul class="results">${list.map((x) => `<li class="${x.ok ? "" : x.required ? "bad" : "meh"}">${esc(x.label)}${!x.ok && !x.required ? `<small>${x.id === "sleutel" ? "Kan later; op het overzicht staat een herinnering." : "Kan later ook, via Instellingen in je cloud."}</small>` : ""}</li>`).join("")}</ul>
    ${p ? `<div class="panel"><div style="display:grid;grid-template-columns:140px 1fr;gap:16px;align-items:center"><div>${europeMap(p.placement.map((x, i) => ({ id: String(i), kind: x.kind, provider: x.provider, region: x.region, status: "ready", isLeader: i === 0 })))}</div>
      <div><b>${esc(config.domain)}</b><br><span class="muted">${p.placement.map((x) => `${FLAGS[x.country] ?? ""} ${x.kind === "witness" ? "witness" : "data"} bij ${x.provider}`).join("<br>")}</span><br><b>${p.monthly != null ? eur(p.monthly) + " per maand" : ""}</b></div></div></div>` : ""}
    <p class="msg" id="lmsg"></p>
    <div class="next"><button class="btn primary big" id="go" ${ready ? "" : "disabled"}>Start mijn cloud</button></div>`);
  $("#go").onclick = async (e) => {
    try { await busy(e.target, () => api("/api/launch", { method: "POST" })); state.done = true; location.hash = ""; renderDash(); }
    catch (err) { $("#lmsg").textContent = err.message; $("#lmsg").className = "msg err"; }
  };
}
