import { icoon } from "/shared/iconen.js";

const SOORT = { boekhouden: ["Boekhouden", "bon"], betalen: ["Betalen", "betaal"], videobellen: ["Videobellen", "film"], bestanden: ["Bestanden", "map"], agenda: ["Agenda's en contacten", "agenda"] };

/** Koppelingen met diensten van buiten (src/koppelingen): zien wat er is ingesteld, er een toevoegen, testen en weghalen. */
export function createKoppelingen({ api, esc, section }, delen) {
  /** Een dienst met een eigen scherm: daar ga je na het aanmelden heen. */
  const SCHERM = { "google-drive": "instellingen/googledrive", onedrive: "instellingen/onedrive", "google-drive-script": "instellingen/googledrive" };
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
  /** Doet iets op de server, haalt de lijst opnieuw op en sluit het venster. Lukt het niet, dan staat er waarom. */
  async function doe(werk, tekst) {
    const knoppen = [...dialog.querySelectorAll("button")]; knoppen.forEach((b) => { b.disabled = true; }); $(".error").textContent = "";
    try { const na = await werk(); data = await api("/api/koppelingen"); teken(tekst); if (typeof na === "function") await na(); else dialog.close(); } catch (err) { $(".error").textContent = err.message; } finally { knoppen.forEach((b) => { b.disabled = false; }); }
  }

  function kies() {
    na = null;
    const soorten = Object.keys(SOORT).filter((s) => data.diensten.some((d) => d.soort === s && !d.elders));
    open(`${kop("Koppeling toevoegen")}${soorten.map((s) => `<h4>${SOORT[s][0]}</h4><ul class="files-acts">${data.diensten.filter((d) => d.soort === s && !d.elders).map((d) => rij(`data-dienst="${esc(d.id)}"`, SOORT[s][1], d.naam, "")).join("")}</ul>`).join("")}`);
    dialog.querySelectorAll("[data-dienst]").forEach((b) => { b.onclick = () => nieuw(dienst(b.dataset.dienst)); });
  }
  const invoer = (v, k) => `<label>${esc(v.naam)}<input name="${esc(v.id)}" ${v.geheim ? 'type="password"' : v.adres ? 'inputmode="url"' : ""} maxlength="4000" autocomplete="off" spellcheck="false" ${v.optioneel || (v.geheim && k) ? "" : "required"} placeholder="${esc(v.geheim && k ? "Ongewijzigd" : v.voorbeeld ?? "")}" value="${esc(k?.velden[v.id] ?? "")}">${v.uitleg ? `<small>${esc(v.uitleg)}</small>` : ""}</label>`;
  /** Er is al een koppeling met dezelfde app, zoals OneDrive en Outlook: dan hoeft iemand alleen nog toestemming te geven. */
  function zelfdeApp(d) {
    open(`${kop(d.naam, true)}<p class="muted">${esc(d.uitleg)}</p><p>${esc(`Je hebt al een app voor ${d.zelfde}. Die gebruiken we hier ook. Je hoeft alleen nog toestemming te geven.`)}</p>
      <form class="form"><p class="error" role="alert"></p><div class="row"><button type="button" class="ghost" data-act="anders">Andere app gebruiken</button><span class="grow"></span><button class="primary">Verder</button></div></form>`);
    $('[data-act="anders"]').onclick = () => formulier(d);
    $("form").onsubmit = (e) => { e.preventDefault(); doe(() => api("/api/koppelingen", { method: "POST", body: { dienst: d.id, velden: {}, zelfde: true } }).then((r) => () => aanmelden(r)), ""); };
  }
  const nieuw = (d) => (d.zelfde ? zelfdeApp(d) : formulier(d));
  function formulier(d, k) {
    open(`${kop(k ? k.naam : d.naam, !k)}<p class="muted">${esc(d.uitleg)}${d.site ? ` <a href="${esc(d.site)}" target="_blank" rel="noopener noreferrer">Naar de site</a>` : ""}</p>${d.stappen.length ? `<details ${k ? "" : "open"}><summary>Zo maak je die daar aan</summary><ol class="howto">${d.stappen.map((s) => `<li>${esc(s)}</li>`).join("")}</ol></details>` : ""}${k?.fout ? `<p class="note">${esc(k.fout)}</p>` : ""}
      <form class="form">${d.inloggen ? `<label>Adres voor de app (redirect URI)<span class="row"><input class="grow" name="_terug" readonly value="${esc(data.terug)}"><button type="button" class="ghost" data-act="kopieer">Kopiëren</button></span><small>Vul dit in bij de app die je daar maakt.</small></label>` : ""}${d.velden.map((v) => invoer(v, k)).join("")}${k ? `<label>Naam<input name="_naam" maxlength="80" required value="${esc(k.naam)}"></label>` : ""}
      ${data.eigenaar && !d.alleenJij ? `<label class="check"><input type="checkbox" name="_gedeeld" ${k?.gedeeld ? "checked" : ""}> Iedereen in je cloud mag dit gebruiken</label>` : ""}
      ${data.bedrijven?.length && !["videobellen", "bestanden", "agenda"].includes(d.soort) ? `<label>Voor bedrijf<select name="_bedrijf">${data.bedrijven.map((b) => `<option value="${b.id}" ${b.id === (k?.bedrijf ?? delen.omgevingen.open()?.id) ? "selected" : ""}>${esc(b.naam)}</option>`).join("")}</select></label>` : ""}
      <p class="error" role="alert"></p><div class="row">${k ? '<button type="button" class="ghost danger" data-act="weg">Verwijderen</button>' : ""}<span class="grow"></span><button class="primary">${k ? "Opslaan" : d.inloggen ? "Verder" : "Testen en opslaan"}</button></div></form>`);
    $("form").onsubmit = (e) => {
      e.preventDefault(); const f = e.target.elements, velden = Object.fromEntries(d.velden.map((v) => [v.id, f[v.id].value])), gedeeld = f._gedeeld?.checked, bij = f._bedrijf ? { bedrijf: Number(f._bedrijf.value) } : {};
      doe(() => (k ? api(`/api/koppelingen/${k.id}`, { method: "PATCH", body: { naam: f._naam.value, velden, gedeeld, ...bij } }) : api("/api/koppelingen", { method: "POST", body: { dienst: d.id, velden, gedeeld, ...bij } })).then((r) => (r.aanmelden ? () => aanmelden(r) : k && !na ? null : naarScherm(r))), k ? "Opgeslagen." : d.inloggen ? "" : "Gekoppeld.");
    };
    const kopieer = $('[data-act="kopieer"]'); if (kopieer) kopieer.onclick = async () => { const v = $("[name=_terug]"); v.select(); try { await navigator.clipboard.writeText(v.value); kopieer.textContent = "Gekopieerd"; } catch { /* hij staat al geselecteerd */ } };
    const weg = $('[data-act="weg"]');
    if (weg) weg.onclick = () => { if (confirm("Deze koppeling verwijderen? De sleutel wordt gewist.")) doe(() => api(`/api/koppelingen/${k.id}`, { method: "DELETE" }), "Verwijderd."); };
  }
  /** Inloggen bij de dienst zelf, in een ander venster. Daarna staat daar een code die je hier invult. */
  async function aanmelden(k) {
    const d = dienst(k.dienst), { adres } = await api(`/api/koppelingen/${k.id}/aanmelden`, { method: "POST" });
    open(`${kop(`Aanmelden bij ${d.naam}`)}<p>Log in en geef toestemming. Daarna zie je een code. Die vul je hier in.</p>
      <div class="row-actions"><a class="btn primary" href="${esc(adres)}" target="_blank" rel="noopener noreferrer">${icoon("extern")}Naar ${esc(d.naam)}</a></div>
      <form class="form"><label>Code<input name="code" inputmode="numeric" autocomplete="off" maxlength="9" required></label><p class="error" role="alert"></p>
      <div class="row"><button type="button" class="ghost" data-act="gegevens">Gegevens wijzigen</button><span class="grow"></span><button class="primary">Afronden</button></div></form>`);
    $('[data-act="gegevens"]').onclick = () => formulier(d, k);
    $("form").onsubmit = (e) => { e.preventDefault(); doe(async () => { const r = await api(`/api/koppelingen/${k.id}/afronden`, { method: "POST", body: { code: e.target.elements.code.value } }); return r.fout ? () => formulier(d, r) : naarScherm(k); }, "Gekoppeld."); };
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
    try { data = await api("/api/koppelingen"); teken(); } catch (err) { root.innerHTML = `<h2>Koppelingen</h2><p class="error">${esc(err.message)}</p>`; }
  } };
}

/** Hoe dit onderdeel in de app komt: zie index.js. */
export const onderdeel = { maak: createKoppelingen, instellingen: (k, naam) => k.show(naam) };
