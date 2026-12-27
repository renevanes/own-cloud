/** Kiezen waar je cloud draait: zelf met één sleutel, of via een aanbieder. */
import { $, api, busy, esc, eurStr, formMsg, NATIVE, readClipboard, resultItems, root } from "./basis.js";
import { DEDYN_DICHT, DOMAIN_HINTS } from "./beginnen.js";
import { dienstLogin, dienstProgress } from "./dienst.js";
import { geldHtml } from "./prijs.js";
import { config, nextOf, state, stepsFor, zetConfig, zetSTEPS } from "./stand.js";
import { go, wizardShell } from "./stappen.js";
import { pwLink } from "./wachtwoorden.js";

export let dienstInfoCache = null, lastCheckout = null;

/** Huisstijl van de gekozen aanbieder toepassen (accentkleur), of terug naar de standaard. */
export function applyBrand(brand) {
  const ok = brand?.accentColor && /^#[0-9a-f]{6}$/i.test(brand.accentColor);
  if (ok) document.documentElement.style.setProperty("--accent", brand.accentColor);
  else document.documentElement.style.removeProperty("--accent");
}
export const brandLine = (b) => b?.name ? `<div class="byline">${b.logo ? `<img src="${esc(b.logo)}" alt="" class="blogo">` : ""}<span>Aangeboden door <b>${esc(b.name)}</b>${b.contact?.email ? ` · <a href="mailto:${esc(b.contact.email)}">${esc(b.contact.email)}</a>` : ""}${b.contact?.phone ? ` · ${esc(b.contact.phone)}` : ""}</span></div>` : "";

