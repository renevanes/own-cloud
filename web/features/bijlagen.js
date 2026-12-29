import { icoon } from "/shared/iconen.js";
import { LEESBAAR } from "/shared/leesdoc.js";
import { bytes } from "/shared/weergave.js";

const PER_KEER = 60;
/** Documenten toont Bestanden zelf (bewerken.js en leesdoc.js); de rest van wat te zien is zegt de server (soort). */
const TEZIEN = (naam) => /\.(docx|xls[xm])$/i.test(naam) || LEESBAAR.test(naam);

/**
 * Bijlagen en je cloud: een bijlage bekijken of bewaren in Bestanden of bij je foto's (src/mail/bijlagen.ts), en andersom iets uit
 * Bestanden of Foto's meesturen met een mail.
 */
export function createBijlagen({ api, esc, melding }, delen) {
  const dialog = document.createElement("dialog"); dialog.className = "dlg bijlage-dlg"; dialog.id = "bijlageDlg"; document.body.append(dialog);
  const $ = (s) => dialog.querySelector(s);
  function open(html) {
    dialog.innerHTML = html; if (!dialog.open) dialog.showModal();
    dialog.onclick = (e) => { if (e.target === dialog || e.target.closest("[data-close]")) dialog.close(); };
  }
  const kop = (titel, terug = false) => `<div class="row">${terug ? `<button type="button" class="ghost icoonknop" data-terug aria-label="Terug">${icoon("links")}</button>` : ""}<h3 class="grow">${esc(titel)}</h3><button type="button" class="ghost icoonknop" data-close aria-label="Sluiten">${icoon("sluit")}</button></div>`;
  const fout = '<p class="error" role="alert"></p>', mis = (err) => { const p = dialog.open && $(".error"); if (p) p.textContent = err.message; else melding(err.message); };
  /** Zoals Bestanden een bestand kent, maar dan op het adres van de bijlage. */
  const alsBestand = (a) => ({ id: a.id, naam: a.filename || "bijlage", soort: a.soort, foto: a.foto, grootte: a.size, isMap: false, adres: `/api/mail/attachments/${a.id}/bekijk/${encodeURIComponent(a.filename || "bijlage")}` });

  // ───────── Bij een bericht ─────────

  let hier = []; const vrij = () => hier.filter((a) => !a.virus?.slot);
  function rij(m) {
    hier = m.attachments; if (!hier.length) return "";
    // Op slot (src/virus): wel te zien, niet te openen.
    return `<div class="atts">${hier.map((a, i) => a.virus?.slot ? `<span class="bijlage dicht">${icoon("slot", "klein")} ${esc(a.filename)}</span>` : `<span class="bijlage"><a href="/api/mail/attachments/${a.id}" ${a.soort || TEZIEN(a.filename ?? "") ? `data-bijlage="${i}"` : ""}>${icoon("bijlage", "klein")} ${esc(a.filename)} <small>${bytes(a.size)}</small></a><button type="button" class="ghost icoonknop" data-bijlage-meer="${i}" aria-label="Meer voor ${esc(a.filename)}">${icoon("puntjes")}</button></span>`).join("")}${vrij().length > 1 ? `<button type="button" class="ghost" data-bijlage-alles>${icoon("map-in")}Alles bewaren</button>` : ""}</div>${hier.filter((a) => a.virus).map((a) => delen.virusscanner.zin(a.virus, hier.length > 1 ? a.filename : "")).join("")}`;
  }
  function tik(e) {
    const b = e.target.closest("[data-bijlage],[data-bijlage-meer],[data-bijlage-alles]"); if (!b) return false;
    if ("bijlageAlles" in b.dataset) bewaar(vrij().map(alsBestand));
    else if (b.dataset.bijlageMeer) acties(alsBestand(hier[b.dataset.bijlageMeer]));
    else { e.preventDefault(); delen.bestanden.view(alsBestand(hier[b.dataset.bijlage])); }
    return true;
  }
  function acties(f) {
    open(`${kop(f.naam)}<ul class="files-acts"><li><a class="meer-row" href="/api/mail/attachments/${f.id}" download="${esc(f.naam)}" data-close>${icoon("download")}<span class="grow">Downloaden</span></a></li>
      <li><button type="button" class="meer-row" data-naar="bestanden">${icoon("map-in")}<span class="grow">Bewaren in Bestanden</span></button></li>${f.foto ? `<li><button type="button" class="meer-row" data-naar="fotos">${icoon("foto")}<span class="grow">Bij je foto's zetten</span></button></li>` : ""}${f.foto ? "" : delen.papieren.actie((_, ic, naam) => `<li><button type="button" class="meer-row" data-naar="papieren">${icoon(ic)}<span class="grow">${naam}</span></button></li>`)}${delen.onkosten.actie((_, ic, naam) => `<li><button type="button" class="meer-row" data-naar="onkosten">${icoon(ic)}<span class="grow">${naam}</span></button></li>`, f.naam)}</ul>${fout}`);
    $("ul").onclick = async (e) => {
      const b = e.target.closest("[data-naar]"); if (!b) return;
      if (b.dataset.naar === "bestanden") return bewaar([f]);
      b.disabled = true;
      try { if (["papieren", "onkosten"].includes(b.dataset.naar)) { await delen[b.dataset.naar].zetErin({ bijlage: f.id }); return dialog.close(); } const r = await api(`/api/mail/attachments/${f.id}/bewaar`, { method: "POST", body: { naar: "fotos" } }); dialog.close(); melding(r.dubbel ? "Deze stond al bij je foto's." : "Staat bij je foto's."); }
      catch (err) { b.disabled = false; mis(err); }
    };
  }
  /** Kies een map en zet de bijlagen erin. */
  function bewaar(lijst) {
    blader({ titel: "Bewaren in Bestanden", knop: "Hier bewaren", klaar: async (map, naam) => {
      const wat = [...lijst]; let dubbel = 0;
      for (const f of wat) { const r = await api(`/api/mail/attachments/${f.id}/bewaar`, { method: "POST", body: { naar: "bestanden", map } }); if (r.dubbel) dubbel++; lijst.shift(); }
      dialog.close(); melding(dubbel === wat.length ? (dubbel === 1 ? "Dit bestand stond daar al." : "Deze bestanden stonden daar al.") : wat.length === 1 ? `Bewaard in ${naam}.` : `${wat.length} bestanden bewaard in ${naam}.`);
    } });
  }

  // ───────── Door je mappen bladeren ─────────

  /** Met `kies` tik je bestanden aan; anders kies je een map. `plek` = mapnummer, "gedeeld" of null (bovenaan). */
  async function blader(o, plek = null, spoor = []) {
    const gekozen = (o.gekozen ??= new Map());
    const eerst = $("[data-klaar]"), was = eerst?.disabled; let r;
    if (eerst) eerst.disabled = true; // Wie snel tikt, koos anders nog de map waar je net uit ging.
    try {
      r = plek === "gedeeld" ? { items: (await api("/api/bestanden/gedeeld")).items.filter((f) => f.isMap ? o.kies || f.schrijven : o.kies) }
        : await api("/api/bestanden?" + new URLSearchParams({ aantal: 200, sorteer: o.kies ? "nieuw" : "naam", ...(o.kies ? {} : { mappen: 1 }), ...(plek ? { map: plek } : {}) }));
    } catch (err) { if (eerst) eerst.disabled = was; if (!dialog.open) open(`${kop(o.titel)}${fout}`); return mis(err); }
    const naam = spoor.at(-1)?.naam ?? "Bestanden", mag = plek !== "gedeeld" && r.van?.schrijven !== false;
    const knop = () => (o.kies ? (gekozen.size ? `${gekozen.size} toevoegen` : "Toevoegen") : o.knop);
    open(`${kop(o.titel, !!spoor.length || !!o.terug)}<p class="files-where"><b>${esc(naam)}</b></p><ul class="files-acts kies">${!plek && r.gedeeld ? `<li><button type="button" class="meer-row" data-map="gedeeld" data-naam="Gedeeld met mij">${icoon("personen")}<span class="grow">Gedeeld met mij</span>${icoon("rechts", "chev")}</button></li>` : ""}${r.items.map((f, i) => (f.isMap
      ? `<li><button type="button" class="meer-row" data-map="${f.id}" data-naam="${esc(f.naam)}">${icoon("map")}<span class="grow">${esc(f.naam)}</span>${icoon("rechts", "chev")}</button></li>`
      : `<li><label class="check"><input type="checkbox" data-kies="${i}" ${gekozen.has(f.id) ? "checked" : ""}><span class="grow">${esc(f.naam)} <small>${bytes(f.grootte)}</small></span></label></li>`)).join("") || (!plek && r.gedeeld ? "" : `<li class="files-empty">${o.kies ? "Hier staat niets." : "Hier zijn geen mappen."}</li>`)}</ul>${fout}
      <div class="row">${mag && !o.kies ? '<button type="button" class="ghost" data-nieuw>Nieuwe map</button>' : ""}<span class="grow"></span><button type="button" class="primary" data-klaar ${o.kies ? (gekozen.size ? "" : "disabled") : mag ? "" : "disabled"}>${knop()}</button></div>`);
    $("[data-terug]")?.addEventListener("click", () => (spoor.length ? blader(o, spoor.at(-2)?.plek ?? null, spoor.slice(0, -1)) : o.terug()));
    $("ul").onclick = (e) => { const b = e.target.closest("[data-map]"); if (b) { const p = Number(b.dataset.map) || b.dataset.map; blader(o, p, [...spoor, { plek: p, naam: b.dataset.naam }]); } };
    $("ul").onchange = (e) => { const f = r.items[e.target.dataset.kies]; e.target.checked ? gekozen.set(f.id, f) : gekozen.delete(f.id); $("[data-klaar]").disabled = !gekozen.size; $("[data-klaar]").textContent = knop(); };
    $("[data-nieuw]")?.addEventListener("click", () => {
      open(`<form>${kop("Nieuwe map")}<label>Naam<input name="naam" required maxlength="200" autocomplete="off"></label>${fout}<div class="row"><span class="grow"></span><button class="primary">Maken</button></div></form>`);
      $("input").focus();
      $("form").onsubmit = async (e) => { e.preventDefault(); try { const m = await api("/api/bestanden/map", { method: "POST", body: { naam: e.target.elements.naam.value, map: plek } }); await blader(o, m.id, [...spoor, { plek: m.id, naam: m.naam }]); } catch (err) { mis(err); } };
    });
    $("[data-klaar]").onclick = async (e) => { const b = e.currentTarget; b.disabled = true; if (o.bezig) b.textContent = o.bezig; try { await (o.kies ? o.klaar([...gekozen.values()]) : o.klaar(plek, naam)); } catch (err) { b.disabled = false; b.textContent = knop(); mis(err); } };
  }

  // ───────── Meesturen met een mail ─────────

  /** Met een eigen adres staat het bij een andere dienst (elders.js). */
  const bestand = (f) => ({ ding: f.adres ? null : { soort: "bestand", id: f.id }, url: f.adres ? `${f.adres}&download=1` : `/api/bestanden/${f.id}/inhoud/${encodeURIComponent(f.naam)}?download=1`, filename: f.naam, size: f.grootte, mime: f.soort });
  const foto = (p) => ({ ding: { soort: "foto", id: p.id }, url: `/api/photos/${p.id}/download`, filename: p.filename, size: 0, mime: p.mime });
  /** Kies bestanden of foto's; `klaar` krijgt ze zoals een bijlage. */
  function kies(klaar) {
    const start = () => {
      open(`${kop("Uit je cloud")}<ul class="files-acts"><li><button type="button" class="meer-row" data-uit="bestanden">${icoon("map")}<span class="grow">Bestanden</span>${icoon("rechts", "chev")}</button></li><li><button type="button" class="meer-row" data-uit="fotos">${icoon("foto")}<span class="grow">Foto's</span>${icoon("rechts", "chev")}</button></li></ul>${fout}`);
      $("ul").onclick = (e) => {
        const uit = e.target.closest("[data-uit]")?.dataset.uit;
        if (uit === "bestanden") blader({ titel: "Bestanden meesturen", kies: true, terug: start, klaar: (l) => { dialog.close(); klaar(l.map(bestand)); } });
        if (uit === "fotos") fotos(start, (l) => { dialog.close(); klaar(l.map(foto)); }).catch(mis);
      };
    };
    start();
  }
  async function fotos(terug, klaar) {
    const gekozen = new Map(), rijen = new Map(); let laatste = null;
    open(`${kop("Foto's meesturen", true)}<div class="kies-fotos" role="group" aria-label="Kies foto's"></div><p class="muted" data-leeg hidden>Je hebt nog geen foto's om te kiezen.</p>${fout}<div class="row"><button type="button" class="ghost" data-ouder hidden>Oudere foto's</button><span class="grow"></span><button type="button" class="primary" data-klaar disabled>Toevoegen</button></div>`);
    const raster = $(".kies-fotos"), knop = $("[data-klaar]"), ouder = $("[data-ouder]");
    const meer = async () => {
      const r = await api("/api/photos?" + new URLSearchParams({ limit: PER_KEER, ...(laatste ? { before: laatste.taken_at, beforeId: laatste.id } : {}) }));
      if (!raster.isConnected) return;
      laatste = r.at(-1) ?? laatste; ouder.hidden = r.length < PER_KEER; $("[data-leeg]").hidden = !!laatste; r.forEach((p) => rijen.set(p.id, p));
      raster.insertAdjacentHTML("beforeend", r.map((p) => `<button type="button" data-foto="${p.id}" aria-pressed="false" aria-label="${esc(p.filename)}">${p.has_thumb ? `<img src="/api/photos/${p.id}/thumb" alt="" loading="lazy">` : `<small>${esc(p.filename)}</small>`}<i>${icoon("vink")}</i></button>`).join(""));
    };
    raster.onclick = (e) => {
      const b = e.target.closest("[data-foto]"); if (!b) return; const id = Number(b.dataset.foto), aan = !gekozen.has(id);
      aan ? gekozen.set(id, rijen.get(id)) : gekozen.delete(id); b.setAttribute("aria-pressed", String(aan)); knop.disabled = !gekozen.size; knop.textContent = gekozen.size ? `${gekozen.size} toevoegen` : "Toevoegen";
    };
    $("[data-terug]").onclick = terug; ouder.onclick = () => meer().catch(mis); knop.onclick = () => klaar([...gekozen.values()]);
    await meer();
  }
  const mailen = (lijst) => delen.mail.open({ forward: lijst.map(bestand) });
  /** Alleen uit Bestanden, voor een ander onderdeel; `klaar` krijgt de bestanden zelf. */
  const uitBestanden = (titel, klaar) => blader({ titel, kies: true, klaar: async (l) => { dialog.close(); await klaar(l); } });
  /** Een map kiezen voor een ander onderdeel: `klaar` krijgt het nummer (null = bovenaan) en de naam. Geeft dat een fout, dan staat die in het venster. */
  const kiesMap = (o) => blader({ ...o, klaar: async (...a) => { await o.klaar(...a); dialog.close(); } });
  return { rij, tik, acties, kies, kiesMap, uitBestanden, mailen, mailFoto: (...p) => delen.mail.open({ forward: p.map(foto) }) };
}

/** Hoe dit onderdeel in de app komt: zie index.js. */
export const onderdeel = { maak: createBijlagen };
