import { icoon } from "/shared/iconen.js";
import { chips, deelScherm, keus, leeg, vink } from "/shared/deelscherm.js";
import { maakWeergavekiezer } from "/shared/weergavekiezer.js";
import { weergaveVan } from "/shared/weergavevan.js";
import { schermHoogte } from "/shared/schermhoogte.js";
import { dagTekst, standTekst, wat } from "/shared/papier.js";
import { erbij } from "./papieren/erbij.js";
import { hoeWerktHet, instellen } from "./papieren/instellen.js";

export const onderdeel = { maak: createPapieren, stijl: true };
const WEERGAVEN = {
  soort: { naam: "Per soort", uitleg: "Contracten bij contracten, polissen bij polissen", icoon: "map" }, afzender: { naam: "Per afzender", uitleg: "Alles van één bedrijf bij elkaar", icoon: "personen" },
  eind: { naam: "Op einddatum", uitleg: "Wat het eerst afloopt bovenaan", icoon: "klok" }, nieuw: { naam: "Nieuwste eerst", uitleg: "Op de datum van het papier", icoon: "lijst" },
};
/** Termijnen om uit te kiezen. Staat er in een papier iets anders, dan komt die erbij. */
const TERMIJN = { "1d": "1 dag", "14d": "14 dagen", "30d": "30 dagen", "1m": "1 maand", "2m": "2 maanden", "3m": "3 maanden", "6m": "6 maanden", "12m": "1 jaar" }, PER = { "": "", maand: "per maand", kwartaal: "per kwartaal", jaar: "per jaar" };
const NIEUW = /^[0-9a-f-]{36}$/;

