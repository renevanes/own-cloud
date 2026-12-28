import { icoon } from "/shared/iconen.js";
import { foldSections } from "./fold.js";
import { melding } from "./melding.js";
import { wijsAan } from "./wijzen.js";

/**
 * Inloggen met een bedrijfsaccount (src/inloggen/bedrijf.ts) en met deze cloud bij andere programma's (src/inloggen/programmas.ts):
 * de knoppen op het inlogscherm, koppelen bij Beveiliging, de vraag van een programma, en het scherm waar de eigenaar het instelt.
 */
const SOORT = {
  microsoft: ["Microsoft 365", "Nummer of domein van je organisatie", "bedrijf.nl", "Maak in Microsoft Entra bij App-registraties een nieuwe registratie voor alleen je eigen organisatie. Kies als omleiding Web."],
  google: ["Google Workspace", "Domein van je bedrijf", "bedrijf.nl", "Maak in de Google Cloud-console bij Inloggegevens een OAuth-client-ID van het soort Webapplicatie."],
  ander: ["Iets anders", "Adres van de aanbieder", "https://inloggen.bedrijf.nl", "Kan met alles dat OpenID Connect kent, zoals Keycloak, Authentik of Zitadel."],
};

function createInloggen({ api, esc, me, section }) {
  const root = section("inloggen", "Inloggen"), fold = { open: "Bedrijfsaccount" }, dialog = document.createElement("dialog"); dialog.className = "dlg"; dialog.id = "inlogDlg"; document.body.append(dialog);
  const $ = (s) => dialog.querySelector(s), kop = (t) => `<div class="row"><h3 class="grow">${t}</h3><button type="button" class="ghost icoonknop" data-dicht aria-label="Sluiten">${icoon("sluit")}</button></div>`;
  dialog.addEventListener("click", (e) => { if (e.target.closest("[data-dicht]")) dialog.close(); });
  const stuur = (pad, method, body) => api(pad, { method, body });
  const kopieer = (tekst, b) => { navigator.clipboard?.writeText(tekst).catch(() => {}); b.textContent = "Gekopieerd"; };

  // Waar een aanbieder of een programma ons mee opende. Meteen uit het adres, zodat verversen het niet nog eens doet.
  const m = /^#(bedrijf|oidc)\?(.*)$/.exec(location.hash); let binnen = m && m[1] === "bedrijf" ? new URLSearchParams(m[2]) : null;
  if (m?.[1] === "oidc") { const q = new URLSearchParams(m[2]); try { sessionStorage.setItem("oidc", q.get("v") ?? ""); } catch { /* dan niet */ } }
  if (m) history.replaceState(null, "", location.pathname + location.search);

  // ───────── Het inlogscherm ─────────

  const vak = document.createElement("div"); vak.id = "bedrijfLogin"; vak.hidden = true; document.querySelector("#passkeyLogin").after(vak);
  const foutRegel = () => document.querySelector("#loginError");
  /** Maakt af wat bij de aanbieder begon. true = iemand is nu ingelogd. */
  async function rondAf() {
    const q = binnen; binnen = null; if (!q) return false;
    if (!q.get("code")) throw new Error(q.get("error") === "access_denied" ? "Je hebt het inloggen met je bedrijfsaccount afgebroken." : "Inloggen met je bedrijfsaccount lukte niet. Probeer het opnieuw.");
    try {
      const r = await stuur("/api/login/bedrijf", "POST", { code: q.get("code"), state: q.get("state") ?? "" });
      if (r.gekoppeld) { melding("Je bedrijfsaccount is gekoppeld."); void wijsAan({ naar: "#instellingen/beveiliging", plek: ["Bedrijfsaccount"] }); return false; }
      return true;
    } catch (err) { if (!err.vraag) throw err; return tweede(err.vraag); }
  }
  const tweede = (vraag) => new Promise((klaar) => {
    let goed = false;
    dialog.innerHTML = `${kop("Tweede inlogcode")}<p class="muted">Vul de code uit je authenticator-app of een herstelcode in.</p><form><label>Code<input name="code" required maxlength="100" autocomplete="one-time-code"></label><p class="error" role="alert"></p><div class="row"><span class="grow"></span><button class="primary">Inloggen</button></div></form>`;
    $("form").onsubmit = async (e) => { e.preventDefault(); try { await stuur("/api/login/bedrijf/code", "POST", { vraag, code: e.target.elements.code.value }); goed = true; dialog.close(); } catch (err) { $(".error").textContent = err.message; } };
    dialog.addEventListener("close", () => klaar(goed), { once: true }); dialog.showModal();
  });
  /** Bij het tonen van het inlogscherm. In de app niet: aanbieders laten inloggen in een venster van een app vaak niet toe. */
  async function login(info, boot) {
    const rij = window.EigenPhone ? [] : info.bedrijf ?? []; vak.hidden = !rij.length;
    vak.innerHTML = rij.map((a) => `<button type="button" class="ghost" data-id="${esc(a.id)}">Inloggen met ${esc(a.naam)}</button>`).join("");
    vak.onclick = async (e) => {
      const b = e.target.closest("button"); if (!b) return; b.disabled = true; foutRegel().textContent = "";
      try { location.assign((await stuur(`/api/login/bedrijf/${b.dataset.id}/begin`, "POST", {})).url); } catch (err) { b.disabled = false; foutRegel().textContent = err.message; }
    };
    let v; try { v = sessionStorage.getItem("oidc"); } catch { /* niet */ }
    if (v) foutRegel().textContent = "Log in om verder te gaan naar het andere programma.";
    if (binnen) try { if (await rondAf()) await boot(); } catch (err) { foutRegel().textContent = err.message; }
  }
  /** Zodra iemand is ingelogd. */
  async function ingelogd() {
    if (binnen) try { if (await rondAf()) return location.reload(); } catch (err) { melding(err.message); }
    let v; try { v = sessionStorage.getItem("oidc"); sessionStorage.removeItem("oidc"); } catch { return; }
    if (v === "") return melding("Dit programma is hier niet aangemeld, of het adres klopt niet. Vraag het aan de eigenaar van de cloud.");
    if (v) programma(v);
  }

  // ───────── Een ander programma wil weten wie je bent ─────────

  async function programma(v) {
    let d; try { d = await stuur("/api/oidc/vraag", "POST", { v }); } catch (err) { return melding(err.message); }
    const verder = async (pad) => { try { location.replace((await stuur(`/api/oidc/${pad}`, "POST", { v })).url); } catch (err) { $(".error").textContent = err.message; } };
    if (d.mag && d.akkoord) { dialog.innerHTML = `${kop(`Je gaat naar ${esc(d.naam)}`)}<p class="error" role="alert"></p>`; dialog.showModal(); return verder("akkoord"); }
    dialog.innerHTML = d.mag ? `${kop(`Inloggen bij ${esc(d.naam)}`)}<p>Je logt in als <b>${esc(d.ziet.naam)}</b>${d.ziet.adres ? ` (${esc(d.ziet.adres)})` : ""}${d.ziet.groepen ? ". Het programma ziet ook in welke groepen je zit" : ""}.</p><p class="muted">Bij je mail, bestanden en agenda kan ${esc(d.naam)} niet. Je gaat naar ${esc(d.host)}.</p><p class="error" role="alert"></p><div class="row"><button type="button" class="ghost" data-nee>Niet doen</button><span class="grow"></span><button type="button" class="primary" data-ja>Inloggen</button></div>`
      : `${kop(`${esc(d.naam)} staat voor jou niet open`)}<p>Vraag de eigenaar van de cloud om je toe te laten.</p><p class="error" role="alert"></p><div class="row"><span class="grow"></span><button type="button" class="ghost" data-nee>Terug naar ${esc(d.naam)}</button></div>`;
    for (const [s, pad] of [["[data-ja]", "akkoord"], ["[data-nee]", "weiger"]]) if ($(s)) $(s).onclick = () => verder(pad);
    dialog.showModal();
  }

  // ───────── Bij Beveiliging ─────────

  let accounts = [];
  async function beveiliging() {
    accounts = await api("/api/security/bedrijf").then((r) => r.accounts).catch(() => []); if (!accounts.length) return "";
    return `<h3 id="bedrijfsaccount">Bedrijfsaccount</h3><p>Log in met het account van je bedrijf, zonder apart wachtwoord.</p><ul class="feature-list" id="bedrijfLijst">${accounts.map((a, i) => `<li><span class="grow">${esc(a.naam)}<small>${a.gekoppeld ? `Gekoppeld aan ${esc(a.account || "je account")}` : "Niet gekoppeld"}</small></span><button type="button" class="ghost ${a.gekoppeld ? "danger" : ""}" data-bedrijf="${i}">${a.gekoppeld ? "Loskoppelen" : "Koppelen"}</button></li>`).join("")}</ul>`;
  }
  function bind(vak, velden, opnieuw) {
    vak.querySelector("#bedrijfLijst")?.addEventListener("click", async (e) => {
      const a = accounts[Number(e.target.closest("[data-bedrijf]")?.dataset.bedrijf)]; if (!a) return;
      if (a.gekoppeld) { if (confirm(`Je kunt dan niet meer inloggen met ${a.naam}. Loskoppelen?`)) try { await api(`/api/security/bedrijf/${a.id}`, { method: "DELETE" }); await opnieuw(); } catch (err) { melding(err.message); } return; }
      dialog.innerHTML = `${kop(`${esc(a.naam)} koppelen`)}<form>${velden}<p class="error" role="alert"></p><div class="row"><span class="grow"></span><button class="primary">Verder</button></div></form>`;
      $("form").onsubmit = async (ev) => { ev.preventDefault(); const f = ev.target.elements; try { location.assign((await stuur(`/api/security/bedrijf/${a.id}/begin`, "POST", { password: f.password.value, code: f.code?.value ?? "" })).url); } catch (err) { $(".error").textContent = err.message; } };
      dialog.showModal();
    });
  }

  // ───────── Instellen ─────────

  let bedrijf, prog, mensen = [];
  async function show() {
    if (!me().owner) return;
    try { [bedrijf, prog, mensen] = await Promise.all([api("/api/inloggen/bedrijf"), api("/api/inloggen/programmas"), api("/api/users").then((r) => r.users)]); teken(); }
    catch (err) { root.innerHTML = `<h2>Inloggen</h2><p class="error" role="alert">${esc(err.message)}</p>`; }
  }
  const rij = (naam, sub, soort, i) => `<li><button type="button" class="link grow" data-${soort}="${i}"><b>${esc(naam)}</b><small>${sub}</small></button></li>`;
  function teken() {
    const adres = new Map(bedrijf.adressen.map((a) => [a.id, a.adres])), wie = mensen.filter((u) => !u.owner);
    root.innerHTML = `<h2>Inloggen</h2>${bedrijf.blokkade ? `<p class="note">${esc(bedrijf.blokkade)}</p>` : ""}
      <h3 data-state="${bedrijf.aanbieders.length}">Bedrijfsaccount</h3><p>Laat iedereen inloggen met een account dat er al is, zoals van Microsoft of Google.</p>
        ${bedrijf.aanbieders.length ? `<ul class="feature-list">${bedrijf.aanbieders.map((a, i) => rij(a.naam, `${SOORT[a.soort][0]} · ${a.aan ? (a.mensen === 1 ? "1 persoon gekoppeld" : `${a.mensen} mensen gekoppeld`) : "staat uit"}`, "aanbieder", i)).join("")}</ul>` : ""}<button type="button" class="ghost" data-nieuw="aanbieder">${icoon("plus")}Bedrijfsaccount instellen</button>
      ${bedrijf.aanbieders.length && wie.length ? `<h3 data-state="${adres.size}">Wie hoort bij welk account</h3><p class="muted">Vul het adres van iemands bedrijfsaccount in. Diegene kan er dan meteen mee inloggen. Zonder adres koppelt iemand het zelf bij Beveiliging.</p><ul class="feature-list">${wie.map((u) => rij(u.name, esc(adres.get(u.id) ?? "Nog geen adres"), "wie", u.id)).join("")}</ul>` : ""}
      <h3 data-state="${prog.programmas.length}">Andere programma's</h3><p>Laat mensen met hun account van deze cloud inloggen bij bijvoorbeeld een wiki. Het programma krijgt alleen hun naam, adres en groepen.</p>
        ${prog.programmas.length ? `<ul class="feature-list">${prog.programmas.map((p, i) => rij(p.naam, `${p.voor ? (p.voor.length === 1 ? "voor 1 persoon" : `voor ${p.voor.length} mensen`) : "voor iedereen"}${p.aan ? "" : " · staat uit"}`, "programma", i)).join("")}</ul>` : ""}<button type="button" class="ghost" data-nieuw="programma">${icoon("plus")}Programma toelaten</button>`;
    foldSections(root, fold);
  }
  root.addEventListener("click", (e) => {
    const d = e.target.closest("button")?.dataset ?? {};
    if (d.nieuw === "aanbieder") aanbieder(); else if (d.nieuw) formProgramma(); else if (d.aanbieder) aanbieder(bedrijf.aanbieders[d.aanbieder]); else if (d.programma) formProgramma(prog.programmas[d.programma]); else if (d.wie) adresVan(mensen.find((u) => u.id === Number(d.wie)));
  });
  /** Een formulier in een venster; `doe` geeft de nieuwe stand terug. */
  function form(titel, html, knop, doe, weg) {
    dialog.innerHTML = `${kop(titel)}<form>${html}<p class="error" role="alert"></p><div class="row">${weg ? '<button type="button" class="ghost danger" data-weg>Verwijderen</button>' : ""}<span class="grow"></span><button class="primary">${knop}</button></div></form>`;
    const probeer = async (f) => { const b = $("button.primary"); b.disabled = true; try { await f(); } catch (err) { b.disabled = false; $(".error").textContent = err.message; } };
    $("form").onsubmit = (e) => { e.preventDefault(); probeer(async () => { if (await doe(e.target.elements) !== false) dialog.close(); await show(); }); };
    if (weg) $("[data-weg]").onclick = () => probeer(async () => { if (await weg()) { dialog.close(); await show(); } else $("button.primary").disabled = false; });
    if (!dialog.open) dialog.showModal();
  }
  const kopieerRegel = (label, waarde) => `<label>${label}<span class="copyline"><input readonly value="${esc(waarde)}"><button type="button" class="ghost" data-kopie="${esc(waarde)}">Kopiëren</button></span></label>`;
  dialog.addEventListener("click", (e) => { const b = e.target.closest("[data-kopie]"); if (b) kopieer(b.dataset.kopie, b); });
  const vink = (naam, aan, tekst) => `<label class="check"><input type="checkbox" name="${naam}" ${aan ? "checked" : ""}><span>${tekst}</span></label>`;

  function aanbieder(a) {
    const tweestap = (aan) => vink("tweestap", aan, "Dit account vraagt zelf al een tweede stap. De cloud vraagt er dan niet nog een");
    if (a) return form(esc(a.naam), `<label>Naam op het inlogscherm<input name="naam" required maxlength="60" value="${esc(a.naam)}"></label><label>Nieuw geheim (leeg is hetzelfde houden)<input name="geheim" type="password" autocomplete="off" maxlength="1000"></label>${vink("aan", a.aan, "Inloggen hiermee kan")}${tweestap(a.tweestap)}`, "Opslaan",
      (f) => stuur(`/api/inloggen/bedrijf/${a.id}`, "PATCH", { naam: f.naam.value, geheim: f.geheim.value, aan: f.aan.checked, tweestap: f.tweestap.checked }), async () => confirm("Mensen kunnen dan niet meer met dit account inloggen. Verwijderen?") && !!await api(`/api/inloggen/bedrijf/${a.id}`, { method: "DELETE" }));
    form("Bedrijfsaccount instellen", `<label>Waarvan<select name="soort">${Object.entries(SOORT).map(([k, [n]]) => `<option value="${k}">${n}</option>`).join("")}</select></label><p class="muted" data-uitleg></p>${kopieerRegel("Vul daar dit adres in als omleiding", bedrijf.terug)}
      <label><span data-waar></span><input name="waar" required maxlength="300" autocapitalize="none" spellcheck="false"></label><label>Nummer van de app (client-ID)<input name="client_id" required maxlength="300" autocomplete="off" spellcheck="false"></label><label>Geheim (client secret)<input name="geheim" type="password" required maxlength="1000" autocomplete="off"></label>${tweestap(false)}`, "Instellen",
    (f) => stuur("/api/inloggen/bedrijf", "POST", { soort: f.soort.value, waar: f.waar.value, client_id: f.client_id.value, geheim: f.geheim.value, tweestap: f.tweestap.checked }));
    const s = $("[name=soort]"), pas = () => { const [, waar, voorbeeld, uitleg] = SOORT[s.value]; $("[data-waar]").textContent = waar; $("[name=waar]").placeholder = voorbeeld; $("[data-uitleg]").textContent = uitleg; }; s.onchange = pas; pas();
  }
  function adresVan(u) {
    form(esc(u.name), `<label>Adres van het bedrijfsaccount<input name="adres" type="email" maxlength="254" autocomplete="off" value="${esc(bedrijf.adressen.find((a) => a.id === u.id)?.adres ?? "")}" placeholder="Bijvoorbeeld naam@bedrijf.nl"></label><p class="muted">Leeg maken haalt het weg.</p>`, "Opslaan", (f) => stuur(`/api/users/${u.id}/bedrijfsadres`, "PUT", { adres: f.adres.value }));
  }
  function gegevens(p) {
    dialog.innerHTML = `${kop(esc(p.naam))}<p>Vul dit in bij het programma. Het geheim zie je alleen nu.</p>${kopieerRegel("Adres van de aanbieder", prog.adres)}${kopieerRegel("Nummer (client-ID)", p.id)}${kopieerRegel("Geheim (client secret)", p.geheim)}<div class="row"><span class="grow"></span><button type="button" class="primary" data-dicht>Klaar</button></div>`;
  }
  function formProgramma(p) {
    const voor = new Set(p?.voor ?? []);
    form(p ? esc(p.naam) : "Programma toelaten", `<label>Naam<input name="naam" required maxlength="60" autocomplete="off" value="${esc(p?.naam ?? "")}" placeholder="Bijvoorbeeld Wiki"></label><label>Adres waar het programma je terug verwacht<input name="terug" required maxlength="500" inputmode="url" autocapitalize="none" spellcheck="false" value="${esc(p?.terug.join(" ") ?? "")}" placeholder="Bijv. https://wiki.bedrijf.nl/callback"><small>Dit staat in de uitleg van het programma, vaak als redirect of callback URL.</small></label>
      <label>Wie mag erin<select name="wie"><option value="">Iedereen in deze cloud</option><option value="1" ${p?.voor ? "selected" : ""}>Alleen wie ik kies</option></select></label><div class="chips samen-wie" data-mensen>${mensen.map((u) => `<button type="button" data-u="${u.id}" aria-pressed="${voor.has(u.id)}">${esc(u.name)}</button>`).join("")}</div>
      ${p ? `${vink("aan", p.aan, "Inloggen hiermee kan")}<button type="button" class="link" data-geheim>Nieuw geheim maken</button>` : ""}`, p ? "Opslaan" : "Toelaten",
    async (f) => {
      const body = { naam: f.naam.value, terug: f.terug.value.trim().split(/\s+/), voor: f.wie.value ? [...voor] : null };
      if (p) return stuur(`/api/inloggen/programmas/${p.id}`, "PATCH", { ...body, aan: f.aan.checked });
      const r = await stuur("/api/inloggen/programmas", "POST", body); gegevens({ naam: f.naam.value, id: r.id, geheim: r.geheim }); return false;
    }, p && (async () => confirm(`Niemand kan dan nog bij ${p.naam} inloggen met deze cloud. Verwijderen?`) && !!await api(`/api/inloggen/programmas/${p.id}`, { method: "DELETE" })));
    const s = $("[name=wie]"), pas = () => { $("[data-mensen]").hidden = !s.value; }; s.onchange = pas; pas();
    $("[data-mensen]").onclick = (e) => { const b = e.target.closest("[data-u]"); if (!b) return; const id = Number(b.dataset.u); if (!voor.delete(id)) voor.add(id); b.setAttribute("aria-pressed", voor.has(id)); };
    if (p) $("[data-geheim]").onclick = async () => { if (confirm("Het oude geheim werkt dan meteen niet meer. Doorgaan?")) try { const r = await stuur(`/api/inloggen/programmas/${p.id}`, "PATCH", { geheim: true }); gegevens({ naam: p.naam, id: p.id, geheim: r.geheim }); } catch (err) { $(".error").textContent = err.message; } };
  }
  return { login, ingelogd, beveiliging, bind, show };
}

export const onderdeel = { maak: createInloggen, instellingen: (deel, naam) => { if (naam === "inloggen") deel.show(); } };
