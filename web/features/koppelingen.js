import { googleKnop } from "/shared/googleknop.js";
import { icoon } from "/shared/iconen.js";

const SOORT = { boekhouden: ["Boekhouden", "bon"], betalen: ["Betalen", "betaal"], videobellen: ["Videobellen", "film"], bestanden: ["Bestanden", "map"], agenda: ["Agenda's en contacten", "agenda"], ai: ["AI van buiten", "assistent"] };

/** Google vraagt om elk recht apart (src/koppelingen/googlerechten.ts). Hier staat waar het voor is. */
const RECHTEN = `<details class="fold"><summary>Waar Google toestemming voor vraagt</summary><ul class="feature-list">
  <li>Je lijst met agenda's zien. Dan kun je kiezen welke meekomen.</li>
  <li>Je afspraken zien. Die komen in je cloud te staan.</li>
  <li>Je contacten zien. Die komen in je adresboek.</li>
  <li>Je taken zien. Die komen bij Taken.</li>
</ul><p class="muted">Haal je bij Google een vinkje weg, dan komt dat niet mee. De twee voor je agenda horen bij elkaar.</p></details>`;

/** Koppelingen met diensten van buiten (src/koppelingen): zien wat er is ingesteld, er een toevoegen, testen en weghalen. */
export function createKoppelingen({ api, esc, section }, delen) {
  /** Een dienst met een eigen scherm: daar ga je na het aanmelden heen. */
  const SCHERM = { "google-drive": "instellingen/googledrive", onedrive: "instellingen/onedrive", "google-drive-gedeeld": "instellingen/googledrive" };
  const root = section("koppelingen", "Koppelingen"), dialog = document.createElement("dialog");
  dialog.className = "dlg"; dialog.id = "koppelDlg"; document.body.append(dialog);
  let data = null, na = null;
  const $ = (s) => dialog.querySelector(s), dienst = (id) => data.diensten.find((d) => d.id === id);
  const rij = (attr, icon, naam, sub, extra = "") => `<li><button type="button" class="meer-row" ${attr}>${icoon(icon)}<span class="grow">${esc(naam)}${sub ? `<small${extra}>${esc(sub)}</small>` : ""}</span>${icoon("rechts", "chev")}</button></li>`;
  const stand = (k) => (k.aanmelden ? "Nog aanmelden" : k.fout ? "Werkt niet meer" : k.van ? `Van ${k.van}, voor iedereen` : k.gedeeld ? "Voor iedereen in je cloud" : dienst(k.dienst).naam);

  function teken(tekst = "") {
    root.innerHTML = `<h2>Koppelingen</h2><p class="muted">Werk samen met diensten die je al gebruikt. Je sleutels staan versleuteld in je cloud.</p><p class="form-msg ok" role="status">${esc(tekst)}</p>
      ${data.reden ? `<p class="note">${esc(data.reden)}</p>` : ""}
      ${data.koppelingen.length ? `<ul class="meer-group">${data.koppelingen.map((k) => rij(`data-open="${esc(k.id)}"`, k.fout ? "let-op" : SOORT[k.soort][1], k.naam, stand(k), k.fout ? ' class="error"' : "")).join("")}</ul>` : `<p class="muted">Je hebt nog niets gekoppeld.</p>`}
      <div class="row-actions"><button type="button" class="primary" data-nieuw ${data.reden ? "disabled" : ""}>Koppeling toevoegen</button></div>`;
  }
  root.onclick = (e) => { const b = e.target.closest("button"); if (!b || !data) return; na = null; if ("nieuw" in b.dataset) kies(); else if (b.dataset.open) toon(data.koppelingen.find((k) => k.id === b.dataset.open)); };

  const kop = (titel, terug) => `<div class="row">${terug ? `<button type="button" class="ghost icoonknop" data-act="terug" aria-label="Terug">${icoon("links")}</button>` : ""}<h3 class="grow">${esc(titel)}</h3><button type="button" class="ghost icoonknop" data-act="sluit" aria-label="Sluiten">${icoon("sluit")}</button></div>`;
  const open = (html) => { dialog.innerHTML = html; if (!dialog.open) dialog.showModal(); };
  dialog.addEventListener("click", (e) => { if (e.target === dialog || e.target.closest('[data-act="sluit"]')) dialog.close(); else if (e.target.closest('[data-act="terug"]')) kies(); });
  /** Doet iets op de server, haalt de lijst opnieuw op en sluit het venster. Lukt het niet, dan staat er waarom. `werk` geeft een functie terug voor wat er daarna moet, of een andere tekst. */
  async function doe(werk, tekst) {
    const knoppen = [...dialog.querySelectorAll("button")]; knoppen.forEach((b) => { b.disabled = true; }); $(".error").textContent = "";
    try { const na = await werk(); data = await api("/api/koppelingen"); teken(typeof na === "string" ? na : tekst); if (typeof na === "function") await na(); else dialog.close(); } catch (err) { $(".error").textContent = err.message; } finally { knoppen.forEach((b) => { b.disabled = false; }); }
  }

  function kies() {
    na = null;
    const soorten = Object.keys(SOORT).filter((s) => data.diensten.some((d) => d.soort === s && !d.elders));
    open(`${kop("Koppeling toevoegen")}${soorten.map((s) => `<h4>${SOORT[s][0]}</h4><ul class="files-acts">${data.diensten.filter((d) => d.soort === s && !d.elders).map((d) => rij(`data-dienst="${esc(d.id)}"`, SOORT[s][1], d.naam, "")).join("")}</ul>`).join("")}`);
    dialog.querySelectorAll("[data-dienst]").forEach((b) => { b.onclick = () => nieuw(dienst(b.dataset.dienst)); });
  }
  const invoer = (v, k) => `<label>${esc(v.naam)}<input name="${esc(v.id)}" ${v.geheim ? 'type="password"' : v.adres ? 'inputmode="url"' : ""} maxlength="4000" autocomplete="off" spellcheck="false" ${v.optioneel || (v.geheim && k) ? "" : "required"} placeholder="${esc(v.geheim && k ? "Ongewijzigd" : v.voorbeeld ? `Bijv. ${v.voorbeeld}` : "")}" value="${esc(k?.velden[v.id] ?? "")}">${v.uitleg ? `<small>${esc(v.uitleg)}</small>` : ""}</label>`;
  /** De app bij deze dienst is er al, van jezelf of van de eigenaar van je cloud: dan log je meteen in. Een aanmelding die nog open stond gaat verder. */
  async function inloggen(d) {
    const nog = data.koppelingen.find((k) => k.dienst === d.id && k.vanMij && k.aanmelden && !k.gelukt), k = nog ?? await api("/api/koppelingen", { method: "POST", body: { dienst: d.id, velden: {}, zelfde: true } });
    if (!nog) { data = await api("/api/koppelingen"); teken(); }
    await aanmelden(k);
  }
  const nieuw = (d) => (d.zelfde ? void inloggen(d).catch((err) => {
    if (d.app || d.knop) { open(`${kop(d.naam, true)}<p class="error" role="alert"></p><div class="row-actions"><button type="button" class="primary" data-weer>Opnieuw proberen</button></div>`); $("[data-weer]").onclick = () => nieuw(d); } else formulier(d);
    $(".error").textContent = err.message;
  }) : formulier(d));
  /** Bij sommige diensten moet Eigen Cloud zelf eerst één keer worden aangemeld (src/koppelingen/apps.ts). Dat is niets voor een gewone gebruiker. */
  const nogNiet = (d) => `<p class="note">${data.eigenaar ? "Inloggen kan hier nog niet. Eigen Cloud moet eerst één keer bij deze dienst worden aangemeld. Daarna logt iedereen in je cloud gewoon in." : "Inloggen kan hier nog niet in jouw cloud. De eigenaar kan dat aanzetten."}</p>`;
  function formulier(d, k) {
    // Wie bij de dienst zelf inlogt, heeft hier niets over te typen.
    const app = d.app && data.eigenaar, velden = k?.zelfIngelogd || d.app ? [] : d.velden, eerst = !k && d.direct ? velden.filter((v) => d.direct.includes(v.id)) : [], rest = velden.filter((v) => !eerst.includes(v));
    const howto = `<ol class="howto">${d.stappen.map((s) => `<li>${esc(s)}</li>`).join("")}</ol>`, uitleg = d.app || eerst.length || k?.zelfIngelogd || !d.stappen.length ? "" : `<details ${k ? "" : "open"}><summary>Zo maak je die daar aan</summary>${howto}</details>`;
    const nummer = app ? `<details data-app><summary>${k ? "De app bij deze dienst" : "Zo meld je Eigen Cloud daar aan"}</summary>${k ? "" : howto}${invoer(d.velden[0], k)}</details>` : "";
    open(`${kop(k ? k.naam : d.naam, !k)}<p class="muted">${esc(d.uitleg)}${d.site && (!d.app || app) ? ` <a href="${esc(d.site)}" target="_blank" rel="noopener noreferrer">Naar de site</a>` : ""}</p>${!k && d.samen ? `<p class="note">${data.eigenaar ? "Dit stel je één keer in. Daarna logt iedereen in je cloud hier gewoon in." : "Heeft de eigenaar van je cloud dit al ingesteld, dan log je hier gewoon in. Vraag daar eerst naar."}</p>` : ""}${d.app && !k ? nogNiet(d) : ""}${uitleg}${k?.fout ? `<p class="note">${esc(k.fout)}</p>` : ""}
      <form class="form">${d.inloggen && !k?.zelfIngelogd ? `<label>Adres voor de app (redirect URI)<span class="row"><input class="grow" name="_terug" readonly value="${esc(data.terug)}"><button type="button" class="ghost" data-act="kopieer">Kopiëren</button></span><small>Vul dit in bij de app die je daar maakt.</small></label>` : ""}${eerst.map((v) => invoer(v, k)).join("")}${eerst.length ? `<details data-zelf><summary>Liever met een app-wachtwoord</summary>${howto}${rest.map((v) => invoer({ ...v, optioneel: true }, k)).join("")}</details>` : rest.map((v) => invoer(v, k)).join("")}${nummer}${k ? `<label>Naam<input name="_naam" maxlength="80" required value="${esc(k.naam)}"></label>` : ""}
      ${data.eigenaar && !d.alleenJij ? `<label class="check"><input type="checkbox" name="_gedeeld" ${k?.gedeeld ? "checked" : ""}> Iedereen in je cloud mag dit gebruiken</label>` : ""}
      ${data.bedrijven?.length && !["videobellen", "bestanden", "agenda"].includes(d.soort) ? `<label>Voor bedrijf<select name="_bedrijf">${data.bedrijven.map((b) => `<option value="${b.id}" ${b.id === (k?.bedrijf ?? delen.omgevingen.open()?.id) ? "selected" : ""}>${esc(b.naam)}</option>`).join("")}</select></label>` : ""}
      <p class="error" role="alert"></p><div class="row">${k ? '<button type="button" class="ghost danger" data-act="weg">Verwijderen</button>' : ""}<span class="grow"></span>${k?.aanmelden && (d.app || k.zelfIngelogd) ? '<button type="button" class="ghost" data-act="weer">Opnieuw inloggen</button>' : ""}<button class="primary" ${d.app && !k ? "hidden" : ""}>${k ? "Opslaan" : eerst.length ? "Inloggen" : d.inloggen || d.app ? "Verder" : "Testen en opslaan"}</button></div></form>`);
    const zelf = $("[data-zelf]"), knop = $("button.primary"), bijApp = !k && $("[data-app]"); if (bijApp) bijApp.ontoggle = () => { knop.hidden = !bijApp.open; }; if (zelf) zelf.ontoggle = () => { knop.textContent = zelf.open ? "Testen en opslaan" : "Inloggen"; };
    $("form").onsubmit = (e) => {
      e.preventDefault(); const f = e.target.elements, velden = Object.fromEntries(d.velden.filter((v) => f[v.id]).map((v) => [v.id, f[v.id].value])), inloggen = !!zelf && !zelf.open, gedeeld = f._gedeeld?.checked, bij = f._bedrijf ? { bedrijf: Number(f._bedrijf.value) } : {};
      doe(() => (k ? api(`/api/koppelingen/${k.id}`, { method: "PATCH", body: { naam: f._naam.value, velden, gedeeld, ...bij } }) : api("/api/koppelingen", { method: "POST", body: { dienst: d.id, velden, inloggen, gedeeld, ...bij } })).then((r) => (r.aanmelden ? () => aanmelden(r) : k && !na ? null : naarScherm(r))), k ? "Opgeslagen." : d.inloggen || d.app || inloggen ? "" : "Gekoppeld.");
    };
    const kopieer = $('[data-act="kopieer"]'); if (kopieer) kopieer.onclick = async () => { const v = $("[name=_terug]"); v.select(); try { await navigator.clipboard.writeText(v.value); kopieer.textContent = "Gekopieerd"; } catch { /* hij staat al geselecteerd */ } };
    const weer = $('[data-act="weer"]'); if (weer) weer.onclick = () => aanmelden(k).catch((err) => { $(".error").textContent = err.message; });
    const weg = $('[data-act="weg"]');
    if (weg) weg.onclick = () => { if (confirm("Deze koppeling verwijderen? De sleutel wordt gewist.")) doe(async () => ((await api(`/api/koppelingen/${k.id}`, { method: "DELETE" })).ingetrokken === false ? "Verwijderd. Google reageerde niet. Trek de toegang van Eigen Cloud nog zelf in bij je Google-account." : null), "Verwijderd."); };
  }
  /** Inloggen bij de dienst zelf, in een ander venster. Of dat gelukt is vragen wij na (`kijk`), of je vult hier de code in die je daar ziet. */
  async function aanmelden(k) {
    const d = dienst(k.dienst), { adres, manier, code } = await api(`/api/koppelingen/${k.id}/aanmelden`, { method: "POST" });
    const naar = `<div class="row-actions"><a class="btn primary" href="${esc(adres)}" target="_blank" rel="noopener noreferrer">${icoon("extern")}Naar ${esc(d.naam)}</a></div>`;
    if (manier === "kijk") {
      open(`${kop(`Aanmelden bij ${d.naam}`)}<p>${code ? "Vul daar deze code in, log in en geef toestemming. Kom daarna hier terug." : "Log daar in en geef toegang. Kom daarna hier terug."}</p>
        ${code ? `<div class="copyline"><input id="koppelCode" readonly value="${esc(code)}" aria-label="Code"><button type="button" class="ghost" data-act="kopieer">Kopiëren</button></div>` : ""}${naar}<p class="muted" role="status">Wachten tot je bent ingelogd…</p><p class="error" role="alert"></p>`);
      const kopieer = $('[data-act="kopieer"]'), pak = async () => { try { await navigator.clipboard.writeText(code); kopieer.textContent = "Gekopieerd"; } catch { $("#koppelCode").select(); } };
      if (code) { kopieer.onclick = pak; $("a.btn").addEventListener("click", pak); }
      return void wacht(k, d);
    }
    const eigen = k.zelfIngelogd ? "Met een eigen project" : "Gegevens wijzigen", google = d.familie === "google";
    open(`${kop(`Aanmelden bij ${d.naam}`)}${google ? `<p>${esc(d.uitleg)}</p>${d.id === "google-agenda" ? RECHTEN : ""}` : ""}<p>Log in en geef toestemming. Daarna zie je een code. Die vul je hier in.</p>
      ${google ? `<div class="row-actions">${googleKnop(esc(adres))}</div>${k.zelfIngelogd && d.knop ? `<p><a href="${esc(d.knop.privacy)}" target="_blank" rel="noopener noreferrer">Zo gaan we om met je gegevens van Google</a></p>` : ""}` : naar}
      <form class="form"><label>Code<input name="code" ${manier === "plak" ? 'spellcheck="false" autocapitalize="off" maxlength="400"' : 'inputmode="numeric" maxlength="9"'} autocomplete="off" required></label><p class="error" role="alert"></p>
      <div class="row">${(d.app || k.zelfIngelogd) && !data.eigenaar ? "" : `<button type="button" class="ghost" data-act="gegevens">${eigen}</button>`}<span class="grow"></span><button class="primary">Afronden</button></div></form>`);
    const gegevens = $('[data-act="gegevens"]'); if (gegevens) gegevens.onclick = () => {
      if (!k.zelfIngelogd) return formulier(d, k);
      // Zelf een project bij Google maken kan ook: dan vervalt deze poging, tenzij er al iets mee binnenkwam.
      void doe(async () => { if (!k.gelukt) await api(`/api/koppelingen/${k.id}`, { method: "DELETE" }); return () => formulier(d); }, "");
    };
    $("form").onsubmit = (e) => { e.preventDefault(); doe(async () => { const r = await api(`/api/koppelingen/${k.id}/afronden`, { method: "POST", body: { code: e.target.elements.code.value } }); return r.fout ? () => formulier(d, r) : naarScherm(k); }, "Gekoppeld."); };
  }
  /** Vraagt steeds of het inloggen gelukt is, zolang dit venster open staat. */
  async function wacht(k, d) {
    const hier = $("[role=status]"), daar = () => dialog.open && dialog.contains(hier);
    while (await new Promise((r) => setTimeout(() => r(daar()), 3000))) {
      try {
        const r = await api(`/api/koppelingen/${k.id}/kijk`, { method: "POST" }); if (r.wacht) continue; if (!daar()) return;
        return void doe(async () => (r.fout ? () => formulier(d, r) : naarScherm(r)), "Gekoppeld.");
      } catch (e) {
        if (e instanceof TypeError || e.status >= 500) continue; // even geen verbinding
        if (!daar()) return; hier.textContent = ""; $(".error").textContent = e.message;
        hier.insertAdjacentHTML("afterend", '<div class="row-actions"><button type="button" data-opnieuw>Opnieuw proberen</button></div>'); return void ($("[data-opnieuw]").onclick = () => aanmelden(k).catch((err) => { $(".error").textContent = err.message; }));
      }
    }
  }
  /** Naar het scherm van deze dienst. Komt iemand van een ander scherm, dan gaat het daar verder (`na`). */
  const naarScherm = (k) => { const daarna = na, scherm = SCHERM[k.dienst] ?? { agenda: "instellingen/bijhouden", bestanden: "instellingen/opslagdienst" }[k.soort]; if (daarna || scherm) setTimeout(() => { if (daarna) daarna(k); else location.hash = scherm; }, 50); return null; };
  function toon(k) {
    const d = dienst(k.dienst);
    if (k.vanMij && k.aanmelden) return void aanmelden(k).catch((err) => { formulier(d, k); $(".error").textContent = err.message; });
    if (k.vanMij) return formulier(d, k);
    open(`${kop(k.naam)}<p class="muted">${esc(d.uitleg)}</p><p>${esc(`${k.van} heeft dit voor iedereen in deze cloud ingesteld.`)}</p>`);
  }

  return { /** Vanaf een ander scherm: meteen het formulier van deze dienst, of het aanmelden als dat nog moet. */
  async begin(id, daarna = null) { na = daarna; data = await api("/api/koppelingen"); if (data.reden) throw new Error(data.reden); const nog = data.koppelingen.find((k) => k.dienst === id && k.vanMij && k.aanmelden); if (nog) toon(nog); else nieuw(dienst(id)); }, async show(naam) {
    if (naam !== "koppelingen") return;
    if (!data) root.innerHTML = '<h2>Koppelingen</h2><p class="muted">Laden…</p>';
    try { data = await api("/api/koppelingen"); teken(); } catch (err) { root.innerHTML = `<h2>Koppelingen</h2><p class="error" role="alert">${esc(err.message)}</p>`; }
  } };
}

/** Hoe dit onderdeel in de app komt: zie index.js. */
export const onderdeel = { maak: createKoppelingen, instellingen: (k, naam) => k.show(naam) };
