import { icoon } from "/shared/iconen.js";
import { foldSections } from "./fold.js";

/**
 * Ieders veiligheid (src/security/eisen.ts): voor de eigenaar en de controleur, hoe iemand inlogt en wat er beter kan. En het
 * venster voor wie de verplichte tweede inlogstap te lang niet instelde: eerst dat, dan pas de rest.
 */
function createEisen({ api, esc, me, section }) {
  const root = section("iedereen", "Ieders veiligheid"), fold = {};
  const dag = (ms) => new Date(ms).toLocaleDateString("nl-NL", { day: "numeric", month: "long" });
  function regel(m) {
    const wat = [m.moet ? (m.dicht ? "Kan nergens bij tot de tweede stap er is" : "Moet de tweede stap nog instellen") : "", m.bedrijf ? "Bedrijfsaccount" : "", m.passkeys ? "Passkey" : "", m.apps === 1 ? "1 app-wachtwoord" : m.apps ? `${m.apps} app-wachtwoorden` : "",
      m.oud === 1 ? "1 apparaat al 2 weken stil" : m.oud ? `${m.oud} apparaten al 2 weken stil` : "", m.laatst ? `Laatst gezien op ${dag(m.laatst)}` : "Nog nooit ingelogd"].filter(Boolean);
    return `<li><span class="grow">${esc(m.naam)}<small>${esc(wat.join(" · "))}</small></span></li>`;
  }
  const lijst = (titel, mensen, uitleg = "") => (mensen.length ? `<h3 data-state="${mensen.length}">${titel}</h3>${uitleg && `<p class="muted">${uitleg}</p>`}<ul class="feature-list">${mensen.map(regel).join("")}</ul>` : "");
  function teken(d, tekst = "") {
    const zonder = d.mensen.filter((m) => !m.tweedeStap), met = d.mensen.filter((m) => m.tweedeStap), stil = d.mensen.filter((m) => m.stil);
    fold.open ??= zonder.length ? "Zonder tweede inlogstap" : "Met tweede inlogstap";
    root.innerHTML = `<h2>Ieders veiligheid</h2><p>${!zonder.length ? "Iedereen heeft een tweede inlogstap." : zonder.length === 1 ? "1 persoon logt in met alleen een wachtwoord." : `${zonder.length} mensen loggen in met alleen een wachtwoord.`}</p>
      ${me().owner ? `<label class="check"><input type="checkbox" id="stapEis" ${d.eis ? "checked" : ""}> Een tweede inlogstap is voor iedereen verplicht</label><p class="muted">Wie hem nog niet heeft, krijgt een week de tijd. Een passkey alleen telt niet, omdat inloggen met een wachtwoord dan ook nog kan.</p>` : ""}
      <p class="form-msg" role="status">${esc(tekst)}</p>${lijst("Zonder tweede inlogstap", zonder)}${lijst("Met tweede inlogstap", met)}${lijst("Al lang niet gezien", stil, "Heeft iemand de cloud niet meer nodig? Zet het account dan uit bij Gebruikers.")}`;
    foldSections(root, fold);
    const eis = root.querySelector("#stapEis"); if (eis) eis.onchange = async () => {
      eis.disabled = true;
      try { await api("/api/beleid", { method: "PUT", body: eis.checked ? { id: "tweede-stap", stand: "verplicht", waarde: true } : { id: "tweede-stap", stand: "vrij" } }); teken(await api("/api/security/iedereen"), eis.checked ? "Verplicht. Iedereen die hem mist, ziet dat op Vandaag." : "Niet meer verplicht."); }
      catch (err) { teken(d, err.message); }
    };
  }

  /** Alles is dicht tot de tweede stap er is; hierna laadt de app opnieuw. */
  function eerst() {
    const dialog = document.createElement("dialog"); dialog.className = "dlg"; dialog.id = "stapDlg"; document.body.append(dialog); dialog.addEventListener("cancel", (e) => e.preventDefault());
    const $ = (s) => dialog.querySelector(s), uit = `<button type="button" class="ghost" data-uit>Uitloggen</button>`;
    const stap = (html, doe) => {
      dialog.innerHTML = `<h3>Stel eerst de tweede inlogstap in</h3>${html}`;
      $("[data-uit]")?.addEventListener("click", () => document.querySelector("#logout").click());
      const f = $("form"); f.onsubmit = async (e) => { e.preventDefault(); const b = f.querySelector(".primary"); b.disabled = true; try { await doe(f.elements); } catch (err) { b.disabled = false; $(".error").textContent = err.message; } };
    };
    const code = (r) => stap(`<form class="form"><p>Scan dit met een app zoals Google Authenticator of Aegis, en vul de code in die je dan ziet.</p><img src="${esc(r.qr)}" alt="QR-code voor je authenticator-app" width="180" height="180"><p class="muted">Kun je niet scannen? Vul dan deze sleutel in: <code>${esc(r.secret)}</code></p>
      <label>Code<input name="code" inputmode="numeric" autocomplete="one-time-code" pattern="[0-9]{6}" maxlength="6" required></label><p class="error" role="alert"></p><div class="row">${uit}<span class="grow"></span><button class="primary">Aanzetten</button></div></form>`,
      async (el) => klaar(await api("/api/security/mfa/confirm", { method: "POST", body: { code: el.code.value } })));
    const klaar = (r) => stap(`<form class="form"><p>Hij staat aan. Bewaar deze herstelcodes op een veilige plek, voor als je je telefoon kwijt bent.</p><pre class="stap-codes">${r.recoveryCodes.map(esc).join("\n")}</pre><p class="error" role="alert"></p><div class="row"><span class="grow"></span><button class="primary">Ik heb ze bewaard</button></div></form>`, () => location.reload());
    stap(`<form class="form"><p>In deze cloud is dat verplicht. Het duurt een minuut, en daarna kun je weer overal bij.</p><label>Je wachtwoord<input type="password" name="password" autocomplete="current-password" required></label><p class="muted">Heb je geen wachtwoord, omdat je met een bedrijfsaccount inlogt? Vraag er dan een aan de eigenaar van de cloud.</p>
      <p class="error" role="alert"></p><div class="row">${uit}<span class="grow"></span><button class="primary">${icoon("rechts")} Verder</button></div></form>`, async (el) => code(await api("/api/security/mfa/enrol", { method: "POST", body: { password: el.password.value } })));
    dialog.showModal();
  }
  return { eerst, show: async (naam) => { if (naam !== "iedereen") return; try { teken(await api("/api/security/iedereen")); } catch (err) { root.innerHTML = `<h2>Ieders veiligheid</h2><p class="error" role="alert">${esc(err.message)}</p>`; } } };
}

/** Hoe dit onderdeel in de app komt: zie index.js. */
export const onderdeel = { maak: createEisen, instellingen: (d, naam) => d.show(naam) };
