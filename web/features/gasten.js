import { icoon } from "/shared/iconen.js";
import { zetGasten } from "./delen.js";
import { bytes, tijd } from "/shared/weergave.js";

/**
 * Gasten van buiten (src/gasten). Twee kanten: uitnodigen en beheren voor wie dat mag, en het ene scherm dat een gast zelf ziet. Een
 * gast krijgt de gewone app niet: die vraagt mail, foto's en instellingen op waar hij niet bij kan.
 */
const DAGEN = [[7, "Een week"], [30, "30 dagen"], [90, "90 dagen"], [365, "Een jaar"], [0, "Tot ik het stop"]];

function createGasten(kit, delen) {
  const { api, esc, me, section } = kit;
  const root = section("gasten", "Gasten"), dialog = document.createElement("dialog"); dialog.className = "dlg"; dialog.id = "gastDlg"; document.body.append(dialog);
  const $ = (s) => dialog.querySelector(s), dag = (ms) => new Date(ms).toLocaleDateString("nl-NL", { day: "numeric", month: "long", year: "numeric" });
  const kop = (t) => `<div class="row"><h3 class="grow">${esc(t)}</h3><button type="button" class="ghost icoonknop" data-dicht aria-label="Sluiten">${icoon("sluit")}</button></div>`;
  dialog.addEventListener("click", (e) => { if (e.target.closest("[data-dicht]")) dialog.close(); });
  const open = (html) => { dialog.innerHTML = html; if (!dialog.open) dialog.showModal(); };
  const stuur = (pad, method, body) => api(pad, { method, body });
  const duur = (nu = 30) => `<label>Hoe lang<select name="dagen">${DAGEN.map(([n, t]) => `<option value="${n}" ${n === nu ? "selected" : ""}>${t}</option>`).join("")}</select></label>`;

  // ───────── Uitnodigen ─────────

  function link(naam, url, klaar) {
    open(`${kop("De link is klaar")}<p>Stuur deze link zelf aan ${esc(naam)}. Hij werkt één keer en is een week geldig. Daarna logt je gast in met het eigen mailadres.</p><div class="copyline"><input readonly value="${esc(url)}" aria-label="Uitnodigingslink"><button type="button" class="ghost" data-kopie>Kopiëren</button></div>
      <div class="row"><span class="grow"></span><button type="button" class="primary" data-klaar>Klaar</button></div>`);
    $("[data-kopie]").onclick = (e) => { $("input").select(); navigator.clipboard?.writeText(url).catch(() => {}); e.target.closest("button").textContent = "Gekopieerd"; };
    $("[data-klaar]").onclick = () => { dialog.close(); klaar?.(); };
  }
  /** `ding` = { kind, id, naam, samen, rechten } om meteen iets te delen; zonder ding alleen de gast. */
  function nodigUit(ding, klaar) {
    open(`${kop("Een gast uitnodigen")}<p class="muted">${ding ? `Voor iemand van buiten. Je gast ziet alleen ${esc(ding.naam)} en wat je later nog deelt.` : "Voor iemand van buiten. Je gast ziet alleen wat jullie delen."}</p>
      <form class="form"><label>Naam<input name="naam" required maxlength="60" autocomplete="off"></label><label>Mailadres<input name="email" type="email" required maxlength="254" autocomplete="off"></label>
      ${ding?.samen ? `<label>Wat mag je gast?<select name="role"><option value="read">${ding.rechten[0]}</option><option value="write">${ding.rechten[1]}</option></select></label>` : ""}${duur()}
      <p class="error" role="alert"></p><div class="row"><span class="grow"></span><button class="primary">Link maken</button></div></form>`);
    $("form").onsubmit = async (e) => {
      e.preventDefault(); const el = e.target.elements, b = $("button.primary"); b.disabled = true;
      try {
        const r = await stuur("/api/gasten", "POST", { naam: el.naam.value, email: el.email.value, dagen: Number(el.dagen.value) });
        if (ding) await stuur("/api/sharing", "POST", { kind: ding.kind, resourceId: ding.id, member: el.email.value, role: el.role?.value ?? "read" });
        link(el.naam.value, r.inviteUrl, klaar);
      } catch (err) { b.disabled = false; $(".error").textContent = err.message; }
    };
  }

  // ───────── Beheren ─────────

  const stand = (g) => [g.email, g.verlopen ? "toegang voorbij" : g.tot ? `tot en met ${dag(g.tot)}` : "zonder einddatum", g.status === "invited" ? "nog niet binnen geweest" : "", g.gedeeld === 1 ? "ziet 1 ding" : `ziet ${g.gedeeld} dingen`, g.gesprekken ? (g.gesprekken === 1 ? "praat mee in 1 gesprek" : `praat mee in ${g.gesprekken} gesprekken`) : "", g.door ? `uitgenodigd door ${g.door}` : ""].filter(Boolean).join(" · ");
  function teken(gasten, tekst = "") {
    root.innerHTML = `<h2>Gasten</h2><p>Laat iemand van buiten meewerken, zoals een klant. Een gast ziet alleen wat je deelt, en telt niet mee als gebruiker.</p><p class="form-msg ok" role="status">${esc(tekst)}</p>
      ${gasten.length ? `<ul class="feature-list">${gasten.map((g, i) => `<li><button type="button" class="meer-row" data-gast="${i}"><span class="grow">${esc(g.naam)}<small>${esc(stand(g))}</small></span>${icoon("rechts", "chev")}</button></li>`).join("")}</ul>` : '<p class="muted">Er zijn nog geen gasten.</p>'}
      <div class="row-actions"><button type="button" class="primary" id="gastNieuw">Gast uitnodigen</button></div>`;
    root.querySelector("#gastNieuw").onclick = () => nodigUit(null, laad);
    root.querySelectorAll("[data-gast]").forEach((b) => (b.onclick = () => een(gasten[b.dataset.gast])));
  }
  function een(g) {
    open(`${kop(g.naam)}<p class="muted">${esc(stand(g))}</p><form class="form">${duur(g.tot ? 30 : 0)}<p class="error" role="alert"></p><div class="row"><button type="button" class="ghost" data-link>Nieuwe link</button><span class="grow"></span><button class="primary">Vanaf vandaag</button></div></form>
      <div class="row"><button type="button" class="ghost danger" data-weg>Gast weghalen</button></div>`);
    const doe = async (f) => { try { await f(); } catch (err) { $(".error").textContent = err.message; } };
    $("form").onsubmit = (e) => { e.preventDefault(); const dagen = Number(e.target.elements.dagen.value); doe(async () => { const r = await stuur(`/api/gasten/${g.id}`, "PATCH", { dagen }); dialog.close(); teken(r.gasten, "Bewaard."); }); };
    $("[data-link]").onclick = () => { if (confirm("Je gast kiest dan een nieuw wachtwoord. Het oude werkt meteen niet meer. Doorgaan?")) doe(async () => link(g.naam, (await stuur(`/api/gasten/${g.id}/link`, "POST", {})).inviteUrl, laad)); };
    $("[data-weg]").onclick = () => { if (confirm(`${g.naam} kan er dan meteen niet meer in. Wat je gast in jullie mappen en lijsten zette, blijft staan. Doorgaan?`)) doe(async () => { const r = await stuur(`/api/gasten/${g.id}`, "DELETE"); dialog.close(); teken(r.gasten, "Weggehaald."); }); };
  }
  async function laad() {
    try { teken((await api("/api/gasten")).gasten); } catch (err) { root.innerHTML = `<h2>Gasten</h2><p class="error" role="alert">${esc(err.message)}</p>`; }
  }

  // ───────── Het scherm van de gast ─────────

  function scherm() {
    const main = document.createElement("main"); main.id = "gast"; main.className = "gast"; document.querySelector("#app").hidden = true; document.body.append(main);
    main.innerHTML = `<header class="row"><h1 class="grow">Met jou gedeeld</h1><button type="button" class="ghost" data-uit>${icoon("uit")} Uitloggen</button></header><p class="muted">${me().gast.tot ? `Je bent hier te gast tot en met ${dag(me().gast.tot)}.` : "Je bent hier te gast."}</p><p class="error" role="alert"></p><div id="gastInhoud"></div>`;
    const vak = main.querySelector("#gastInhoud"), fout = main.querySelector(".error"); main.querySelector("[data-uit]").onclick = () => document.querySelector("#logout").click();
    const probeer = async (f) => { fout.textContent = ""; try { await f(); } catch (err) { fout.textContent = err.message; } };
    let nu = begin;
    const toon = (titel, html, terug) => { vak.innerHTML = `<div class="row">${terug ? `<button type="button" class="ghost" data-terug>${icoon("links")} Terug</button>` : ""}${titel ? `<h2 class="grow">${esc(titel)}</h2>` : ""}</div>${html}`; const t = vak.querySelector("[data-terug]"); if (t) t.onclick = () => { nu = terug; probeer(terug); }; };
    const rij = (attr, ic, naam, klein) => `<li><button type="button" class="meer-row" ${attr}>${icoon(ic)}<span class="grow">${esc(naam)}<small>${esc(klein)}</small></span>${icoon("rechts", "chev")}</button></li>`;
    const naar = (f) => { nu = f; return probeer(f); };

    async function begin() {
      const [bestanden, gedeeld, chat] = await Promise.all([api("/api/bestanden/gedeeld"), api("/api/sharing"), delen.chat.kan() ? api("/api/chat") : { items: [] }]), mee = gedeeld.filter((d) => d.status === "accepted" && d.member_id === me().id), van = (soort) => mee.filter((d) => d.kind === soort);
      if (nu !== begin) return; // intussen iets geopend
      const agendas = van("calendar"), dingen = [...chat.items.map((g) => ({ doe: () => praten(g.id), icoon: "gesprek", naam: g.naam || g.mensen.map((m) => m.naam).join(", ") || "Gesprek", onder: g.nieuw ? (g.nieuw === 1 ? "1 nieuw bericht" : `${g.nieuw} nieuwe berichten`) : "Gesprek" })), ...bestanden.items.map((f) => ({ doe: () => (f.isMap ? map(f.id) : bekijk(f)), icoon: f.isMap ? "map" : "bestand", naam: f.naam, van: f.eigenaar })), ...van("tasklist").map((d) => ({ doe: () => taken(d), icoon: "taken", naam: d.name, van: d.owner })),
        ...(agendas.length ? [{ doe: () => agenda(), icoon: "agenda", naam: agendas.map((d) => d.name).join(", "), van: agendas[0].owner }] : []), ...van("album").map((d) => ({ doe: () => album(d), icoon: "foto", naam: d.name, van: d.owner }))];
      toon("", dingen.length ? `<ul class="files-acts">${dingen.map((d, i) => rij(`data-i="${i}"`, d.icoon, d.naam, d.onder ?? `van ${d.van}`)).join("")}</ul>` : "<p>Er is nu niets met je gedeeld.</p>");
      vak.querySelectorAll("[data-i]").forEach((b) => (b.onclick = () => { const d = dingen[b.dataset.i]; naar(d.doe); }));
    }
    /** Een gesprek waar iemand je bij zette: hetzelfde scherm als in de app, maar alleen dat ene gesprek (web/uitbreidingen/chat.js). */
    let chat = null;
    async function praten(id) {
      if (!chat) {
        const onderdeel = await delen.uitbreidingen.code("chat"), root = document.createElement("section"); root.dataset.deel = "chat"; main.append(root);
        chat = { root, ...onderdeel.maak({ ...kit, delen, root, gast: true, terug: () => { chat.leave(); root.hidden = true; naar(begin); } }) };
      }
      nu = bijPraten; chat.root.hidden = false; await chat.show(String(id));
    }
    // Een gast hoort over de open lijn dat er iets is. Ook een nieuwe stand telt, want die komt zodra de lijn (weer) opengaat; en zonder lijn kijken we zelf.
    const bijPraten = () => chat.ververs();
    if (delen.chat.kan()) {
      let zo, stand, laatst = Date.now(); const stil = () => { clearTimeout(zo); zo = setTimeout(() => { if (document.hidden || nu !== begin && nu !== bijPraten) return; laatst = Date.now(); nu().catch(() => {}); }, 500); };
      void delen.chat.begin(); delen.lijn.start(); delen.lijn.bij("chat", (o) => { if (!o.typt && nu === begin) stil(); }); delen.lijn.bij("stand", (s) => { if (s.chat !== stand) stil(); stand = s.chat; });
      delen.verversen.houdBij(() => nu === begin || nu === bijPraten, () => { if (!delen.lijn.id() || Date.now() - laatst > 60_000) stil(); });
    }
    const adres = (f, download) => `/api/bestanden/${f.id}/inhoud/${encodeURIComponent(f.naam)}${download ? "?download=1" : ""}`;
    /** Kan de browser het niet laten zien, dan wordt het vanzelf een download. */
    function bekijk(f) { nu = begin; window.open(adres(f), "_blank", "noopener"); }
    async function map(id, terug = begin) {
      const d = await api(`/api/bestanden?map=${id}&aantal=200`), pad = d.pad, hier = () => map(id, terug);
      toon(pad.at(-1)?.name ?? "", `${d.van?.schrijven ? `<div class="row"><label class="btn primary">${icoon("ophalen")} Bestand toevoegen<input type="file" multiple hidden></label></div>` : ""}
        ${d.items.length ? `<ul class="files-acts">${d.items.map((f, i) => rij(`data-i="${i}"`, f.isMap ? "map" : "bestand", f.naam, f.isMap ? "Map" : bytes(f.grootte))).join("")}</ul>` : "<p>Deze map is leeg.</p>"}${d.items.length ? `<p><a href="/api/bestanden/${id}/zip">Alles downloaden</a></p>` : ""}`, terug);
      vak.querySelectorAll("[data-i]").forEach((b) => (b.onclick = () => { const f = d.items[b.dataset.i]; if (f.isMap) naar(() => map(f.id, hier)); else window.open(adres(f), "_blank", "noopener"); }));
      const kies = vak.querySelector("input[type=file]"); if (kies) kies.onchange = () => probeer(async () => {
        const data = new FormData(); for (const f of kies.files) { data.append("lastModified", String(f.lastModified)); data.append("f", f); }
        const r = await fetch(`/api/bestanden/upload?map=${id}`, { method: "POST", body: data }), j = await r.json().catch(() => ({})); if (!r.ok) throw new Error(j.error ?? "Dat lukte niet");
        const mis = j.find((x) => x.fout); await hier(); if (mis) throw new Error(`${mis.naam}: ${mis.fout}`);
      });
    }
    async function taken(d) {
      const [open, klaar] = await Promise.all([api(`/api/taken?lijst=${d.resource_id}&aantal=200`), api(`/api/taken?lijst=${d.resource_id}&klaar=1&aantal=20`)]), mag = d.role === "write", hier = () => taken(d);
      const taak = (t, af) => `<li><label class="check"><input type="checkbox" data-klaar="${t.id}" ${af ? "checked" : ""} ${mag ? "" : "disabled"} aria-label="${esc(t.titel)}: klaar"></label><button type="button" class="link grow" data-taak="${t.id}">${esc(t.titel)}<small>${esc([t.datum && dag(`${t.datum}T12:00`), t.voor && `voor ${t.voor.naam}`, t.reacties === 1 ? "1 reactie" : t.reacties ? `${t.reacties} reacties` : ""].filter(Boolean).join(" · "))}</small></button></li>`;
      toon(d.name, `${mag ? `<form class="row" data-nieuw><input name="titel" class="grow" required maxlength="500" placeholder="Nieuwe taak" aria-label="Nieuwe taak"><button class="primary">${icoon("plus")} Toevoegen</button></form>` : ""}${open.items.length ? `<ul class="feature-list">${open.items.map((t) => taak(t)).join("")}</ul>` : "<p>Er staat niets open.</p>"}
        ${klaar.items.length ? `<details class="fold"><summary>Klaar<span class="fold-state">${klaar.totaal}</span></summary><ul class="feature-list">${klaar.items.map((t) => taak(t, true)).join("")}</ul></details>` : ""}`, begin);
      const f = vak.querySelector("[data-nieuw]"); if (f) f.onsubmit = (e) => { e.preventDefault(); probeer(async () => { await stuur("/api/taken", "POST", { titel: f.elements.titel.value, lijst: d.resource_id }); await hier(); }); };
      vak.querySelectorAll("[data-klaar]").forEach((c) => (c.onchange = () => probeer(async () => { await stuur(`/api/taken/${c.dataset.klaar}/klaar`, "POST", { klaar: c.checked }); await hier(); })));
      vak.querySelectorAll("[data-taak]").forEach((b) => (b.onclick = () => probeer(() => praat([...open.items, ...klaar.items].find((t) => t.id === Number(b.dataset.taak)), mag, hier))));
    }
    async function praat(t, mag, klaar) {
      const r = await api(`/api/taken/${t.id}/reacties`);
      open(`${kop(t.titel)}${t.notitie ? `<p class="gast-notitie">${esc(t.notitie)}</p>` : ""}<ul class="feature-list">${r.map((x) => `<li><span class="grow">${esc(x.tekst)}<small>${esc(x.naam)} · ${esc(dag(x.op))}</small></span></li>`).join("")}</ul>${r.length ? "" : '<p class="muted">Er zijn nog geen reacties.</p>'}
        ${mag ? `<form class="form"><label>Reactie<textarea name="tekst" rows="3" maxlength="5000" required></textarea></label><p class="error" role="alert"></p><div class="row"><span class="grow"></span><button class="primary">Versturen</button></div></form>` : ""}`);
      const f = $("form"); if (f) f.onsubmit = async (e) => { e.preventDefault(); try { await stuur(`/api/taken/${t.id}/reacties`, "POST", { tekst: f.elements.tekst.value }); await praat(t, mag, klaar); await klaar(); } catch (err) { $(".error").textContent = err.message; } };
    }
    async function agenda() {
      const van = new Date().setHours(0, 0, 0, 0), rijen = await api(`/api/events?from=${van}&to=${van + 60 * 864e5}`);
      toon("Komende twee maanden", rijen.length ? `<ul class="feature-list">${rijen.slice(0, 200).map((e) => `<li><span class="grow">${esc(e.title)}<small>${esc([dag(e.occurrence_start), !e.all_day && tijd(e.occurrence_start), e.location].filter(Boolean).join(" · "))}</small></span></li>`).join("")}</ul>` : "<p>Er staat niets gepland.</p>", begin);
    }
    async function album(d) {
      const fotos = await api(`/api/photos?album=${d.resource_id}&limit=500`);
      toon(d.name, fotos.length ? `<div class="photo-grid">${fotos.map((p) => `<a class="ph" href="/api/photos/${p.id}/${p.is_video ? "original" : "beeld"}" target="_blank" rel="noopener"><img src="/api/photos/${p.id}/thumb" alt="${esc(p.filename ?? "Foto")}" loading="lazy"></a>`).join("")}</div>` : "<p>Dit album is leeg.</p>", begin);
    }
    // Kom je terug bij het tabblad, dan zie je wat er intussen bij kwam. Niet terwijl je iets typt.
    document.addEventListener("visibilitychange", () => { if (!document.hidden && !dialog.open && !main.querySelector("input:focus, textarea:focus")) probeer(nu); });
    probeer(begin);
  }
  zetGasten(() => ({ nodigUit }));
  return { nodigUit, scherm, show: (naam) => { if (naam === "gasten") laad(); } };
}

/** Hoe dit onderdeel in de app komt: zie index.js. */
export const onderdeel = { maak: createGasten, instellingen: (d, naam) => d.show(naam) };
