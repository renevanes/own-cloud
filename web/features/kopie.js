import { vanDagen } from "/shared/periode.js";
import { periodeKeuze } from "/shared/periodekeuze.js";
import { foldSections } from "./fold.js";

/** Hoe ver terug voor een postvak dat al verbonden is. Een server van voor de eigen periodes noemt alleen `days`. */
export const bronPeriode = (plek, s, { api, folder, nieuw, eigen = s.periode !== undefined }) => periodeKeuze(plek, {
  periode: s.periode ?? vanDagen(s.days), eigen, since: nieuw ? undefined : s.since,
  schat: (keuze) => api(`/api/mail-kopie/${s.id}/schatting`, { method: "POST", body: { ...keuze, folder: folder() } }),
});
export const mapNaam = (path) => (path.toUpperCase() === "INBOX" ? "Inbox" : path);

/** Wat je bij deze aanbieder moet invullen om te verbinden. */
export const inlogVelden = (p, { esc, microsoftReady, host = "" }) => `${p.id === "anders" ? `<label>Mailserver<input name="host" required placeholder="Bijvoorbeeld imap.aanbieder.nl" value="${esc(host)}" spellcheck="false" autocapitalize="off"></label>` : ""}
  ${p.login === "wachtwoord" ? '<label>Wachtwoord<input name="password" type="password" required autocomplete="new-password"></label>' : ""}
  <small>${esc(p.help)}${p.link ? ` <a href="${esc(p.link.url)}" target="_blank" rel="noopener">${esc(p.link.label)}</a>` : ""}</small>
  ${p.id === "microsoft" && !microsoftReady ? `<label>App-ID van Microsoft<input name="appId" required spellcheck="false" autocapitalize="off" placeholder="Bijvoorbeeld 1a2b3c4d-1234-…">
    <small>Eén keer nodig. Microsoft laat alleen aangemelde apps bij mail, en jouw cloud is nog niet aangemeld. <a href="https://entra.microsoft.com" target="_blank" rel="noopener">Aanmelden bij Microsoft</a>: App registrations → New registration, kies 'Any Entra ID Tenant + Personal Microsoft accounts', en zet daarna bij Authentication 'Allow public client flows' aan. Vul hier het Application (client) ID in.</small></label>` : ""}`;

/** Wacht tot je bij Microsoft klaar bent; null als `bezig` intussen nee zegt. */
export async function wachtOpMicrosoft(api, login, bezig) {
  for (;;) {
    await new Promise((r) => setTimeout(r, 3000));
    if (!bezig()) return null;
    try {
      const d = await api(`/api/mail-kopie/microsoft/${login.login}`, { method: "POST", body: {} });
      if (!bezig()) return null;
      if (!d.waiting) return d;
    } catch (e) {
      if (e instanceof TypeError || e.status >= 500) continue; // even geen verbinding
      if (!bezig()) return null;
      throw e;
    }
  }
}
export const microsoftCode = (login, esc) => `<p>Open de site van Microsoft, vul deze code in en log in met het postvak dat je wilt kopiëren.</p>
  <div class="copyline"><input id="msCode" readonly value="${esc(login.code)}" aria-label="Code"><button type="button" class="ghost" data-copy="msCode">Kopiëren</button></div>`;

