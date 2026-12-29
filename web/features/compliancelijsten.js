import { icoon } from "/shared/iconen.js";
import { tegel } from "/shared/keuzeiconen.js";
import { lokaal } from "/shared/persoonlijk.js";
import { dag, moment, nf } from "./backupdoelen.js";

/**
 * De lijsten van Compliance: verwerkingen, risico's, voorvallen, vragen van mensen en leveranciers (src/compliance/registers.ts), en de 93 maatregelen van ISO 27001. Welke
 * velden een lijst heeft, bepaalt de server; hier staat alleen hoe elk soort veld eruitziet.
 */
const STAND = { goed: ["goed", "Geregeld"], let: ["slecht", "Let op"], jij: ["matig", "Nog invullen"], aanvaard: ["goed", "Aanvaard"], nvt: ["", "Niet van toepassing"] };
export const merk = (s) => `<span class="sv-merk ${STAND[s][0]}">${STAND[s][1]}</span>`;
/** Een knop in een lijst, met rechts hoe het ervoor staat. */
export const knopRij = (attr, naam, klein, rechts = "", beeld = "") => `<li><button type="button" class="meer-row" ${attr}>${beeld ? tegel(beeld) : ""}<span class="grow">${naam}${klein ? `<small>${klein}</small>` : ""}</span>${rechts}${icoon("rechts", "chev")}</button></li>`;
const ZWAARTE = { laag: ["goed", "Laag"], middel: ["matig", "Middel"], hoog: ["slecht", "Hoog"] };
const HOOFDSTUK = { 5: "Organisatie", 6: "Mensen", 7: "Gebouw en apparaten", 8: "Techniek" };

