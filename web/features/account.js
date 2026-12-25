import { passkeySupported, addPasskey } from "./passkey.js";
import { telefoonDeel } from "./telefoon.js";
import { foldSections } from "./fold.js";
const isApple = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
export function createAccountTools({ api, esc, me, section, reloadShared }, delen) {
  const security = section("beveiliging", "Beveiliging");
  const sharing = section("delen", "Delen");
  const data = section("gegevens", "Je gegevens");
  const error = (root, err) => { root.querySelector("[role=status]").textContent = err.message; };
  const field = (name, label, type = "text", attrs = "") => `<label>${label}<input name="${name}" type="${type}" ${attrs}></label>`;
  const password = field("password", "Wachtwoord", "password", 'autocomplete="current-password" required maxlength="1024"');
  const code = field("code", "Tweede inlogcode of herstelcode (als ingesteld)", "text", 'autocomplete="one-time-code" maxlength="100"');
  const securityFold = {}, sharingFold = { open: "Wat er gedeeld is" };
  async function renderSecurity(extra = "") {
    try {
      const [s, pk, bedrijf] = await Promise.all([api("/api/security"), api("/api/security/passkeys").catch(() => null), delen.inloggen.beveiliging()]);
      const passkeys = pk ? `<h3>Passkeys</h3><p>Log in met de vingerafdruk, het gezicht of de pincode van je telefoon of computer, zonder wachtwoord en zonder code uit een app.${passkeySupported() ? "" : " Deze browser of app ondersteunt geen passkeys; voeg er een toe vanuit een gewone browser."}</p>
        <ul class="feature-list">${pk.passkeys.map((p) => `<li><span class="grow">${esc(p.label)}<small>Toegevoegd ${new Date(p.created).toLocaleDateString("nl-NL")}${p.lastUsed ? ` · laatst gebruikt ${new Date(p.lastUsed).toLocaleString("nl-NL")}` : ""}</small></span><button class="ghost danger" data-passkey="${esc(p.id)}">Verwijderen</button></li>`).join("")}</ul>
        ${pk.blocked ? `<p class="muted">${esc(pk.blocked)}</p>` : passkeySupported() ? `<form id="passkeyForm" class="form narrow-form">${field("label", "Naam (bijv. Mijn telefoon)", "text", 'maxlength="80"')}${password}${s.mfa ? code : ""}<button class="primary">Passkey toevoegen</button></form>` : ""}` : "";
      security.innerHTML = `<h2>Beveiliging</h2>${extra}<p class="error" role="status"></p><h3>Inloggen met je telefoon</h3><div id="telefoonDeel"></div>${passkeys}${bedrijf}<h3>Tweede inlogstap</h3><p>${s.mfa ? `Ingeschakeld · ${s.recoveryCodes} herstelcodes over.${s.mfaNodig ? " In deze cloud is dit verplicht." : ""}` : "Voeg een authenticator-app toe, met herstelcodes voor als je je telefoon kwijt bent."}</p><form id="mfaForm" class="form narrow-form">${s.mfa && s.mfaNodig ? "" : `${password}${s.mfa ? code : ""}<button class="primary" name="action" value="${s.mfa ? "disable" : "enrol"}">${s.mfa ? "Tweede stap uitschakelen" : "Authenticator instellen"}</button>`}</form><div id="mfaPending"></div>
        <h3>Apparaten en sessies</h3><p>Wachtwoordwijzigingen trekken oude sessies en sync-wachtwoorden in. Bij oudere sessies verschijnt een apparaat na opnieuw inloggen.</p><ul class="feature-list">${s.sessions.map((r) => `<li><span class="grow">${esc(r.label)} ${r.current ? "(dit apparaat)" : ""}<small>Laatst gebruikt ${new Date(r.lastUsed).toLocaleString("nl-NL")}</small></span>${r.current ? "" : `<button class="ghost danger" data-session="${esc(r.id)}">Uitloggen</button>`}</li>`).join("")}</ul><button id="revokeDevices" class="ghost">Andere apparaten en sync-wachtwoorden uitloggen</button>
        <h3 id="iphone">iPhone of iPad</h3><p>Zet je mail, agenda en contacten in één keer in de apps van je iPhone of iPad, en Eigen Cloud op je beginscherm. Het profiel krijgt een eigen app-wachtwoord dat je hieronder weer kunt intrekken.</p>${isApple ? "" : `<p class="muted">Open deze pagina in Safari op je iPhone of iPad. Je kunt het profiel ook hier downloaden en met AirDrop naar je iPhone sturen.</p>`}
        <form id="appleForm" class="form narrow-form">${password}${s.mfa ? code : ""}${s.mailClients?.available ? '<label class="check"><input type="checkbox" name="mail" checked> Mail</label>' : ""}<label class="check"><input type="checkbox" name="webclip" checked> Eigen Cloud op het beginscherm</label><button class="primary">iPhone-profiel downloaden</button></form>
        <details class="note"><summary>Zo installeer je het profiel</summary><ol><li>Tik op <b>Sta toe</b> als Safari vraagt of je het profiel wilt downloaden.</li><li>Open <b>Instellingen</b>. Bovenaan staat <b>Profiel gedownload</b>; tik erop.</li><li>Tik op <b>Installeer</b> en vul de toegangscode van je iPhone in. Apple meldt dat het profiel niet ondertekend is; dat klopt, het komt van je eigen cloud.</li></ol>${s.mailClients?.available ? "" : "<p>Mail komt erbij zodra je domein gekoppeld is; maak dan een nieuw profiel.</p>"}</details>
        <h3>Andere apps: agenda, contacten en mail</h3><p>Gebruik je mailadres als gebruikersnaam en maak hieronder een apart wachtwoord.</p><details class="note"><summary>Adressen om in te vullen</summary><p>CalDAV: <code>${esc(location.origin)}/dav/calendars/${me().id}/</code><br>CardDAV: <code>${esc(location.origin)}/dav/addressbooks/${me().id}/</code></p>
        ${s.mailClients ? `<p>Mailprogramma's zoals Thunderbird, Apple Mail, Outlook of FairEmail: inkomende mail (IMAP) <code>${esc(s.mailClients.host)}</code> poort ${s.mailClients.imapPort}, uitgaande mail (SMTP) <code>${esc(s.mailClients.host)}</code> poort ${s.mailClients.smtpPort}, allebei met SSL/TLS en een normaal wachtwoord.${s.mailClients.available ? "" : " Dit werkt zodra je domein gekoppeld is en de server een certificaat heeft."}</p>` : ""}</details>
        <ul class="feature-list">${s.credentials.map((c) => `<li><span class="grow">${esc(c.label)}<small>${esc(JSON.parse(c.scopes).map((x) => ({ caldav: "agenda", carddav: "contacten", mail: "mail", bestanden: "bestanden", thuiskopie: "kopie thuis" })[x] ?? x).join(", "))} · verloopt ${new Date(c.expires).toLocaleDateString("nl-NL")}</small></span><button class="ghost danger" data-credential="${esc(c.id)}">Intrekken</button></li>`).join("")}</ul>
        <form id="credentialForm" class="form narrow-form">${field("label", "Naam van het apparaat", "text", 'required maxlength="80"')}${password}${s.mfa ? code : ""}<label class="check"><input type="checkbox" name="caldav" checked> Agenda's (CalDAV)</label><label class="check"><input type="checkbox" name="carddav" checked> Contacten (CardDAV)</label>${s.mailClients ? '<label class="check"><input type="checkbox" name="mail"> Mail (mailprogramma)</label>' : ""}<button class="primary">App-wachtwoord maken</button></form><div id="credentialSecret"></div>`;
      foldSections(security, securityFold); delen.inloggen.bind(security, password + (s.mfa ? code : ""), renderSecurity);
      telefoonDeel(security.querySelector("#telefoonDeel"), { api, esc, wachtwoordvelden: password + (s.mfa ? code : "") });
      security.querySelector("#mfaForm").onsubmit = async (e) => {
        e.preventDefault(); const body = Object.fromEntries(new FormData(e.target));
        try {
          if (s.mfa) { await api("/api/security/mfa/disable", { method: "POST", body }); await renderSecurity(); return; }
          const enrol = await api("/api/security/mfa/enrol", { method: "POST", body }); e.target.reset();
          const pending = security.querySelector("#mfaPending");
          pending.innerHTML = `<div class="note"><p>Scan met je authenticator-app, of voer de sleutel in. De sleutel blijft tien minuten geldig voor instellen.</p><img src="${esc(enrol.qr)}" alt="QR-code voor je authenticator" width="180"><p><code>${esc(enrol.secret)}</code></p><form id="mfaConfirm" class="form narrow-form"><label>Code uit de app<input name="code" autocomplete="one-time-code" pattern="[0-9]{6}" required></label><button class="primary">Tweede stap inschakelen</button></form></div>`;
          pending.querySelector("form").onsubmit = async (event) => {
            event.preventDefault(); try { const r = await api("/api/security/mfa/confirm", { method: "POST", body: { code: event.target.elements.code.value } });
              await renderSecurity(`<div class="note" id="recoveryCodes"><b>Bewaar deze herstelcodes op een veilige plek buiten dit apparaat.</b><p>Elke code werkt één keer. Ze worden nu één keer getoond.</p><pre>${esc(r.recoveryCodes.join("\n"))}</pre><button class="ghost" id="downloadRecovery">Herstelcodes downloaden</button></div>`);
              security.querySelector("#downloadRecovery").onclick = () => { const url = URL.createObjectURL(new Blob([r.recoveryCodes.join("\n") + "\n"], { type: "text/plain" })); const a = document.createElement("a"); a.href = url; a.download = "eigen-cloud-herstelcodes.txt"; a.click(); setTimeout(() => URL.revokeObjectURL(url), 1000); };
            } catch (err) { error(security, err); }
          };
        } catch (err) { error(security, err); }
      };
      security.querySelector("#revokeDevices").onclick = async () => {
        if (!confirm("Andere apparaten moeten opnieuw inloggen. CalDAV- en CardDAV-clients krijgen een nieuw sync-wachtwoord. Doorgaan?")) return;
        try { await api("/api/security/sessions/revoke-others", { method: "POST", body: {} }); await renderSecurity(); } catch (err) { error(security, err); }
      };
      security.querySelector("#appleForm").onsubmit = async (e) => {
        e.preventDefault(); const f = e.target.elements;
        try { const r = await api("/api/security/apple-profile", { method: "POST", body: { password: f.password.value, code: f.code?.value, label: isApple ? (/iPad/.test(navigator.userAgent) ? "iPad" : "iPhone") : "iPhone of iPad", mail: !!f.mail?.checked, webclip: f.webclip.checked } });
          e.target.reset(); location.href = r.url; setTimeout(() => renderSecurity(), 1500);
        } catch (err) { error(security, err); }
      };
      security.querySelector("#credentialForm").onsubmit = async (e) => {
        e.preventDefault(); const f = e.target.elements;
        try { const r = await api("/api/security/credentials", { method: "POST", body: { label: f.label.value, password: f.password.value, code: f.code?.value, scopes: [f.caldav.checked && "caldav", f.carddav.checked && "carddav", f.mail?.checked && "mail"].filter(Boolean) } });
          await renderSecurity(); security.querySelector("#credentialSecret").innerHTML = `<div class="note"><b>Dit wachtwoord wordt één keer getoond.</b><p>Gebruikersnaam: ${esc(r.username)}</p><p><code>${esc(r.password)}</code></p></div>`;
        } catch (err) { error(security, err); }
      };
      const pkForm = security.querySelector("#passkeyForm");
      if (pkForm) pkForm.onsubmit = async (e) => {
        e.preventDefault(); const f = e.target.elements;
        try { await addPasskey(api, { password: f.password.value, code: f.code?.value, label: f.label.value.trim() }); await renderSecurity(); } catch (err) { error(security, err); }
      };
      security.onclick = async (e) => {
        const pkb = e.target.closest("[data-passkey]");
        if (pkb) { try { await api(`/api/security/passkeys/${encodeURIComponent(pkb.dataset.passkey)}`, { method: "DELETE" }); await renderSecurity(); } catch (err) { error(security, err); } return; }
        const b = e.target.closest("[data-session],[data-credential]"); if (!b) return;
        try { await api(`/api/security/${b.dataset.session ? "sessions/" + b.dataset.session : "credentials/" + b.dataset.credential}`, { method: "DELETE" }); await renderSecurity(); } catch (err) { error(security, err); }
      };
    } catch (err) { security.textContent = err.message; }
  }
  async function renderSharing() {
    try {
      const [shares, links] = await Promise.all([api("/api/sharing"), delen.deellinks.haal()]), soort = { calendar: "Agenda", album: "Album", file: "Bestand of map", tasklist: "Takenlijst", note: "Notitie", addressbook: "Adresboek" };
      sharing.innerHTML = `<h2>Samen</h2><p>Je deelt alleen wat je zelf kiest, met mensen in deze cloud. De ander moet het eerst aannemen.</p><p class="error" role="status"></p><h3>Wat er gedeeld is</h3><ul class="feature-list">${shares.map((s) => `<li><span class="grow">${esc(s.name)}<small>${soort[s.kind] ?? ""} · ${s.beheer && s.member_id !== me().id ? `met ${esc(s.member)}${s.owner_id === me().id ? "" : `, van ${esc(s.owner)}`}` : `van ${esc(s.owner)}${s.groep && s.groep !== s.owner ? ` in ${esc(s.groep)}` : ""}`} · ${s.role === "write" ? "samen wijzigen" : "alleen bekijken"}${{ invited: " · nog niet aangenomen", declined: " · afgewezen" }[s.status] ?? ""}</small></span>${s.member_id === me().id && s.status === "invited" ? `<button class="ghost" data-accept="${esc(s.id)}">Aannemen</button><button class="ghost" data-decline="${esc(s.id)}">Afwijzen</button>` : s.groep ? "" : `<button class="ghost danger" data-remove="${esc(s.id)}">Stoppen</button>`}</li>`).join("") || "<li>Er is nog niets gedeeld.</li>"}</ul>${delen.deellinks.html(links)}
        <h3>Iets delen</h3><ul class="feature-list"><li><span class="grow"><a href="#agenda">Een agenda</a><small>Open Agenda, kies Agenda's en dan de drie puntjes</small></span></li><li><span class="grow"><a href="#fotos">Een album</a><small>Open Foto's, kies Albums, open het album en kies Delen</small></span></li><li><span class="grow"><a href="#bestanden">Een bestand of map</a><small>Open Bestanden en kies de drie puntjes</small></span></li><li><span class="grow"><a href="#taken">Een takenlijst</a><small>Open Taken, kies de lijst, tik op het potlood en kies Delen</small></span></li><li><span class="grow"><a href="#contacten">Een adresboek</a><small>Open Contacten, maak of kies een adresboek en kies Delen en wijzigen</small></span></li><li><span class="grow"><a href="#notities">Een notitie</a><small>Open de notitie en tik op Delen</small></span></li></ul>`;
      foldSections(sharing, sharingFold);
      sharing.onclick = async (e) => {
        const l = links.links[e.target.closest("[data-link-weg]")?.dataset.linkWeg];
        if (l) { if (confirm(l.soort === "boeken" ? `Niemand kan dan nog iets boeken op ${l.naam}. Doorgaan?` : `De link naar ${l.naam} werkt dan niet meer. Doorgaan?`)) try { await delen.deellinks.weg(l); renderSharing(); } catch (err) { error(sharing, err); } return; }
        const b = e.target.closest("[data-accept],[data-decline],[data-remove]"); if (!b) return;
        try { const id = b.dataset.accept ?? b.dataset.decline ?? b.dataset.remove;
          await api(`/api/sharing/${id}${b.dataset.remove ? "" : "/respond"}`, { method: b.dataset.remove ? "DELETE" : "POST", body: b.dataset.remove ? undefined : { accept: !!b.dataset.accept } }); reloadShared(); renderSharing();
        } catch (err) { error(sharing, err); }
      };
    } catch (err) { sharing.textContent = err.message; }
  }
  async function renderData() {
    try { const p = await api("/api/export/preview");
      data.innerHTML = `<h2>Je gegevens meenemen</h2><p>Download alle eigen mail, agenda's, contacten, foto's (bewerkte foto's ook zoals jij ze maakte), albums, bestanden met hun oude versies, notities, taken, instellingen van je mail, concepten en postvak uit. Het zipbestand bevat originele bestanden en een SHA-256-controlelijst. Accountgeheimen en nog niet verwerkte importarchieven zitten er niet in.</p><p>${p.messages} berichten · ${p.events} afspraken · ${p.photos} foto's · ${p.contacts} contacten · ongeveer ${(p.bytes / 1e6).toFixed(1)} MB aan bestanden.</p><a class="btn primary" href="/api/export/download" download>Alles downloaden</a><p class="muted">Gedeelde gegevens blijven eigendom van de gebruiker die ze heeft gemaakt. Voor overstappen naar een andere aanbieder open je de beheerconsole of de Android-app.</p>`;
    } catch (err) { data.textContent = err.message; }
  }
  return { show: (name) => { if (name === "beveiliging") return renderSecurity(); if (name === "delen") return renderSharing(); if (name === "gegevens") return renderData(); } };
}

/** Hoe dit onderdeel in de app komt: zie index.js. */
export const onderdeel = { maak: createAccountTools, instellingen: (d, naam) => d.show(naam) };