let aanbiederKeuze = false;
export async function stepRegelen() {
  if (config.dienst?.orderId) return dienstProgress();
  // Uitnodigingslink geopend op de telefoon? Dan die aanbieder meteen kiezen.
  const inv = (() => { try { return NATIVE?.pendingInvite ? JSON.parse(NATIVE.pendingInvite()) : null; } catch { return null; } })();
  if (inv?.dienst && inv.code) {
    try { await api("/api/dienst/select", { method: "POST", body: { url: inv.dienst, invite: inv.code } }); zetConfig(await api("/api/config")); }
    catch (err) { alert(`De uitnodiging werkt niet: ${err.message}`); }
    NATIVE.clearInvite?.();
  }
  const { aanbieders: list } = await api("/api/aanbieders").catch(() => ({ aanbieders: [] }));
  // Een aanbieder die (nog) niet antwoordt, tonen we wel maar kiezen we nooit vanzelf.
  const usable = list.filter((a) => a.bereikbaar !== false);
  const waiting = list.filter((a) => a.bereikbaar === false);
  if (list.length > 1 && usable.length && !config.dienst?.url && !aanbiederKeuze) return chooseAanbieder(list);
  aanbiederKeuze = false;
  const chosen = config.dienst?.url || usable[0]?.url || null;
  dienstInfoCache = chosen ? await api(`/api/aanbieder/brand?url=${encodeURIComponent(chosen)}`).catch(() => null) : null;
  applyBrand(dienstInfoCache);
  const info = dienstInfoCache;
  const q = config.quick === "scaleway";
  const dienstHtml = info ? `<section class="dienst">
      <h2>${q ? esc(info.name) : `${esc(info.name)} regelt alles`}</h2>
      ${brandLine(info)}
      ${list.length > 1 && usable.length && !config.dienst?.orderId ? `<p style="margin:0 0 10px"><button class="link" id="otherAanbieder">Andere aanbieder kiezen</button></p>` : ""}
      ${info.bestellen === false ? `<p class="note warn">Je kunt hier nog niet bestellen. We maken eerst alles goed af.</p>` : ""}
      <p class="muted" style="margin:0 0 12px">Geen account en geen sleutels: servers en opslag in Europa, ${info.freeZone ? `een gratis adres (naam.${esc(info.freeZone)}) of je eigen domein` : "je domein"}, DNS en mail. Eén bedrag per maand, betalen met iDEAL, maandelijks opzegbaar. Je kunt later alles meenemen naar je eigen accounts.</p>
      <div class="presets">${info.bundles.map((b) => `<button class="preset" data-bundle="${esc(b.id)}">
        <b>${esc(b.title)}</b><span class="price">${eurStr(b.monthly)} per maand</span><p>${esc(b.description)}</p>
        <p><small>${b.includes.dataServers === 1 ? "1 server" : `${b.includes.dataServers} dataservers en ${b.includes.witnesses} witness`} · ${b.includes.storageGb} GB opslag${b.includes.domain ? " · domein" : ""}${b.includes.mail ? " · mail-relay" : ""}</small></p>${b.nietErbij?.length ? `<p><small>Zonder ${esc(b.nietErbij.join(", "))}</small></p>` : ""}</button>`).join("")}</div>
      ${geldHtml(info.bundles, esc)}
    </section>` : !usable.length && waiting.length ? `<p class="note">${esc(waiting.map((a) => a.naam).join(", "))} ${waiting.length === 1 ? "is" : "zijn"} nog niet beschikbaar. Regel het voorlopig zelf hieronder; overstappen naar een aanbieder kan later altijd.</p>`
    : state.dienst ? `<p class="note warn">De Eigen Cloud Dienst is nu niet bereikbaar. Je kunt het ook zelf regelen.</p>` : "";
  const quickOpen = q || !info;
  const quickHtml = `${quickOpen ? "" : `<details class="quick-more"><summary>Of zelf, met één sleutel bij Scaleway</summary>`}<section class="quick" id="quick">
      <h2>${q ? "Alles staat klaar bij Scaleway" : info ? "Of zelf, met één sleutel bij Scaleway" : "Eén sleutel, de app regelt de rest"}</h2>
      ${q ? `<p class="muted">Opslag in Amsterdam en Parijs, servers in Amsterdam${config.mailRelay ? " en mail via Scaleway" : ""}. Je betaalt Scaleway rechtstreeks.</p>
        <div class="next"><button class="btn primary" id="qnext">Verder</button><button class="link" id="qagain">Andere sleutel gebruiken</button></div>`
      : quickForm()}
    </section>${quickOpen ? "" : "</details>"}`;
  root.innerHTML = wizardShell("regelen", `
    <h1>Waar draait je cloud?</h1>
    <p class="lead">Altijd in Europa, versleuteld met jouw sleutel. Overstappen kan later altijd.</p>
    ${q ? quickHtml + dienstHtml : dienstHtml + quickHtml}
    <p class="advanced"><button class="link" id="zelf">Zelf per onderdeel kiezen</button></p>`);
  $("#zelf").onclick = async () => { if (q) await api("/api/quick/off", { method: "POST" }); zetConfig(await api("/api/config")); go("opslag"); };
  $("#otherAanbieder")?.addEventListener("click", () => chooseAanbieder(list));
  root.onclick = async (e) => {
    const b = e.target.closest?.("[data-bundle]")?.dataset.bundle;
    if (!b) return;
    // De standaardaanbieder zonder expliciete keuze: nu vastleggen bij welke aanbieder je bestelt.
    if (!config.dienst?.url && info?.url) { try { await api("/api/dienst/select", { method: "POST", body: { url: info.url } }); zetConfig(await api("/api/config")); } catch { /* standaard blijft */ } }
    dienstLogin(b);
  };
  if (q) {
    $("#qnext").onclick = () => go(nextOf("regelen"));
    $("#qagain").onclick = () => { $("#quick").innerHTML = `<h2>Een andere sleutel van Scaleway</h2>${quickForm()}`; wireQuick(); };
  } else wireQuick();
}

