/** Een foto van een paspoort, ID-kaart of rijbewijs lezen op het eigen toestel, nakijken en als stamgegevens bewaren. */
import { DOCUMENTEN, naamVan, schoonmaken, SOORTEN, VELDEN, veldNaam } from "./schema.js";

const plat = (s) => (s ?? "").normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/[^a-z0-9]/g, "");
/** Wie van de mensen is dit? Zelfde BSN, of dezelfde achternaam met dezelfde geboortedatum of eerste voornaam. */
export function zoekPersoon(mensen, p) {
  const eerste = (v) => plat((v.voornamen || v.roepnaam || "").split(" ")[0]);
  return mensen.find((m) => p.bsn && m.velden.bsn === p.bsn) ?? mensen.find((m) => p.naam && plat(m.velden.naam) === plat(p.naam) && (m.velden.geboortedatum && p.geboortedatum ? m.velden.geboortedatum === p.geboortedatum : eerste(p) && eerste(m.velden) === eerste(p))) ?? null;
}
const vandaag = () => new Date().toLocaleDateString("sv-SE");
/** RIJBEWIJS schrijft alles in hoofdletters: maak er gewone namen van. */
const gewoon = (s) => (s && s === s.toUpperCase() ? s.toLowerCase().replace(/(^|[\s'’-])(\p{L})/gu, (_, a, b) => a + b.toUpperCase()).replace(/\b(Van|De|Der|Den|Het|Ter|Ten|Te|In|Op)\b(?= )/g, (x) => x.toLowerCase()) : s);

export function lezen(k, { persoonId, kop, naam, terug, klaar }) {
  const { main, $, esc, icoon } = k; let gestopt = false, lezer = null; const url = [];
  const stop = () => { gestopt = true; lezer?.klaar(); url.forEach((u) => URL.revokeObjectURL(u)); };
  const mensen = () => k.items().filter((i) => i.soort === "stam" && i.type === "persoon");

  function begin(fout = "") {
    main.innerHTML = `${kop("Foto van document")}<div class="kaart"><span class="tegel">${icoon("kaartje")}</span><p>Neem de kant met de strook met &lt;&lt;&lt; tekens. Bij een paspoort is dat de bladzijde met je foto, bij een ID-kaart de achterkant. Van een rijbewijs neem je de voorkant.</p>
      <p class="muted">De foto wordt op dit apparaat gelezen en gaat nergens heen.</p><p class="fout" role="alert">${esc(fout)}</p>${k.inApp ? `<button type="button" class="primary" id="camera">${icoon("camera")}Foto maken</button>` : ""}<button type="button" class="${k.inApp ? "" : "primary"}" id="kies">${icoon("foto")}Foto kiezen</button></div>`;
    $("#terug").onclick = terug; if ($("#camera")) $("#camera").onclick = () => neem(true); $("#kies").onclick = () => neem(false);
  }
  async function neem(camera) {
    const [f] = await k.kiesBestand({ soorten: "image/*", camera }); if (!f || gestopt) return;
    main.innerHTML = `${kop("Foto van document")}<div class="kaart"><span class="tegel">${icoon("scan")}</span><p id="stand" role="status">De foto wordt gelezen. Dit kan een halve minuut duren.</p><progress max="100" value="5"></progress><button type="button" id="stop">Stoppen</button></div>`; $("#terug").onclick = terug;
    $("#stop").onclick = () => { lezer?.klaar(); begin(); };
    try {
      lezer = await import("../ocr/lezer.js"); const doek = await lezer.doekVan(f), r = await lezer.leesDocument(doek, vandaag(), (p) => { k.actief(); const b = $("progress"); if (b) b.value = p; });
      if (gestopt) return; lezer.klaar(); if (!r) return begin("Er is geen paspoort, ID-kaart of rijbewijs herkend. Probeer een scherpe foto zonder schittering, of vul het zelf in.");
      nakijken(r, lezer.draaiDoek(doek, r.kwart));
    } catch (err) { if (!gestopt && err.message !== "Gestopt") begin(err.message); }
  }

  function nakijken(r, doek) {
    r.persoon.naam = gewoon(r.persoon.naam); r.persoon.voornamen = gewoon(r.persoon.voornamen); for (const x of ["naam", "voornamen"]) if (!r.persoon[x]) delete r.persoon[x];
    const wie = k.item(persoonId) ?? zoekPersoon(mensen(), r.persoon), kant = r.bron === "strook" && r.document.documentsoort !== "paspoort" ? "achter" : "voor";
    const regel = (groep, x, w) => `<label class="lees"><input type="checkbox" data-groep="${groep}" data-veld="${x}" ${r.twijfel.includes(x) || x === "bsn" ? "" : "checked"} aria-label="${esc(veldNaam(groep, x))} overnemen"><span>${esc(veldNaam(groep, x))}</span>${VELDEN[x].keuzes ? `<select name="${groep}-${x}">${Object.entries(VELDEN[x].keuzes).map(([a, b]) => `<option value="${a}" ${a === w ? "selected" : ""}>${b}</option>`).join("")}</select>` : `<input name="${groep}-${x}" value="${esc(w)}" ${VELDEN[x].soort === "datum" ? 'type="date"' : ""} autocomplete="off">`}</label>`;
    const bladen = [["Document", "identiteit", r.document], ["Persoon", "persoon", r.persoon]], twijfel = r.twijfel.length || r.persoon.bsn;
    main.innerHTML = `${kop(DOCUMENTEN[r.document.documentsoort] ?? "Document")}<form class="invul" novalidate><label>Van<select name="wie"><option value="">Nieuwe persoon</option>${mensen().map((m) => `<option value="${m.id}" ${m.id === wie?.id ? "selected" : ""}>${esc(naam(m))}</option>`).join("")}</select></label>
      <div class="chips" role="tablist" aria-label="Blad">${bladen.map(([n], b) => `<button type="button" role="tab" data-chip="${b}" aria-selected="${!b}">${n}</button>`).join("")}</div>
      ${bladen.map(([, groep, o], b) => `<section data-blad="${b}" ${b ? "hidden" : ""}>${Object.entries(o).filter(([x]) => VELDEN[x]).map(([x, w]) => regel(groep, x, w)).join("") || `<p class="muted">Hierover is niets gelezen.</p>`}</section>`).join("")}
      <p class="muted">${twijfel ? "Wat niet is aangevinkt, is niet zeker gelezen. Kijk het na en vink het aan." : "Kijk na of alles klopt met je document."}</p><label class="vink"><input type="checkbox" name="foto" checked>Foto bewaren in je kluis</label>
      <p class="fout" role="alert"></p><div class="onder"><button type="button" id="opnieuw">Andere foto</button><button class="primary">Bewaren</button></div></form>`;
    $("#terug").onclick = terug; $("#opnieuw").onclick = () => begin(); const f = $("form");
    main.querySelectorAll("[data-chip]").forEach((c) => (c.onclick = () => { main.querySelectorAll("section").forEach((s) => (s.hidden = s.dataset.blad !== c.dataset.chip)); main.querySelectorAll("[data-chip]").forEach((x) => x.setAttribute("aria-selected", x === c)); }));
    f.addEventListener("input", (e) => { const l = e.target.closest(".lees"); if (l && e.target.type !== "checkbox") l.querySelector("[type=checkbox]").checked = true; });
    k.formulier(f, async (e) => {
      const uit = { identiteit: {}, persoon: {} }; f.querySelectorAll("[data-veld]").forEach((c) => { if (c.checked) uit[c.dataset.groep][c.dataset.veld] = e[`${c.dataset.groep}-${c.dataset.veld}`].value; });
      const document = schoonmaken("identiteit", { documentsoort: r.document.documentsoort, ...uit.identiteit }), nieuw = schoonmaken("persoon", uit.persoon); let p = k.item(e.wie.value);
      const zelf = !p && !mensen().length; if (!p && !Object.keys(nieuw).length) throw new Error("Kies van wie dit document is, of vink een naam aan");
      // Bij een bestaande persoon alleen aanvullen wat leeg is: wat je zelf invulde gaat voor.
      const velden = p ? { ...nieuw, ...p.velden } : { ...nieuw, ...(zelf ? { ik: "ja" } : {}) };
      if (!p || JSON.stringify(velden) !== JSON.stringify(p.velden)) p = await k.schrijf(p, { ...(p ? kaal(p) : {}), soort: "stam", type: "persoon", naam: p?.naam ?? "", velden });
      e.wie.add(new Option(naamVan(p), p.id, true, true)); // lukt de volgende stap niet, dan niet nog eens dezelfde persoon maken
      const oud = k.items().find((i) => i.soort === "stam" && i.type === "identiteit" && i.velden.persoon === p.id && document.document && i.velden.document === document.document);
      const d = await k.schrijf(oud ?? null, { ...(oud ? kaal(oud) : {}), soort: "stam", type: "identiteit", naam: oud?.naam ?? "", velden: { ...oud?.velden, ...document, persoon: p.id } });
      if (e.foto.checked) { const eerder = k.items().filter((i) => i.bij === d.id && i.kant === kant); await k.bewaarBestand(await lezer.jpeg(doek), `${naamVan(d, k.item) || SOORTEN.identiteit.naam}.jpg`, { bij: d.id, kant }); for (const x of eerder) await k.wis(x); }
      if (!gestopt) klaar(d.id);
    });
  }
  const kaal = ({ id, versie, delen, weg, ...rest }) => rest;
  begin(); return { stop };
}
