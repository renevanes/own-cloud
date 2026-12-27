import { icoon } from "/shared/iconen.js";
import { melding } from "./melding.js";

/** Zoveel bronnen krijgen bovenin Bestanden een eigen regel; zijn het er meer, dan staan ze samen achter één regel. */
const LOS = 2;

/**
 * Bestanden die bij Google Drive, OneDrive of andere opslag blijven staan (src/gdrive/elders.ts), in het scherm Bestanden. Ook een map die iemand
 * uit een andere cloud met je deelt (src/verbonden); die staat bij Gedeeld met mij, en daar kun je soms ook iets in zetten.
 * Het adres is #bestanden/elders (alle bronnen), #bestanden/elders/<bron> of #bestanden/elders/<bron>/<map>.
 */
export function createElders({ api, esc, dialog, open, stip, kiesMap }) {
  const $ = (s) => dialog.querySelector(s);
  let bronnen = [];

  function lees(sub) {
    const m = /^elders(?:\/([^/]+)(?:\/(.+))?)?$/.exec(sub ?? ""); if (!m) return null;
    let map = null; try { map = m[2] ? decodeURIComponent(m[2]) : null; } catch { /* een adres dat niet klopt: dan de bron zelf */ }
    return { bron: m[1] ?? null, map };
  }
  async function alle(q = "") {
    const r = await api("/api/elders" + (q ? `?q=${encodeURIComponent(q)}` : "")).catch(() => ({ bronnen: [] })); // zonder verbinding staan ze er gewoon niet bij
    if (!q) bronnen = r.bronnen; return r.bronnen;
  }
  const dienstVan = async (id) => (bronnen.find((b) => b.id === id) ?? (await alle()).find((b) => b.id === id))?.dienst ?? "de dienst";

  const rij = (naar, naam, sub, omgeving) => `<li><button type="button" class="file-row" data-elders="${esc(naar)}"><span class="tegel map">${icoon("wolk")}</span><span class="grow"><b>${omgeving ? stip(omgeving) : ""}${esc(naam)}</b><small>${esc(sub)}</small></span></button></li>`;
  const bronRij = (b) => rij(`elders/${b.id}`, b.naam, [b.fout ? "Nu niet bereikbaar" : "Blijft daar staan", b.account].filter(Boolean).join(" · "), b.omgeving);
  /** De regels bovenaan Bestanden. Zoek je, dan alleen waar iets gevonden is. */
  async function rijen(q) {
    let l = await alle(q);
    if (!q) l = l.filter((b) => !b.vanMens);
    if (q) return l.filter((b) => b.gevonden).map((b) => rij(`elders/${b.id}`, b.naam, `${b.gevonden.toLocaleString("nl-NL")} gevonden`, b.omgeving)).join("");
    return l.length > LOS ? rij("elders", "Bestanden elders", l.map((b) => b.naam).join(", ")) : l.map(bronRij).join("");
  }
  /** De mappen van mensen in een andere cloud, voor Gedeeld met mij. */
  const vanMensen = async () => (await alle()).filter((b) => b.vanMens).map((b) => rij(`elders/${b.id}`, b.naam, [`van ${b.account}`, b.fout ? "nu niet bereikbaar" : b.lezen ? "wordt opgehaald" : "in een andere cloud"].join(" · "), b.omgeving)).join("");
  /** Wat er in deze map staat, zoals /api/bestanden het zegt. */
  async function haal(plek, q, p) {
    if (!plek.bron) { const l = (await alle()).filter((b) => !b.vanMens); return { items: [], totaal: 0, pad: [], rijen: l.map(bronRij).join("") || `<li class="files-empty">${icoon("wolk")}Er is nu niets wat ergens anders blijft staan.</li>` }; }
    if (q) p.set("q", q); else if (plek.map) p.set("in", plek.map);
    const r = await api(`/api/elders/${encodeURIComponent(plek.bron)}?${p}`), b = r.bron;
    if (!bronnen.some((x) => x.id === b.id)) void alle();
    const tekst = b.fout ?? (b.lezen ? "We kijken nog wat er staat. De lijst is nog niet compleet." : `Dit staat bij ${b.dienst}. Openen haalt het even op.`);
    if (b.vanMens) return { ...r, van: { naam: b.account, schrijven: !!b.schrijven }, uitleg: esc(b.fout || b.lezen ? tekst : b.schrijven ? `Van ${b.account}, in een andere cloud.` : `Van ${b.account}, in een andere cloud. Je kunt hier alleen kijken.`) };
    return { ...r, uitleg: esc(tekst) + (plek.map || q ? "" : ` <a href="#instellingen/${esc(b.scherm)}">Instellen</a>`) };
  }
  /** Van een map of bron terug naar waar je vandaan kwam. */
  const terug = (plek) => (!plek.bron ? null : bronnen.find((b) => b.id === plek.bron)?.vanMens ? "gedeeld" : bronnen.filter((b) => !b.vanMens).length > LOS ? "elders" : null);

  /** Eerst ophalen, dan pas laten zien: lukt het niet, dan staat er waarom. */
  const klaar = (f) => api(`/api/elders/${f.elders}/klaar?ding=${encodeURIComponent(f.ding)}`);
  const bij = (f) => api(`/api/elders/${f.elders}/bij?ding=${encodeURIComponent(f.ding)}`).then((r) => r.adres).catch(() => null);

  function kopie(f) {
    kiesMap({ titel: "Kopie in je cloud zetten", knop: "Hierheen", bezig: "Wordt gekopieerd…", klaar: async (map, naam) => {
      const r = await api(`/api/elders/${f.elders}/kopie?ding=${encodeURIComponent(f.ding)}`, { method: "POST", body: { map } });
      melding(r.later ? "Dit is een groot bestand. Het komt vanzelf in je cloud. Bij Meldingen zie je wanneer het klaar is." : r.dubbel ? "Dit bestand stond daar al." : `Er staat nu een kopie in ${naam}.`);
    } });
  }

  // ───────── Samen wijzigen in een map uit een andere cloud ─────────

  const waar = (id) => decodeURIComponent(id.split("/")[2] ?? "");
  const nieuweMap = (plek, naam, hergebruik = false) => api(`/api/elders/${plek.bron}/map`, { method: "POST", body: { naam, hergebruik, ...(plek.map ? { in: plek.map } : {}) } });
  const uploadAdres = (plek, meer) => `/api/elders/${plek.bron}/upload?${new URLSearchParams({ ...(plek.map ? { in: plek.map } : {}), ...(meer ? { meer: "1" } : {}) })}`;
  const wijzig = (f, method, body) => api(`/api/elders/${f.elders}/ding?ding=${encodeURIComponent(f.ding)}`, { method, body });
  /** Blader naar de map waar het heen moet. */
  async function verplaats(f, naar, van, klaar) {
    let r; try { r = await api(`/api/elders/${f.elders}?${new URLSearchParams({ aantal: 200, ...(naar ? { in: naar } : {}) })}`); } catch (err) { $(".error").textContent = err.message; return; }
    const hier = r.pad.at(-1), mappen = r.items.filter((m) => m.isMap && m.ding !== f.ding);
    open(`<h3>${esc(f.naam)} verplaatsen</h3><p class="files-where">${naar ? `<button type="button" class="ghost icoonknop" data-up aria-label="Terug">${icoon("links")}</button>` : ""}<b>${esc(hier.name)}</b></p>
      <ul class="files-acts kies">${mappen.map((m) => `<li><button type="button" class="meer-row" data-map="${esc(m.ding)}">${icoon("map")}<span class="grow">${esc(m.naam)}</span>${icoon("rechts", "chev")}</button></li>`).join("") || '<li class="files-empty">Hier zijn geen mappen.</li>'}</ul>
      <p class="error" role="alert"></p><div class="row"><span class="grow"></span><button type="button" class="ghost" data-close>Annuleren</button><button type="button" class="primary" data-here ${(naar ?? "") === van ? "disabled" : ""}>Hierheen</button></div>`);
    $("ul").onclick = (e) => { const m = e.target.closest("[data-map]"); if (m) verplaats(f, m.dataset.map, van, klaar); };
    $("[data-up]")?.addEventListener("click", () => verplaats(f, waar(r.pad.at(-2).id) || null, van, klaar));
    $("[data-here]").onclick = async (e) => { e.target.disabled = true; try { await wijzig(f, "PATCH", { map: naar ?? "/" }); dialog.close(); klaar(); } catch (err) { e.target.disabled = false; $(".error").textContent = err.message; } };
  }

  async function acties(f, { downloaden, mailen, vraag, klaar: na, hier }) {
    const act = (id, naam, label, cls = "") => `<li><button type="button" class="meer-row ${cls}" data-act="${id}">${icoon(naam)}<span class="grow">${label}</span></button></li>`;
    const dienst = await dienstVan(f.elders), mag = !f.isMap && !f.dicht, bron = bronnen.find((b) => b.id === f.elders), wijzigen = !!bron?.schrijven && hier !== undefined;
    open(`<div class="row"><h3 class="grow">${esc(f.naam)}</h3><button type="button" class="ghost icoonknop" data-close aria-label="Sluiten">${icoon("sluit")}</button></div>
      <ul class="files-acts">${mag ? `<li><a class="meer-row" data-haal href="${esc(downloaden)}" download="${esc(f.naam)}">${icoon("download")}<span class="grow">Downloaden</span></a></li>${act("mail", "mail", "Mailen")}${act("kopie", "map-in", "Kopie in je cloud zetten")}` : ""}${wijzigen ? act("noem", "schrijf", "Naam wijzigen") + act("zet", "map-in", "Verplaatsen") + act("weg", "prullenbak", "Verwijderen", "danger") : ""}</ul>
      <p class="muted" role="status">${esc(f.dicht ? `Dit kun je alleen bij ${dienst} zelf openen.` : mag ? `Dit staat bij ${dienst}. Een kopie in je cloud verandert daarna niet meer mee.` : `Deze map staat bij ${dienst}.`)}</p><p class="error" role="alert"></p>`);
    const lijst = $("ul"), status = $('[role="status"]'), uitleg = status.textContent;
    const eerst = async (werk) => { $(".error").textContent = ""; status.textContent = "Wordt opgehaald…"; try { await klaar(f); if (lijst.isConnected) werk(); } catch (err) { if (lijst.isConnected) { status.textContent = uitleg; $(".error").textContent = err.message; } } };
    lijst.onclick = (e) => {
      const haalt = e.target.closest("[data-haal]"), a = e.target.closest("[data-act]")?.dataset.act;
      if (haalt && !haalt.dataset.klaar) { e.preventDefault(); void eerst(() => { haalt.dataset.klaar = "ja"; haalt.click(); dialog.close(); }); }
      if (a === "mail") void eerst(() => mailen(f));
      if (a === "kopie") { dialog.close(); kopie(f); }
      if (a === "noem") vraag("Naam wijzigen", "Nieuwe naam", f.naam, "Opslaan", (naam) => wijzig(f, "PATCH", { naam }));
      if (a === "zet") void verplaats(f, hier || null, hier, na);
      if (a === "weg") { const b = e.target.closest("button"); b.disabled = true; $(".error").textContent = ""; wijzig(f, "DELETE").then(() => { dialog.close(); melding(`Verwijderd. ${bron.account} kan het nog terughalen.`); na(); }, (err) => { b.disabled = false; $(".error").textContent = err.message; }); }
    };
    const adres = await bij(f); if (adres && lijst.isConnected) lijst.insertAdjacentHTML("beforeend", `<li><a class="meer-row" href="${esc(adres)}" target="_blank" rel="noopener noreferrer" data-close>${icoon("extern")}<span class="grow">${esc(`Openen bij ${dienst}`)}</span></a></li>`);
  }
  /** Van wie is deze map uit een andere cloud? */
  const vanWie = (id) => bronnen.find((b) => b.id === id)?.account ?? "";
  return { lees, rijen, vanMensen, vanWie, haal, terug, klaar, acties, nieuweMap, uploadAdres };
}