/** Eén aanbieder in een keuzelijst; een aanbieder die nog niet antwoordt, is te zien maar niet te kiezen. */
export function aanbiederChoice(a, i, p) {
  const off = a.bereikbaar === false;
  return `<button class="choice aanbieder" data-i="${i}"${off ? " disabled aria-disabled=\"true\"" : ""}><span class="alogo" id="${p}logo${i}"></span><span><b>${esc(a.naam)}</b><span class="muted">${esc([a.land, a.omschrijving].filter(Boolean).join(" · "))}</span><span class="muted aprice" id="${p}price${i}">${off ? "Nog niet beschikbaar" : ""}</span></span></button>`;
}
/** Logo en "vanaf"-prijs ophalen voor de aanbieders die antwoorden. */
export function aanbiederBrands(list, p) {
  list.forEach(async (a, i) => {
    if (a.bereikbaar === false) return;
    try {
      const b = await api(`/api/aanbieder/brand?url=${encodeURIComponent(a.url)}`);
      if (b.logo && $(`#${p}logo${i}`)) $(`#${p}logo${i}`).innerHTML = `<img src="${esc(b.logo)}" alt="">`;
      const from = (b.bundles ?? []).map((x) => Number(x.monthly?.value)).filter((n) => n > 0).sort((x, y) => x - y)[0];
      if (from && $(`#${p}price${i}`)) $(`#${p}price${i}`).textContent = `vanaf ${eurStr({ currency: "EUR", value: from.toFixed(2) })} per maand`;
    } catch { if ($(`#${p}price${i}`)) $(`#${p}price${i}`).textContent = "nu niet bereikbaar"; }
  });
}

/** Kiezen uit de aanbieders op de openbare lijst, of met een uitnodigingscode. */
function chooseAanbieder(list) {
  root.innerHTML = wizardShell("regelen", `
    <h1>Kies een aanbieder</h1>
    <p class="lead">Een aanbieder regelt je servers, opslag, adres en mail, voor een vast bedrag per maand. De opslag en de back-ups zijn versleuteld met jouw sleutel. De aanbieder beheert de servers en ziet in zijn beheer alleen techniek. Je kunt later overstappen.</p>
    <div class="choices" id="alist">${list.map((a, i) => aanbiederChoice(a, i, "a")).join("")}</div>
    <form class="fields" id="cf" style="margin-top:22px"><label>Heb je een uitnodigingscode?<div class="paste"><input name="code" autocomplete="off" autocapitalize="characters" spellcheck="false" placeholder="bijv. ABCD-1234"><button class="btn">Gebruiken</button></div></label><p class="msg"></p></form>
    <p class="advanced"><button class="link" id="zelfKiezen">Zelf regelen, zonder aanbieder</button></p>`);
  aanbiederBrands(list, "a");
  $("#alist").onclick = async (e) => {
    const i = e.target.closest?.("[data-i]:not([disabled])")?.dataset.i;
    if (i === undefined) return;
    try { await api("/api/dienst/select", { method: "POST", body: { url: list[Number(i)].url } }); zetConfig(await api("/api/config")); stepRegelen(); }
    catch (err) { formMsg($("#cf"), err.message); }
  };
  $("#cf").onsubmit = async (e) => {
    e.preventDefault();
    const code = e.target.code.value.trim();
    for (const a of list.filter((x) => x.bereikbaar !== false)) {
      const r = await api(`/api/aanbieder/invite?url=${encodeURIComponent(a.url)}&code=${encodeURIComponent(code)}`).catch(() => null);
      if (r?.valid) {
        try { await api("/api/dienst/select", { method: "POST", body: { url: a.url, invite: code } }); zetConfig(await api("/api/config")); return stepRegelen(); }
        catch (err) { return formMsg(e.target, err.message); }
      }
    }
    formMsg(e.target, "Deze code kennen we bij geen enkele aanbieder. Gebruik de link uit je uitnodiging, of kies hierboven.");
  };
  $("#zelfKiezen").onclick = () => { aanbiederKeuze = true; stepRegelen(); };
}

