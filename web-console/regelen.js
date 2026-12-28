/** Kiezen waar je cloud draait als je alles zelf regelt: met één sleutel, of per onderdeel. Bij een aanbieder: klant.js. */
import { $, api, busy, esc, formMsg, NATIVE, readClipboard, resultItems, root } from "./basis.js";
import { DEDYN_DICHT, DOMAIN_HINTS } from "./beginnen.js";
import { bijAanbieder } from "./klant.js";
import { config, nextOf, state, stepsFor, zetConfig, zetSTEPS } from "./stand.js";
import { go, wizardShell } from "./stappen.js";
import { pwLink } from "./wachtwoorden.js";

export async function stepRegelen() {
  const { aanbieders } = await api("/api/aanbieders").catch(() => ({ aanbieders: [] })), kan = aanbieders.filter((a) => a.bereikbaar !== false);
  const q = config.quick === "scaleway";
  root.innerHTML = wizardShell("regelen", `
    <h1>Waar draait je cloud?</h1>
    <p class="lead">Altijd in Europa, versleuteld met jouw sleutel. Overstappen kan later altijd.</p>
    <section class="quick" id="quick"><h2>${q ? "Alles staat klaar bij Scaleway" : "Eén sleutel, de app regelt de rest"}</h2>
      ${q ? `<p class="muted">Opslag in Amsterdam en Parijs, servers in Amsterdam${config.mailRelay ? " en mail via Scaleway" : ""}. Je betaalt Scaleway rechtstreeks.</p>
        <div class="next"><button class="btn primary" id="qnext">Verder</button><button class="link" id="qagain">Andere sleutel gebruiken</button></div>`
      : quickForm()}
    </section>
    <p class="advanced"><button class="link" id="zelf">Zelf per onderdeel kiezen</button></p>
    ${kan.length || config.dienst?.url ? `<p><button class="link" id="laten">Toch liever laten regelen door een aanbieder</button></p>` : ""}`);
  $("#zelf").onclick = async () => { if (q) await api("/api/quick/off", { method: "POST" }); zetConfig(await api("/api/config")); go("opslag"); };
  $("#laten")?.addEventListener("click", () => bijAanbieder(kan));
  if (q) {
    $("#qnext").onclick = () => go(nextOf("regelen"));
    $("#qagain").onclick = () => { $("#quick").innerHTML = `<h2>Een andere sleutel van Scaleway</h2>${quickForm()}`; wireQuick(); };
  } else wireQuick();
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
      <fieldset class="radios"${DEDYN_DICHT && config.domainMode !== "free" ? " hidden" : ""}>
        <label class="check"><input type="radio" name="domainMode" value="own"> Ik heb een eigen domein</label>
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
