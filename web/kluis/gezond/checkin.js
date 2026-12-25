import { api } from "../brug.js";
import { csv, dagVan, datum, kortDag, maandbak, vast } from "./maand.js";
import { reeks, sleutel, valtOp, weken } from "./regels.js";

/** Check-in: korte vragen per dag of per maand. Vragen en antwoorden staan alleen in de kluis; de cloud kent hooguit de tijden. */
const SOORTEN = {
  smiley: { naam: "Vijf gezichten", keuzes: [[1, "Heel slecht", "😞"], [2, "Slecht", "🙁"], [3, "Gewoon", "😐"], [4, "Goed", "🙂"], [5, "Heel goed", "😄"]] },
  drie: { naam: "Slecht, gewoon, goed", keuzes: [[1, "Slecht"], [2, "Gewoon"], [3, "Goed"]] },
  janee: { naam: "Ja of nee", keuzes: [[0, "Nee"], [1, "Ja"]] },
  tien: { naam: "Cijfer van 1 tot 10", keuzes: Array.from({ length: 10 }, (_, i) => [i + 1, String(i + 1)]) },
};
const ALLE = [1, 2, 3, 4, 5, 6, 7], WERK = [1, 2, 3, 4, 5], DAGEN = ["ma", "di", "wo", "do", "vr", "za", "zo"], MAAND = /^\d{4}-\d\d$/;