export function maakLijsten({ api, esc, toon, mis, dialog, knoppen, ververs, naarOnderwerp, hulp, bewaken }) {
  let soort = null, l = null, beheer = true; const perKeer = () => ["voorvallen", "verzoeken", "verbeteringen"].includes(soort);

  function chip(r) {
    if (r.let) return `<span class="sv-merk slecht">Let op</span>`;
    if (perKeer()) return r.open ? `<span class="sv-merk matig">Open</span>` : `<span class="sv-merk goed">Afgerond</span>`;
    if (r.anders.length) return `<span class="sv-merk matig">Bijwerken</span>`;
    if (r.gemeten && !r.open) return r.gemeten.goed ? `<span class="sv-merk goed">Gehaald</span>` : `<span class="sv-merk ${r.gemeten.goed === null ? "" : "matig"}">Nog niet</span>`;
    if (r.open) return `<span class="sv-merk matig">${r.nagekeken ? "Opnieuw nakijken" : "Nakijken"}</span>`;
    return r.zwaarte ? `<span class="sv-merk ${ZWAARTE[r.zwaarte][0]}">${ZWAARTE[r.zwaarte][1]}</span>` : `<span class="sv-merk goed">Nagekeken</span>`;
  }
  const klein = (r) => r.let ?? r.gemeten?.tekst ?? (["bezittingen", "doelen", "verbeteringen"].includes(soort) ? r.waarden.wie ?? r.waarden.stand ?? "" : null) ?? (soort === "voorvallen" ? moment(r.waarden.ontdekt) : soort === "verzoeken" ? l.velden.find((v) => v.id === "soort").keuzes.find(([k]) => k === r.waarden.soort)?.[1] : soort === "leveranciers" ? r.waarden.doet : soort === "verwerkingen" ? r.waarden.doel : r.waarden.gevolg) ?? "";
  function tekenLijst(melding = "") {
    toon(`<h3>${esc(l.naam)}</h3><p class="muted">${esc(l.uitleg)}</p><p class="form-msg ok" role="status">${esc(melding)}</p>
      ${l.rijen.length ? `<ul class="meer-group">${l.rijen.map((r) => knopRij(`data-rij="${esc(r.id)}"`, esc(r.waarden.naam ?? ""), esc(klein(r)), chip(r))).join("")}</ul>` : `<p>Er staat nog niets in deze lijst.</p>`}
      ${beheer && !perKeer() && l.rijen.filter((r) => r.open).length > 1 ? `<div><button type="button" class="ghost" data-inkeer>In één keer nalopen</button></div>` : ""}${knoppen(beheer || soort === "verbeteringen" ? `<button type="button" class="ghost" data-nieuw>${esc(l.toevoegen)}</button>` : "")}`);
    for (const b of dialog.querySelectorAll("[data-rij]")) b.onclick = () => rij(l.rijen.find((r) => r.id === b.dataset.rij));
    dialog.querySelector("[data-inkeer]")?.addEventListener("click", () => void hulp().akkoord(soort));
    const nieuw = dialog.querySelector("[data-nieuw]"); if (nieuw) nieuw.onclick = () => (beheer ? rij(null) : bevinding());
  }
  /** Een controleur wijzigt niets, maar schrijft wel op wat er beter kan. */
  function bevinding() {
    const v = l.velden.filter((x) => ["naam", "gewicht", "oorzaak"].includes(x.id));
    toon(`<h3>${esc(l.toevoegen)}</h3><p class="muted">De eigenaar ziet het bij zijn taken.</p><form class="form"><div class="cp-velden">${v.map((x) => veld(x, null)).join("")}</div><p class="error" role="alert"></p><div class="row"><span class="grow"></span><button type="button" class="ghost" data-terug>Terug</button><button class="primary">Opslaan</button></div></form>`);
    const form = dialog.querySelector("form"); dialog.querySelector("[data-terug]").onclick = () => tekenLijst();
    form.onsubmit = async (e) => { e.preventDefault(); try { await api("/api/compliance/bevinding", { method: "POST", body: Object.fromEntries(v.map((x) => [x.id, form.elements[x.id].value])) }); await ververs(); await open(soort, "Opgeslagen."); } catch (err) { mis(err); } };
  }
  /** `id`: meteen deze regel laten zien. */
  async function open(naam, melding, id = null) {
    try { const n = await api(`/api/compliance/register/${naam}`); soort = naam; l = n; beheer = n.beheer; const r = id && l.rijen.find((x) => x.id === id); if (r) rij(r, melding); else tekenLijst(melding); } catch (err) { mis(err); }
  }

  function veld(v, w) {
    const nodig = v.nodig ? "required" : "", naam = `${esc(v.naam)}${v.nodig ? " *" : ""}`, hulp = v.hulp ? `<small class="muted">${esc(v.hulp)}</small>` : "";
    const in_ = v.soort === "tekst" ? `<textarea name="${v.id}" rows="3" maxlength="4000" ${nodig}>${esc(w ?? "")}</textarea>`
      : v.soort === "keuze" ? `<select name="${v.id}">${v.keuzes.map(([k, t]) => `<option value="${esc(k)}" ${k === w ? "selected" : ""}>${esc(t)}</option>`).join("")}</select>`
        : v.soort === "moment" ? `<input type="datetime-local" name="${v.id}" value="${w ? lokaal(w) : ""}" max="9999-12-31T23:59" ${nodig}>`
          : v.soort === "dag" ? `<input type="date" name="${v.id}" value="${esc(w ?? "")}" max="9999-12-31">` : v.soort === "getal" ? `<input type="number" min="0" step="1" inputmode="numeric" name="${v.id}" value="${w ?? ""}">`
            : `<input name="${v.id}" maxlength="300" value="${esc(w ?? "")}" ${nodig}>`;
    return `<label>${naam}${in_}${hulp}</label>`;
  }
  const waarde = (v, x) => (x === "" ? null : v.soort === "moment" ? new Date(x).getTime() : v.soort === "getal" ? Number(x) : x);
  /** Eén regel, of een nieuwe (null). Wie alleen meekijkt, ziet dezelfde velden maar kan ze niet wijzigen. */
  function rij(r, melding = "") {
    const w = r?.waarden ?? { ontdekt: Date.now(), ontvangen: new Date().toLocaleDateString("sv-SE") };
    toon(`<h3>${r ? esc(r.waarden.naam ?? "") : esc(l.toevoegen)}</h3>${r?.let ? `<p class="error">${esc(r.let)}</p>` : ""}${r?.gemeten ? `<p>${esc(r.gemeten.tekst)}</p>` : ""}<p class="form-msg ok" role="status">${esc(melding)}</p>${r && beheer ? hulp().bijRij(soort, r) : ""}
      ${r?.weetjes.length ? `<ul>${r.weetjes.map((x) => `<li>${esc(x.tekst)}${x.bron ? ` <a href="${esc(x.bron)}" target="_blank" rel="noopener">Bron</a>` : ""}</li>`).join("")}</ul>` : ""}
      ${r?.bij?.length ? `<h4>Wat je er al tegen doet</h4><ul class="meer-group">${r.bij.map((o) => knopRij(`data-naar="${esc(o.id)}"`, esc(o.naam), "", merk(o.stand))).join("")}</ul>` : ""}
      ${r?.anders.length ? `<h4>Dit veranderde in je cloud</h4><ul>${r.anders.map((v) => `<li>${esc(v.naam)} ${esc(v.wordt)}</li>`).join("")}</ul>` : ""}
      ${r && !r.nagekeken && beheer ? `<p class="muted">Dit is een voorstel van je cloud. Kijk het na en sla het op, dan telt het mee.</p>` : r?.nagekeken ? `<p class="muted">${!r.door ? `Binnengekomen via je openbare pagina op ${esc(dag(r.nagekeken))}.` : `${perKeer() ? "Bijgewerkt" : "Nagekeken"} door ${esc(r.door)} op ${esc(dag(r.nagekeken))}.`}</p>` : ""}
      ${r && soort === "voorvallen" ? `<div data-bewijs></div>` : ""}<form class="form"><fieldset class="cp-velden" ${beheer ? "" : "disabled"}>${l.velden.map((v) => veld(v, w[v.id])).join("")}</fieldset><p class="error" role="alert"></p>
        <div class="row">${r && beheer && !["voorvallen", "verbeteringen"].includes(soort) ? `<button type="button" class="ghost danger" data-weg>Weghalen</button>` : ""}<span class="grow"></span><button type="button" class="ghost" data-terug>Terug</button>${beheer ? `<button class="primary">Opslaan</button>` : ""}</div></form>`);
    const form = dialog.querySelector("form"), klaar = async (vraag) => { try { await vraag(); await ververs(); await open(soort, "Opgeslagen."); } catch (err) { mis(err); } };
    dialog.querySelector("[data-terug]").onclick = () => tekenLijst(); if (r && beheer) hulp().koppelRij(soort, r, () => rij(r)); if (r && soort === "voorvallen") void bewaken().bewijs(r);
    for (const b of dialog.querySelectorAll("[data-naar]")) b.onclick = () => naarOnderwerp(b.dataset.naar);
    form.onsubmit = (e) => { e.preventDefault(); const waarden = Object.fromEntries(l.velden.map((v) => [v.id, waarde(v, form.elements[v.id].value)])); void klaar(() => api(`/api/compliance/register/${soort}${r ? `/${encodeURIComponent(r.id)}` : ""}`, { method: r ? "PUT" : "POST", body: { waarden } })); };
    dialog.querySelector("[data-weg]")?.addEventListener("click", () => { if (confirm("Deze regel uit de lijst halen?")) void klaar(() => api(`/api/compliance/register/${soort}/${encodeURIComponent(r.id)}`, { method: "DELETE" })); });
  }

  // ───────── De maatregelen van ISO 27001 ─────────

  async function iso(d, melding = "", hoofdstuk = null) {
    let m; try { m = (await api("/api/compliance/iso")).maatregelen; } catch (err) { return mis(err); }
    const klaar = (x) => ["goed", "aanvaard", "nvt"].includes(x.stand);
    toon(`<h3>Maatregelen van ISO 27001</h3><p class="muted">Een auditor vraagt van elke maatregel of je hem toepast, en waarom niet. Hoe het ervoor staat volgt uit de onderwerpen.</p><p class="form-msg ok" role="status">${esc(melding)}</p>
      ${Object.entries(HOOFDSTUK).map(([nr, naam]) => { const in_ = m.filter((x) => x.nr.startsWith(`${nr}.`)); return `<details class="fold" ${nr === hoofdstuk ? "open" : ""}><summary>${naam}<span class="fold-state">${nf(in_.filter(klaar).length)} van ${nf(in_.length)}</span></summary><ul class="meer-group">${in_.map((x) => knopRij(`data-nr="${x.nr}"`, `${x.nr} ${esc(x.naam)}`, "", merk(x.stand))).join("")}</ul></details>`; }).join("")}${knoppen()}`);
    for (const b of dialog.querySelectorAll("[data-nr]")) b.onclick = () => maatregel(d, m.find((x) => x.nr === b.dataset.nr));
  }
  function maatregel(d, m) {
    const v = m.verklaring, terug = (melding) => iso(d, melding, m.nr.split(".")[0]);
    toon(`<h3>${m.nr} ${esc(m.naam)}</h3><p>${merk(m.stand)}</p><h4>Dit hoort bij</h4><ul class="meer-group">${m.onderwerpen.map((id) => { const o = d.onderwerpen.find((x) => x.id === id); return knopRij(`data-naar="${id}"`, esc(o.naam), "", merk(o.stand)); }).join("")}</ul>
      ${v ? `<p class="muted">Niet van toepassing. Door ${esc(v.naam)} op ${esc(dag(v.at))}.</p>` : ""}
      ${d.beheer ? `<form class="form"><label>Geldt dit niet voor jullie? Schrijf op waarom<textarea name="tekst" rows="3" maxlength="8000" required placeholder="Bijvoorbeeld wij laten geen software maken">${esc(v?.tekst ?? "")}</textarea></label><p class="error" role="alert"></p>
        <div class="row">${v ? `<button type="button" class="ghost" data-leeg>Geldt toch wel</button>` : ""}<span class="grow"></span><button type="button" class="ghost" data-terug>Terug</button><button class="primary">Niet van toepassing</button></div></form>` : `${v ? `<p>${esc(v.tekst)}</p>` : ""}<div class="row"><span class="grow"></span><button type="button" class="ghost" data-terug>Terug</button></div>`}`);
    const form = dialog.querySelector("form"), stuur = async (body) => { try { await api(`/api/compliance/onderwerp/${m.nr}`, { method: "POST", body }); await ververs(); await terug("Opgeslagen."); } catch (err) { mis(err); } };
    dialog.querySelector("[data-terug]").onclick = () => terug();
    for (const b of dialog.querySelectorAll("[data-naar]")) b.onclick = () => naarOnderwerp(b.dataset.naar);
    if (form) form.onsubmit = (e) => { e.preventDefault(); void stuur({ stand: "nvt", tekst: form.tekst.value }); };
    dialog.querySelector("[data-leeg]")?.addEventListener("click", () => void stuur({ stand: "leeg" }));
  }
  return { open, iso };
}
