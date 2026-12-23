import { icoon } from "/shared/iconen.js";
import { bytes } from "/shared/weergave.js";
import { foldSections } from "./fold.js";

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
const dagen = (n) => `${n} ${n === 1 ? "dag" : "dagen"}`;

/** Kosten: wat je cloud kost, wat iedereen daarvan veroorzaakt, en een budget met een waarschuwing vooraf. */
export function createKosten({ api, esc, section }) {
  const root = section("kosten", "Kosten"), fold = {};
  let stand = null;

  const regel = (naam, sub, rechts, extra = "") => `<li><span class="grow">${naam}${sub ? `<small>${sub}</small>` : ""}</span><b class="kosten-bedrag">${rechts}</b>${extra}</li>`;
  const meter = (b, budget, niveau) => `<div class="kosten-meter ${niveau}" role="meter" aria-label="Deel van je budget" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${Math.min(100, Math.round((b / budget) * 100))}"><i style="width:${Math.min(100, (b / budget) * 100)}%"></i></div>`;
  const kop = (k, wat) => `<div class="kosten-kop"><p><b>${eur(k.bedrag)}</b> per maand</p>${k.budget != null ? `${meter(k.bedrag, k.budget, k.niveau)}<p class="${k.niveau === "over" ? "error" : "muted"}">${k.niveau === "over" ? `${eur(k.bedrag - k.budget)} boven ${wat} van ${eur(k.budget)}` : `Nog ${eur(k.budget - k.bedrag)} over van ${wat} van ${eur(k.budget)}`}</p>` : ""}`;
  const maanden = (k) => (k.maanden.length ? `<ul class="feature-list">${k.maanden.slice(0, 12).map((m) => regel(maandNaam(m.maand), m.maand === k.maand ? "Deze maand, nog niet klaar" : m.verbruikt != null ? "Verbruik volgens je aanbieder" : "Geschat", eur(m.maand !== k.maand && m.verbruikt != null ? m.verbruikt : m.bedrag))).join("")}</ul>` : `<p class="muted">Hier zie je straks wat elke maand kostte.</p>`);

  function eigenaar(k, melding) {
    const laag = k.aanbieders.filter((a) => a.dagen != null && a.dagen < 14);
    const deel = (a) => [a.servers === 0 ? "" : `servers ${a.servers == null ? "onbekend" : eur(a.servers)}`, a.opslag === 0 && !a.bytes ? "" : `opslag ${a.opslag == null ? "onbekend" : eur(a.opslag)}${a.bytes ? ` (${bytes(a.bytes)})` : ""}`].filter(Boolean).join(", ");
    root.innerHTML = `<h2>Kosten</h2><p class="form-msg ok" role="status">${esc(melding)}</p>
      ${kop(k, "je budget")}
      ${k.verbruikt != null ? `<p class="muted">Deze maand verbruikt: ${eur(k.verbruikt)}</p>` : ""}
      ${k.compleet ? "" : `<p class="muted">Van een deel is de prijs onbekend. Dat telt niet mee.</p>`}</div>
      ${laag.map((a) => `<p class="note">Je tegoed bij ${esc(a.naam)} is genoeg voor nog ${dagen(a.dagen)}. Vul het op tijd aan, anders gaan je servers uit.</p>`).join("")}
      <h3 data-state="${k.budget != null ? eur(k.budget) : "Geen"}">Budget</h3>
      <form id="budgetForm" class="form narrow-form"><label>Budget per maand in euro<input name="budget" inputmode="decimal" autocomplete="off" placeholder="Bijvoorbeeld 25" value="${invoer(k.budget)}"><small>Je krijgt een bericht bij 80% en als je erboven komt. Leeg is geen budget.</small></label><p class="error" role="alert"></p><button class="primary">Opslaan</button></form>
      <h3>Per aanbieder</h3>
      ${k.aanbieders.length ? `<ul class="feature-list">${k.aanbieders.map((a) => regel(esc(a.naam), [esc(deel(a)), a.verbruikt != null ? `deze maand verbruikt ${eur(a.verbruikt)}` : "", a.tegoed != null ? `tegoed ${eur(a.tegoed)}${a.dagen != null ? `, genoeg voor ${dagen(a.dagen)}` : ""}` : ""].filter(Boolean).join("<br>"), eur(a.bedrag))).join("")}</ul>
      <p class="muted">Geschat met de prijzen van de aanbieder, voor een hele maand. Het verbruik geldt voor je hele account daar.</p>` : `<p class="muted">${k.cluster ? "De kosten zijn nog niet bekend. Kijk over een kwartier nog eens." : "Deze cloud draait niet bij een aanbieder die we kennen. Zet wat je betaalt bij Vaste kosten."}</p>`}
      <h3>Per persoon</h3>
      <ul class="feature-list">${k.gebruikers.map((u) => regel(esc(u.name), `${bytes(u.bytes)} bewaard${u.budget != null ? `, <span class="${u.niveau === "over" ? "error" : ""}">budget ${eur(u.budget)}</span>` : ""}`, eur(u.totaal), `<button type="button" class="ghost" data-budget="${u.id}" aria-label="Budget voor ${esc(u.name)}">Budget</button>`)).join("")}</ul>
      <p class="muted">Servers en vaste kosten zijn gelijk verdeeld, opslag naar wat iedereen bewaart.</p>
      <label class="check"><input type="checkbox" id="kostenZien" ${k.gebruikersZien ? "checked" : ""}> Gebruikers zien hun eigen deel</label>
      <h3 data-state="${k.vast ? eur(k.vast) : ""}">Vaste kosten</h3>
      ${k.posten.length ? `<ul class="feature-list">${k.posten.map((p, i) => regel(esc(p.naam), p.per === "jaar" ? `${eur(p.bedrag)} per jaar` : "", eur(p.per === "jaar" ? p.bedrag / 12 : p.bedrag), `<button type="button" class="ghost" data-weg="${i}" aria-label="${esc(p.naam)} weghalen">${icoon("prullenbak")}</button>`)).join("")}</ul>` : ""}
      <form id="postForm" class="form narrow-form"><label>Wat betaal je nog meer?<input name="naam" maxlength="60" required placeholder="Bijvoorbeeld je domeinnaam"></label><div class="row"><label>Bedrag in euro<input name="bedrag" inputmode="decimal" autocomplete="off" required></label><label>Per<select name="per"><option value="jaar">jaar</option><option value="maand">maand</option></select></label></div><p class="error" role="alert"></p><button class="primary">Toevoegen</button></form>
      <h3>Eerdere maanden</h3>${maanden(k)}`;
    foldSections(root, fold);

    const save = async (body, tekst, url = "/api/kosten") => { await api(url, { method: "PUT", body }); await render(tekst); };
    const op = (id, doe) => { const f = root.querySelector(id); f.onsubmit = async (e) => { e.preventDefault(); try { await doe(f.elements); } catch (err) { f.querySelector(".error").textContent = err.message; } }; };
    op("#budgetForm", (f) => { const b = bedrag(f.budget.value); return save({ budget: b }, b ? "Budget opgeslagen." : "Budget weggehaald."); });
    op("#postForm", (f) => { const b = bedrag(f.bedrag.value); if (!b) throw new Error("Vul een bedrag in, bijvoorbeeld 12,50"); return save({ posten: [...k.posten, { naam: f.naam.value, bedrag: b, per: f.per.value }] }, "Toegevoegd."); });
    const status = (err) => { root.querySelector('[role="status"]').textContent = err.message; };
    root.querySelector("#kostenZien").onchange = (e) => save({ gebruikersZien: e.target.checked }, e.target.checked ? "Gebruikers zien nu hun eigen deel." : "Gebruikers zien geen kosten meer.").catch(status);
    root.querySelectorAll("[data-weg]").forEach((b) => { b.onclick = () => save({ posten: k.posten.filter((_, i) => i !== Number(b.dataset.weg)) }, "Weggehaald.").catch(status); });
    root.querySelectorAll("[data-budget]").forEach((b) => { b.onclick = () => persoon(k.gebruikers.find((u) => u.id === Number(b.dataset.budget)), save); });
  }

  /** Het budget van één persoon. */
  function persoon(u, save) {
    const dialog = document.createElement("dialog"); dialog.className = "dlg files-dlg"; document.body.append(dialog); dialog.onclose = () => dialog.remove();
    dialog.innerHTML = `<form><h3>Budget voor ${esc(u.name)}</h3><p class="muted">Nu ${eur(u.totaal)} per maand: ${eur(u.vast)} voor servers en vaste kosten, ${eur(u.opslag)} voor opslag.</p><label>Budget per maand in euro<input name="budget" inputmode="decimal" autocomplete="off" value="${invoer(u.budget)}"></label>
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
    try { stand = await api("/api/kosten"); } catch (e) { root.innerHTML = `<h2>Kosten</h2><p class="error">${esc(e.message)}</p>`; return; }
    if (stand.eigenaar) return eigenaar(stand, melding);
    root.innerHTML = `<h2>Kosten</h2>${stand.zichtbaar ? `${kop(stand, "je budget")}<p class="muted">Dit is jouw deel van de cloud: ${eur(stand.vast)} voor servers en vaste kosten, ${eur(stand.opslag)} voor de ${bytes(stand.bytes)} die je bewaart.</p></div><h3>Eerdere maanden</h3>${maanden(stand)}` : `<p class="muted">De eigenaar van deze cloud laat de kosten niet zien.</p>`}`;
    foldSections(root, fold);
  }
  return { show: (name) => (name === "kosten" ? render() : undefined) };
}

/** Hoe dit onderdeel in de app komt: zie index.js. */
export const onderdeel = { maak: createKosten, instellingen: (d, naam) => d.show(naam) };