function maak(k) {
  const { main, $, esc, knop, icoon } = k, bak = maandbak(k, "checkin", "Check-in");
  const voorstel = { voel: { tekst: "Hoe voel je je?", soort: "smiley", dagen: ALLE, maanddag: 0, tijd: "21:00", melden: false, nr: 1 }, werk: { tekst: "Hoe was je werk?", soort: "drie", dagen: WERK, maanddag: 0, tijd: "17:30", melden: false, nr: 2 } };
  const opslag = vast(k, "checkin", "Check-in: vragen", { vragen: voorstel });
  const vragen = (ook = false) => Object.entries(opslag.lees().vragen).filter(([, v]) => v && (ook || !v.weg)).map(([id, v]) => ({ id, ...v })).sort((a, b) => a.nr - b.nr);
  const keuze = (v, waarde) => SOORTEN[v.soort].keuzes.find(([w]) => w === waarde), kop = (titel, ...knoppen) => `<div class="kop">${knop("terug", "links", "Terug")}<h1>${titel}</h1>${knoppen.join("")}</div>`;
  const knoppen = (v, a) => `<div class="gz-keuzes ${v.soort}">${SOORTEN[v.soort].keuzes.map(([w, n, s]) => `<button type="button" data-vraag="${esc(v.id)}" data-waarde="${w}" aria-pressed="${a?.v === w}">${s ? `<span aria-hidden="true">${s}</span>` : ""}${n}</button>`).join("")}</div>`;
  let fout = "";
  const probeer = async (f) => { try { fout = ""; await f(); } catch (e) { fout = e.message; const p = $(".fout"); if (p) p.textContent = fout; } };
  const bewaar = (v, dag, waarde, n) => bak.zet({ [sleutel(v, dag)]: waarde === null ? null : { v: waarde, t: Date.now(), ...(n ? { n } : {}) } });

  function vandaag() {
    const dag = dagVan(), er = bak.alles(), nu = vragen().filter((v) => valtOp(v, dag) || v.maanddag && !er[sleutel(v, dag)] && Number(dag.slice(8)) > v.maanddag);
    main.innerHTML = `${kop("Check-in", knop("lijst", "instellingen", "Vragen"))}<div class="gz"><p class="fout" role="alert">${esc(fout)}</p>${nu.map((v) => `<section class="gz-kaart"><button type="button" class="gz-titel" data-terug="${esc(v.id)}"><span>${esc(v.tekst)}</span>${icoon("rechts")}</button>${knoppen(v, er[sleutel(v, dag)])}</section>`).join("") || `<p class="muted">Vandaag zijn er geen vragen.</p>`}</div>
      ${vragen().filter((v) => !nu.some((x) => x.id === v.id)).map((v) => `<button type="button" class="link" data-terug="${esc(v.id)}">${esc(v.tekst)}</button>`).join("")}`;
    $("#terug").onclick = () => k.naar(""); $("#lijst").onclick = () => k.naar("checkin/vragen");
    main.querySelector(".gz").parentElement.querySelectorAll("[data-terug]").forEach((b) => { b.onclick = () => k.naar(`checkin/${b.dataset.terug}`); });
    main.querySelectorAll("[data-waarde]").forEach((b) => { b.onclick = () => probeer(async () => { const v = nu.find((x) => x.id === b.dataset.vraag), oud = er[sleutel(v, dag)], w = Number(b.dataset.waarde); await bewaar(v, dag, oud?.v === w ? null : w, oud?.n); vandaag(); }); });
  }

  function terugkijken(v, maand) {
    const dag = dagVan(), er = bak.alles(), van = weken(maand).flat().filter(Boolean), per = v.maanddag ? [er[sleutel(v, `${maand}-01`)]] : van.map((d) => er[sleutel(v, d)]), gegeven = per.filter(Boolean), som = gegeven.reduce((s, a) => s + a.v, 0), max = SOORTEN[v.soort].keuzes.at(-1)[0], min = SOORTEN[v.soort].keuzes[0][0];
    const cel = (d) => { if (!d) return "<td></td>"; const a = er[sleutel(v, d)], moet = valtOp(v, d), kan = d <= dag && (moet || a); return `<td><button type="button" class="${a && (moet || !v.maanddag) ? "in" : moet ? "vraag" : ""}${d === dag ? " nu" : ""}" ${a ? `style="--goed:${Math.round(12 + (68 * (a.v - min)) / (max - min))}%"` : ""} data-dag="${d}" ${kan ? "" : "disabled"} aria-label="${esc(`${kortDag(d)}${a ? `: ${keuze(v, a.v)?.[1] ?? a.v}` : ""}`)}">${Number(d.slice(8))}${a && (moet || !v.maanddag) ? `<b>${keuze(v, a.v)?.[2] ?? a.v}</b>` : ""}</button></td>`; };
    const schuif = (n) => { const d = datum(`${maand}-15`); d.setMonth(d.getMonth() + n); return dagVan(d).slice(0, 7); }, gem = gegeven.length ? (som / gegeven.length).toLocaleString("nl-NL", { maximumFractionDigits: 1 }) : "–";
    main.innerHTML = `${kop(esc(v.tekst))}<div class="gz"><div class="rij"><button type="button" class="kaal icoonknop" data-maand="${schuif(-1)}" aria-label="Vorige maand">${icoon("links")}</button><b class="grow" style="text-align:center">${datum(`${maand}-15`).toLocaleDateString("nl-NL", { month: "long", year: "numeric" })}</b><button type="button" class="kaal icoonknop" data-maand="${schuif(1)}" aria-label="Volgende maand" ${schuif(1) > dag.slice(0, 7) ? "disabled" : ""}>${icoon("rechts")}</button></div>
      <table class="gz-maand"><thead><tr>${DAGEN.map((d) => `<th>${d}</th>`).join("")}</tr></thead><tbody>${weken(maand).map((w) => `<tr>${w.map(cel).join("")}</tr>`).join("")}</tbody></table>
      <dl class="gz-cijfers"><div><dt>Ingevuld</dt><dd>${gegeven.length}</dd></div>${v.soort === "janee" ? `<div><dt>Ja</dt><dd>${som}</dd></div>` : `<div><dt>Gemiddeld</dt><dd>${gem}</dd></div>`}<div><dt>Achter elkaar</dt><dd>${reeks(v, er, dag)}</dd></div></dl></div>`;
    $("#terug").onclick = () => k.naar("checkin"); main.querySelectorAll("[data-maand]").forEach((b) => { b.onclick = () => terugkijken(v, b.dataset.maand); });
    main.querySelectorAll("[data-dag]").forEach((b) => { b.onclick = () => invullen(v, b.dataset.dag, () => terugkijken(v, maand)); });
  }
  function invullen(v, dag, klaar) {
    const oud = bak.alles()[sleutel(v, dag)]; let w = oud?.v ?? null;
    k.venster(`<form><h2>${kortDag(dag)}</h2><p>${esc(v.tekst)}</p>${knoppen(v, oud)}<label>Notitie<textarea name="n" rows="2" maxlength="500">${esc(oud?.n ?? "")}</textarea></label><p class="fout" role="alert"></p><div class="rij">${oud ? `<button type="button" class="kaal danger" id="wis">Wissen</button>` : ""}<button type="button" class="grow" data-dicht>Annuleren</button><button class="primary grow">Opslaan</button></div></form>`);
    const f = $("form", k.dialoog), knopjes = f.querySelectorAll("[data-waarde]"); knopjes.forEach((b) => { b.onclick = () => { w = Number(b.dataset.waarde); knopjes.forEach((x) => x.setAttribute("aria-pressed", x === b)); }; });
    k.formulier(f, async ({ n }) => { if (w === null) throw new Error("Kies eerst een antwoord"); await bewaar(v, dag, w, n.value.trim()); k.sluitVenster(); klaar(); });
    const wis = $("#wis", f); if (wis) wis.onclick = () => probeer(async () => { await bewaar(v, dag, null); k.sluitVenster(); klaar(); });
  }

  function lijst() {
    main.innerHTML = `${kop("Vragen", knop("csv", "download", "Bewaren voor een rekenblad"), knop("erbij", "plus", "Vraag toevoegen"))}<ul class="lijst">${vragen().map((v) => `<li><button type="button" class="regel" data-id="${esc(v.id)}"><span class="tegel">${icoon(v.melden ? "bel" : "gezond")}</span><span><b>${esc(v.tekst)}</b><small>${esc(wanneer(v))}</small></span></button></li>`).join("") || `<li class="leeg">${icoon("gezond")}Nog geen vragen. Tik op de plus.</li>`}</ul><p class="fout" role="alert"></p>`;
    $("#terug").onclick = () => k.naar("checkin"); $("#erbij").onclick = () => bewerk(null); $(".lijst").onclick = (e) => { const b = e.target.closest("[data-id]"); if (b) bewerk(vragen().find((v) => v.id === b.dataset.id)); };
    $("#csv").onclick = () => probeer(async () => {
      const naam = new Map(vragen(true).map((v) => [v.id, v])), rijen = Object.entries(bak.alles()).sort(([a], [b]) => (a < b ? -1 : 1)).map(([s, a]) => { const i = s.indexOf("|"), v = naam.get(s.slice(i + 1)); return [s.slice(0, i), v?.tekst ?? "", a.v, v ? keuze(v, a.v)?.[1] ?? "" : "", a.n ?? ""]; });
      if (!rijen.length) throw new Error("Er is nog niets ingevuld"); await k.bewaarBuiten("check-in.csv", csv([["Datum", "Vraag", "Score", "Antwoord", "Notitie"], ...rijen]));
    });
  }
  const wanneer = (v) => { const d = v.maanddag ? `Elke maand, dag ${v.maanddag}` : v.dagen.length === 7 ? "Elke dag" : v.dagen.join() === WERK.join() ? "Op werkdagen" : v.dagen.map((n) => DAGEN[n - 1]).join(", "); return v.melden ? `${d} · ${v.tijd}` : d; };
  function bewerk(v) {
    k.venster(`<form><h2>${v ? "Vraag wijzigen" : "Nieuwe vraag"}</h2><label>Vraag<input name="tekst" required maxlength="120" autocomplete="off" value="${esc(v?.tekst ?? "")}"></label>
      <div class="gz-rij"><label>Antwoorden<select name="soort" ${v ? "disabled" : ""}>${Object.entries(SOORTEN).map(([id, s]) => `<option value="${id}" ${id === (v?.soort ?? "smiley") ? "selected" : ""}>${s.naam}</option>`).join("")}</select></label><label>Hoe vaak<select name="ritme"><option value="dagen">Op dagen</option><option value="maand" ${v?.maanddag ? "selected" : ""}>Elke maand</option></select></label></div>
      <fieldset class="gz-dagen" ${v?.maanddag ? "hidden" : ""}><legend>Dagen</legend>${DAGEN.map((d, i) => `<label>${d}<input type="checkbox" name="d${i + 1}" ${(v?.dagen ?? ALLE).includes(i + 1) ? "checked" : ""}></label>`).join("")}</fieldset><label id="md" ${v?.maanddag ? "" : "hidden"}>Dag van de maand<input type="number" name="maanddag" min="1" max="31" value="${v?.maanddag || 1}"></label>
      <div class="gz-rij"><label class="gz-check"><input type="checkbox" name="melden" ${v?.melden ? "checked" : ""}> Herinner mij</label><label>Hoe laat<input type="time" name="tijd" required value="${v?.tijd ?? "21:00"}"></label></div><p class="muted">Je cloud weet alleen de tijd, niet de vraag.</p><p class="fout" role="alert"></p>
      <div class="rij">${v ? `<button type="button" class="kaal danger" id="wis">Verwijderen</button>` : ""}<button type="button" class="grow" data-dicht>Annuleren</button><button class="primary grow">Opslaan</button></div></form>`);
    const f = $("form", k.dialoog), zet = async (id, w) => { await opslag.zet({ vragen: { ...opslag.lees().vragen, [id]: w } }); await wekkers(); k.sluitVenster(); lijst(); };
    f.elements.ritme.onchange = () => { const m = f.elements.ritme.value === "maand"; $("fieldset", f).hidden = m; $("#md", f).hidden = !m; };
    k.formulier(f, async (e) => {
      const dagen = ALLE.filter((n) => e[`d${n}`].checked), m = e.ritme.value === "maand" ? Number(e.maanddag.value) || 1 : 0; if (!m && !dagen.length) throw new Error("Kies minstens één dag");
      const { id, ...oud } = v ?? {}; await zet(id ?? crypto.randomUUID().slice(0, 8), { ...oud, tekst: e.tekst.value.trim(), soort: v?.soort ?? e.soort.value, dagen, maanddag: m, tijd: e.tijd.value, melden: e.melden.checked, nr: v?.nr ?? Date.now() });
    });
    const wis = $("#wis", f); if (wis) wis.onclick = async () => { const { id, ...oud } = v; try { await zet(id, { ...oud, melden: false, weg: Date.now() }); } catch (err) { $(".fout", f).textContent = err.message; } };
  }
  /** Alleen dagen en tijden gaan leesbaar naar de cloud. */
  async function wekkers() {
    const momenten = vragen().filter((v) => v.melden).map(({ dagen, maanddag, tijd }) => ({ dagen, maanddag, tijd })).slice(0, 20);
    try { await api("PUT", "/api/kluis/checkin-wekker", { momenten, zone: Intl.DateTimeFormat().resolvedOptions().timeZone }); } catch (e) { throw new Error(`De vraag is bewaard, maar de herinnering niet. ${e.message}`); }
  }

  return { toon([eerste, maand] = []) { if (!eerste) return vandaag(); if (eerste === "vragen") return lijst(); const v = vragen().find((x) => x.id === eerste); if (v) terugkijken(v, MAAND.test(maand) ? maand : dagVan().slice(0, 7)); else vandaag(); } };
}
export const deel = { id: "checkin", naam: "Check-in", icoon: "gezond", soorten: ["checkin"], onderdeel: "checkin", maak };
