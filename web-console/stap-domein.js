/** De stappen die ook later kunnen: je domein koppelen en mail versturen. */
import { icoon } from "/shared/iconen.js";
import { merkKnop } from "/shared/soevereiniteit.js";
import { $, api, busy, checkButton, checkItems, esc, fieldInputs, FLAGS, formMsg, root } from "./basis.js";
import { afterLaterStep, config, state, zetConfig } from "./stand.js";
import { wizardShell } from "./stappen.js";

/** Draait je cloud al en regel je je domein zelf, dan begint hij niet ongevraagd aan de regels voor je mail. */
const alleenAdres = () => (config.dns.length ? config.dns.some((x) => x.alleenAdressen) : !!state.done);

/** Wat er op het scherm is gekozen, ook als er intussen een account bij deSEC wordt gemaakt. */
const alleenAan = () => $("#f")?.alleen?.checked ?? alleenAdres();

export async function stepDns() {
  const d = config.domain;
  if (config.dnsMode === "dienst") {
    root.innerHTML = wizardShell("domein", `
      <h1>Domein koppelen</h1>
      <p class="lead">De Eigen Cloud Dienst beheert de DNS van ${esc(d)}. Je cloud zet er straks zelf de juiste records in.</p>
      <div id="nsBox"></div>
      <div class="next"><button class="btn primary" id="nx">Verder</button></div>`);
    api("/api/dns/check").then((r) => nsPanel(r, d, "de dienst")).catch(() => {});
    $("#nx").onclick = afterLaterStep;
    return;
  }
  const free = config.domainMode === "free";
  // Alle aanbieders met DNS komen uit de registry (state.offers.dns); "zelf regelen" is altijd mogelijk.
  const offers = state.offers.dns ?? [];
  const cur = config.dnsMode && config.dnsMode !== "dienst" ? config.dnsMode : offers[0]?.id ?? "manual";
  const whoOf = (id) => offers.find((o) => o.id === id)?.name.replace(/ \(.*\)$/, "") ?? id;
  const dnsLinked = offers.some((o) => o.id === config.dnsMode);
  root.innerHTML = wizardShell("domein", `
    <h1>Domein koppelen</h1>
    <p class="lead">${free ? `${esc(d)} komt van deSEC: gratis, open source en zonder reclame. De console maakt het account voor je aan; jij hoeft alleen een plaatje over te typen en een link in je mail aan te klikken.`
      : `Je cloud zet zelf de juiste DNS-records voor ${esc(d)}: waar de site en je mail te vinden zijn, en de beveiliging van je mail. Daarvoor heeft hij toegang nodig tot je DNS.`}</p>
    ${free ? "" : `<form class="fields" id="f">
      <fieldset class="radios">
        ${offers.map((o, i) => `<label class="check"><input type="radio" name="mode" value="${esc(o.id)}" ${cur === o.id ? "checked" : ""}> ${FLAGS[o.home] ?? ""} ${esc(o.name)}${i === 0 && o.id === "desec" ? " — aanbevolen" : ""}${o.sharesKeyWith && config.providers[o.sharesKeyWith] ? ` <span class="muted">(sleutel al gekoppeld)</span>` : ""} ${merkKnop(o.id)}</label>`).join("")}
        <label class="check"><input type="radio" name="mode" value="manual" ${cur === "manual" ? "checked" : ""}> Ik regel DNS zelf</label>
      </fieldset>
      <p class="desecNew" style="margin:0"><button type="button" class="btn" id="newDesec">Nog geen deSEC-account? Laat de console er een maken</button></p>
      <div class="dnsFields"></div>
      <label class="check alleenAdres"><input type="checkbox" name="alleen" ${alleenAdres() ? "checked" : ""}> <span>Alleen het adres bijhouden<small>Je cloud blijft dan van je regels voor mail af. Verhuist hij, dan verhuist je adres vanzelf mee.</small></span></label>
      <p class="muted hint" style="margin:0"></p>
      <ul class="results" id="dres"></ul>
      <p class="msg"></p>
      <div><button class="btn">Koppelen</button>${dnsLinked ? ` ${checkButton("dns", config.dnsMode, whoOf(config.dnsMode), "#dnsCheck")}` : ""}</div>
    </form>
    <div id="dnsCheck"></div>`}
    <div id="signup"></div>
    <div id="nsBox"></div>
    <div class="next"><button class="btn primary" id="nx" ${config.dnsMode ? "" : "disabled"}>Verder</button>${config.dnsMode ? "" : `<button type="button" class="link quiet" id="dLater">Later doen</button>`}</div>
    ${config.dnsMode || state.done ? "" : `<p class="muted" style="margin:0"><small>Je cloud kan ook zonder starten. Je mail en je adres werken pas als het domein gekoppeld is; dat regel je later bij Instellingen.</small></p>`}`);
  $("#dLater")?.addEventListener("click", afterLaterStep);
  const done = (r) => { $("#nx").disabled = false; nsPanel(r, d, "deSEC"); };
  if (free) {
    if (config.dnsMode === "desec") api("/api/dns/check").then((r) => nsPanel({ ...r, delegated: true }, d, "deSEC")).catch(() => {});
    else desecSignup($("#signup"), done);
  } else {
    const f = $("#f");
    const upd = () => {
      const m = f.mode.value;
      const o = offers.find((x) => x.id === m);
      const prev = config.dns.find((x) => x.type === m);
      // Al gekoppeld (voor DNS, of dezelfde sleutel bij Servers): velden mogen leeg blijven.
      const known = !!prev || !!(o?.sharesKeyWith && config.providers[o.sharesKeyWith]);
      $(".dnsFields", f).innerHTML = o ? fieldInputs(o.fields, { optional: known, placeholder: (k) => prev?.[k] ?? prev?.fields?.[k] ?? config.providers[o.id]?.[k] ?? "" }) : "";
      $(".desecNew", f).hidden = m !== "desec" || !!config.dnsMode;
      $(".hint", f).innerHTML = o ? `${esc(o.keyHelp)}${known && !prev ? " Je sleutel van Servers wordt gebruikt; je hoeft niets in te vullen." : ""}${o.signupUrl ? ` <a href="${esc(o.signupUrl)}" target="_blank" rel="noopener">Naar ${esc(whoOf(o.id))}</a>` : ""}` : "";
      $(".alleenAdres", f).hidden = !o;
      $("form#f > div > button", f).textContent = m === "manual" ? "Opslaan" : "Koppelen";
    };
    f.onchange = (e) => { if (e.target.name === "mode") upd(); };
    upd();
    $("#newDesec").onclick = () => { $(".desecNew", f).hidden = true; desecSignup($("#signup"), done); };
    if (config.dnsMode && config.dnsMode !== "manual") api("/api/dns/check").then((r) => nsPanel(r, d, whoOf(config.dnsMode))).catch(() => {});
    f.onsubmit = async (e) => {
      e.preventDefault();
      const m = f.mode.value;
      const o = offers.find((x) => x.id === m);
      const fields = Object.fromEntries((o?.fields ?? []).map((fl) => [fl.key, f[fl.key]?.value ?? ""]));
      $("#dres").innerHTML = "";
      try {
        const r = await busy($("form#f > div > button", f), () => api("/api/dns", { method: "POST", body: { mode: m, token: fields.token, fields, alleen: !!o && alleenAan() } }));
        zetConfig(await api("/api/config"));
        formMsg(f, m === "manual" ? "Opgeslagen." : "Gekoppeld.", true);
        $("#nx").disabled = false;
        if (m === "manual") $("#nsBox").innerHTML = `<div class="note">Na het starten laat je cloud onder <b>Instellingen → Gezondheid</b> precies zien welke records je moet zetten.</div>`;
        else nsPanel(r, d, whoOf(m));
        $("#nsBox").scrollIntoView?.({ block: "nearest" });
      } catch (err) {
        formMsg(f, err.message);
        if (err.data?.checks) $("#dres").innerHTML = checkItems(err.data.checks);
      }
    };
  }
  $("#nx").onclick = afterLaterStep;
}

