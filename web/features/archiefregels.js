import { icoon } from "/shared/iconen.js";
import { bytes } from "/shared/weergave.js";
import { knopRij } from "./compliancelijsten.js";
import { phoneScreen } from "./fold.js";

/**
 * Wat er volgens je regels naar het archief kan, en die regels zelf: twee blokken van het scherm Archief (archief.js; op de server src/opslag/archief/regels.ts).
 * Standaard stelt de app alleen voor. Alles staat aangevinkt, dus goedkeuren is één tik.
 */
const TIJD = { 30: "een maand", 90: "drie maanden", 180: "een half jaar", 365: "een jaar", 730: "twee jaar", 1825: "vijf jaar" };
const SOORT = { film: "Filmpjes", foto: "Foto's en plaatjes", geluid: "Geluid", document: "Documenten", zip: "Ingepakte bestanden" };
const HOE = { voorstel: "Voorstellen, ik keur goed", vanzelf: "Vanzelf archiveren", niets: "Nooit archiveren" };
const maand = (ms) => new Date(ms).toLocaleDateString("nl-NL", { month: "long", year: "numeric" }), dag = (ms) => new Date(ms).toLocaleDateString("nl-NL", { day: "numeric", month: "long", year: "numeric" });
const PER = () => (phoneScreen() ? 5 : 12);

