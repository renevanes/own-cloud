import { icoon } from "/shared/iconen.js";
import { bytes } from "/shared/weergave.js";
import { createArchiefregels } from "./archiefregels.js";
import { knopRij } from "./compliancelijsten.js";
import { foldSections, phoneScreen } from "./fold.js";
import { eur } from "./profielschuiven.js";

/**
 * Het archief van Bestanden (src/opslag/archief): vooraf zien wat archiveren oplevert, terughalen met hoe ver het is, en het scherm met alles wat erin staat.
 * De vensters openen vanuit het menu bij een bestand of map, na het kiezen van een paar bestanden, en vanzelf bij een bestand dat eerst terug moet.
 */
const getal = (n) => Number(n).toLocaleString("nl-NL");
const dag = (ms) => new Date(ms).toLocaleDateString("nl-NL", { day: "numeric", month: "long", year: "numeric" });
const moment = (ms) => new Date(ms).toLocaleString("nl-NL", { weekday: "long", hour: "2-digit", minute: "2-digit" });
const bestanden = (n) => (n === 1 ? "1 bestand" : `${getal(n)} bestanden`);
/** Een klein bedrag eerlijk: € 0,00 zegt niets. */
export const bedrag = (n) => (n < 0.01 ? "minder dan 1 cent" : `ongeveer ${eur(n)}`);
const WIJZE = { archief: "Archief", diep: "Diep archief" }, PER_BLAD = () => (phoneScreen() ? 6 : 20), pad = "/api/bestanden/archief";

