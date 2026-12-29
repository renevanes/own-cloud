import { koppelSlot, SLOT_UITLEG, slotVelden } from "/shared/slotvelden.js";
import { dag, nf } from "./backupdoelen.js";
import { maakBewaken } from "./compliancebewaken.js";
import { maakHulp } from "./compliancehulp.js";
import { knopRij, maakLijsten, merk } from "./compliancelijsten.js";
import { icoonVan } from "/shared/keuzeiconen.js";
import { maakSamen } from "./compliancesamen.js";
import { foldSections } from "./fold.js";

/**
 * Compliance (src/compliance): hoe je cloud ervoor staat bij een controle. Per onderwerp wat je cloud zelf ziet en wat de eigenaar vastlegt, de lijsten waar
 * een controle om vraagt (compliancelijsten.js), wat je cloud uit handen neemt (compliancehulp.js) en een dossier voor een auditor. De controleur ziet hetzelfde, zonder knoppen om iets te wijzigen.
 */
const FEIT = { goed: ["goed", "In orde"], let: ["slecht", "Let op"], jij: ["matig", "Aan jou"], info: ["", ""] };
const KEUZE = { gedaan: "Zo doen we het", aanvaard: "Bewust zo gelaten", nvt: "Niet van toepassing" };
const KLAAR = ["goed", "aanvaard", "nvt"];