/** `vast`: wat archief.js al heeft: vragen aan de cloud, het venster en het opnieuw ophalen. */
export function createArchiefregels({ api, esc, melding, me }, vast, delen) {
  const { pad, post, open, kop, $, sluit, mis, getal, bestanden, bedrag, houd, bij } = vast;
  let v = null, fout = "", blad = 0, bezig = false; const uit = new Set();
  const gekozen = () => v.groepen.filter((g) => !uit.has(g.sleutel));

  // ───────── Het voorstel ─────────

  function groep(g) {
    const naam = g.heel ? esc(g.naam) : g.naam === null ? "Los in Bestanden" : `Los in ${esc(g.naam)}`;
    const regels = [g.pad ? esc(g.pad) : "", `${bestanden(g.aantal)}, ${bytes(g.bytes)}.`, `Laatst gebruikt in ${maand(g.laatst)}.`, g.wijze === "diep" ? "Gaat naar het diepe archief." : ""].filter(Boolean);
    return `<li><label class="check os-wijze"><input type="checkbox" data-groep="${g.sleutel}" ${uit.has(g.sleutel) ? "" : "checked"}><span>${naam}<small>${regels.join("<br>")}</small></span></label></li>`;
  }
  function som() {
    const l = gekozen(), n = l.reduce((a, g) => a + g.aantal, 0), b = l.reduce((a, g) => a + g.bytes, 0), scheelt = l.some((g) => g.scheelt === null) ? null : l.reduce((a, g) => a + g.scheelt, 0);
    if (!l.length) return "Er is niets aangevinkt.";
    return `${bestanden(n)}, samen ${bytes(b)}. ${!vast.kan().werk ? "Op je server komt ruimte vrij. Je opslag wordt er nu niet goedkoper van." : scheelt ? `Het scheelt ${bedrag(scheelt)} per maand.` : "Op je server komt ruimte vrij."}`;
  }
  /** Het blok met het voorstel. Het tellen kan even duren, dus dat komt na de rest van het scherm. */
  function blokVoorstel() {
    if (fout) return `<h3>Voorstel</h3><p class="error" role="alert">${esc(fout)}</p>`;
    if (!v) return `<h3 data-state="Bezig">Voorstel</h3><p class="muted" role="status">We kijken wat je lang niet hebt geopend…</p>`;
    if (!v.groepen.length) return `<h3 data-state="Niets">Voorstel</h3><p class="muted">Er is nu niets om te archiveren. Zodra er iets is, zie je het hier en bij Wat moet er nog.</p>`;
    const per = PER(), bladen = Math.max(1, Math.ceil(v.groepen.length / per)); blad = Math.min(blad, bladen - 1);
    const knop = (n, beeld, naam, mag) => `<button type="button" class="ghost icoonknop" data-vblad="${n}" aria-label="${naam}" ${mag ? "" : "disabled"}>${icoon(beeld)}</button>`;
    return `<h3 data-state="${bytes(v.bytes)}">Voorstel</h3><p class="muted">Dit heb je lang niet geopend. Er gebeurt niets voordat jij het goedkeurt.</p>
      <ul class="feature-list archief-voorstel">${v.groepen.slice(blad * per, (blad + 1) * per).map(groep).join("")}</ul>
      ${bladen > 1 ? `<div class="row archief-blad">${knop(blad - 1, "links", "Vorige bladzijde", blad > 0)}<span>${blad + 1} van ${bladen}</span>${knop(blad + 1, "rechts", "Volgende bladzijde", blad + 1 < bladen)}</div>` : ""}
      <p role="status" data-som>${som()}</p>
      <div class="row"><button type="button" class="ghost" data-antwoord="nee" ${gekozen().length ? "" : "disabled"}>Laten staan</button><button type="button" class="primary" data-antwoord="ja" ${gekozen().length ? "" : "disabled"}>Archiveren</button></div>`;
  }
  async function laad() {
    if (bezig) return; bezig = true;
    try { v = await post("/voorstel", { houd: await houd() }); fout = ""; } catch (err) { if (!v) fout = err.message; } finally { bezig = false; }
    vast.teken();
  }
  async function antwoord(wat, knop) {
    const sleutels = gekozen().map((g) => g.sleutel), blok = knop.closest(".row"); for (const b of blok.children) b.disabled = true;
    try {
      const r = await post("/antwoord", { [wat]: sleutels, houd: await houd() });
      v = null; blad = 0; uit.clear(); bij();
      if (wat === "nee") return melding("Dit blijft staan. Je hoort er een jaar niets meer over.");
      melding(r.aantal === 1 ? "1 bestand staat in het archief." : `${getal(r.aantal)} bestanden staan in het archief.`, r.ids.length > 500 ? undefined : async () => { await post("/terug", { ids: r.ids, blijvend: true }); v = null; bij(); });
    } catch (err) { for (const b of blok.children) b.disabled = false; melding(err.message); }
  }

  // ───────── De regels ─────────

  const wie = (r) => (r.soort === "alles" ? "Alles" : r.soort === "map" ? esc(r.naam) : SOORT[r.ding]);
  const zin = (r) => (r.hoe === "niets" ? "Gaat nooit naar het archief." : r.hoe === "vanzelf" ? `Gaat vanzelf naar het archief na ${TIJD[r.dagen]} niet openen.` : `Komt in het voorstel na ${TIJD[r.dagen]} niet openen.`);
  const vanWie = (r) => (r.eigen ? `Zelf gekozen op ${dag(r.gezet)}.` : "Standaard, zo hebben wij het gezet.");
  function blokRegels(regels) {
    return `<h3 data-state="${regels.length === 1 ? "1 regel" : `${regels.length} regels`}">Wanneer iets naar het archief mag</h3>
      <ul class="meer-group">${regels.map((r, n) => knopRij(`data-aregel="${n}"`, wie(r), [zin(r), r.wijze === "diep" && r.hoe !== "niets" ? "Naar het diepe archief." : "", vanWie(r)].filter(Boolean).join(" "))).join("")}</ul>
      <p class="muted">Een regel voor een map gaat voor op een regel voor een soort. Wat je deelt of offline bewaart gaat nooit vanzelf mee.</p>
      <div class="row"><button type="button" class="ghost" data-erbij="map">${icoon("map")} Regel voor een map</button><button type="button" class="ghost" data-erbij="type">${icoon("bestand")} Regel voor een soort</button></div>`;
  }
  const keuze = (naam, waarden, nu) => `<select name="${naam}">${Object.entries(waarden).map(([w, t]) => `<option value="${w}" ${String(nu) === w ? "selected" : ""}>${t}</option>`).join("")}</select>`;
  function bewerk(r) {
    const nieuw = !r.eigen && r.soort !== "alles";
    open(`<form>${kop(r.soort === "type" && nieuw ? "Regel voor een soort" : wie(r))}
      ${r.soort === "type" && nieuw ? `<label>Soort${keuze("ding", SOORT, r.ding)}</label>` : ""}
      <label>Wat er gebeurt${keuze("hoe", HOE, r.hoe)}</label>
      <div data-als><label>Na zo lang niet openen${keuze("dagen", TIJD, r.dagen)}</label>
      ${vast.kan().diep ? `<label>Waarheen${keuze("wijze", { archief: "Archief, opent meteen", diep: "Diep archief, terughalen kan een dag duren" }, r.wijze)}</label>` : ""}</div>
      <p class="muted" role="status" data-uitleg></p><p class="error" role="alert"></p>
      <div class="row">${r.eigen ? `<button type="button" class="ghost" data-weg>${r.soort === "alles" ? "Terug naar standaard" : "Regel weghalen"}</button>` : ""}<span class="grow"></span><button class="primary">Opslaan</button></div></form>`);
    const form = $("form"), leg = () => {
      const hoe = form.elements.hoe.value; $("[data-als]").hidden = hoe === "niets";
      $("[data-uitleg]").textContent = hoe === "voorstel" ? "Je krijgt een lijst te zien en keurt die in één keer goed." : hoe === "vanzelf" ? "Eén keer per dag kijkt je cloud wat aan de beurt is. Terughalen kan altijd." : "Wat al in het archief staat, blijft daar tot je het terughaalt.";
    };
    form.onchange = leg; leg();
    const doe = async (knop, vraag) => { knop.disabled = true; try { await vraag(); sluit(); v = null; bij(); } catch (err) { knop.disabled = false; mis(err); } };
    form.onsubmit = (e) => {
      e.preventDefault(); const f = form.elements;
      void doe($(".primary"), () => api(`${pad}/regels`, { method: "PUT", body: { soort: r.soort, ding: f.ding?.value ?? r.ding, hoe: f.hoe.value, dagen: Number(f.dagen.value), wijze: f.wijze?.value ?? "archief" } }));
    };
    $("[data-weg]")?.addEventListener("click", (e) => doe(e.currentTarget, () => api(`${pad}/regels/${r.id}`, { method: "DELETE" })));
  }
  function erbij(soort) {
    const begin = { eigen: false, hoe: "voorstel", dagen: 365, wijze: "archief" };
    if (soort === "type") { const heeft = new Set(vast.regels().map((r) => r.ding)); return bewerk({ ...begin, soort, ding: Object.keys(SOORT).find((s) => !heeft.has(s)) ?? "film" }); }
    delen.bijlagen.kiesMap({ titel: "Voor welke map?", knop: "Deze map", klaar: async (map, naam) => {
      if (!Number(map)) throw new Error("Open eerst een map. Voor alles is er al een regel.");
      const al = vast.regels().find((r) => r.soort === "map" && r.ding === String(map)); setTimeout(() => bewerk(al ?? { ...begin, soort: "map", ding: String(map), naam }));
    } });
  }

  function klik(e) {
    const b = e.target.closest("[data-vblad], [data-antwoord], [data-aregel], [data-erbij]"); if (!b) return false;
    if (b.dataset.vblad) { blad = Number(b.dataset.vblad); vast.teken(); }
    else if (b.dataset.antwoord) void antwoord(b.dataset.antwoord, b);
    else if (b.dataset.erbij) erbij(b.dataset.erbij);
    else bewerk(vast.regels()[b.dataset.aregel]);
    return true;
  }
  function vink(e, root) {
    const s = e.target.dataset?.groep; if (!s) return;
    if (e.target.checked) uit.delete(s); else uit.add(s);
    root.querySelector("[data-som]").textContent = som(); for (const b of root.querySelectorAll("[data-antwoord]")) b.disabled = !gekozen().length;
  }
  return { blokVoorstel, blokRegels, laad, klik, vink, klaar: () => !!v || !!fout };
}