export function createArchief({ api, esc, me, section, melding, houdBij }, delen) {
  const root = section("archief", "Archief"), fold = { open: "In het archief" };
  const dialog = document.createElement("dialog"); dialog.className = "dlg"; dialog.id = "archiefDlg"; document.body.append(dialog);
  const $ = (s) => dialog.querySelector(s), kop = (tekst) => `<div class="row"><h3 class="grow">${tekst}</h3><button type="button" class="ghost icoonknop" data-close aria-label="Sluiten">${icoon("sluit")}</button></div>`;
  const open = (html) => { volgt = null; dialog.innerHTML = html; if (!dialog.open) dialog.showModal(); dialog.scrollTop = 0; };
  dialog.addEventListener("click", (e) => { if (e.target === dialog || e.target.closest("[data-close]")) dialog.close(); });
  dialog.addEventListener("close", () => { volgt = null; });
  const mis = (err) => { const p = $(".error"); if (dialog.open && p) p.textContent = err.message; else melding(err.message); };
  const post = (weg, body) => api(pad + weg, { method: "POST", body });
  let d = null, blad = 0, /** Het bestand waarvan het venster laat zien hoe ver het terughalen is. */ volgt = null;
  /** Wat op dit toestel offline staat. */
  const houd = async () => { const files = delen.offline.files; return files.can() ? [...await files.kept().catch(() => [])].filter((id) => id > 0).slice(0, 5000) : []; };
  /** Na een wijziging: het scherm hier en de lijst in Bestanden. */
  const bij = () => { if (d) void laad(true); if (!document.querySelector("#tab-bestanden").hidden) void delen.bestanden.ververs(); };

  // ───────── Archiveren ─────────

  /** `dingen`: { id, naam }. `klaar` krijgt te horen dat het gebeurd is. */
  async function kies(dingen, klaar = () => {}) {
    const ids = dingen.map((f) => f.id), hier = await houd(), r = await post("/vooraf", { ids, houd: hier }), k = r.kan, wat = dingen.length === 1 ? esc(dingen[0].naam) : `${getal(dingen.length)} gekozen`;
    if (!k.archief) return open(`${kop("Archiveren")}<p>${esc(k.waarom)}</p><div class="row"><span class="grow"></span>${me()?.owner ? `<a class="btn ghost" href="#instellingen/clouds" data-close>Een tweede plek regelen</a>` : ""}<button type="button" class="primary" data-close>Sluiten</button></div>`);
    const keuze = (waarde, naam, uitleg) => `<label class="check os-wijze"><input type="radio" name="wijze" value="${waarde}" ${waarde === "archief" ? "checked" : ""}><span>${naam}<small>${uitleg}</small></span></label>`;
    open(`<form>${kop("Archiveren")}<p><b>${wat}</b></p>
      ${k.diep ? keuze("archief", "Archief", "Openen kan altijd, en duurt hooguit iets langer.") + keuze("diep", "Diep archief", "Het goedkoopst. Voor je het opent haal je het eerst terug, en dat kan een dag duren.") : `<p class="muted">Openen kan altijd, en duurt hooguit iets langer.</p>`}
      ${r.gedeeld ? `<label class="check os-wijze"><input type="checkbox" name="ook"><span>${r.gedeeld === 1 ? "Ook het bestand dat je deelt of offline bewaart" : `Ook de ${getal(r.gedeeld)} bestanden die je deelt of offline bewaart`}<small>Anders blijven die gewoon staan.</small></span></label>` : ""}
      <div class="archief-uitkomst" role="status"></div>
      <p class="error" role="alert"></p><div class="row"><span class="grow"></span><button type="button" class="ghost" data-close>Annuleren</button><button class="primary">Archiveren</button></div></form>`);
    const form = $("form"), wijze = () => form.elements.wijze?.value ?? "archief", ook = () => !!form.elements.ook?.checked;
    const teken = () => {
      const t = ook() ? r.met : r.zonder, w = t[wijze()], uit = [];
      $(".primary").disabled = !t.aantal;
      if (!t.aantal) uit.push(r.gedeeld ? "Dit deel je of bewaar je offline. Zet het vinkje als het toch mag." : "Hier zit nog niets in. Archiveren kan zodra er een bestand in staat.");
      else {
        uit.push(`${bestanden(t.aantal)}, samen ${bytes(t.bytes)}.`); if (t.server) uit.push(`Op je server komt ${bytes(t.server)} vrij.`);
        uit.push(!k.werk ? "Je opslag wordt hier nu niet goedkoper van: in je back-ups blijft alles staan zoals het is." : w.scheelt === null ? "Wat het per maand scheelt weten we niet, want er mist een prijs." : w.scheelt > 0 ? `Het scheelt ${bedrag(w.scheelt)} per maand.` : "Voor de opslag scheelt het niets: dit is te klein voor een goedkopere soort.");
        if (wijze() === "diep") uit.push(w.terug === null ? "Terughalen kan iets kosten." : `Alles terughalen kost ${bedrag(w.terug)}.`);
        if (t.klein && t.klein < t.aantal) uit.push(t.klein === 1 ? "1 bestand is kleiner dan 1 MB en blijft ook op je server." : `${getal(t.klein)} bestanden zijn kleiner dan 1 MB en blijven ook op je server.`);
        uit.push("Er blijven altijd minstens twee kopieën. De naam en het voorbeeld zie je gewoon.");
      }
      $(".archief-uitkomst").innerHTML = uit.map((z) => `<p>${z}</p>`).join("");
    };
    form.onchange = teken; teken();
    form.onsubmit = async (e) => {
      e.preventDefault(); const knop = $(".primary"); knop.disabled = true;
      try {
        const u = await post("", { ids, wijze: wijze(), ook: ook(), houd: hier }); dialog.close(); klaar(); bij();
        melding([u.aantal === 1 ? "1 bestand staat in het archief." : `${getal(u.aantal)} bestanden staan in het archief.`, u.overgeslagen ? "Wat je deelt of offline bewaart bleef staan." : ""].filter(Boolean).join(" "), async () => { await post("/terug", { ids, blijvend: true }); bij(); });
      } catch (err) { knop.disabled = false; mis(err); }
    };
  }

  // ───────── Terughalen ─────────

  /** Voorgoed uit het archief: het is weer een gewoon bestand. */
  async function eruit(f, klaar = () => {}) {
    const r = await post("/terug", { ids: [f.id], blijvend: true }); dialog.close(); klaar(); bij();
    melding(r.later ? "Staat niet meer in het archief. Op je server is nu te weinig ruimte, dus het blijft voorlopig in je opslag." : r.komt ? "Staat niet meer in het archief, en komt terug op je server." : "Staat niet meer in het archief.");
  }
  /** Het venster bij iets uit het diepe archief: terughalen, of hoe ver dat is. `prijs` is wat het kost, of null. */
  function terug(f, { prijs = null, komt = null, eigen = true } = {}, klaar) {
    if (komt) {
      open(`${kop("Wordt teruggehaald")}<p><b>${esc(f.naam)}</b></p><p role="status">Gevraagd op ${moment(komt)}. Het duurt een paar minuten tot een dag, dus hooguit tot ${moment(komt + 864e5)}.</p><p class="muted">${eigen ? "Je kunt gewoon verder. In Archief zie je hoe ver het is." : "Je kunt gewoon verder."}</p>
        <div class="row"><span class="grow"></span><button type="button" class="primary" data-close>Sluiten</button></div>`);
      if (!f.isMap) { volgt = f; kijkMee(); } return;
    }
    open(`${kop("Uit het diepe archief")}<p><b>${esc(f.naam)}</b></p><p>Dit staat in het diepe archief. Terughalen duurt een paar minuten tot een dag. ${prijs === null ? "" : `Het kost ${bedrag(prijs)}. `}Daarna staat het een week voor je klaar.</p>
      <p class="error" role="alert"></p><div class="row">${eigen ? `<button type="button" class="ghost" data-eruit>Voorgoed uit het archief</button>` : ""}<span class="grow"></span><button type="button" class="primary" data-haal>Terughalen</button></div>`);
    $("[data-haal]").onclick = async (e) => {
      const b = e.currentTarget; b.disabled = true;
      try { const r = await post("/terug", { ids: [f.id] }); klaar?.(); bij(); if (r.komt) terug(f, { komt: Date.now(), eigen }); else { dialog.close(); melding(f.isMap ? "Alles staat klaar." : "Het staat klaar."); } } catch (err) { b.disabled = false; mis(err); }
    };
    $("[data-eruit]")?.addEventListener("click", (e) => { e.currentTarget.disabled = true; eruit(f, klaar).catch((err) => { e.target.disabled = false; mis(err); }); });
  }
  /** Terughalen vanuit het menu of het scherm: wat het kost hoort daarbij. */
  async function haal(f, klaar) {
    if (f.isMap) { const r = await post("/vooraf", { ids: [f.id] }); return terug(f, { prijs: r.met.diep.terug }, klaar); }
    const p = await api(`/api/bestanden/${f.id}/opslag`); if (p.opent && p.opent !== "wachten" && !p.komt) { klaar?.(); return melding("Dit kun je nu meteen openen."); }
    terug(f, { prijs: p.terugKost ?? null, komt: p.komt, eigen: p.mijn }, klaar);
  }
  /** Voor het openen. Staat het alleen nog in het diepe archief, dan komt eerst dit venster en is het antwoord false. */
  async function opent(f) {
    let p; try { p = await api(`/api/bestanden/${f.id}/opslag`); } catch { return true; } // dan proberen we het gewoon
    if (p.opent !== "wachten") return true;
    terug(f, { prijs: p.terugKost ?? null, komt: p.komt, eigen: p.mijn }); return false;
  }
  /** Zolang het venster open staat: is het er al? */
  const kijkMee = houdBij(() => dialog.open && !!volgt, async () => {
    const f = volgt, p = await api(`/api/bestanden/${f.id}/opslag`); if (f !== volgt || p.komt) return true;
    open(`${kop("Staat klaar")}<p><b>${esc(f.naam)}</b></p><p role="status">Het is terug en blijft een week klaarstaan.</p><div class="row"><span class="grow"></span><button type="button" class="primary" data-open>Openen</button></div>`);
    $("[data-open]").onclick = () => { dialog.close(); void delen.bestanden.view(f); }; bij(); return false;
  });

  // ───────── Het scherm ─────────

  const regels = createArchiefregels({ api, esc, melding, me }, { pad, post, open, kop, $, sluit: () => dialog.close(), mis, getal, bestanden, bedrag, houd, bij, kan: () => d.kan, regels: () => d.regels, teken: () => { if (d) teken(); } }, delen);
  const onderweg = (t) => `<li><span class="grow"><b>${t.aantal === 1 ? esc(t.naam) : bestanden(t.aantal)}</b><small>${t.klaar < t.aantal ? [t.aantal > 1 ? `${getal(t.klaar)} van ${getal(t.aantal)} zijn er.` : "", `Hooguit tot ${moment(t.uiterlijk)}.`].filter(Boolean).join(" ") : "Staat klaar."}</small>${t.aantal > 1 && t.klaar < t.aantal ? `<progress max="${t.aantal}" value="${t.klaar}" aria-label="Hoe ver het terughalen is"></progress>` : ""}</span></li>`;
  const ding = (i, n) => knopRij(`data-ding="${n}"`, esc(i.naam), [WIJZE[i.wijze], i.isMap ? `${bestanden(i.aantal)}, ${bytes(i.bytes)}` : bytes(i.bytes)].join(". "));
  function teken() {
    const per = PER_BLAD(), bladen = Math.max(1, Math.ceil(d.items.length / per)); blad = Math.min(blad, bladen - 1);
    const komt = d.terug.filter((t) => t.klaar < t.aantal), som = d.items.reduce((a, i) => a + i.bytes, 0);
    root.innerHTML = `<h2>Archief</h2><p class="muted">Wat je zelden opent, bewaard waar het weinig kost. De naam en het voorbeeld blijf je gewoon zien in Bestanden.</p>
      ${d.kan.archief ? "" : `<p class="note">${esc(d.kan.waarom)}${me()?.owner ? ` <a href="#instellingen/clouds">Een tweede plek regelen</a>` : ""}</p>`}
      ${d.terug.length ? `<h3 data-state="${komt.length ? "Bezig" : "Klaar"}">Teruggehaald</h3><ul class="feature-list archief-terug">${d.terug.slice(0, phoneScreen() ? 4 : 10).map(onderweg).join("")}</ul>` : ""}
      ${d.regels ? regels.blokVoorstel() : ""}
      <h3 data-state="${d.items.length ? bytes(som) : "Leeg"}">In het archief</h3>
      ${d.items.length ? `<ul class="meer-group">${d.items.slice(blad * per, (blad + 1) * per).map((i, n) => ding(i, blad * per + n)).join("")}</ul>${bladen > 1 ? `<div class="row archief-blad"><button type="button" class="ghost icoonknop" data-blad="${blad - 1}" aria-label="Vorige bladzijde" ${blad ? "" : "disabled"}>${icoon("links")}</button><span>${blad + 1} van ${bladen}</span><button type="button" class="ghost icoonknop" data-blad="${blad + 1}" aria-label="Volgende bladzijde" ${blad + 1 < bladen ? "" : "disabled"}>${icoon("rechts")}</button></div>` : ""}`
        : `<p class="muted">Er staat nog niets in. Archiveren doe je in Bestanden, in het menu bij een bestand of map. Houd je een bestand even ingedrukt, dan kun je er meer tegelijk kiezen.</p>`}
      ${d.regels ? regels.blokRegels(d.regels) : ""}
      <h3>Hoe het werkt</h3><ul class="os-hoe">
        <li>Wat je archiveert gaat van je server af en blijft in je opslag. Openen kan gewoon, en duurt hooguit iets langer.</li>
        ${d.kan.diep ? `<li>Het diepe archief is het goedkoopst. Terughalen duurt een paar minuten tot een dag.${d.terugKost ? ` Dat kost ongeveer ${eur(d.terugKost * 100)} per 100 GB.` : ""}</li>` : ""}
        <li>Van elk bestand blijven altijd minstens twee kopieën. Lukt dat even niet, dan blijft het gewoon staan.</li>
        <li>Wat je opent of terughaalt staat daarna een week op je server.</li>
        <li>Wat je deelt of offline bewaart gaat alleen mee als je dat erbij kiest.</li>
        ${d.regels ? "<li>Wat je lang niet opent stellen we voor. Jij keurt het goed, of je kiest zelf wat er vanzelf mag.</li>" : ""}
        ${d.kan.archief && !d.kan.werk ? "<li>Je cloud heeft nu alleen back-ups buiten de server. Daarin wordt wat er al staat niet goedkoper. Je server krijgt wel ruimte.</li>" : ""}${d.kan.archief && !d.kan.werk && me()?.owner ? `<li><a href="#instellingen/clouds">Opslag erbij waar het wel goedkoper wordt</a>. Kies bij je aanbieder Opslag koppelen, en dan Werkopslag voor je archief.</li>` : ""}</ul>`;
    foldSections(root, fold);
  }
  async function laad(opnieuw = false) {
    if (!d) root.innerHTML = `<h2>Archief</h2><p class="muted">Bezig met laden…</p>`;
    try { const eerst = !d; d = await api(pad); if (eerst && d.klaar) fold.open = "Voorstel"; teken(); if (d.regels && (opnieuw || !regels.klaar())) void regels.laad(); return d.terug.some((t) => t.klaar < t.aantal); } catch (err) { if (!d) root.innerHTML = `<h2>Archief</h2><p class="error" role="alert">${esc(err.message)}</p>`; else melding(err.message); return false; }
  }
  /** Eén ding uit de lijst: erheen, terughalen of eruit. */
  function bekijk(i) {
    const act = (id, beeld, naam) => `<li><button type="button" class="meer-row" data-act="${id}">${icoon(beeld)}<span class="grow">${naam}</span></button></li>`;
    open(`${kop(esc(i.naam))}<p class="muted">${i.sinds ? `${WIJZE[i.wijze]} sinds ${dag(i.sinds)}.` : `${WIJZE[i.wijze]}.`} ${i.isMap ? `${bestanden(i.aantal)}, samen ${bytes(i.bytes)}.` : `${bytes(i.bytes)}.`}</p>
      <ul class="files-acts"><li><a class="meer-row" href="#bestanden${i.isMap ? `/${i.id}` : i.map ? `/${i.map}` : ""}" data-close>${icoon("map")}<span class="grow">${i.isMap ? "Naar deze map" : "Naar de map waar het in staat"}</span></a></li>${i.wijze === "diep" ? act("haal", "ophalen", "Terughalen om te openen") : ""}${act("eruit", "terugdraai", "Uit het archief halen")}</ul><p class="error" role="alert"></p>`);
    $("ul").onclick = (e) => { const a = e.target.closest("[data-act]")?.dataset.act; if (a) (a === "haal" ? haal(i) : eruit(i)).catch(mis); };
  }
  root.addEventListener("change", (e) => regels.vink(e, root));
  root.addEventListener("click", (e) => {
    if (regels.klik(e)) return;
    const b = e.target.closest("[data-ding], [data-blad]"); if (!b) return;
    if (b.dataset.blad) { blad = Number(b.dataset.blad); return teken(); }
    bekijk(d.items[b.dataset.ding]);
  });
  houdBij("archief", (knop) => (knop || d?.terug.some((t) => t.klaar < t.aantal) ? laad(!!knop) : false));

  return { show: (naam) => { if (naam === "archief") return laad(true); }, kies, haal, eruit, opent };
}

/** Hoe dit onderdeel in de app komt: zie index.js. */
export const onderdeel = { maak: createArchief, instellingen: (d, naam) => d.show(naam) };