/** "mijn.jansen.nl" hangt onder "jansen.nl": daar komen regels bij en blijft de rest zoals het is. "jansen.co.uk" is zelf een domein. */
const onderdeelVan = (d) => { const p = d.split("."); return p.length > 2 && !(p.length === 3 && p[2].length === 2 && /^(co|com|net|org|gov|ac|or|ne)$/.test(p[1])) ? p.slice(1).join(".") : null; };

/** Waar je domein naar moet wijzen, en of dat al zo is. */
function nsPanel(r, d, who) {
  if (!r?.ns) return;
  $("#nsBox").innerHTML = `<div class="panel"><b>${r.delegated ? `${esc(d)} wijst naar ${esc(who)}` : "Nog één ding bij je registrar"}</b>
    ${r.delegated ? "" : `<p style="margin:0">${onderdeelVan(d) ? `${esc(d)} is een deel van ${esc(onderdeelVan(d))}. Open de DNS van ${esc(onderdeelVan(d))}, haal de regels voor <b>${esc(d.split(".")[0])}</b> weg en zet er voor die naam deze regels van het soort NS bij:` : `Log in bij de partij waar je ${esc(d)} hebt geregistreerd en vervang de nameservers door:`}</p><div class="ns">${r.ns.map((n) => `<code>${esc(n)}</code>`).join("")}</div>
    ${r.alleen ? `<p style="margin:0"><b>Eerst overzetten:</b> staan er bij ${esc(d)} nog andere regels, zoals voor mail? Zet die dan eerst over naar ${esc(who)}, anders werken ze niet meer.</p>` : ""}
    <p class="muted" style="margin:0"><small>Dat kan tot een dag duren. Je kunt intussen gewoon verder; je cloud controleert het zelf.</small></p><div><button class="btn" id="chk">Nu controleren</button></div>`}</div>`;
  $("#chk")?.addEventListener("click", async (e) => { const c = await busy(e.target, () => api("/api/dns/check")); nsPanel(c, d, who); });
}

