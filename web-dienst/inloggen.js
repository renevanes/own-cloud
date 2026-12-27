/** Inloggen, en de naam en het logo in de balk. */
import { koppelTaal, taalKeuze } from "./account.js";
import { $, busy, esc, formObj, me, root, setMsg, setToken, zetMe } from "./basis.js";
import { deviceKey, deviceLabel, deviceSign, hasBridge, NATIVE } from "./brug.js";
import { pageOf, start } from "./navigatie.js";
import { api } from "./sessie.js";

export function applyBrand(b) {
  if (!b) return;
  $("#brandName").textContent = b.name;
  document.title = `Beheer — ${b.name}`;
  const logo = $("#brandLogo");
  if (b.logoUrl) logo.innerHTML = `<img src="${esc(new URL(b.logoUrl).pathname + new URL(b.logoUrl).search)}" alt="">`;
  if (b.accentColor) { $("meta[name=theme-color]").content = b.accentColor; logo.querySelector("svg")?.style.setProperty("--merk", b.accentColor); }
}

let login = { email: "", pending: null, next: null, methods: [] };

export function shell(loggedIn) {
  $("#nav").hidden = !loggedIn;
  $(".shell").classList.toggle("solo", !loggedIn);
  $("#logoutBtn").hidden = !loggedIn;
  $("#meLink").hidden = !loggedIn;
}