function maak({ api, esc, section }, delen) {
  const root = section("compliance", "Compliance"), fold = { open: null }, groep = { open: null };
  const dialog = document.createElement("dialog"); dialog.className = "dlg"; dialog.id = "complianceDlg"; document.body.append(dialog);
  let d = null;

  const telt = () => { const l = d.onderwerpen.filter((o) => o.telt); return l.length ? l : d.onderwerpen; };
  const zoek = (id) => d.onderwerpen.find((o) => o.id === id);
  /** Eén regel onder de naam: het eerste wat beter kan, of anders wanneer jij het vastlegde. */
  const kort = (o) => o.feiten.find((f) => f.stand === "let")?.tekst ?? (o.vraag && !o.verklaring ? "Hier is nog niets over vastgelegd." : o.verklaring?.oud ? "Tijd om dit opnieuw na te kijken." : o.feiten.find((f) => f.stand === "jij")?.tekst ?? (o.verklaring ? `Vastgelegd op ${dag(o.verklaring.at)}` : ""));

  function teken(melding = "", fout = false) {
    const l = telt(), klaar = l.filter((o) => KLAAR.includes(o.stand)).length, let_op = l.filter((o) => o.stand === "let").length;
    const open = d.lijsten.reduce((n, x) => n + x.open, 0), gekozen = d.normen.filter((n) => n.gekozen);
    root.innerHTML = `<h2>Compliance</h2>
      <div class="meer-status ${klaar === l.length ? "ok" : "warn"}"><i></i><span class="grow"><b>${nf(klaar)} van ${nf(l.length)} onderwerpen geregeld</b><small>${let_op ? (let_op === 1 ? "Bij één onderwerp kan er nu iets beter." : `Bij ${nf(let_op)} onderwerpen kan er nu iets beter.`) : klaar === l.length ? "Je bent klaar voor een controle." : "Hieronder staat wat je nu het beste kunt doen."}</small></span></div>${hulp.eerste()}
      <p class="form-msg ${fout ? "error" : "ok"}" role="status">${esc(melding)}</p>
      ${d.dicht ? `<p class="muted">${esc(d.dicht)}</p>` : ""}
      <h3 data-state="${nf(klaar)} van ${nf(l.length)}">Onderwerpen</h3>${d.groepen.map((g) => { const in_ = l.filter((o) => o.groep === g.id); return in_.length ? `<h4 data-state="${in_.filter((o) => KLAAR.includes(o.stand)).length} van ${in_.length}">${esc(g.naam)}</h4><ul class="meer-group">${in_.map((o) => knopRij(`data-onderwerp="${o.id}"`, esc(o.naam), esc(kort(o)), merk(o.stand), icoonVan(o.naam) ?? "goed")).join("")}</ul>` : ""; }).join("")}
      <h3 data-state="${open ? `Nog ${nf(open)}` : "Klaar"}">Lijsten en stukken</h3><ul class="meer-group">${knopRij(`data-stuk="privacyverklaring"`, "Privacyverklaring", !d.privacy.at ? "Er staat een tekst klaar" : d.privacy.anders ? "Loopt achter op je lijsten" : `Vastgelegd op ${dag(d.privacy.at)}`, "", "beveiligd")}${knopRij("data-samen", "Veilig werken voor iedereen", d.samen.aan ? (d.samen.klaar === d.samen.mensen ? "Iedereen is klaar" : `${nf(d.samen.klaar)} van ${nf(d.samen.mensen)} mensen klaar`) : d.afspraken ? "Staat nog uit" : "Afspraken, korte lessen en een meldknop", "", "personen")}${knopRij("data-toegang", "Nalopen wie erbij kan", (() => { const v = zoek("rechten").verklaring; return v ? `Laatst gedaan op ${dag(v.at)}` : "Nog niet gedaan"; })(), "", "sleutel")}${d.beheer ? knopRij("data-verwerker", "Verwerkersovereenkomst voor een klant", d.verwerker.getekend ? (d.verwerker.getekend === 1 ? "1 klant tekende" : `${nf(d.verwerker.getekend)} klanten tekenden`) : "Er staat een tekst klaar", "", "handtekening") : ""}${knopRij("data-lekken", "Nieuws over lekken", d.lekken.open ? (d.lekken.open === 1 ? "Eén bericht om na te kijken" : `${nf(d.lekken.open)} berichten om na te kijken`) : d.lekken.volgt ? "Je cloud leest het elke dag" : d.lekken.uit ? "Staat uit" : "Begint zodra je iets vastlegt", "", "let-op")}${d.lijsten.map((x) => knopRij(`data-lijst="${x.id}"`, esc(x.naam), x.open ? (x.open === 1 ? "Nog één om na te kijken" : `Nog ${nf(x.open)} om na te kijken`) : x.aantal === 1 ? "1 regel" : `${nf(x.aantal)} regels`, "", icoonVan(x.naam) ?? "lijst")).join("")}
        ${knopRij("data-iso", "Maatregelen van ISO 27001", `${nf(d.maatregelen.klaar)} van ${nf(d.maatregelen.aantal)} geregeld`, "", "medaille")}</ul>
      <h3>Wat je cloud zelf doet</h3><p class="muted">Kies per soort werk hoe zelfstandig je cloud is. Vastleggen doe jij altijd zelf.</p><ul class="meer-group">${hulp.zelfRijen()}</ul>
      <h3 data-state="${gekozen.length ? esc(gekozen.map((n) => n.naam).join(", ")) : "Geen"}">Normen en wetten</h3>
        <p class="muted">Kies waar je mee te maken hebt. Dan zie je alleen wat daarvoor nodig is.</p>
        <ul class="meer-group">${d.normen.map((n) => knopRij(`data-norm="${n.id}"`, esc(n.naam), esc(n.kort), n.gekozen ? `<span class="sv-merk goed">Gekozen</span>` : n.kies ? "" : `<span class="sv-merk">Voor de maker</span>`, "medaille")).join("")}</ul>
      <h3>Dossier voor een auditor</h3><p>Alles van dit scherm in één zipbestand: een overzicht om te lezen en lijsten voor een spreadsheet. Je mail en bestanden zitten er niet in.</p>
        <button type="button" class="primary" data-dossier>Dossier maken</button>
      <h3>Wat dit wel en niet is</h3><ul>
        <li>Dit bereidt je voor op een controle. Het is geen certificaat. Dat krijgt een organisatie van een auditor, en nooit een app.</li>
        <li>Je cloud meet zelf wat hij kan meten, elke keer dat je dit scherm opent. De rest weet alleen jij.</li>
        <li>Gebruik je je cloud alleen privé, dan hoef je hier niets mee.</li>
        <li>Een norm of wet kan veranderen. Wat hier staat is nagekeken op ${esc(dag(Date.parse(d.nagekeken)))}. Bij twijfel vraag je het een jurist of auditor.</li></ul>`;
    foldSections(root, fold); const o = root.querySelector("details.fold:has(> h4)"); if (o) foldSections(o, groep, "H4");
  }

  // ───────── Het venster ─────────

  const knoppen = (midden = "") => `<div class="row">${midden}<span class="grow"></span><button type="button" class="ghost" data-close>Sluiten</button></div>`;
  const toon = (html) => { dialog.innerHTML = html; if (!dialog.open) dialog.showModal(); dialog.scrollTop = 0; };
  const mis = (err) => { const p = dialog.querySelector("[role=alert]"); if (p) p.textContent = err.message; else toon(`<p class="error" role="alert">${esc(err.message)}</p>${knoppen()}`); };
  const lijsten = maakLijsten({ api, esc, toon, mis, dialog, knoppen, ververs: async () => { await haal(); teken(); }, naarOnderwerp: (id) => onderwerp(id), hulp: () => hulp, bewaken: () => bewaken });
  const hulp = maakHulp({ api, esc, toon, mis, dialog, knoppen, ververs: async () => { await haal(); teken(); }, lijsten, onderwerp: (id) => onderwerp(id), delen, stand: () => d, samen: () => samen, bewaken: () => bewaken });
  const samen = maakSamen({ api, esc, toon, mis, dialog, knoppen, ververs: async () => { await haal(); teken(); }, stuk: (id) => hulp.stuk(id) });

  const bewaken = maakBewaken({ api, esc, toon, mis, dialog, knoppen, ververs: async () => { await haal(); teken(); }, lijsten, stand: () => d });

  function feit(f) {
    const [klas, tekst] = FEIT[f.stand];
    return `<li><span class="grow">${esc(f.tekst)}${f.regel && d.beheer ? `<button type="button" class="link" data-regel="${esc(f.regel.id)}">${esc(f.regel.knop)}</button>` : f.naar && d.beheer ? `<small><a href="#instellingen/${esc(f.naar)}">Bekijken</a></small>` : ""}</span>${tekst ? `<span class="sv-merk ${klas}">${tekst}</span>` : ""}</li>`;
  }
  /** Wat jij vastlegt. Staat er nog niets, dan staat het voorstel al in het veld. */
  function formulier(o) {
    const v = o.verklaring, eigen = !!o.vraag;
    if (!d.beheer) return "";
    const keuzes = Object.entries(KEUZE).filter(([k]) => eigen || k !== "gedaan"), maanden = v?.maanden ?? o.maanden ?? 12;
    const form = `<form class="form" data-verklaring><label>${eigen ? esc(o.vraag) : "Waarom laten jullie dit zo?"}<textarea name="tekst" rows="${eigen ? 7 : 3}" maxlength="8000" required>${esc(v?.tekst ?? o.voorstel ?? "")}</textarea></label>
      ${eigen && !v && o.voorstel ? `<p class="muted">Dit is een voorstel. Pas het aan tot het klopt met wat jullie echt doen.</p>` : ""}${eigen ? hulp.aiBlok() : ""}
      <label>Wat geldt er?<select name="stand">${keuzes.map(([k, t]) => `<option value="${k}" ${k === v?.stand ? "selected" : ""}>${t}</option>`).join("")}</select></label>
      <label>Opnieuw nakijken<select name="maanden">${d.maanden.map((m) => `<option value="${m}" ${m === maanden ? "selected" : ""}>${{ 3: "Over drie maanden", 6: "Over een half jaar", 12: "Over een jaar", 24: "Over twee jaar" }[m]}</option>`).join("")}</select></label>
      <p class="error" role="alert"></p><div class="row">${v ? `<button type="button" class="ghost danger" data-leeg>Weghalen</button>` : ""}<span class="grow"></span><button class="primary" ${d.dicht ? "disabled" : ""}>${v ? "Opnieuw vastleggen" : "Vastleggen"}</button></div></form>`;
    return eigen || v ? form : `<details class="fold"><summary>Dit bewust zo laten</summary>${form}</details>`;
  }
  function onderwerp(id, melding = "") {
    const o = zoek(id), v = o.verklaring, eisen = o.eisen.filter((e) => d.normen.find((n) => n.id === e.norm).gekozen);
    toon(`<h3>${esc(o.naam)}</h3><p>${merk(o.stand)}</p><p>${esc(o.wat)}</p><p class="form-msg ok" role="status">${esc(melding)}</p>
      ${o.feiten.length ? `<h4>Wat je cloud ziet</h4><ul class="feature-list">${o.feiten.map(feit).join("")}</ul>` : ""}
      ${o.vast?.length ? `<h4>Dit doet Eigen Cloud altijd</h4><ul>${o.vast.map((s) => `<li>${esc(s)}</li>`).join("")}</ul>` : ""}
      ${o.lijst ? `<div><button type="button" class="ghost" data-lijst="${o.lijst}">${esc(d.lijsten.find((l) => l.id === o.lijst).naam)} openen</button></div>` : ""}
      ${id === "rechten" ? `<div><button type="button" class="ghost" data-toegang>Nalopen wie erbij kan</button></div>` : id === "mensen" ? `<div><button type="button" class="ghost" data-samen>Veilig werken voor iedereen</button></div>` : ""}
      ${v ? `<h4>Wat jullie vastlegden</h4><p class="muted">${KEUZE[v.stand]}. Door ${esc(v.naam)} op ${esc(dag(v.at))}. ${v.oud ? "Kijk of het nog klopt." : `Opnieuw nakijken op ${esc(dag(v.tot))}.`}</p>${d.beheer ? "" : `<blockquote class="cp-tekst">${esc(v.tekst)}</blockquote>`}` : o.vraag ? `<h4>Wat leggen jullie vast?</h4>${d.beheer ? "" : `<p>Hier is nog niets over vastgelegd.</p>`}` : ""}
      ${formulier(o)}
      ${o.naar && d.beheer ? `<p><a href="#instellingen/${esc(o.naar[0])}">Naar ${esc(o.naar[1])}</a></p>` : ""}
      ${eisen.length ? `<details class="fold"><summary>Waar dit bij hoort</summary><ul>${eisen.map((e) => `<li><b>${esc(d.normen.find((n) => n.id === e.norm).naam)}</b>: ${esc(e.delen.join(", "))}</li>`).join("")}</ul></details>` : ""}
      <div data-geschiedenis></div>${knoppen(`<button type="button" class="ghost" data-eerder>Geschiedenis</button>`)}`);
    const opslaan = async (body) => { try { await api(`/api/compliance/onderwerp/${id}`, { method: "POST", body }); await haal(); teken(); onderwerp(id, "Opgeslagen."); } catch (err) { mis(err); } };
    const form = dialog.querySelector("[data-verklaring]"); if (form) hulp.koppelAi(id, form.tekst);
    if (form) form.onsubmit = (e) => { e.preventDefault(); void opslaan({ stand: form.stand.value, tekst: form.tekst.value, maanden: Number(form.maanden.value) }); };
    dialog.querySelector("[data-leeg]")?.addEventListener("click", () => { if (confirm("Wat jullie hier vastlegden weghalen? In de geschiedenis blijft het staan.")) void opslaan({ stand: "leeg" }); });
    dialog.querySelector("[data-eerder]").onclick = async (e) => {
      e.currentTarget.hidden = true;
      try {
        const g = await api(`/api/compliance/onderwerp/${id}`), regels = [...g.verloop.map((x) => ({ at: x.at, html: merk(x.stand), tekst: "" })), ...g.eerder.map((x) => ({ at: x.at, html: "", tekst: x.stand === "leeg" ? `Weggehaald door ${esc(x.naam)}` : `${KEUZE[x.stand]}, door ${esc(x.naam)}: ${esc(x.tekst)}` }))].sort((a, b) => b.at - a.at);
        dialog.querySelector("[data-geschiedenis]").innerHTML = `<h4>Geschiedenis</h4>${regels.length ? `<ul class="feature-list">${regels.map((r) => `<li><span class="grow">${esc(dag(r.at))}${r.tekst ? `<small class="cp-tekst">${r.tekst}</small>` : ""}</span>${r.html}</li>`).join("")}</ul>` : `<p class="muted">Nog leeg. Je cloud kijkt één keer per dag of er iets veranderde.</p>`}`;
      } catch (err) { mis(err); }
    };
  }
  function norm(id) {
    const n = d.normen.find((x) => x.id === id);
    toon(`<h3>${esc(n.naam)}</h3><p>${esc(n.kort)}. ${esc(n.versie)}.</p><h4>Voor wie is het?</h4><p>${esc(n.voor)}</p><h4>Hoe wordt het gecontroleerd?</h4><p>${esc(n.toets)}</p>
      ${n.kies ? `<label class="switch"><input type="checkbox" name="kies" ${n.gekozen ? "checked" : ""} ${d.beheer && !d.dicht ? "" : "disabled"}><span><b>Hier willen we aan voldoen</b><small>Dan tellen de onderwerpen die erbij horen mee.</small></span></label>` : `<p>Hier zorgt de maker van Eigen Cloud voor. <a href="https://github.com/renevanes/own-cloud/blob/main/COMPLIANCE.md" target="_blank" rel="noopener">Hoe het daarmee staat</a></p>`}
      <p class="error" role="alert"></p>${knoppen(`<a href="${esc(n.bron)}" target="_blank" rel="noopener">Bron</a>`)}`);
    const vak = dialog.querySelector("[name=kies]");
    if (vak) vak.onchange = async () => {
      try { await api("/api/compliance/normen", { method: "PUT", body: { normen: d.normen.filter((x) => (x.id === id ? vak.checked : x.gekozen)).map((x) => x.id) } }); await haal(); teken(); } catch (err) { vak.checked = !vak.checked; mis(err); }
    };
  }
  function dossier() {
    toon(`<h3>Dossier voor een auditor</h3><form class="form"><label class="switch"><input type="checkbox" name="mensen"><span><b>Ook wie er zijn en het logboek</b><small>Daar staan namen en mailadressen in. Een auditor vraagt er vaak om.</small></span></label>
      ${slotVelden(esc)}<p class="muted">Dat je dit dossier maakte, komt in het logboek van de cloud.</p><p class="error" role="status"></p><div class="row"><span class="grow"></span><button type="button" class="ghost" data-close>Sluiten</button><button class="primary">Downloaden</button></div></form>${SLOT_UITLEG}
      ${d.software ? "" : `<p class="muted">De lijst van softwareonderdelen zit er alleen in bij een uitgegeven versie.</p>`}`);
    koppelSlot(dialog, { api, adres: (form) => `/api/compliance/dossier${form.mensen.checked ? "?mensen=1" : ""}` });
  }

  dialog.addEventListener("click", async (e) => {
    if (e.target === dialog || e.target.closest("[data-close]")) return dialog.close();
    if (e.target.closest("a[href^='#']")) return dialog.close();
    const b = e.target.closest("[data-regel], [data-lijst], [data-taak], [data-toegang], [data-samen]"); if (!b) return;
    if ("toegang" in b.dataset) return samen.toegang(); if ("samen" in b.dataset) return samen.samen();
    if (b.dataset.taak) return hulp.doe(b.dataset.taak);
    if (b.dataset.lijst) return lijsten.open(b.dataset.lijst);
    const o = d.onderwerpen.find((x) => x.feiten.some((f) => f.regel?.id === b.dataset.regel)), { id, waarde } = o.feiten.find((f) => f.regel?.id === b.dataset.regel).regel; b.disabled = true;
    try { await api("/api/beleid", { method: "PUT", body: { id, stand: "verplicht", waarde } }); await haal(); teken(); onderwerp(o.id, "Opgeslagen. Terugdraaien kan bij Regels."); } catch (err) { b.disabled = false; mis(err); }
  });
  root.addEventListener("click", (e) => {
    const b = e.target.closest("[data-onderwerp], [data-lijst], [data-iso], [data-norm], [data-dossier], [data-taak], [data-taken], [data-zelf], [data-ai], [data-gedaan], [data-stuk], [data-samen], [data-toegang], [data-lekken], [data-verwerker]"); if (!b) return;
    if ("toegang" in b.dataset) return samen.toegang(); if ("samen" in b.dataset) return samen.samen(); if ("lekken" in b.dataset) return bewaken.lekken(); if ("verwerker" in b.dataset) return bewaken.verwerker();
    if (b.dataset.taak) return hulp.doe(b.dataset.taak); if (b.dataset.zelf) return hulp.zelf(b.dataset.zelf); if (b.dataset.stuk) return hulp.stuk(b.dataset.stuk);
    if ("taken" in b.dataset) return hulp.alles(); if ("ai" in b.dataset) return hulp.aiKeuze(); if ("gedaan" in b.dataset) return hulp.log();
    if (b.dataset.onderwerp) onderwerp(b.dataset.onderwerp); else if (b.dataset.lijst) lijsten.open(b.dataset.lijst); else if (b.dataset.norm) norm(b.dataset.norm); else if ("iso" in b.dataset) lijsten.iso(d); else dossier();
  });

  async function haal() { d = await api("/api/compliance"); }
  async function laad() {
    if (!d) root.innerHTML = `<h2>Compliance</h2><p class="muted">Bezig met laden…</p>`;
    try { await haal(); teken(); } catch (err) { root.innerHTML = `<h2>Compliance</h2><p class="error" role="alert">${esc(err.message)}</p>`; }
  }
  return { show: laad };
}

/** Hoe dit onderdeel in de app komt: zie index.js. */
export const onderdeel = { maak, instellingen: (d, naam) => { if (naam === "compliance") d.show(); } };