/** Een deSEC-account aanmaken: plaatje overtypen, link in de mail aanklikken, klaar. */
async function desecSignup(box, done) {
  const free = config.domainMode === "free";
  if (config.desec && !config.dnsMode) return desecWait(box, done);
  box.innerHTML = `<form class="panel" id="cf"><b>Gratis account bij deSEC</b>
    <label>E-mailadres voor je deSEC-account<input type="email" name="email" required value="${esc(config.desec?.email ?? config.alertEmail ?? "")}"><small>deSEC stuurt hier een bevestigingslink naartoe. Gebruik een adres buiten ${esc(config.domain)}.</small></label>
    <div class="captcha"><img id="cimg" alt="Plaatje met tekens"><button type="button" class="link" id="cnew">Ander plaatje</button></div>
    <label>Tekens uit het plaatje<input name="solution" autocomplete="off" autocapitalize="characters" required></label>
    <p class="msg"></p><div><button class="btn primary">Account aanmaken</button></div></form>`;
  const f = $("#cf", box);
  let capId = null;
  const load = async () => {
    try { const c = await api("/api/desec/captcha", { method: "POST" }); capId = c.id; $("#cimg").src = `data:image/png;base64,${c.challenge}`; f.solution.value = ""; }
    catch (err) { formMsg(f, err.message); }
  };
  $("#cnew").onclick = load;
  await load();
  f.onsubmit = async (e) => {
    e.preventDefault();
    try {
      await busy(f.querySelector("button.primary"), () => api("/api/desec/register", { method: "POST", body: { captchaId: capId, solution: f.solution.value, email: f.email.value } }));
      zetConfig(await api("/api/config"));
      desecWait(box, done);
    } catch (err) { formMsg(f, err.message); load(); }
  };
  void free;
}

function desecWait(box, done) {
  const free = config.domainMode === "free";
  box.innerHTML = `<div class="panel"><b>Kijk in je mail</b>
    <p style="margin:0">deSEC heeft een bevestigingslink gestuurd naar <b>${esc(config.desec?.email ?? "")}</b>. Klik erop en kom daarna hier terug.</p>
    <p class="msg" id="wmsg"></p>
    <div><button class="btn primary" id="clicked">Ik heb op de link geklikt</button> <button class="link" id="redo">Opnieuw beginnen</button></div>
    ${free ? `<form class="fields" id="rename" hidden><p style="margin:0">Zegt deSEC dat ${esc(config.domain)} al bezet is? Kies dan een andere naam en maak het account opnieuw aan.</p>
      <label>Nieuwe naam<div class="suffix"><input name="name" required autocapitalize="off"><span>.dedyn.io</span></div></label><div><button class="btn">Andere naam gebruiken</button></div></form>` : ""}</div>`;
  const msg = $("#wmsg", box);
  $("#clicked").onclick = async (e) => {
    try {
      const r = await busy(e.target, () => api("/api/desec/finish", { method: "POST", body: { alleen: !free && alleenAan() } }));
      if (r.pending) { msg.textContent = "Nog niet bevestigd. Duurt het lang? Kijk ook in je spammap."; msg.className = "msg err"; const rn = $("#rename", box); if (rn) rn.hidden = false; return; }
      zetConfig(await api("/api/config"));
      box.innerHTML = `<p class="msg ok">${icoon("vink", "klein")} Account aangemaakt en gekoppeld.</p>`;
      done(r);
    } catch (err) { msg.textContent = err.message; msg.className = "msg err"; }
  };
  $("#redo").onclick = () => { config.desec = null; desecSignup(box, done); };
  const rn = $("#rename", box);
  if (rn) rn.onsubmit = async (e) => {
    e.preventDefault();
    try {
      await api("/api/setup/domain", { method: "POST", body: { domain: rn.name.value, domainMode: "free" } });
      zetConfig(await api("/api/config"));
      config.desec = null;
      stepDns();
    } catch (err) { msg.textContent = err.message; msg.className = "msg err"; }
  };
}

