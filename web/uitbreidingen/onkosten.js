import { icoon } from "/shared/iconen.js";
import { deelScherm, keus, leeg } from "/shared/deelscherm.js";
import { schermHoogte } from "/shared/schermhoogte.js";
import { euro, kilometers, leesEuro } from "/shared/werkgetallen.js";
import { erbij, kiesBon } from "./onkosten/erbij.js";
import { hoeWerktHet, instellen } from "./onkosten/instellen.js";
import { maakUitbetalen } from "./onkosten/uitbetalen.js";

export const onderdeel = { maak: createOnkosten, stijl: true };
const SOORT = { "": "Kies een soort", reizen: "Reizen", vervoer: "Vervoer", eten: "Eten en drinken", kantoor: "Kantoor", software: "Software", telefoon: "Telefoon en internet", opleiding: "Opleiding", inkoop: "Inkoop en materiaal", reclame: "Reclame", anders: "Anders" };
const ID = /^[0-9a-f-]{36}$/, dag = (d) => new Date(`${d}T12:00:00`).toLocaleDateString("nl-NL", { day: "numeric", month: "short", year: "numeric" });

/** Onkosten (src/onkosten). Adressen: #deel/onkosten, #deel/onkosten/<id>, #deel/onkosten/beslissen en #deel/onkosten/uitbetalen/<wie>. */
export function createOnkosten(kit) {
  const { root, api, esc, melding, delen } = kit, TABS = [["", "Van mij"], ["beslissen", "Goedkeuren"], ["uitbetalen", "Uitbetalen"]], ds = deelScherm(kit, { id: "onkosten", titel: "Onkosten", delen: TABS, tandwiel: () => probeer(() => instellen(ctx)) }), { $, vak, dlg, ga } = ds;
  const zet = (url, method, body) => api(`/api/onkosten${url}`, { method, body }), st = { sub: "", stand: null, deze: null }; let beurt = 0, klok;
  $(".ds-tandwiel").insertAdjacentHTML("beforebegin", `<button type="button" class="ghost icoonknop ok-erbij" aria-label="Onkosten indienen">${icoon("plus")}</button>`);
  const probeer = async (doe) => { try { await doe(); } catch (e) { melding(e.message); } };
  const knop = (doe, ic, tekst, klas = "ghost") => `<button type="button" class="${klas}" data-doe="${doe}">${icoon(ic)}${tekst}</button>`;
  const STAND = { concept: "Nog niet ingediend", gevraagd: "Wacht op een antwoord", goed: "Goedgekeurd", nee: "Niet goedgekeurd", betaald: "Overgemaakt" };
  const standVan = (r) => (r.stand === "betaald" ? `Overgemaakt op ${dag(r.betaald)}` : r.stand === "goed" ? (r.met === "zaak" ? "Goedgekeurd, betaald door de zaak" : "Goedgekeurd, krijg je nog terug") : STAND[r.stand]);
  /** Eén regel: wat, wanneer en hoeveel. Vraagt hij nog iets van je, dan valt dat op. */
  const regel = (r, sub) => `<li><a class="file-row" href="#deel/onkosten/${r.id}"><span class="tegel">${icoon({ km: "kaart", zonder: "schrijf" }[r.soort] ?? "bon")}</span><span class="grow"><b>${esc(r.titel || (r.soort === "km" ? "Kilometers" : "Nieuwe onkosten"))}</b><small>${sub ?? [r.datum ? dag(r.datum) : "", r.meters ? `${kilometers(r.meters)} km` : ""].filter(Boolean).join(" · ")}</small></span><span class="ok-geld">${r.bedrag === null ? "" : euro(r.bedrag)}</span></a></li>`;
  const ctx = { ds, zet, esc, melding, delen, dlg, ga, st, regel, dag, teken: () => teken() }, uit = maakUitbetalen(ctx); $(".ok-erbij").onclick = () => erbij(ctx);

  // ───────── De lijsten ─────────
  async function mijn() {
    const s = st.stand, p = ds.bladen(s.items, ds.past(66, s.krijgt ? 330 : 280));
    if (!s.items.length) return leeg("bon", s.eigenaar && !s.beslist ? "Dien hier in wat je zelf voor de zaak betaalde. Heb je medewerkers, dan dienen zij hier hun bonnetjes in." : "Heb je iets voor de zaak betaald? Maak een foto van de bon, dan krijg je het terug.", knop("erbij", "plus", "Onkosten indienen", "primary") + `<button type="button" class="link" data-doe="hoe">Hoe werkt dit?</button>`);
    return `${s.krijgt ? `<p class="ok-krijgt">${icoon("ophalen")}<span>Je krijgt nog <b>${euro(s.krijgt)}</b> terug.</span></p>` : ""}<ul class="file-list">${p.deze.map((r) => regel(r, [r.datum ? dag(r.datum) : "", ["concept", "nee"].includes(r.stand) ? `<span class="ok-nu">${standVan(r)}</span>` : r.stand === "goed" && r.met !== "zaak" ? "Krijg je nog terug" : standVan(r)].filter(Boolean).join(" · "))).join("")}</ul>${p.knoppen}`;
  }
  async function beslissen() {
    const r = await zet("/beslissen", "GET"), p = ds.bladen(r.items, ds.past(66, 330)), sub = (i, extra = "") => [esc(i.wie.naam), i.datum ? dag(i.datum) : "", extra].filter(Boolean).join(" · ");
    return `${r.items.length ? `<ul class="file-list">${p.deze.map((i) => regel(i, sub(i))).join("")}</ul>${p.knoppen}` : leeg("goed", "Er wacht niets op je.")}
      ${r.eerder.length ? `<details class="fold" data-nofold><summary>Eerder beslist</summary><ul class="file-list">${r.eerder.slice(0, 5).map((i) => regel(i, sub(i, STAND[i.stand]))).join("")}</ul></details>` : ""}`;
  }

  // ───────── Invullen ─────────
  const bonKnop = (r) => (r.bon ? `<button type="button" class="ghost ok-bon" data-doe="bon">${icoon("oog")}<span class="grow">${esc(r.bon.naam)}</span></button>` : "");
  const dubbel = (d) => (d ? `<p class="ok-let">${icoon("let-op")}<span>${d.vanMij ? `Dit lijkt op <a href="#deel/onkosten/${d.id}">iets dat je al indiende</a> op dezelfde dag, met hetzelfde bedrag.` : `<a href="#deel/onkosten/${d.id}">${esc(d.wie)} diende al iets in</a> van dezelfde dag, met hetzelfde bedrag.`}</span></p>` : "");
  const bedragVeld = (c) => (c === null ? "" : euro(c, false));
  function formulier(r) {
    const waarvoor = `<label>Waarvoor<input name="omschrijving" maxlength="500" autocomplete="off" value="${esc(r.omschrijving)}" placeholder="Bijvoorbeeld lunch met een klant"></label><label>Klant of project<input name="project" maxlength="100" autocomplete="off" value="${esc(r.project)}" placeholder="Mag leeg blijven"></label>`, datum = `<label>Dag<input type="date" name="datum" value="${r.datum ?? ""}"></label>`;
    const boven = `${r.stand === "nee" ? `<p class="ok-let">${icoon("bericht")}<span><b>${esc(r.door ?? "")}</b>: ${esc(r.reden)}</span></p>` : ""}${dubbel(r.dubbel)}`;
    if (r.soort === "km") return `<form class="ok-form" id="okForm">${boven}${r.ritten.length ? `<div class="ds-chips" data-geen-icoon aria-label="Eerdere ritten" role="group">${r.ritten.map((x, i) => `<button type="button" data-rit="${i}">${esc([x.van, x.naar].filter(Boolean).join(" – "))}</button>`).join("")}</div>` : ""}
      <div class="ok-twee"><label>Van<input name="van" maxlength="200" autocomplete="off" value="${esc(r.van)}" placeholder="Bijv. kantoor"></label><label>Naar<input name="naar" maxlength="200" autocomplete="off" value="${esc(r.naar)}" placeholder="Bijv. Utrecht"></label></div>
      <div class="ok-twee"><label>Kilometers, enkele reis<input name="km" inputmode="decimal" maxlength="8" value="${r.meters ? kilometers(r.meters / (r.retour ? 2 : 1)) : ""}" placeholder="Bijv. 32,5"></label>${datum}</div><label class="check"><input type="checkbox" name="retour" ${r.retour ? "checked" : ""}> Heen en terug</label>${waarvoor}<p class="ok-som" aria-live="polite"></p>${onder(r)}</form>`;
    return `<form class="ok-form" id="okForm">${boven}${bonKnop(r)}${r.leest ? `<p class="muted" data-leest>${"We lezen de bon nog. Je kunt het ook zelf invullen."}</p>` : ""}${r.munt ? `<p class="ok-let">${icoon("let-op")}<span>${`Deze bon is in ${esc(r.munt)}. Vul in hoeveel euro er van je rekening ging.`}</span></p>` : ""}
      <div class="ok-twee"><label>Bedrag<input name="bedrag" inputmode="decimal" maxlength="12" value="${bedragVeld(r.bedrag)}" placeholder="Bijv. 45,37"></label><label>Waarvan btw<input name="btw" inputmode="decimal" maxlength="12" value="${bedragVeld(r.btw)}" placeholder="Bijv. 7,87"></label></div>
      <div class="ok-twee">${datum}<label>Gekocht bij<input name="winkel" maxlength="100" autocomplete="off" value="${esc(r.winkel)}" placeholder="Bijv. hotel"></label></div>
      <div class="ok-twee">${keus("categorie", "Soort", Object.entries(SOORT), r.categorie)}${keus("met", "Betaald met", [["eigen", "Eigen geld"], ["zaak", "Pas van de zaak"]], r.met)}</div>${waarvoor}${onder(r)}</form>`;
  }
  const onder = (r) => `<p class="error" role="alert"></p><div class="ok-knoppen">${knop("weg", "prullenbak", "Weggooien")}${r.soort === "zonder" ? knop("alsnog", "camera", "Bon erbij") : ""}<span class="grow"></span><button class="primary">${icoon("verzonden")}Indienen</button></div>`;
  const getal = (s, wat) => { const m = /^(\d{1,4})(?:[.,](\d))?$/.exec(s.trim().replace(/\s*km$/i, "")); if (!m) throw new Error(wat); return Number(m[1]) * 1000 + Number(m[2] ?? 0) * 100; };
  function velden(f) {
    const uit_ = { datum: f.datum.value || null, omschrijving: f.omschrijving.value, project: f.project.value };
    if (f.km) return { ...uit_, van: f.van.value, naar: f.naar.value, retour: f.retour.checked, meters: f.km.value.trim() ? getal(f.km.value, "Vul de kilometers in als 32 of 32,5") : null };
    return { ...uit_, bedrag: f.bedrag.value.trim() ? leesEuro(f.bedrag.value) : null, btw: f.btw.value.trim() ? leesEuro(f.btw.value) : null, winkel: f.winkel.value, categorie: f.categorie.value, met: f.met.value };
  }
  /** Wat de rit oplevert, terwijl je typt. */
  function som(form) {
    const p = $(".ok-som", form); if (!p) return; let m = 0; try { m = getal(form.km.value, "") * (form.retour.checked ? 2 : 1); } catch { /* nog niet af */ }
    p.textContent = m ? `${kilometers(m)} km keer ${euro(st.deze.tarief)} is ${euro(Math.round((m * st.deze.tarief) / 1000))}` : "";
  }
  /** Je hoeft niet zelf te bewaren: wat je invult blijft staan, ook als je iets anders gaat doen. */
  function bewaar(form) { clearTimeout(klok); const id = st.deze.id; klok = setTimeout(async () => { if (!form.isConnected) return; try { await zet(`/${id}`, "PATCH", velden(form.elements)); } catch { /* nog niet af: bij Indienen zeggen we wat er mist */ } }, 600); }
  async function indienen(form) {
    const k = $("button.primary", form); k.disabled = true; clearTimeout(klok);
    try { const r = await zet(`/${st.deze.id}/indienen`, "POST", velden(form.elements)); melding(r.stand === "goed" ? (r.met === "zaak" ? "Ingediend en goedgekeurd." : "Goedgekeurd. Het staat bij wat je terugkrijgt.") : `Ingediend bij ${r.beslissers.join(" of ")}.`); vervang(""); }
    catch (e) { k.disabled = false; $(".error", form).textContent = e.message; }
  }
  /** De bon is intussen gelezen: alleen invullen wat nog leeg is. */
  async function gelezen() {
    const form = $("#okForm"), r = await zet(`/${st.deze.id}`, "GET"); if (!form?.isConnected || r.id !== st.deze?.id) return false; if (r.leest) return true;
    st.deze = r; $("[data-leest]", form)?.remove(); for (const [n, w] of [["bedrag", bedragVeld(r.bedrag)], ["btw", bedragVeld(r.btw)], ["datum", r.datum ?? ""], ["winkel", r.winkel]]) if (!form[n].value && w) form[n].value = w; return false;
  }
  delen.verversen.houdBij(() => st.zichtbaar && !!$("[data-leest]"), gelezen);

  // ───────── Bekijken en beslissen ─────────
  function toon(r) {
    const rij = (naam, w) => (w ? `<dt>${naam}</dt><dd>${w}</dd>` : ""), m = r.mag, stand = r.vanMij ? (r.stand === "gevraagd" ? `Wacht op ${esc(r.beslissers.join(" of "))}` : standVan(r)) : { gevraagd: "Wacht op jou", goed: r.met === "zaak" ? "Goedgekeurd, betaald door de zaak" : "Goedgekeurd, nog over te maken" }[r.stand] ?? standVan(r);
    const wie = r.stand === "goed" || r.stand === "nee" ? (r.door ? `Door ${esc(r.door)}` : r.stand === "goed" ? "Vanzelf, volgens de regels" : "") : r.stand === "betaald" && r.betaaldDoor ? `Door ${esc(r.betaaldDoor)}` : "";
    return `<article class="ok-toon"><p class="ok-bedrag">${euro(r.bedrag ?? 0)}</p><h2>${esc(r.soort === "km" ? [r.van, r.naar].filter(Boolean).join(" – ") : r.titel)}</h2>
      <p class="ok-stand">${icoon({ goed: "goed", betaald: "goed", nee: "mis" }[r.stand] ?? "klok")}<span>${stand}${wie ? `<small>${wie}</small>` : ""}${r.reden ? `<small>${esc(r.reden)}</small>` : ""}</span></p>${dubbel(r.dubbel)}
      ${r.bon ? bonKnop(r) : r.soort === "zonder" ? `<p class="ok-let">${icoon("let-op")}<span>Hier is geen bon bij.</span></p>` : ""}
      <dl class="ok-feiten">${rij("Van", r.vanMij ? "" : esc(r.wie.naam))}${rij("Dag", r.datum && dag(r.datum))}${rij("Kilometers", r.meters && `${kilometers(r.meters)}${r.retour ? ", heen en terug" : ""}, ${euro(r.tarief)} per km`)}${rij("Waarvoor", esc(r.omschrijving))}${rij("Klant of project", esc(r.project))}${rij("Btw", r.btw && euro(r.btw))}${m.beslissen ? "" : rij("Soort", r.categorie && SOORT[r.categorie])}${rij("Betaald met", r.met === "zaak" ? "Pas van de zaak" : r.soort === "km" ? "" : "Eigen geld")}</dl>
      ${m.beslissen ? keus("categorie", "Soort", Object.entries(SOORT).slice(1), r.categorie) : ""}
      <div class="ok-knoppen">${m.beslissen ? `${knop("nee", "sluit", "Niet goed")}<span class="grow"></span>${knop("goed", "vink", "Goedkeuren", "primary")}` : ""}${r.vanMij && r.stand === "gevraagd" ? knop("intrekken", "terugdraai", "Terugtrekken") : ""}${m.terug && r.stand !== "betaald" ? knop("terug", "terugdraai", r.vanMij ? "Weer aanpassen" : "Besluit terugnemen") : ""}</div></article>`;
  }
  async function besluit(body, tekst) {
    const id = st.deze.id, r = await zet(`/${id}/besluit`, "POST", body); melding(tekst, async () => { await zet(`/${id}/terug`, "POST", {}); ga(id); }); vervang(r.volgende ?? "beslissen");
  }
  /** Naar het volgende, zonder dat Terug door alles wat al klaar is heen gaat. */
  const vervang = (sub) => { history.replaceState(history.state, "", `#deel/onkosten/${sub}`); return show(sub); };
  const doe = {
    erbij: () => erbij(ctx), hoe: () => hoeWerktHet(ctx), bon: () => delen.bestanden.view({ id: st.deze.bon.adres, isMap: false, ...st.deze.bon }),
    weg: async () => { clearTimeout(klok); const r = st.deze, w = await zet(`/${r.id}`, "DELETE"); melding(w.bestand ? "Weggegooid. De bon staat nog in Bestanden." : "Weggegooid."); await vervang(""); },
    alsnog: () => { const r = st.deze; ds.venster(`<h3>Bon toevoegen</h3><ul class="files-acts">${[["scan", "camera", "Foto van de bon"], ["toestel", "bestand", "Bestand van dit apparaat"], ["cloud", "map", "Uit Bestanden"]].map(([id, ic, naam]) => `<li><button type="button" class="meer-row" data-bij="${id}">${icoon(ic)}<span class="grow">${naam}</span></button></li>`).join("")}</ul>`);
      dlg.querySelector(".files-acts").onclick = (e) => { const b = e.target.closest("[data-bij]"); if (b) probeer(() => kiesBon(ctx, b.dataset.bij, async (bestand) => { await zet(`/${r.id}/bon`, "PUT", { bestand }); st.deze = null; await teken(); })); }; },
    intrekken: async () => { await zet(`/${st.deze.id}/intrekken`, "POST", {}); await teken(); }, terug: async () => { await zet(`/${st.deze.id}/terug`, "POST", {}); await teken(); },
    goed: () => besluit({ goed: true, categorie: $("[name=categorie]").value }, "Goedgekeurd."),
    nee: () => ds.venster(`<h3>Niet goedkeuren</h3><label>Waarom niet?<textarea name="reden" rows="3" maxlength="500" required placeholder="Bijvoorbeeld: zet erbij voor welke klant dit was"></textarea></label><p class="muted">${esc(st.deze.wie.naam)} krijgt dit te lezen en kan het verbeteren.</p>`, (f) => besluit({ goed: false, reden: f.reden.value }, "Niet goedgekeurd."), { knop: "Versturen" }),
  };

  // ───────── Tekenen ─────────
  function tabs() {
    const s = st.stand, zie = { "": true, beslissen: s.beslist, uitbetalen: s.betaalt }, n = Object.values(zie).filter(Boolean).length;
    for (const a of root.querySelectorAll(".ds-delen a")) { const id = a.dataset.deel, aantal = s.open[id] ?? 0; a.hidden = !zie[id]; a.innerHTML = `${TABS.find((t) => t[0] === id)[1]}${aantal ? `<b class="ok-tel">${aantal}</b>` : ""}`; } if (n < 2) $(".ds-delen").hidden = true;
  }
  async function teken() {
    const mij = ++beurt, [deel, ding] = st.sub.split("/"), id = ID.test(deel) ? deel : null, wie = deel === "uitbetalen" && ding ? Number(ding) : null, form = $("#okForm"); let html, titel = "Onkosten", mis = false;
    if (form && id && st.deze?.id === id) return; // wie aan het invullen is, houdt zijn formulier
    try {
      const [s, r] = await Promise.all([zet("", "GET"), id ? zet(`/${id}`, "GET") : wie ? uit.persoon(wie) : null]); if (mij !== beurt) return; st.stand = s; st.deze = id ? r : r?.deze ?? null;
      html = id ? (r.mag.wijzigen ? formulier(r) : toon(r)) : wie ? r.html : deel === "beslissen" ? await beslissen() : deel === "uitbetalen" ? await uit.lijst() : await mijn(); if (id) titel = r.mag.wijzigen ? (r.soort === "km" ? "Kilometers" : "Onkosten indienen") : "Onkosten"; if (wie) titel = r.titel;
    } catch (e) { mis = true; html = leeg("fout", esc(navigator.onLine ? e.message : "Geen verbinding. Probeer het straks opnieuw.")); }
    if (mij !== beurt) return;
    ds.kop(id || wie ? "" : deel, titel, !!(id || wie)); if (!id && !wie && !mis) tabs(); $(".ok-erbij").hidden = !!(id || wie) || !!deel;
    vak.innerHTML = html; const f = $("#okForm"); if (f) som(f);
  }
  vak.addEventListener("click", async (e) => {
    const b = e.target.closest("[data-doe],[data-blad],[data-rit],[data-kopie],[data-terugzetten]"); if (!b) return; const d = b.dataset;
    if (d.blad) { ds.blad += Number(d.blad); return teken(); }
    if (d.kopie) return navigator.clipboard.writeText(d.kopie).then(() => { b.innerHTML = icoon("vink"); }, () => {});
    if (d.rit) { const x = st.deze.ritten[d.rit], f = $("#okForm"); f.van.value = x.van; f.naar.value = x.naar; f.km.value = kilometers(x.meters); f.retour.checked = !!x.retour; som(f); return bewaar(f); }
    b.disabled = true; await probeer(() => (d.terugzetten ? uit.terug(b) : doe[d.doe]())); b.disabled = false;
  });
  vak.addEventListener("input", (e) => { const f = e.target.form; if (f?.id === "okForm") { som(f); bewaar(f); } });
  vak.addEventListener("submit", (e) => { e.preventDefault(); if (e.target.id === "okForm") indienen(e.target); else if (e.target.id === "okBetaal") uit.betaald(e.target, st.deze); });
  async function show(sub = "") { if (sub !== st.sub) { ds.blad = 0; st.deze = null; vak.innerHTML = ""; } st.sub = sub; await teken(); if (ID.test(sub)) document.querySelector("#tab-deel").scrollTop = 0; }
  let hoog = schermHoogte(); addEventListener("resize", () => { if (st.zichtbaar && !ID.test(st.sub) && Math.abs(schermHoogte() - hoog) > 40) { hoog = schermHoogte(); teken(); } });
  return { show: (sub) => { st.zichtbaar = true; return show(sub); }, leave: () => { st.zichtbaar = false; }, ververs: () => teken() };
}
