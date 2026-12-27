import { icoon } from "/shared/iconen.js";
import { melding } from "./melding.js";
import { kort } from "./sleutels.js";

/**
 * Apps van anderen (src/apps): toevoegen, wat ze mogen, en openen in een afgesloten venster. Het venster zelf kan nergens
 * bij; het stuurt berichten, en hieronder staat wat daarmee gebeurt. Elk verzoek gaat met X-App naar de server, en die kijkt wat
 * deze app mag. Wat hier staat hoeft dus niet te vertrouwen wat er binnenkomt.
 */
export function createApps({ api, esc, section, me }, indeling) {
  const root = section("apps", "Apps van anderen"), dialog = document.createElement("dialog"), venster = document.createElement("dialog");
  dialog.className = "dlg"; dialog.id = "appDlg"; venster.className = "dlg app-venster"; venster.id = "appVenster"; document.body.append(dialog, venster);
  let data = null, bezig = null; // bezig = de app die open is
  const $ = (s) => dialog.querySelector(s);

  const label = (u) => (u.proef ? ' <span class="pill">Proef</span>' : "") + (u.lijst ? "" : ' <span class="pill">Privé</span>');
  const rij = (u, knop, sub) => `<li><button type="button" class="meer-row" ${knop}>${icoon("pakket")}<span class="grow">${esc(u.naam)}${label(u)}<small>${esc(sub)}</small></span>${icoon("rechts", "chev")}</button>`;
  function teken(tekst = "") {
    // Ze staan ook onder Meer en kunnen in de balk (features/indeling.js).
    me().apps = data.mijn.filter((u) => u.werkt).map(({ nr, naam }) => ({ nr, naam })); indeling().opnieuw();
    const heb = new Set(data.mijn.map((u) => u.id)), over = data.lijst.filter((u) => !heb.has(u.id));
    root.innerHTML = `<h2>Apps van anderen</h2><p class="muted">Kleine apps die anderen maakten. Ze draaien in een afgesloten venster en kunnen alleen bij wat jij toestaat.</p><p class="form-msg ok" role="status">${esc(tekst)}</p>
      ${data.reden ? `<p class="note">${esc(data.reden)}</p>` : data.beleid === "uit" ? '<p class="note">Apps staan uit in deze cloud.</p>' : ""}
      ${data.mijn.length ? `<ul class="meer-group app-lijst">${data.mijn.map((u) => `${rij(u, `data-open="${esc(u.nr)}"`, !u.werkt ? "Staat niet meer in de lijst" : u.nieuw ? "Er is een nieuwe versie" : u.uitleg)}<button type="button" class="ghost icoonknop" data-info="${esc(u.nr)}" aria-label="${esc(u.naam)}: instellingen">${icoon("instellingen")}</button></li>`).join("")}</ul>` : ""}
      ${over.length ? `<h3>Toevoegen</h3><ul class="meer-group">${over.map((u) => `${rij(u, `data-erbij="${esc(u.pakket)}"`, u.uitleg)}</li>`).join("")}</ul>` : ""}
      <div class="row-actions">${data.beleid === "alles" ? `<button type="button" class="ghost" data-eigen ${data.reden ? "disabled" : ""}>Van een adres of bestand</button>` : ""}${data.eigenaar ? '<button type="button" class="ghost" data-beleid>Wat mogen anderen?</button>' : ""}</div>`;
  }
  root.onclick = (e) => {
    const b = e.target.closest("button"); if (!b || !data) return; const d = b.dataset, van = (nr) => data.mijn.find((u) => u.nr === nr);
    if (d.open) { const u = van(d.open); if (u.werkt && !u.nieuw) opent(u); else info(u); } else if (d.info) info(van(d.info)); else if (d.erbij) vraag(data.lijst.find((u) => u.pakket === d.erbij)); else if ("eigen" in d) eigen(); else if ("beleid" in d) beleid();
  };

  const kop = (titel, extra = "") => `<div class="row"><h3 class="grow">${esc(titel)}${extra}</h3><button type="button" class="ghost icoonknop" data-act="sluit" aria-label="Sluiten">${icoon("sluit")}</button></div>`;
  const toon = (html) => { dialog.innerHTML = html; if (!dialog.open) dialog.showModal(); };
  for (const d of [dialog, venster]) d.addEventListener("click", (e) => { if (e.target.closest('[data-act="sluit"]')) d.close(); });
  dialog.addEventListener("close", () => { if (!dialog.open) dialog.innerHTML = ""; }); // het seintje komt iets later: dan kan hij alweer open zijn
  async function doe(knop, werk) { knop.disabled = true; $(".error").textContent = ""; try { await werk(); } catch (err) { knop.disabled = false; const f = $(".error"); if (f) f.textContent = err.message; } }

  // ───────── Toevoegen ─────────

  /** Wat het is en wat het wil, vóór je ja zegt. `oud` = wat je al had, bij een nieuwe versie of andere rechten. */
  function vraag(u, oud) {
    const nieuw = (r) => (oud && !oud.rechten.some((x) => x.id === r.id) ? ' <span class="pill">Nieuw</span>' : ""), erbij = (h) => (oud && !oud.adressen.includes(h) ? ' <span class="pill">Nieuw</span>' : "");
    toon(`${kop(u.naam, label(u))}<p>${esc(u.uitleg)}</p><p class="muted">${esc(`Versie ${u.versie}, van ${u.maker}`)}${u.vast ? "" : ". Niet gecontroleerd door Eigen Cloud."}${u.site ? ` <a href="${esc(u.site)}" target="_blank" rel="noopener noreferrer">Naar de site</a>` : ""}</p>
      <form class="form">${u.rechten.length ? `<fieldset class="vink-keuze een"><legend>Mag dit</legend>${u.rechten.map((r) => `<label class="check"><input type="checkbox" value="${esc(r.id)}" ${!oud || oud.mag.includes(r.id) ? "checked" : ""}><span>${esc(r.naam)}${nieuw(r)}</span></label>`).join("")}</fieldset>` : '<p class="muted">Deze app hoeft niet bij je gegevens.</p>'}
      ${u.adressen.length ? `<p class="note">Kan gegevens sturen naar: ${u.adressen.map((h) => `<b>${esc(h)}</b>${erbij(h)}`).join(", ")}</p>` : '<p class="muted">Kan niets naar buiten sturen.</p>'}
      ${u.geheimen.map((g) => `<label>${esc(g.naam)}<input type="password" name="${esc(g.id)}" maxlength="4000" autocomplete="off" placeholder="${oud?.ingevuld.includes(g.id) ? "Blijft zoals het is" : ""}"><small class="muted">${esc(g.uitleg)} ${esc(`Gaat alleen naar ${g.adres}.`)}</small></label>`).join("")}
      <p class="error" role="alert"></p><div class="row"><span class="grow"></span><button class="primary">${oud ? "Opslaan" : "Toevoegen"}</button></div></form>`);
    $("form").onsubmit = (e) => {
      e.preventDefault(); const f = e.target.elements;
      doe($("button.primary"), async () => {
        const r = await api("/api/apps", { method: "POST", body: { pakket: u.pakket, rechten: [...dialog.querySelectorAll("[type=checkbox]:checked")].map((x) => x.value), geheimen: Object.fromEntries(u.geheimen.map((g) => [g.id, f[g.id].value])) } });
        data = r; teken(oud ? "Opgeslagen." : "Toegevoegd."); dialog.close();
      });
    };
  }
  function eigen() {
    toon(`${kop("Van een adres of bestand")}<p class="note">Voeg alleen iets toe van iemand die je vertrouwt. Je ziet zo wat het wil, voordat je ja zegt.</p>
      <form class="form"><label>Adres<input name="adres" inputmode="url" maxlength="2000" placeholder="https://" autocomplete="off" spellcheck="false"></label><label>Of een bestand<input name="bestand" type="file" accept=".html,text/html"></label>
      <p class="error" role="alert"></p><div class="row"><a class="klein-link" href="https://github.com/renevanes/own-cloud/blob/main/BOUWEN.md" target="_blank" rel="noopener noreferrer">Zelf bouwen</a><span class="grow"></span><button class="primary">Bekijken</button></div></form>`);
    $("form").onsubmit = (e) => {
      e.preventDefault(); const f = e.target.elements, file = f.bestand.files[0];
      doe($("button.primary"), async () => {
        const u = await api("/api/apps/bekijk", { method: "POST", body: file ? { html: await file.text() } : { adres: f.adres.value.trim() } });
        vraag(u, data.mijn.find((x) => x.id === u.id));
      });
    };
  }

  // ───────── Instellen ─────────

  function info(u) {
    toon(`${kop(u.naam, label(u))}<p>${esc(u.uitleg)}</p><p class="muted">${esc(`Versie ${u.versie}, van ${u.maker}`)}</p>${u.werkt ? "" : '<p class="note">Deze app staat niet in de lijst van deze cloud en opent daarom niet.</p>'}
      <ul class="files-acts">${u.nieuw ? `<li><button type="button" class="meer-row" data-act="nieuw">${icoon("ophalen")}<span class="grow">${esc(`Nieuwe versie ${u.nieuw.versie} bekijken`)}</span></button></li>` : u.bron ? `<li><button type="button" class="meer-row" data-act="kijk">${icoon("ververs")}<span class="grow">Zoeken naar een nieuwe versie</span></button></li>` : ""}
      <li><button type="button" class="meer-row" data-act="rechten">${icoon("sleutel")}<span class="grow">Wat het mag<small>${esc(kort(u.mag) || "Nergens bij")}</small></span></button></li>
      ${data.eigenaar && !u.vast ? `<li><button type="button" class="meer-row" data-act="lijst">${icoon("personen")}<span class="grow">${u.lijst ? "Uit de lijst voor iedereen halen" : "In de lijst voor iedereen zetten"}</span></button></li>` : ""}
      <li><button type="button" class="meer-row danger" data-act="weg">${icoon("prullenbak")}<span class="grow">Verwijderen</span></button></li></ul><p class="error" role="alert"></p>`);
    const knop = (act, werk) => { const b = $(`[data-act="${act}"]`); if (b) b.onclick = () => werk(b); };
    knop("nieuw", () => vraag(u.nieuw, u)); knop("rechten", () => vraag(u, u));
    knop("kijk", (b) => doe(b, async () => { const { nieuw } = await api(`/api/apps/${u.nr}/nieuw`, { method: "POST" }); if (nieuw) vraag(nieuw, u); else { b.disabled = false; b.querySelector(".grow").textContent = "Je hebt de nieuwste versie"; } }));
    knop("lijst", (b) => doe(b, async () => { data = await api(`/api/apps/lijst/${u.pakket}`, { method: "PUT", body: { aan: !u.lijst } }); teken(u.lijst ? "Uit de lijst gehaald." : "Iedereen in je cloud kan dit nu toevoegen."); dialog.close(); }));
    knop("weg", (b) => { if (confirm("Deze app verwijderen? Wat hij zelf bewaarde gaat ook weg.")) doe(b, async () => { data = await api(`/api/apps/${u.nr}`, { method: "DELETE" }); teken("Verwijderd."); dialog.close(); }); });
  }
  async function beleid() {
    const i = (await api("/api/beleid")).instellingen.find((x) => x.id === "apps"), nu = i.cloud?.waarde ?? i.standaard;
    toon(`${kop("Wat mogen anderen?")}<p class="muted">Jij kunt altijd alles toevoegen. Dit geldt voor de anderen in je cloud.</p><form class="form">${i.keuzes.map(([w, naam]) => `<label class="check"><input type="radio" name="wat" value="${esc(w)}" ${w === nu ? "checked" : ""}> ${esc(naam)}</label>`).join("")}
      <p class="error" role="alert"></p><div class="row"><span class="grow"></span><button class="primary">Opslaan</button></div></form>`);
    $("form").onsubmit = (e) => { e.preventDefault(); doe($("button.primary"), async () => { await api("/api/beleid", { method: "PUT", body: { id: "apps", stand: "verplicht", waarde: e.target.elements.wat.value } }); teken("Opgeslagen."); dialog.close(); }); };
  }

  // ───────── Openen ─────────

  /** Iets laten weten: op dit scherm, of als melding als je de app vanuit de balk of Meer opende. */
  const zeg = (tekst) => (root.hidden ? melding(tekst) : teken(tekst));
  async function start(nr) {
    try { data = await api("/api/apps"); teken(); } catch (err) { return melding(err.message); }
    const u = data.mijn.find((x) => x.nr === nr); if (!u) return melding("Deze app bestaat niet meer");
    if (u.werkt && !u.nieuw) opent(u); else info(u);
  }
  function opent(u) {
    // In de app van Android kan elk venster op de pagina bij de telefoon. Een app die dat nog niet dichthoudt (VreemdVenster.java), opent alleen wat bij Eigen Cloud hoort.
    if (window.EigenPhone && !window.EigenPhone.appVenster && !u.vast) return zeg("Werk eerst Eigen Cloud op je telefoon bij. Daarna opent deze app.");
    venster.innerHTML = `<div class="row"><h3 class="grow">${esc(u.naam)}</h3><button type="button" class="ghost icoonknop" data-act="sluit" aria-label="Sluiten">${icoon("sluit")}</button></div>`;
    const frame = document.createElement("iframe");
    // Zonder allow-same-origin: het venster heeft geen toegang tot dit scherm, cookies of opslag.
    frame.setAttribute("sandbox", "allow-scripts allow-forms"); frame.setAttribute("referrerpolicy", "no-referrer"); frame.title = u.naam; frame.src = `/api/apps/${u.nr}/venster`;
    // Een tweede keer laden betekent dat hij naar een ander adres probeerde te gaan. Dat lukt niet, en dan hoeft hij ook niet open te blijven.
    let geladen = false; frame.onload = () => { if (geladen) { venster.close(); zeg("Deze app probeerde naar een ander adres te gaan en is gesloten."); } geladen = true; };
    venster.append(frame); bezig = { u, frame }; venster.showModal();
  }
  venster.addEventListener("close", () => { bezig = null; venster.innerHTML = ""; window.EigenPhone?.appVenster?.(); });

  /** De kleuren van dit scherm, zodat een app erbij past, ook in het donker. */
  function kleuren() {
    const s = getComputedStyle(document.documentElement), v = (n) => s.getPropertyValue(n).trim();
    return { background: v("--bg"), text: v("--text"), muted: v("--muted"), line: v("--line"), accent: v("--accent"), "accent-text": v("--accent-ink"), card: v("--panel"), scheme: parseInt(v("--bg").slice(1, 3), 16) < 128 ? "dark" : "light" };
  }
  const mis = (status, message) => Object.assign(new Error(message), { status });
  async function verzoek(url, opties, u) {
    const r = await fetch(url, { ...opties, headers: { ...opties.headers, "X-App": u.nr } }), json = r.headers.get("content-type")?.includes("json");
    if (!r.ok) throw mis(r.status, json ? (await r.json()).error : r.statusText);
    return r.status === 204 ? null : json ? r.json() : r.blob();
  }
  const WAT = {
    klaar: () => null, // de kleuren gaan er hieronder achteraan
    info: async (u) => ({ name: me()?.user?.name ?? me()?.name ?? "", language: document.documentElement.lang || "nl", rights: u.mag, version: u.versie, timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone }),
    close: () => { venster.close(); return null; },
    api: (u, { path, method, body }) => {
      const url = new URL(`/api/v1${path}`, location.origin);
      if (url.origin !== location.origin || !url.pathname.startsWith("/api/v1/")) throw mis(400, "Dit adres bestaat niet");
      if (body instanceof Blob) { const f = new FormData(); f.append("file", body, body.name || "file"); return verzoek(url, { method, body: f }, u); }
      return verzoek(url, { method, ...(body === undefined ? {} : { body: JSON.stringify(body), headers: { "Content-Type": "application/json" } }) }, u);
    },
    fetch: async (u, { url, method, headers, body }) => {
      if (body !== undefined && typeof body !== "string") throw mis(400, "De inhoud van cloud.fetch moet tekst zijn");
      const r = await fetch(`/api/apps/${u.nr}/haal`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ url, method, headers, body }) });
      if (!r.ok) throw mis(r.status, (await r.json()).error);
      return { ...JSON.parse(decodeURIComponent(r.headers.get("X-Antwoord"))), data: await r.arrayBuffer() };
    },
    keys: async (u) => (await api(`/api/apps/${u.nr}/opslag`)).sleutels,
    get: async (u, { key }) => (await api(`/api/apps/${u.nr}/opslag/een?sleutel=${encodeURIComponent(key)}`)).waarde,
    set: async (u, { key, value }) => { await api(`/api/apps/${u.nr}/opslag/een`, { method: "PUT", body: { sleutel: key, waarde: value ?? null } }); return null; },
  };
  addEventListener("message", async (e) => {
    const m = e.data, nu = bezig;
    if (!nu || e.source !== nu.frame.contentWindow || m?.cloud !== 1 || !Object.hasOwn(WAT, m.wat)) return;
    const terug = (b, mee) => nu.frame.contentWindow?.postMessage({ cloud: 1, id: m.id, ...b }, "*", mee); // "*": een afgesloten venster heeft geen eigen adres
    try {
      const uit = await WAT[m.wat](nu.u, m.data ?? {});
      if (m.wat === "klaar") terug({ kleuren: kleuren() });
      terug({ uit }, uit?.data instanceof ArrayBuffer ? [uit.data] : []);
    } catch (err) { terug({ fout: { message: err.message, status: err.status ?? 0 } }); }
  });

  return { start, async show(naam) {
    if (naam !== "apps") return;
    if (!data) root.innerHTML = '<h2>Apps van anderen</h2><p class="muted">Laden…</p>';
    try { data = await api("/api/apps"); teken(); } catch (err) { root.innerHTML = `<h2>Apps van anderen</h2><p class="error">${esc(err.message)}</p>`; }
  } };
}

/** Hoe dit onderdeel in de app komt: zie index.js. */
export const onderdeel = { maak: (c, delen) => createApps(c, () => delen.indeling), instellingen: (d, naam) => d.show(naam) };