const RELAYS = {
  scaleway: { host: "smtp.tem.scaleway.com", port: 465, secure: true, label: "Scaleway TEM (Frankrijk)" },
  brevo: { host: "smtp-relay.brevo.com", port: 587, secure: false, spf: "include:spf.brevo.com", label: "Brevo (Frankrijk)" },
  custom: { label: "Eigen relay" },
};

export function stepMail() {
  const r = config.mailRelay;
  const cur = !r ? "scaleway" : r.host === RELAYS.scaleway.host ? "scaleway" : r.host === RELAYS.brevo.host ? "brevo" : "custom";
  root.innerHTML = wizardShell("mail", `
    <h1>Mail versturen</h1>
    <p class="lead">Ontvangen doen je servers zelf. Verstuur je via een Europese relay, dan komt je mail beter aan.</p>
    <form class="fields" id="f">
      <label>Relay<select name="preset">${Object.entries(RELAYS).map(([k, v]) => `<option value="${k}" ${k === cur ? "selected" : ""}>${esc(v.label)}</option>`).join("")}</select></label>
      <details class="kort" id="relayServer"><summary>Server, poort en SPF-regel</summary><div class="fields" style="margin-top:10px">
      <div class="row"><label>Server<input name="host" required></label><label style="flex:0 0 110px">Poort<input name="port" type="number" required></label></div>
      <label class="check"><input type="checkbox" name="secure"> Versleuteld vanaf het begin (poort 465)</label>
      <label>Extra SPF-regel<input name="spf" placeholder="Bijvoorbeeld include:spf.brevo.com"><small>Je relay vermeldt welke regel er in je DNS bij moet; je cloud zet hem er zelf in.</small></label></div></details>
      <div class="row"><label>Gebruikersnaam<input name="user" autocomplete="off"></label><label>Wachtwoord<input name="password" type="password" autocomplete="off" ${r ? 'placeholder="ongewijzigd"' : ""}></label></div>
      ${config.alertEmail ? `<label class="check"><input type="checkbox" name="test" checked> Stuur een testbericht naar ${esc(config.alertEmail)}</label>` : ""}
      <p class="msg"></p>
      <div><button class="btn">Testen en opslaan</button></div>
    </form>
    <div class="next"><button class="btn primary" id="nx" ${config.mailRelay ? "" : "disabled"}>Verder</button><button class="link" id="skip">Overslaan, rechtstreeks versturen</button></div>`);
  const f = $("#f");
  const fill = (k, force) => { const p = RELAYS[k]; if (p.host && (force || !r)) { f.host.value = p.host; f.port.value = p.port; f.secure.checked = p.secure; f.spf.value = p.spf ?? ""; } $("#relayServer").open = k === "custom"; };
  if (r) { f.host.value = r.host; f.port.value = r.port; f.user.value = r.user; f.secure.checked = r.secure; f.spf.value = config.spfExtra; }
  fill(cur, false);
  f.preset.onchange = () => fill(f.preset.value, true);
  f.onsubmit = async (e) => {
    e.preventDefault();
    try {
      const res = await busy($("button", f), () => api("/api/mail", { method: "POST", body: { relay: { host: f.host.value, port: Number(f.port.value), user: f.user.value, password: f.password.value, secure: f.secure.checked }, spfExtra: f.spf.value, sendTest: !!f.test?.checked } }));
      formMsg(f, res.tested ? `Werkt. Kijk of het testbericht aankomt bij ${config.alertEmail}.` : "Werkt.", true);
      zetConfig(await api("/api/config"));
      $("#nx").disabled = false;
    } catch (err) { formMsg(f, err.message); }
  };
  $("#skip").onclick = async () => { await api("/api/mail", { method: "POST", body: { relay: null } }); afterLaterStep(); };
  $("#nx").onclick = afterLaterStep;
}