/** Papieren (src/papieren): contracten, polissen en brieven bij elkaar. Adressen: #deel/papieren, #deel/papieren/nakijken en #deel/papieren/<id>. */
export function createPapieren(kit) {
  const { root, api, esc, melding, delen } = kit, ds = deelScherm(kit, { id: "papieren", titel: "Papieren", delen: [], tandwiel: () => instellen(ctx) }), { $, vak, dlg, ga } = ds;
  const zet = (url, method, body) => api(`/api/papieren${url}`, { method, body }), st = { sub: "", q: "", soort: "", deze: null, map: undefined, vuil: false }; let beurt = 0, klok;
  const vorm = weergaveVan({ id: "papieren", weergaven: WEERGAVEN, standaard: "soort" });
  $(".ds-tandwiel").insertAdjacentHTML("beforebegin", `<button type="button" class="ghost pa-weergave" id="papierWeergave"></button><button type="button" class="ghost icoonknop pa-erbij" aria-label="Papier toevoegen">${icoon("plus")}</button>`);
  const kiezer = maakWeergavekiezer({ knop: $(".pa-weergave"), id: "papierWeergaveDlg", weergaven: WEERGAVEN }); $(".pa-weergave").onclick = () => kiezer.kies(vorm.nu(), (w) => { vorm.kies(w); ds.blad = 0; teken(); });
  const ctx = { ds, api, zet, esc, melding, delen, vak, dlg, ga, klaar: (id) => (location.hash === `#deel/papieren/${id}` ? teken() : ga(id)), teken: () => teken() };
  $(".pa-erbij").onclick = () => erbij(ctx);
  const termijn = (t) => TERMIJN[t] ?? (/^\d+[dwm]$/.test(t) ? { d: (n) => `${n} dagen`, w: (n) => (n === 1 ? "1 week" : `${n} weken`), m: (n) => `${n} maanden` }[t.at(-1)](Number(t.slice(0, -1))) : "");
  const keuzeUit = (lijst, nu, maak) => [...lijst, ...(nu && !lijst.includes(nu) ? [nu] : [])].map((t) => [t, maak(t)]);
  const knop = (doe, ic, tekst, klas = "ghost") => `<button type="button" class="${klas}" data-doe="${doe}">${icoon(ic)}${tekst}</button>`, naamVan = (p) => esc(p.titel || p.soorten?.find((s) => s.id === p.soort)?.naam || p.naam);

  // ───────── De lijst ─────────
  const regel = (p, sub, attr = "", ic = "") => `<li><a class="file-row" href="#deel/papieren/${p.id}"${attr}>${ic ? `<span class="tegel${ic === "klok" ? " let" : ""}">${icoon(ic)}</span>` : ""}<span class="grow"><b>${esc(p.titel || st.namen.get(p.soort) || p.naam)}</b><small>${sub}</small></span></a></li>`;
  async function overzicht() {
    const v = vorm.nu(); kiezer.toon(v); let n = ds.past(66, 310, 30);
    const vraag = () => zet(`?${new URLSearchParams({ sorteer: v, aantal: n, vanaf: ds.blad * n, ...(st.q ? { q: st.q } : {}), ...(st.soort ? { soort: st.soort } : {}) })}`, "GET"); let r = await vraag();
    st.namen = new Map(r.namen.map((s) => [s.id, s.naam])); const begin = !st.q && !ds.blad && !st.soort, straks = begin ? r.straks.filter((p) => !r.items.some((i) => i.id === p.id)).slice(0, 3) : [];
    // Wat erboven staat neemt ruimte in: dan passen er minder regels onder.
    const boven = (begin && r.nakijken ? 1 : 0) + straks.length; if (boven && !matchMedia("(min-width: 901px)").matches) { n = Math.max(3, n - boven); r.items = r.items.slice(0, n); }
    if (ds.blad && !r.items.length) { ds.blad = 0; return overzicht(); }
    const groep = (p) => (v === "soort" ? st.namen.get(p.soort) : v === "afzender" ? p.afzender || "Afzender onbekend" : ""), rijen = []; let vorige = null;
    for (const p of r.items) { const g = st.soort ? "" : groep(p); if (g && g !== vorige) rijen.push(`<li class="pa-kop"><h3>${esc(g)}</h3></li>`); vorige = g; rijen.push(regel(p, (p.aandacht ? [`<span class="pa-nu">${standTekst(p)}</span>`, esc(p.afzender)] : [v === "afzender" ? "" : esc(p.afzender), standTekst(p) || (p.datum ? dagTekst(p.datum) : "")]).filter(Boolean).join(" · "))); }
    const soorten = Object.keys(r.soorten), leegte = st.q ? leeg("zoek", "Niets gevonden.") : r.nakijken || r.lezen ? "" : leeg("archief", "Scan een contract, polis of garantiebewijs, of kies er een uit Bestanden. Wat in je mail binnenkomt vinden we zelf.", knop("erbij", "plus", "Papier toevoegen", "primary") + `<button type="button" class="link" data-doe="hoe">Hoe werkt dit?</button>`);
    const totaal = Object.values(r.soorten).reduce((a, b) => a + b, 0);
    return `${totaal || st.q ? `<input type="search" name="q" placeholder="Zoeken in je papieren" aria-label="Zoeken in je papieren" autocomplete="off" maxlength="200" value="${esc(st.q)}">` : ""}
      ${begin && r.nakijken ? `<ul class="file-list pa-nakijken"><li><button type="button" class="file-row" data-doe="nakijken"><span class="tegel">${icoon("vink")}</span><span class="grow"><b>${r.nakijken === 1 ? "Eén papier nakijken" : `${r.nakijken} papieren nakijken`}</b><small>Klopt het, dan bergen we het op</small></span>${icoon("rechts")}</button></li></ul>` : ""}
      ${begin && r.lezen ? `<p class="muted ds-uitleg">${r.lezen === 1 ? "Eén scan wordt nog gelezen. Hij staat hier zo." : `${r.lezen} scans worden nog gelezen. Ze staan hier zo.`}</p>` : ""}
      ${straks.length ? `<ul class="file-list pa-straks">${straks.map((p) => regel(p, [standTekst(p), esc(p.afzender)].filter(Boolean).join(" · "), "", "klok")).join("")}</ul>` : ""}
      ${soorten.length > 1 && !st.q && v !== "soort" || st.soort ? chips("soort", [["", "Alles"], ...r.namen.filter((s) => r.soorten[s.id]).map((s) => [s.id, esc(s.naam)])], st.soort) : ""}
      ${rijen.length ? `<ul class="file-list">${rijen.join("")}</ul>${ds.bladen([], n, r.totaal).knoppen}` : leegte}`;
  }

  // ───────── Nakijken en verbeteren ─────────
  /** De velden van een papier: bij het nakijken en bij Wijzigen. */
  function velden(p) {
    const dag = (naam, label, w) => `<label>${label}<input type="date" name="${naam}" value="${w ?? ""}"></label>`;
    return `<label>Van wie<input name="afzender" maxlength="100" value="${esc(p.afzender)}" list="papierNamen" autocomplete="off" placeholder="Bijvoorbeeld je verzekeraar"></label><datalist id="papierNamen">${p.namen.map((n) => `<option value="${esc(n)}">`).join("")}</datalist>
      <div class="pa-twee">${keus("soort", "Soort", p.soorten.map((s) => [s.id, esc(s.naam)]), p.soort)}<label>Wat is het<input name="titel" maxlength="150" value="${esc(p.titel)}" autocomplete="off" placeholder="Bijv. Woonpolis"></label></div>
      <div class="pa-twee">${dag("datum", "Datum van het papier", p.datum)}${dag("eind", "Loopt tot en met", p.eind)}</div>
      <div class="pa-twee" data-loopt>${keus("verlengt", "Als je niets doet", keuzeUit(["", "1m", "3m", "12m"], p.verlengt, (t) => (t ? `Loopt door met ${termijn(t)}` : "Stopt het vanzelf")), p.verlengt)}${keus("opzeg", "Opzegtermijn", keuzeUit(["", "1d", "14d", "30d", "1m", "2m", "3m"], p.opzeg, (t) => (t ? termijn(t) : "Geen")), p.opzeg)}</div>`;
  }
  const extra = (p) => `<div class="pa-twee"><label>Nummer<input name="kenmerk" maxlength="100" value="${esc(p.kenmerk)}" autocomplete="off" placeholder="Bijv. polisnummer"></label><label>Seintje, dagen vooraf<input type="number" name="vooraf" min="0" max="365" inputmode="numeric" value="${p.vooraf ?? ""}" placeholder="${p.standaardVooraf}"></label></div>
    <div class="pa-twee"><label>Bedrag<input name="bedrag" inputmode="decimal" maxlength="14" value="${p.bedrag === null ? "" : (p.bedrag / 100).toLocaleString("nl-NL", { minimumFractionDigits: 2, useGrouping: false })}" placeholder="Bijv. 18,45"></label>${keus("per", "Hoe vaak", [["", "Eén keer"], ["maand", "Per maand"], ["kwartaal", "Per kwartaal"], ["jaar", "Per jaar"]], p.per)}</div>
    <label>Notitie<textarea name="notitie" rows="2" maxlength="2000">${esc(p.notitie)}</textarea></label>`;
  function uit(f) {
    const geld = f.bedrag.value.trim().replace(/[€\s]/g, ""), m = /^(\d{1,3}(?:[.,]\d{3})*|\d{1,9})(?:[.,](\d{1,2}))?$/.exec(geld); if (geld && !m) throw new Error("Vul het bedrag in als 18,45");
    return { afzender: f.afzender.value, soort: f.soort.value, titel: f.titel.value, datum: f.datum.value || null, eind: f.eind.value || null, verlengt: f.eind.value ? f.verlengt.value : "", opzeg: f.eind.value ? f.opzeg.value : "", kenmerk: f.kenmerk.value, notitie: f.notitie.value,
      vooraf: f.vooraf.value === "" ? null : Number(f.vooraf.value), bedrag: geld ? Number(m[1].replace(/[.,]/g, "")) * 100 + Number((m[2] ?? "").padEnd(2, "0")) : null, per: f.per.value };
  }
  const VELD = { soort: "Soort", datum: "Datum", begin: "Begin", eind: "Einddatum", opzeg: "Opzegtermijn", verlengt: "Als je niets doet", bedrag: "Bedrag", kenmerk: "Nummer" };
  const gevonden = (p) => Object.entries(VELD).filter(([v]) => p.waar[v]).map(([v, naam]) => `<dt>${naam}</dt><dd>${esc(p.waar[v])}</dd>`).join("");
  /** Waar het straks staat en wanneer je het weer ziet, in gewone zinnen. */
  function straksTekst(p, plan) {
    const waar = st.map !== undefined ? st.mapNaam : plan.pad.join(" / ") || "Bestanden", s = plan.stand, dag = s.uiterlijk, vanaf = dag && new Date(Date.parse(`${dag}T12:00:00Z`) - plan.vooraf * 864e5).toISOString().slice(0, 10), nu = new Date().toISOString().slice(0, 10);
    const plek = plan.blijft && st.map === undefined ? `Het bestand blijft staan in ${esc(waar)}.` : `Komt in ${esc(waar)}.`;
    const wanneer = !dag || p.aandachtOp === "nergens" ? "" : vanaf <= nu ? (p.aandachtOp === "taken" ? "Hij komt meteen in Taken." : "Hij staat meteen op Vandaag.") : p.aandachtOp === "taken" ? `Vanaf ${dagTekst(vanaf)} staat hij in Taken.` : `Vanaf ${dagTekst(vanaf)} staat hij op Vandaag.`;
    return `<p>${icoon("map")}<span>${plek}</span></p>${wat(s, st.deze.soort) ? `<p>${icoon("klok")}<span>${wat(s, st.deze.soort)}. ${wanneer}</span></p>` : ""}`;
  }
  function nakijken(p) {
    const g = gevonden(p);
    return `<form class="pa-form" id="papierForm">
      ${p.dubbel ? `<p class="pa-let">${icoon("let-op")}<span>Dit papier heb je misschien al: <a href="#deel/papieren/${p.dubbel.id}">${esc(p.dubbel.titel)}</a>.</span></p>` : ""}
      <button type="button" class="ghost pa-kijk" data-doe="bekijk">${icoon("oog")}<span class="grow">${esc(p.naam)}</span></button>${velden(p)}
      ${p.voorganger ? `<label class="check"><input type="checkbox" name="vervangt" checked> ${p.voorganger.datum ? `Komt in plaats van ${esc(p.voorganger.titel)} van ${dagTekst(p.voorganger.datum, true)}` : `Komt in plaats van ${esc(p.voorganger.titel)}`}</label>` : ""}
      <div class="pa-plan" aria-live="polite">${straksTekst(p, { ...p.plan, stand: p.stand, vooraf: p.vooraf ?? p.standaardVooraf })}</div>
      <details class="fold" data-nofold><summary>Nummer, bedrag en map</summary>${extra(p)}<button type="button" class="ghost" data-doe="map">${icoon("map-in")}Andere map kiezen</button></details>
      ${g ? `<details class="fold" data-nofold><summary>Waar we dit lazen</summary><dl class="pa-waar">${g}</dl></details>` : `<p class="muted ds-uitleg">We konden er weinig in lezen. Vul zelf aan wat je wilt onthouden.</p>`}
      <p class="error" role="alert"></p><div class="pa-knoppen">${knop("hoortniet", "sluit", "Hoort hier niet")}${p.volgende ? knop("later", "klok", "Later") : ""}<span class="grow"></span><button class="primary">${icoon("vink")}Klopt</button></div></form>`;
  }
  const loopt = (form) => { const d = $("[data-loopt]", form); if (d) d.hidden = !form.eind.value; };
  async function plan(form) {
    loopt(form); clearTimeout(klok); const p = st.deze, mij = beurt;
    klok = setTimeout(async () => { try { const b = uit(form.elements), r = await zet(`/${p.id}/plan`, "POST", b); if (mij === beurt && form.isConnected) { st.deze = { ...p, soort: b.soort }; $(".pa-plan", form).innerHTML = straksTekst(p, r); $(".error", form).textContent = ""; } } catch { /* nog niet af: bij Klopt zeggen we wat er mis is */ } }, 350);
  }
  async function goed(form) {
    const p = st.deze, k = $("button.primary", form); k.disabled = true;
    try {
      const [r, hier] = await blijf(zet(`/${p.id}/goed`, "POST", { ...uit(form.elements), ...(st.map === undefined ? {} : { map: st.map }), ...(form.vervangt?.checked ? { vervangt: p.voorganger.id } : {}) }));
      if (!hier) return melding("Bewaard."); st.vuil = false; melding(r.volgende ? "Bewaard. Hier is de volgende." : "Bewaard."); vervang(r.volgende ?? "");
    } catch (e) { k.disabled = false; $(".error", form).textContent = e.message; }
  }
  /** Wacht op de server; geeft ook of je daarna nog op hetzelfde scherm bent. Wie intussen weg is, halen we niet terug. */
  const blijf = async (vraag) => { const s = st.sub, r = await vraag; return [r, st.zichtbaar && st.sub === s]; };
  /** Naar het volgende papier, zonder dat Terug door alles wat al klaar is heen gaat. */
  const vervang = (sub) => { history.replaceState(history.state, "", `#deel/papieren/${sub}`); show(sub); };

  // ───────── Eén papier ─────────
  function toon(p) {
    const soort = p.soorten.find((s) => s.id === p.soort)?.naam ?? "", rij = (naam, w) => (w ? `<dt>${naam}</dt><dd>${w}</dd>` : ""), s = p.stand, geld = p.bedrag === null ? "" : `${(p.bedrag / 100).toLocaleString("nl-NL", { style: "currency", currency: p.valuta })} ${PER[p.per]}`;
    const doet = s.wat === "opzeggen" || s.wat === "doorlopend", klaar = p.soort === "rekening" ? "Betaald" : s.wat === "opzeggen" ? "Laat doorlopen" : "Gezien";
    return `<article class="pa-papier"><h2>${naamVan(p)}</h2><p class="muted">${[esc(p.afzender), esc(soort)].filter(Boolean).join(" · ")}</p>
      ${standTekst(p) ? `<p class="pa-stand${p.aandacht ? " let" : ""}">${icoon(p.aandacht ? "klok" : "vink")}<span>${standTekst(p)}${s.wat === "opzeggen" ? `<small>${`Anders loopt het na ${dagTekst(s.eind, true)} door met ${termijn(p.verlengt)}.`}</small>` : ""}</span></p>` : ""}
      <div class="row-actions pa-acties">${knop("bekijk", "oog", "Openen", "primary")}${doet ? knop("opgezegd", "vink", "Ik heb opgezegd") : ""}${p.aandacht ? knop("gehad", "vink", klaar) : ""}${p.opgezegd || p.vervangen ? knop("terug", "herhaal", p.opgezegd ? "Toch niet opgezegd" : "Loopt toch nog") : ""}${knop("wijzig", "schrijf", "Wijzigen")}</div>
      <dl class="pa-feiten">${rij("Datum", p.datum && dagTekst(p.datum, true))}${rij("Loopt tot en met", p.eind && dagTekst(p.eind, true))}${rij("Als je niets doet", p.eind && (p.verlengt ? `Loopt door met ${termijn(p.verlengt)}` : "Stopt het vanzelf"))}${rij("Opzegtermijn", p.eind && termijn(p.opzeg))}${rij("Nummer", esc(p.kenmerk))}${rij("Bedrag", geld)}${rij("Notitie", esc(p.notitie))}</dl>
      <div class="pa-knoppen">${p.bestand ? `<a class="btn ghost" href="#bestanden${p.document.map ? `/${p.document.map}` : ""}">${icoon("map")}Naar de map</a>` : ""}${p.bericht ? knop("mail", "mail", "Naar de mail") : ""}${knop("weg", "sluit", "Uit Papieren halen")}</div></article>`;
  }
  function wijzig(p) {
    const f = ds.venster(`<h3>Wijzigen</h3>${velden(p)}<details class="fold" data-nofold><summary>Nummer, bedrag en notitie</summary>${extra(p)}</details>`, async (el) => { await zet(`/${p.id}`, "PUT", uit(el)); }, { daarna: () => teken() });
    loopt(f); f.onchange = () => loopt(f);
  }

  // ───────── Tekenen ─────────
  async function teken() {
    const mij = ++beurt, id = NIEUW.test(st.sub) ? st.sub : null; let html, mis = false, titel; if (st.vuil && id && st.deze?.id === id) return;
    try {
      if (id) { const p = await zet(`/${id}`, "GET"); if (mij !== beurt) return; if (st.deze?.id !== id) st.map = undefined; st.deze = p; titel = p.status === "goed" ? "Papieren" : "Nakijken"; html = p.status === "goed" ? toon(p) : p.status === "leest" ? leeg("klok", "Dit papier wordt nog gelezen. Het staat hier zo.") : nakijken(p); }
      else { st.deze = null; html = await overzicht(); }
    } catch (e) { mis = true; html = leeg("fout", esc(e.message)); }
    if (mij !== beurt) return;
    ds.kop("", mis ? "Papieren" : titel, !!id); for (const k of root.querySelectorAll(".pa-weergave,.pa-erbij")) k.hidden = !!id;
    const veld = document.activeElement?.name === "q" && root.contains(document.activeElement) ? document.activeElement : null, w = veld?.value, van = veld?.selectionStart; vak.innerHTML = html;
    if (!id && !$("[name=q]")) $(".pa-weergave").hidden = true;
    if (veld && $("[name=q]")) { const v = $("[name=q]"); v.value = w; v.focus(); v.setSelectionRange(van, van); }
    const form = $("#papierForm"); if (form) loopt(form);
  }
  async function kies() { const [{ eerste }, hier] = await blijf(zet("/nakijken", "GET")); if (!hier) return; if (eerste) vervang(eerste); else { melding("Alles is nagekeken."); vervang(""); } }

  /** Uit Papieren; het bestand zelf blijft. Met Terug komt het papier opnieuw binnen, om na te kijken. */
  const eruit = async (p, tekst) => { const w = await zet(`/${p.id}`, "DELETE"); melding(tekst, async () => ga((await zet("", "POST", w.mail ? { bijlage: w.ding } : { bestand: w.ding })).id)); };
  const doe = {
    erbij: () => erbij(ctx), hoe: () => hoeWerktHet(ctx), nakijken: async () => { const [{ eerste }, hier] = await blijf(zet("/nakijken", "GET")); if (!hier) return; if (eerste) ga(eerste); else await teken(); },
    bekijk: () => delen.bestanden.view(st.deze.document),
    later: () => { st.vuil = false; vervang(st.deze.volgende); },
    hoortniet: async () => { const p = st.deze, [, hier] = await blijf(eruit(p, "Staat niet in Papieren. Het bestand blijft waar het is.")); if (hier) { st.vuil = false; vervang(p.volgende ?? ""); } },
    map: () => delen.bijlagen.kiesMap({ titel: "In welke map?", knop: "Hier neerzetten", klaar: async (map, naam) => { st.map = map; st.mapNaam = naam; st.vuil = true; await plan($("#papierForm")); } }),
    opgezegd: async () => { await zet(`/${st.deze.id}/doe`, "POST", { wat: "opgezegd" }); melding("Genoteerd als opgezegd.", () => doe.terug()); await teken(); },
    gehad: async () => { await zet(`/${st.deze.id}/doe`, "POST", { wat: "gehad" }); melding("Klaar. Loopt het door, dan zie je hem op tijd terug.", () => doe.terug()); await teken(); },
    terug: async () => { await zet(`/${st.deze.id}/doe`, "POST", { wat: "terug" }); await teken(); },
    wijzig: () => wijzig(st.deze), mail: () => { location.hash = `mail/${st.deze.bericht}`; },
    weg: async () => { const [, hier] = await blijf(eruit(st.deze, "Staat niet meer in Papieren. Het bestand blijft in Bestanden.")); if (hier) vervang(""); },
  };
  vak.addEventListener("click", async (e) => {
    const b = e.target.closest("[data-doe],[data-soort],[data-blad]"); if (!b) return;
    if (b.dataset.soort !== undefined) { st.soort = b.dataset.soort; ds.blad = 0; return teken(); }
    if (b.dataset.blad) { ds.blad += Number(b.dataset.blad); return teken(); }
    b.disabled = true; try { await doe[b.dataset.doe](); } catch (err) { melding(err.message); } finally { b.disabled = false; }
  });
  let wacht; vak.addEventListener("input", (e) => {
    if (e.target.name === "q") { clearTimeout(wacht); wacht = setTimeout(() => { st.q = e.target.value.trim(); ds.blad = 0; teken(); }, 250); return; }
    if (e.target.form?.id === "papierForm") { st.vuil = true; plan(e.target.form); }
  });
  vak.addEventListener("submit", (e) => { e.preventDefault(); if (e.target.id === "papierForm") goed(e.target); });
  async function show(sub = "") {
    if (sub !== st.sub) { st.vuil = false; st.map = undefined; } st.sub = sub; if (sub === "nakijken") { try { return await kies(); } catch (e) { vak.innerHTML = leeg("fout", esc(e.message)); return; } }
    if (sub === "") st.deze = null; await teken(); if (NIEUW.test(sub)) document.querySelector("#tab-deel").scrollTop = 0;
  }
  let hoog = schermHoogte(); addEventListener("resize", () => { if (st.zichtbaar && !st.sub && Math.abs(schermHoogte() - hoog) > 40) { hoog = schermHoogte(); teken(); } });
  return { show: (sub) => { st.zichtbaar = true; return show(sub); }, leave: () => { st.zichtbaar = false; clearTimeout(klok); }, ververs: () => ($("#papierForm") ? undefined : teken()), // wie aan het nakijken is, houdt zijn formulier
    /** Een bestand of bijlage in Papieren zetten, vanuit Bestanden of Mail. */
    zetErin: async (wat_) => { const r = await zet("", "POST", wat_); location.hash = `deel/papieren/${r.id}`; } };
}
