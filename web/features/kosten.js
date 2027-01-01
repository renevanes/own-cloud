import { icoon } from "/shared/iconen.js";
import { bytes } from "/shared/weergave.js";
import { foldSections } from "./fold.js";
import { btwVenster, meetelt, verkeerVenster } from "./kostendelen.js";
import { grensKnoppen, grensStand, grensUitleg, grensVraag } from "./kostengrens.js";

const eur = (n) => `€ ${Number(n).toLocaleString("nl-NL", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const invoer = (n) => (n == null ? "" : String(n).replace(".", ","));
/** "12,50" of "12.50" → 12.5; leeg → null; anders een fout. */
const bedrag = (v) => {
  const t = v.trim().replace(/^€\s*/, "");
  if (!t) return null;
  if (!/^\d+([.,]\d{1,2})?$/.test(t)) throw new Error("Vul een bedrag in, bijvoorbeeld 12,50");
  return Number(t.replace(",", "."));
};
const maandNaam = (m) => { const [y, n] = m.split("-").map(Number); return new Date(y, n - 1, 1).toLocaleDateString("nl-NL", { month: "long", year: "numeric" }); };
const dagNaam = (d) => new Date(`${d}T12:00:00`).toLocaleDateString("nl-NL", { day: "numeric", month: "long", year: "numeric" });
const dagen = (n) => `${n} ${n === 1 ? "dag" : "dagen"}`;

/** Kosten: wat je cloud kost, wat iedereen daarvan veroorzaakt, en je grens per maand met een waarschuwing vooraf. */
export function createKosten({ api, esc, section, houdBij }) {
  const root = section("kosten", "Kosten"), fold = {};
  let stand = null;

  const regel = (naam, sub, rechts, extra = "") => `<li><span class="grow">${naam}${sub ? `<small>${sub}</small>` : ""}</span><b class="kosten-bedrag">${rechts}</b>${extra}</li>`;
  const meter = (b, budget, niveau, wat) => `<div class="kosten-meter ${niveau}" role="meter" aria-label="Deel van ${wat}" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${Math.min(100, Math.round((b / budget) * 100))}"><i style="width:${Math.min(100, (b / budget) * 100)}%"></i></div>`;
  const vooruit = (k) => `${k.eindeMaand != null ? `<p>Einde van deze maand: ongeveer ${eur(k.eindeMaand)}</p>` : ""}${k.volgendeVan != null ? `<p>Volgende maand: van ${eur(k.volgendeVan)} tot ${eur(k.volgendeTot)}</p>` : ""}${k.vooruitTekst ? `<p class="muted">${esc(k.vooruitTekst)}</p>` : ""}`;
  const kop = (k, wat) => `<div class="kosten-kop"><p><b>${eur(k.gaatKosten ?? k.bedrag)}</b> ${!k.aanbieders?.length ? "per maand" : k.btw ? "per maand, met btw" : "per maand, zonder btw"}</p>${k.eigenaar ? `<p>Deze maand gaat dit ongeveer kosten.</p>${k.alGebruikt != null ? `<p class="muted">${k.alGebruiktGeschat ? `Al gebruikt, ongeveer ${eur(k.alGebruikt)}` : `Al gebruikt: ${eur(k.alGebruikt)}`}</p>` : ""}${vooruit(k)}${k.leidt ? `<p class="muted">De aanbieder geeft een hoger bedrag. Dat gaat voor. Het is van je hele account daar.</p>` : ""}` : ""}${k.budget != null ? `${meter(k.bedrag, k.budget, k.niveau, wat)}<p class="${k.niveau === "over" ? "error" : "muted"}">${k.niveau === "over" ? `${eur(k.bedrag - k.budget)} boven ${wat} van ${eur(k.budget)}` : `Nog ${eur(k.budget - k.bedrag)} over van ${wat} van ${eur(k.budget)}`}</p>` : ""}`;
  const namen = (l) => l.map(esc).join(" en ");
  /** Waar het bedrag van een maand vandaan komt. */
  const herkomst = (m) => (m.van?.length ? (m.geschat.length ? `Volgens ${namen(m.van)}. De rest rekende je cloud uit.` : `Volgens ${namen(m.van)}`) : m.geschat?.length ? "Uitgerekend door je cloud" : m.verbruikt != null ? "Verbruik volgens je aanbieder" : "Geschat");
  const maanden = (k) => (k.maanden.length ? `<ul class="feature-list">${k.maanden.slice(0, 12).map((m) => (m.maand === k.maand ? regel(maandNaam(m.maand), "Een hele maand, geschat", eur(m.bedrag ?? k.bedrag)) : regel(maandNaam(m.maand), herkomst(m), eur(m.verbruikt ?? m.bedrag)))).join("")}</ul>` : `<p class="muted">Hier zie je straks wat elke maand kostte.</p>`);

  function eigenaar(k, melding) {
    const laag = k.aanbieders.filter((a) => a.dagen != null && a.dagen < 14);
    const deel = (a) => [a.servers === 0 ? "" : `servers ${a.servers == null ? "onbekend" : eur(a.servers)}`, a.opslag === 0 && !a.bytes ? "" : `opslag ${a.opslag == null ? "onbekend" : eur(a.opslag)}${a.bytes ? ` (${bytes(a.bytes)})` : ""}`, a.verkeer === null ? "verkeer onbekend" : a.verkeer ? `verkeer ${eur(a.verkeer)}` : "", a.tijdelijk ? `tijdelijke servers ${eur(a.tijdelijk)}` : "", a.los ? `achtergebleven ${eur(a.los)}` : ""].filter(Boolean).join(", ");
    root.innerHTML = `<h2>Kosten</h2><p class="form-msg ok" role="status">${esc(melding)}</p>
      ${kop(k, "je grens")}
      ${k.totNu != null ? `<p class="muted">${k.totNuGeschat ? `Deze maand tot nu toe ongeveer ${eur(k.totNu)}` : `Deze maand tot nu toe: ${eur(k.totNu)}`}</p>` : ""}
      ${k.schijfMeer ? `<p class="note" data-schijfmeer>Grotere schijven tellen nu mee. Het bedrag kan daardoor hoger zijn. Je betaalt niet meer dan eerst. <button type="button" class="ghost" data-schijfweg>Duidelijk</button></p>` : ""}
      ${k.delen?.schijfOnbekend ? `<p class="muted">Van een schijf is de grootte of de prijs niet bekend. Die telt niet als 25 GB mee.</p>` : k.compleet ? "" : `<p class="muted">Van een deel is de prijs onbekend. Dat telt niet mee.</p>`}</div>
      ${laag.map((a) => `<p class="note">Je tegoed bij ${esc(a.naam)} is genoeg voor nog ${dagen(a.dagen)}. Vul het op tijd aan, anders gaan je servers uit.</p>`).join("")}
      ${grensVraag(k, eur)}<h3 data-state="${grensStand(k, eur)}">Grens per maand</h3>
      <form id="budgetForm" class="form narrow-form"><label>Hooguit per maand, in euro<input name="budget" inputmode="decimal" autocomplete="off" placeholder="Bijvoorbeeld 25" value="${invoer(k.budget)}"><small>Voor alles samen: servers, opslag, verkeer en vaste kosten. Je krijgt een bericht bij 80% en als je erboven komt. Leeg is geen grens.</small></label>${grensUitleg(k, eur)}<p class="error" role="alert"></p><button class="primary">Opslaan</button></form>
      <h3>Per aanbieder</h3>
      ${k.aanbieders.length ? `<ul class="feature-list">${k.aanbieders.map((a) => regel(esc(a.naam), [esc(deel(a)), a.verbruikt != null ? `deze maand verbruikt ${eur(a.verbruikt)}` : a.totNu ? `deze maand ongeveer ${eur(a.totNu)}, uitgerekend` : "", a.tegoed != null ? `tegoed ${eur(a.tegoed)}${a.dagen != null ? `, genoeg voor ${dagen(a.dagen)}` : ""}` : ""].filter(Boolean).join("<br>"), eur(a.bedrag), `<button type="button" class="ghost" data-aanbieder="${esc(a.id)}" aria-label="Verbruik bij ${esc(a.naam)}">Verbruik</button>`)).join("")}</ul>
      <p class="muted">Rechts staat een hele maand, geschat met de <a href="#instellingen/prijzen">prijzen</a> van de aanbieder. Het verbruik geldt voor je hele account daar.</p>` : `<p class="muted">${k.cluster ? "De kosten zijn nog niet bekend. Kijk over een kwartier nog eens." : "Deze cloud draait niet bij een aanbieder die we kennen. Zet wat je betaalt bij Vaste kosten."}</p>`}
      ${k.facturen ? `<h3>Van je aanbieders</h3>${k.facturen.some((f) => f.factuur) ? `<ul class="feature-list">${k.facturen.filter((f) => f.factuur).map((f) => regel(esc(f.naam), [`Factuur van ${dagNaam(f.datum)}`, `Je cloud rekende ${eur(f.gerekend)}`, f.meer ? "Op de factuur staat meer. Dat telt niet mee voor je grens." : "", f.nagekeken ? "" : "Nog niet nagekeken bij Facturen."].filter(Boolean).join("<br>"), eur(f.bedrag), `<a class="btn ghost" href="#werk/inkoop/${esc(f.factuur)}" aria-label="Factuur van ${esc(f.naam)}">Bekijk</a>`)).join("")}</ul>` : `<p class="muted">Er is nog geen factuur van je aanbieders in je mail gevonden.</p>`}<p class="muted">Alles blijft in je eigen cloud. Een factuur verandert het bedrag bovenaan niet.</p>` : ""}
      ${k.soorten ? `<h3>Wat deze maand kost</h3><ul class="feature-list">${k.soorten.map((s) => regel(esc(s.naam), esc(s.hoe), s.bedrag == null ? "Onbekend" : eur(s.bedrag), s.regels?.length ? `<button type="button" class="ghost" data-soort="${esc(s.id)}" aria-label="${esc(s.naam)} per stuk">Bekijk</button>` : "")).join("")}</ul>` : ""}
      ${k.goedkoper ? `<h3 data-state="${k.goedkoperSamen != null ? eur(k.goedkoperSamen) : ""}">Kan het goedkoper?</h3>${k.goedkoper.length ? `<ul class="feature-list">${k.goedkoper.map((g) => regel(esc(g.naam), [esc(g.uitleg), g.eenmalig ? `De verhuizing kost eenmalig ${eur(g.eenmalig)}.` : "", g.terug ? `Terugverdiend na ${g.terug} ${g.terug === 1 ? "maand" : "maanden"}.` : "", g.telt ? "" : g.dag ? "Dit telt niet mee in het bedrag per maand." : "Dit telt niet mee."].filter(Boolean).join(" "), g.scheelt == null ? "Onbekend" : eur(g.scheelt), `<a class="btn ghost" href="${esc(g.naar)}" aria-label="${esc(g.naam)} bekijken">Bekijk</a>`)).join("")}</ul>${k.goedkoperSamen != null ? `<p class="muted">Samen ${eur(k.goedkoperSamen)} per maand. Wat elkaar uitsluit, telt maar één keer.</p>` : ""}` : `<p class="muted">Er is nu niets dat goedkoper kan.</p>`}` : ""}
      ${k.onbekend?.length ? `<h3>Nog niet bekend</h3><ul class="feature-list">${k.onbekend.map((x) => `<li><span class="grow">${esc(x.wat)}<small>${esc(x.doen)}</small></span></li>`).join("")}</ul>` : ""}
      ${k.delen ? `<h3>Wat er meetelt</h3>${meetelt(k, { regel, eur })}` : ""}
      <h3>Per persoon</h3>
      <ul class="feature-list">${k.gebruikers.map((u) => regel(esc(u.name), `${bytes(u.bytes)} bewaard${u.budget != null ? `, <span class="${u.niveau === "over" ? "error" : ""}">budget ${eur(u.budget)}</span>` : ""}`, eur(u.totaal), `<button type="button" class="ghost" data-budget="${u.id}" aria-label="Budget voor ${esc(u.name)}">Budget</button>`)).join("")}</ul>
      <p class="muted">Opslag is verdeeld naar wat iedereen bewaart, de rest gelijk.</p>
      <label class="check"><input type="checkbox" id="kostenZien" ${k.gebruikersZien ? "checked" : ""}> Gebruikers zien hun eigen deel</label>
      <h3 data-state="${k.vast ? eur(k.vast) : ""}">Vaste kosten</h3>
      ${k.posten.length ? `<ul class="feature-list">${k.posten.map((p, i) => regel(esc(p.naam), p.per === "jaar" ? `${eur(p.bedrag)} per jaar` : "", eur(p.per === "jaar" ? p.bedrag / 12 : p.bedrag), `<button type="button" class="ghost" data-weg="${i}" aria-label="${esc(p.naam)} weghalen">${icoon("prullenbak")}</button>`)).join("")}</ul>` : ""}
      <form id="postForm" class="form narrow-form"><label>Wat betaal je nog meer?<input name="naam" maxlength="60" required placeholder="Bijvoorbeeld je domeinnaam"></label><div class="row"><label>Bedrag in euro<input name="bedrag" inputmode="decimal" autocomplete="off" required></label><label>Per<select name="per"><option value="jaar">jaar</option><option value="maand">maand</option></select></label></div><p class="error" role="alert"></p><button class="primary">Toevoegen</button></form>
      ${k.voorstellen?.length ? `<h3>Uit je facturen</h3><ul class="feature-list">${k.voorstellen.map((p, i) => regel(esc(p.naam), p.per === "jaar" ? "Uit je factuur, per jaar" : "Uit je factuur, per maand", eur(p.bedrag), `<button type="button" class="ghost" data-voorstel="${i}" aria-label="${esc(p.naam)} toevoegen">Toevoegen</button>`)).join("")}</ul><p class="muted">Dit komt uit facturen in je mail. Het telt pas mee als je het toevoegt.</p>` : ""}
      <h3>Eerdere maanden</h3>${maanden(k)}`;
    foldSections(root, fold);

    const save = async (body, tekst, url = "/api/kosten") => { await api(url, { method: "PUT", body }); await render(tekst); };
    const op = (id, doe) => { const f = root.querySelector(id); f.onsubmit = async (e) => { e.preventDefault(); try { await doe(f.elements); } catch (err) { f.querySelector(".error").textContent = err.message; } }; };
    op("#budgetForm", (f) => { const b = bedrag(f.budget.value); return save({ budget: b, bevestig: true }, !b ? "Je grens is weggehaald." : k.grens?.jij ? "Je grens is bevestigd." : "Je grens is opgeslagen."); });
    grensKnoppen(root, k, (bedrag) => save({ budget: bedrag, bevestig: true }, "Je grens is bevestigd.").catch(status));
    op("#postForm", (f) => { const b = bedrag(f.bedrag.value); if (!b) throw new Error("Vul een bedrag in, bijvoorbeeld 12,50"); return save({ posten: [...k.posten, { naam: f.naam.value, bedrag: b, per: f.per.value }] }, "Toegevoegd."); });
    const status = (err) => { root.querySelector('[role="status"]').textContent = err.message; };
    root.querySelector("#kostenZien").onchange = (e) => save({ gebruikersZien: e.target.checked }, e.target.checked ? "Gebruikers zien nu hun eigen deel." : "Gebruikers zien geen kosten meer.").catch(status);
    const schijfWeg = root.querySelector("[data-schijfweg]"); if (schijfWeg) schijfWeg.onclick = () => save({ schijfGezien: true }, "").catch(status);
    root.querySelectorAll("[data-weg]").forEach((b) => { b.onclick = () => save({ posten: k.posten.filter((_, i) => i !== Number(b.dataset.weg)) }, "Weggehaald.").catch(status); });
    root.querySelectorAll("[data-voorstel]").forEach((b) => { b.onclick = () => { const p = k.voorstellen[Number(b.dataset.voorstel)]; return save({ posten: [...k.posten, { naam: p.naam, bedrag: p.bedrag, per: p.per }] }, "Toegevoegd.").catch(status); }; });
    root.querySelectorAll("[data-delen]").forEach((b) => { b.onclick = () => (b.dataset.delen === "btw" ? btwVenster(k, save) : verkeerVenster(k, { regel, eur, esc })); });
    root.querySelectorAll("[data-aanbieder]").forEach((b) => { b.onclick = () => void verbruik(b.dataset.aanbieder); });
    root.querySelectorAll("[data-soort]").forEach((b) => { b.onclick = () => soort(k.soorten.find((s) => s.id === b.dataset.soort)); });
    root.querySelectorAll("[data-budget]").forEach((b) => { b.onclick = () => persoon(k.gebruikers.find((u) => u.id === Number(b.dataset.budget)), save); });
  }

  /** Eén soort, met elke server of opslagplek en hoe het bedrag bekend is. */
  function soort(s) {
    const dialog = document.createElement("dialog"); dialog.className = "dlg files-dlg"; document.body.append(dialog); dialog.onclose = () => dialog.remove();
    dialog.innerHTML = `<h3>${esc(s.naam)}</h3><ul class="feature-list">${s.regels.map((r) => regel(esc(r.naam), esc(r.hoeTekst), r.maand == null ? "Onbekend" : eur(r.maand), `<button type="button" class="ghost" data-dag="${esc(r.soort)}" data-id="${esc(r.id)}" aria-label="Dagen van ${esc(r.naam)}">Dagen</button>`)).join("")}</ul><p class="muted">Samen ${s.bedrag == null ? "onbekend" : eur(s.bedrag)}. Tik op Dagen om te zien wat het per dag kostte.</p><div class="row"><span class="grow"></span><button type="button" class="ghost" data-sluit>Sluiten</button></div>`;
    dialog.querySelector("[data-sluit]").onclick = () => dialog.close();
    dialog.querySelectorAll("[data-dag]").forEach((b) => { b.onclick = () => void dagVenster(b.dataset.dag, b.dataset.id, s.regels.find((r) => r.id === b.dataset.id)?.naam ?? ""); });
    dialog.showModal();
  }

  /** Wat één server of opslagplek per dag kostte. */
  async function dagVenster(soort, id, naam) {
    const dialog = document.createElement("dialog"); dialog.className = "dlg files-dlg"; document.body.append(dialog); dialog.onclose = () => dialog.remove();
    dialog.innerHTML = `<h3>${esc(naam)}</h3><div data-vak><p class="muted">Bezig met laden…</p></div><p class="error" role="alert"></p><div class="row"><span class="grow"></span><button type="button" class="ghost">Sluiten</button></div>`;
    dialog.querySelector(".ghost").onclick = () => dialog.close(); dialog.showModal();
    let r;
    try { r = await api(`/api/kosten/dagen/${encodeURIComponent(soort)}/${encodeURIComponent(id)}`); } catch (e) { dialog.querySelector("[data-vak]").innerHTML = ""; dialog.querySelector(".error").textContent = e.message; return; }
    const dagKort = (d) => new Date(`${d}T12:00:00`).toLocaleDateString("nl-NL", { day: "numeric", month: "long" });
    dialog.querySelector("[data-vak]").innerHTML = r.dagen.length ? `<ul class="feature-list">${r.dagen.map((d) => regel(dagKort(d.dag), d.maand == null ? "" : `Een hele maand zou ${eur(d.maand)} zijn`, d.bedrag == null ? "Onbekend" : eur(d.bedrag))).join("")}</ul>` : `<p class="muted">Er zijn nog geen dagen bewaard.</p>`;
  }

  /** Wat er bij één aanbieder verbruikt is, per maand en per soort, of waarom dat er niet is. */
  async function verbruik(id) {
    const dialog = document.createElement("dialog"); dialog.className = "dlg files-dlg"; document.body.append(dialog); dialog.onclose = () => dialog.remove();
    dialog.innerHTML = `<h3></h3><div data-vak><p class="muted">Bezig met laden…</p></div><p class="error" role="alert"></p><div class="row"><span class="grow"></span><button type="button" class="ghost">Sluiten</button></div>`;
    dialog.querySelector(".ghost").onclick = () => dialog.close(); dialog.showModal();
    let r;
    try { r = await api(`/api/kosten/aanbieders/${encodeURIComponent(id)}`); } catch (e) { dialog.querySelector("[data-vak]").innerHTML = ""; dialog.querySelector(".error").textContent = e.message; return; }
    dialog.querySelector("h3").textContent = r.naam;
    const vak = dialog.querySelector("[data-vak]");
    vak.innerHTML = `${r.uitleg ? `<p class="note">${esc(r.uitleg)}</p>` : ""}${r.tegoed != null ? `<p>Je tegoed is ${eur(r.tegoed)}.</p>` : ""}${r.verwacht != null ? `<p>${esc(r.naam)} verwacht voor het einde van deze maand ${eur(r.verwacht)}.</p>` : ""}
      ${r.maanden.length ? `<label>Maand<select>${r.maanden.map((m) => `<option value="${m.maand}">${maandNaam(m.maand)}</option>`).join("")}</select></label><div data-maand></div>` : `<p class="muted">Er is nog geen verbruik bekend.</p>`}
      ${r.gelezen ? `<p class="muted">Bijgewerkt op ${new Date(r.gelezen).toLocaleString("nl-NL", { day: "numeric", month: "long", hour: "2-digit", minute: "2-digit" })}. Zonder btw.</p>` : ""}${r.url ? `<p><a href="${esc(r.url)}" target="_blank" rel="noopener">Naar ${esc(r.naam)}</a></p>` : ""}`;
    const kies = vak.querySelector("select");
    if (!kies) return;
    const toon = () => { const m = r.maanden.find((x) => x.maand === kies.value); vak.querySelector("[data-maand]").innerHTML = `<ul class="feature-list">${m.posten.map((p) => regel(esc(p.naam), "", eur(p.bedrag))).join("")}${regel("<b>Samen</b>", m.geschat ? "Uitgerekend door je cloud" : "Volgens de aanbieder", eur(m.bedrag))}</ul>${m.delen?.length ? `<p>Per server en opslagplek</p><ul class="feature-list">${m.delen.map((d) => regel(esc(d.naam), "", eur(d.bedrag))).join("")}</ul>` : ""}`; };
    kies.onchange = toon; toon();
  }

  /** Het budget van één persoon. */
  function persoon(u, save) {
    const dialog = document.createElement("dialog"); dialog.className = "dlg files-dlg"; document.body.append(dialog); dialog.onclose = () => dialog.remove();
    dialog.innerHTML = `<form><h3>Budget voor ${esc(u.name)}</h3><p class="muted">Nu ${eur(u.totaal)} per maand: ${eur(u.opslag)} voor opslag en ${eur(u.vast)} voor de rest.</p><label>Budget per maand in euro<input name="budget" inputmode="decimal" autocomplete="off" value="${invoer(u.budget)}"></label>
      <p class="muted">Je krijgt een bericht als het erboven komt. Er wordt niets geblokkeerd. Leeg is geen budget.</p><p class="error" role="alert"></p><div class="row"><span class="grow"></span><button type="button" class="ghost">Annuleren</button><button class="primary">Opslaan</button></div></form>`;
    dialog.querySelector(".ghost").onclick = () => dialog.close();
    dialog.querySelector("form").onsubmit = async (e) => {
      e.preventDefault();
      try { await save({ budget: bedrag(e.target.elements.budget.value) }, "Budget opgeslagen.", `/api/kosten/gebruikers/${u.id}`); dialog.close(); } catch (err) { dialog.querySelector(".error").textContent = err.message; }
    };
    dialog.showModal();
  }

  async function render(melding = "") {
    if (!stand) root.innerHTML = `<h2>Kosten</h2><p class="muted">Kosten ophalen…</p>`;
    try { stand = await api("/api/kosten"); } catch (e) { root.innerHTML = `<h2>Kosten</h2><p class="error" role="alert">${esc(e.message)}</p>`; return; }
    if (stand.eigenaar) return eigenaar(stand, melding);
    root.innerHTML = `<h2>Kosten</h2>${stand.zichtbaar ? `${kop(stand, "je budget")}<p class="muted">Dit is jouw deel van de cloud: ${eur(stand.opslag)} voor de ${bytes(stand.bytes)} die je bewaart, en ${eur(stand.vast)} voor de rest.</p></div><h3>Eerdere maanden</h3>${maanden(stand)}` : `<p>De eigenaar van deze cloud laat de kosten niet zien.</p><p class="muted">Vraag het de eigenaar als je wilt weten wat jouw deel is.</p>`}`;
    foldSections(root, fold);
  }
  // De ververs-knop vraagt het verbruik opnieuw aan de aanbieders; vanzelf gebeurt dat elk kwartier.
  houdBij("kosten", async (knop) => { if (knop) { await api("/api/kosten?vers=1"); await render(); } return false; });
  return { show: (name) => (name === "kosten" ? render() : undefined) };
}

/** Hoe dit onderdeel in de app komt: zie index.js. */
export const onderdeel = { maak: createKosten, instellingen: (d, naam) => d.show(naam) };