function quickForm() {
  return `<p class="muted" style="margin-top:0">Bij Scaleway in Amsterdam en Parijs. Je betaalt hen zelf, meestal 15 tot 25 euro per maand.</p>
    <ol class="guide">
      <li><b>Maak een account bij Scaleway.</b> Heb je er al een, sla dit dan over.
        <div><button type="button" class="btn" data-open="${esc(state.scaleway.signup)}">Account maken</button> ${pwLink("Scaleway")}</div></li>
      <li><b>Maak een API-sleutel</b> voor jezelf, met <i>Object Storage</i> voor je standaardproject.
        <div><button type="button" class="btn" data-open="${esc(state.scaleway.keys)}">Sleutelpagina openen</button></div></li>
      <li><b>Kom terug.</b> ${NATIVE ? "De app vult gekopieerde sleutels vanzelf in." : "Plak de sleutels hieronder."}</li>
    </ol>
    <form class="fields" id="qf">
      <label>Toegangssleutel (access key)<div class="paste"><input name="accessKey" placeholder="SCW…" autocomplete="off" autocapitalize="characters" spellcheck="false" required><button type="button" class="btn" data-paste>Plakken</button></div></label>
      <label>Geheime sleutel (secret key)<div class="paste"><input name="secretKey" type="password" placeholder="xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx" autocomplete="off" spellcheck="false" required><button type="button" class="btn" data-paste>Plakken</button></div></label>
      <details class="adv"><summary>Project kiezen (meestal niet nodig)</summary><label>Project-ID<input name="projectId" autocomplete="off" spellcheck="false" placeholder="leeg = het standaardproject van de sleutel"></label></details>
      <ul class="results" id="qres"></ul>
      <p class="msg"></p>
      <div class="next"><button class="btn primary big">Alles klaarzetten</button></div>
    </form>`;
}

const SCW_ACCESS = /SCW[A-Z0-9]{17}/, SCW_SECRET = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;

/** Gekopieerde sleutels herkennen en in het juiste veld zetten. Geeft true als er iets is ingevuld. */
export function fillKeys(f, text) {
  if (!text || !f?.isConnected) return false;
  let hit = false;
  const a = SCW_ACCESS.exec(text.toUpperCase()), sec = SCW_SECRET.exec(text);
  if (a && f.accessKey.value !== a[0]) { f.accessKey.value = a[0]; hit = true; }
  if (sec && f.secretKey.value.toLowerCase() !== sec[0].toLowerCase()) { f.secretKey.value = sec[0].toLowerCase(); hit = true; }
  if (hit) formMsg(f, f.accessKey.value && f.secretKey.value ? "Beide sleutels zijn ingevuld." : "Ingevuld. Kopieer nu ook de andere sleutel.", true);
  return hit;
}

let quickWatch = null;
function wireQuick() {
  const f = $("#qf");
  root.querySelectorAll("[data-open]").forEach((b) => b.onclick = () => (NATIVE ? NATIVE.openUrl(b.dataset.open) : window.open(b.dataset.open, "_blank", "noopener")));
  f.querySelectorAll("[data-paste]").forEach((b) => b.onclick = async () => {
    const t = await readClipboard();
    if (!fillKeys(f, t)) {
      const input = b.previousElementSibling;
      if (t) input.value = t.trim(); else formMsg(f, "Het klembord is leeg, of de browser geeft het niet. Plak met lang drukken in het veld.");
    }
  });
  f.accessKey.addEventListener("paste", (e) => { if (fillKeys(f, e.clipboardData?.getData("text"))) e.preventDefault(); });
  f.secretKey.addEventListener("paste", (e) => { if (fillKeys(f, e.clipboardData?.getData("text"))) e.preventDefault(); });
  // Terug uit de Scaleway-console: in de app het klembord bekijken (in een browser zou dat elke keer om toestemming vragen).
  if (NATIVE?.clipboard) {
    window.removeEventListener("focus", quickWatch);
    document.removeEventListener("visibilitychange", quickWatch);
    quickWatch = () => { if (document.visibilityState === "visible" && $("#qf")) fillKeys($("#qf"), NATIVE.clipboard()); };
    window.addEventListener("focus", quickWatch);
    document.addEventListener("visibilitychange", quickWatch);
  }
  f.onsubmit = async (e) => {
    e.preventDefault();
    const res = $("#qres");
    res.innerHTML = `<li class="busy">Bezig: sleutel controleren, opslag aanmaken, servers en prijzen ophalen, mail aanmelden…</li>`;
    try {
      const r = await busy($("button.primary", f), () => api("/api/quick/scaleway", { method: "POST", body: { accessKey: f.accessKey.value, secretKey: f.secretKey.value, projectId: f.projectId.value } }));
      res.innerHTML = resultItems(r.steps);
      zetConfig(await api("/api/config"));
      zetSTEPS(stepsFor(config));
      setTimeout(() => stepRegelen(), 1600);
    } catch (err) {
      res.innerHTML = resultItems(err.data?.steps ?? []);
      formMsg(f, err.message);
    }
  };
}