/** Mail kopiëren uit andere postvakken: Microsoft, iCloud, KPN, Ziggo en elke andere aanbieder met IMAP. */
export function createKopie({ api, me, esc, section, postvakken, houdBij }) {
  const root = section("mailkopie", "Andere mail kopiëren"), fold = {};
  const eigenaar = () => !!me()?.owner;
  const nf = (n) => Number(n).toLocaleString("nl-NL");
  const mails = (n) => `${nf(n)} ${n === 1 ? "mail" : "mails"}`;
  const when = (ms) => { const d = new Date(ms); return (d.toDateString() === new Date().toDateString() ? "" : d.toLocaleDateString("nl-NL", { day: "numeric", month: "short" }) + " ") + d.toLocaleTimeString("nl-NL", { hour: "2-digit", minute: "2-digit" }); };
  let data = null, login = null;
  const source = (id) => data.sources.find((s) => s.id === id);

  const word = (s) => (s.status.loginAgain ? "Opnieuw inloggen" : s.status.error ? "Lukt niet" : !s.on ? (s.status.finished ? "Klaar" : "Uit") : s.status.progress && s.status.progress.done >= s.status.progress.total ? "Bij" : "Bezig");
  function status(s) {
    const t = s.status, p = t.progress;
    const line = !s.on ? (t.finished ? `Klaar. ${mails(t.imported)} opgehaald, daarna gestopt. Je wachtwoord is gewist.` : t.imported ? `Gestopt. ${mails(t.imported)} gekopieerd.` : "Kies hieronder wat je wilt kopiëren en zet het aan.")
      : `${mails(t.imported)} gekopieerd${t.failed ? `, ${nf(t.failed)} niet leesbaar` : ""}. ${!p ? "De eerste ronde begint zo." : p.done < p.total ? `${p.done} van ${p.total} mappen klaar.` : t.lastOk ? `Bijgewerkt om ${when(t.lastOk)}.` : ""}`;
    return `<p>${esc(line)}</p>${t.error ? `<p class="form-msg err" role="alert">${esc(t.error)}</p>` : ""}`;
  }
  const card = (s) => `<h3 data-state="${esc(word(s))}">${esc(s.address)}</h3>
    <form class="form narrow-form" data-source="${s.id}">
      <div data-status role="status">${status(s)}</div>
      <div data-periode></div>
      <label>Welke map<select name="folder"><option value="">Alle mappen</option>${s.folders.map((f) => `<option value="${esc(f)}"${f === s.folder ? " selected" : ""}>${esc(mapNaam(f))}</option>`).join("")}</select></label>
      ${eigenaar() ? `<label class="check"><input type="checkbox" name="apart" ${s.apart || !s.on && !s.status.imported ? "checked" : ""}> In een eigen postvak, naast je andere mail</label>` : ""}
      ${s.provider === "microsoft" ? "" : `<details class="ww"${s.status.error || !s.login ? " open" : ""}><summary>Wachtwoord wijzigen</summary><label>Nieuw wachtwoord<input name="password" type="password" autocomplete="new-password"></label></details>`}
      <p class="error" role="alert"></p>
      <div class="row-actions"><button class="primary">${s.on ? "Opslaan" : "Begin met kopiëren"}</button>
        ${s.on ? '<button type="button" class="ghost" data-do="stop">Stoppen</button>' : ""}
        ${s.provider === "microsoft" ? '<button type="button" class="ghost" data-do="login">Opnieuw inloggen</button>' : ""}
        <button type="button" class="ghost danger" data-do="weg">Postvak weghalen</button></div></form>`;

  const addForm = () => `<h3>Postvak toevoegen</h3>
    <form class="form narrow-form" id="kopieAdd" autocomplete="off">
      <label>E-mailadres<input name="address" type="email" required placeholder="Bijvoorbeeld jij@outlook.com"></label>
      <label>Aanbieder<select name="provider" required><option value="">Kies…</option>${data.gmailApart ? '<option value="gmail">Gmail</option>' : ""}${data.providers.map((p) => `<option value="${p.id}">${esc(p.name)}</option>`).join("")}</select></label>
      <div data-extra></div><p class="error" role="alert"></p><div class="row-actions"><button class="primary">Verbinden</button></div></form>`;

  function extra(form) {
    const id = form.elements.provider.value, p = data.providers.find((x) => x.id === id), box = form.querySelector("[data-extra]"), button = form.querySelector("button.primary");
    button.hidden = id === "gmail" && data.gmailApart; button.textContent = id === "microsoft" ? "Inloggen bij Microsoft" : "Verbinden";
    if (id === "gmail" && data.gmailApart) box.innerHTML = 'Gmail heeft een eigen scherm, ook voor je Google-agenda. <a href="#instellingen/gmail">Gmail koppelen</a>';
    else if (!p && id !== "gmail") box.innerHTML = "";
    else box.innerHTML = inlogVelden(p ?? { id: "gmail", login: "wachtwoord", help: "Gebruik een app-wachtwoord van Google (16 letters), niet je gewone wachtwoord. Daarvoor moet verificatie in twee stappen aan staan.", link: { url: "https://myaccount.google.com/apppasswords", label: "App-wachtwoord maken" } }, { esc, microsoftReady: data.microsoftReady });
  }

  function render(message = "") {
    root.innerHTML = `<h2>Andere mail kopiëren</h2><p class="muted">Alleen een kopie: in je andere postvak verandert er niets. Nieuwe mail komt om de paar minuten mee.</p>
      <p class="form-msg ok" role="status">${esc(message)}</p><div id="kopieLogin"></div>${data.sources.map(card).join("")}${addForm()}`;
    if (!data.sources.length) fold.open = "Postvak toevoegen";
    foldSections(root, fold);
    for (const form of root.querySelectorAll("form[data-source]")) wire(form);
    const add = root.querySelector("#kopieAdd"), f = add.elements;
    f.provider.onchange = () => extra(add);
    f.address.onchange = () => {
      const domain = f.address.value.split("@")[1]?.trim().toLowerCase();
      const p = /^(gmail|googlemail)\.com$/.test(domain) ? "gmail" : data.providers.find((x) => x.domains.includes(domain))?.id;
      if (p && f.provider.value !== p) { f.provider.value = p; extra(add); }
    };
    add.onsubmit = (e) => { e.preventDefault(); run(add, async () => {
      if (f.provider.value === "microsoft") return startLogin({ address: f.address.value, appId: f.appId?.value || undefined });
      added(await api("/api/mail-kopie", { method: "POST", body: { provider: f.provider.value, address: f.address.value, password: f.password.value, host: f.host?.value || undefined } }));
    }); };
    if (login) showLogin();
  }

  /** Eén opdracht tegelijk; een fout komt onder het formulier waar hij bij hoort. */
  async function run(form, work) {
    const error = form.querySelector(".error"), buttons = [...form.querySelectorAll("button")];
    error.textContent = ""; buttons.forEach((b) => (b.disabled = true));
    try { await work(); } catch (e) { error.textContent = e.message; } finally { buttons.forEach((b) => (b.disabled = false)); }
  }
  function added(d) {
    data = d; fold.open = source(d.added)?.address;
    render("Verbonden. Kies nu wat je wilt kopiëren.");
  }

  function wire(form) {
    const id = form.dataset.source, s0 = source(id), f = form.elements, patch = (body) => api(`/api/mail-kopie/${id}`, { method: "PATCH", body });
    const periode = bronPeriode(form.querySelector("[data-periode]"), s0, { api, folder: () => f.folder.value, nieuw: !s0.status.imported }); f.folder.addEventListener("change", periode.opnieuw);
    form.onsubmit = (e) => { e.preventDefault(); run(form, async () => {
      data = await patch({ on: true, ...(s0.once && s0.status.finished ? { once: false } : {}), ...periode.waarde(), folder: f.folder.value, ...(eigenaar() ? { apart: f.apart.checked } : {}), password: f.password?.value || undefined });
      postvakken.load();
      render("Opgeslagen. Het kopiëren gaat vanzelf door, ook als je dit scherm sluit.");
    }); };
    form.onclick = (e) => {
      const what = e.target.closest("[data-do]")?.dataset.do;
      if (what === "stop") run(form, async () => { data = await patch({ on: false }); render("Gestopt. Wat er al gekopieerd is, blijft staan."); });
      if (what === "login") run(form, () => startLogin({ address: source(id).address, source: id }));
      if (what === "weg") {
        const b = e.target.closest("button");
        if (!b.dataset.sure) { b.dataset.sure = "1"; b.textContent = "Zeker weten? De gekopieerde mail blijft staan"; return; }
        run(form, async () => { data = await api(`/api/mail-kopie/${id}`, { method: "DELETE" }); render("Weggehaald. De gekopieerde mail blijft staan."); });
      }
    };
  }

  // ───────── Inloggen bij Microsoft: een code intikken op de site van Microsoft ─────────
  async function startLogin(body) { login = await api("/api/mail-kopie/microsoft", { method: "POST", body }); showLogin(); pollLogin(login); }
  function showLogin() {
    const box = root.querySelector("#kopieLogin");
    box.innerHTML = login ? `<div class="gmail-status"><div class="phase">Log in bij Microsoft</div>
      ${microsoftCode(login, esc)}
      <div class="row-actions"><a href="${esc(login.url)}" style="color:var(--accent)" target="_blank" rel="noopener">Microsoft openen</a><button type="button" class="ghost" id="msStop">Annuleren</button></div></div>` : "";
    if (login) { box.querySelector("#msStop").onclick = () => { login = null; showLogin(); }; box.scrollIntoView({ block: "nearest" }); }
  }
  async function pollLogin(mine) {
    try { const d = await wachtOpMicrosoft(api, mine, () => login === mine); if (d) { login = null; added(d); } }
    catch (e) {
      login = null; showLogin();
      const p = root.querySelector("[role=status]"); p.className = "form-msg err"; p.textContent = e.message;
    }
  }

  /** Alleen de stand verversen, zodat je niet kwijtraakt wat je aan het invullen bent. */
  async function tick() {
    if (!data?.sources.some((s) => s.on)) return false;
    const d = await api("/api/mail-kopie");
    for (const s of d.sources) {
      const form = root.querySelector(`form[data-source="${s.id}"]`); if (!form) continue;
      form.querySelector("[data-status]").innerHTML = status(s);
      const state = form.closest("details.fold")?.querySelector(":scope > summary .fold-state"); if (state) state.textContent = word(s);
    }
    data = { ...data, sources: d.sources };
    return d.sources.some((s) => word(s) === "Bezig");
  }
  houdBij("mailkopie", tick);

  return { show: async (name) => {
    if (name !== "mailkopie") return;
    try { data = await api("/api/mail-kopie"); render(); } catch (e) { root.textContent = e.message; }
  } };
}

/** Hoe dit onderdeel in de app komt: zie index.js. */
export const onderdeel = { maak: (c, delen) => createKopie({ ...c, postvakken: delen.postvakken }), instellingen: (d, naam) => d.show(naam) };