export function renderLogin(step = "email", extra = {}) {
  shell(false);
  const bridge = hasBridge();
  const card = (inner) => { root.innerHTML = `<div class="login">${inner}</div>`; root.focus(); };
  if (step === "email") {
    card(`<h1>Inloggen</h1><p class="lead">Voor medewerkers. Je krijgt een code per mail; daarna vragen we je vingerafdruk of de code uit je authenticator-app.</p>
      <form class="panel fields" id="f"><label>E-mailadres<input name="email" type="email" autocomplete="username" required value="${esc(login.email)}"></label>
      <button class="btn primary big">Stuur me een code</button><p class="msg" id="m"></p></form>
      <div class="panel fields">${taalKeuze()}</div>`);
    koppelTaal();
    $("#f input").focus();
    $("#f").onsubmit = async (e) => {
      e.preventDefault();
      login.email = formObj(e.target).email.trim().toLowerCase();
      await busy($("#f button"), async () => { await api("/v1/admin/auth/start", { body: { email: login.email }, login: true }); renderLogin("code"); });
    };
  } else if (step === "code") {
    card(`<h1>Kijk in je mail</h1><p class="lead">We hebben een code van 6 cijfers gestuurd naar <b>${esc(login.email)}</b>. Alleen medewerkers krijgen een code.</p>
      <form class="panel fields" id="f"><label>Code<input name="code" class="code-input" inputmode="numeric" autocomplete="one-time-code" maxlength="6" pattern="\\d{6}" required></label>
      <button class="btn primary big">Verder</button><p class="msg" id="m"></p>
      <button type="button" class="link" id="back">Ander e-mailadres</button></form>`);
    $("#f input").focus();
    $("#back").onclick = () => renderLogin("email");
    $("#f").onsubmit = async (e) => {
      e.preventDefault();
      await busy($("#f button"), async () => {
        try {
          const r = await api("/v1/admin/auth/verify", { body: { email: login.email, code: formObj(e.target).code }, login: true });
          Object.assign(login, { pending: r.pending, next: r.next, methods: r.methods });
          renderLogin(r.next === "enrol" ? "enrol" : "second");
        } catch (err) { setMsg($("#m"), err.message); }
      });
    };
  } else if (step === "second") {
    const dev = login.methods.includes("device") && bridge;
    const totp = login.methods.includes("totp");
    card(`<h1>Bevestig dat jij het bent</h1><p class="lead">${dev && totp ? "Gebruik je vingerafdruk of de code uit je authenticator-app." : dev ? "Gebruik je vingerafdruk." : totp ? "Vul de code uit je authenticator-app in." : ""}</p>
      ${dev ? `<button class="btn primary big" id="fp">Inloggen met vingerafdruk</button>` : ""}
      ${totp ? `<form class="panel fields" id="f"><label>Code uit je authenticator-app<input name="code" class="code-input" inputmode="numeric" autocomplete="one-time-code" maxlength="6" required></label>
        <button class="btn ${dev ? "" : "primary"} big">Inloggen</button></form>` : ""}
      ${!dev && !totp ? `<div class="note warn">Je hebt alleen je telefoon als tweede stap ingesteld. Open dit beheer in de Eigen Cloud-app op die telefoon, of vraag de eigenaar om je tweede stap te wissen.</div>` : ""}
      <p class="msg" id="m"></p><button type="button" class="link" id="back">Opnieuw beginnen</button>`);
    $("#back").onclick = () => renderLogin("email");
    if (dev) $("#fp").onclick = () => busy($("#fp"), async () => {
      try {
        const { challenge } = await api("/v1/admin/auth/challenge", { body: { pending: login.pending }, login: true });
        const signature = await deviceSign(challenge);
        let publicKey;
        try { publicKey = await deviceKey(); } catch { publicKey = undefined; }
        loggedIn(await api("/v1/admin/auth/device", { body: { pending: login.pending, signature, publicKey }, login: true }));
      } catch (err) { setMsg($("#m"), err.message); }
    });
    if (totp) {
      if (!dev) $("#f input").focus();
      $("#f").onsubmit = async (e) => {
        e.preventDefault();
        await busy($("#f button"), async () => {
          try { loggedIn(await api("/v1/admin/auth/totp", { body: { pending: login.pending, code: formObj(e.target).code }, login: true })); }
          catch (err) { setMsg($("#m"), err.message); if (/verlopen/.test(err.message)) setTimeout(() => renderLogin("email"), 1500); }
        });
      };
    }
  } else if (step === "enrol") {
    card(`<h1>Stel je tweede stap in</h1><p class="lead">Dit doe je één keer. Daarna log je in met je e-mail én deze tweede stap, zodat niemand met alleen je mail bij het beheer kan.</p>
      <div class="fields">
        ${bridge ? `<button class="choice" id="useDevice"><b>Vingerafdruk van deze telefoon</b><span class="muted">De app maakt een sleutel die alleen met jouw vingerafdruk werkt.</span></button>` : ""}
        <button class="choice" id="useTotp"><b>Authenticator-app</b><span class="muted">Bijvoorbeeld Aegis, Google Authenticator of 1Password: die geeft elke 30 seconden een nieuwe code.</span></button>
      </div><p class="msg" id="m"></p><button type="button" class="link" id="back">Opnieuw beginnen</button>`);
    $("#back").onclick = () => renderLogin("email");
    if (bridge) $("#useDevice").onclick = () => busy($("#useDevice"), async () => {
      try {
        const publicKey = await deviceKey();
        const { challenge } = await api("/v1/admin/auth/challenge", { body: { pending: login.pending }, login: true });
        const signature = await deviceSign(challenge);
        loggedIn(await api("/v1/admin/auth/enrol/device", { body: { pending: login.pending, publicKey, signature, label: deviceLabel() }, login: true }));
      } catch (err) { setMsg($("#m"), err.message); }
    });
    $("#useTotp").onclick = () => busy($("#useTotp"), async () => {
      try { renderLogin("totp", await api("/v1/admin/auth/enrol/totp", { body: { pending: login.pending }, login: true })); }
      catch (err) { setMsg($("#m"), err.message); }
    });
  } else if (step === "totp") {
    card(`<h1>Authenticator-app koppelen</h1>
      <ol class="fields" style="padding-left:20px">
        <li>Scan deze code met je authenticator-app${NATIVE ? `, of <a class="link" href="${esc(extra.uri)}">open hem direct</a>` : ""}.
          <div class="qr" style="margin-top:8px"><img alt="QR-code voor je authenticator-app" src="data:image/svg+xml;utf8,${encodeURIComponent(extra.qrSvg)}"></div></li>
        <li>Lukt scannen niet? Typ dan deze sleutel over:<div class="secret" style="margin-top:6px">${esc(extra.secret.replace(/(.{4})/g, "$1 ").trim())}</div></li>
        <li>Vul de code van 6 cijfers in die de app nu laat zien.</li>
      </ol>
      <form class="panel fields" id="f"><label>Code<input name="code" class="code-input" inputmode="numeric" autocomplete="one-time-code" maxlength="6" required></label>
      <button class="btn primary big">Koppelen en inloggen</button><p class="msg" id="m"></p></form>`);
    $("#f").onsubmit = async (e) => {
      e.preventDefault();
      await busy($("#f button"), async () => {
        try { loggedIn(await api("/v1/admin/auth/enrol/totp/confirm", { body: { pending: login.pending, code: formObj(e.target).code }, login: true })); }
        catch (err) { setMsg($("#m"), err.message); }
      });
    };
  }
}

export async function loggedIn(r) {
  setToken(r.token);
  login = { email: "", pending: null, next: null, methods: [] };
  // Geopend op een bepaalde pagina (bijv. /beheer#/klanten vanuit de app)? Dan na het inloggen daarheen.
  if (!pageOf(location.hash)) location.hash = "#/overzicht";
  await start();
}

/** De knoppen op dit scherm; app.js roept dit één keer aan. */
export function startInloggen() {
  $("#logoutBtn").onclick = async () => {
    try { await api("/v1/admin/auth/logout", { body: {} }); } catch { /* */ }
    setToken(null); zetMe(null);
    location.hash = "#/overzicht";
    renderLogin();
  };
}