/** Stap 1 opnieuw, nadat de kluis er al is: alleen het adres kan nog anders. */
export function stepJij() {
  root.innerHTML = wizardShell("jij", `
    <h1>Jij en je adres</h1>
    <p class="lead">Je adres is nu <b>${esc(config.domain)}</b> (mail: ${esc(config.mailFrom ?? "")}). Je kunt het hier nog veranderen.</p>
    <form class="fields" id="f">
      <fieldset class="radios">
        <label class="check"><input type="radio" name="domainMode" value="own"> Ik heb een eigen domein</label>
        ${state.dienst ? `<label class="check"><input type="radio" name="domainMode" value="buy"> Nieuw domein kopen</label>` : ""}
        ${DEDYN_DICHT && config.domainMode !== "free" ? "" : `<label class="check"><input type="radio" name="domainMode" value="free"> Gratis adres</label>`}
      </fieldset>
      <label><span id="domTitle">Domeinnaam</span><div class="suffix"><input name="domain" autocomplete="off" autocapitalize="off" required><span id="domSuffix" hidden>.dedyn.io</span></div><small id="domHint"></small></label>
      <label>Je e-mailadres<div class="suffix"><input name="mailbox" autocapitalize="off" required value="${esc((config.mailFrom ?? "").split("@")[0] || "post")}"><span id="at">@…</span></div></label>
      <p class="msg"></p>
      <div class="next"><button class="btn primary">Verder</button></div>
    </form>
    <p class="muted"><small>Je wachtwoord en meldadres pas je later aan in je cloud, bij Instellingen. Wil je je wachtwoordzin of herstelsleutel anders, kies dan Opnieuw beginnen.</small></p>`);
  const f = $("#f");
  const mode = config.domainMode ?? "own";
  (f.querySelector(`[value="${mode}"]`) ?? f.querySelector('[value="own"]')).checked = true;
  f.domain.value = mode === "free" ? config.domain.replace(/\.dedyn\.io$/, "") : config.domain;
  const upd = () => {
    const m = f.domainMode.value; $("#domTitle").textContent = m === "free" ? "Kies een naam" : "Domeinnaam"; $("#domSuffix").hidden = m !== "free"; $("#domHint").textContent = DOMAIN_HINTS[m];
    const v = f.domain.value.trim().toLowerCase(); $("#at").textContent = "@" + (m === "free" && v ? v.replace(/\.dedyn\.io$/, "") + ".dedyn.io" : v || "…");
  };
  f.onchange = upd; f.oninput = upd;
  upd();
  f.onsubmit = async (e) => {
    e.preventDefault();
    try { await busy($("button", f), () => api("/api/setup/domain", { method: "POST", body: { domain: f.domain.value, domainMode: f.domainMode.value, mailbox: f.mailbox.value } })); zetConfig(await api("/api/config")); go("sleutel"); }
    catch (err) { formMsg(f, err.message); }
  };
}
export const zetLastCheckout = (v) => (lastCheckout = v);
