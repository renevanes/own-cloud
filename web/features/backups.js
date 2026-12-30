import { icoon } from "/shared/iconen.js";
import { onderdeelLink } from "/shared/onderdeellink.js";
import { vlag } from "/shared/soevereiniteit.js";
import { zetMoment } from "/shared/tijdmoment.js";
import { bytes } from "/shared/weergave.js";
import { begin, moment, nf } from "./backupdoelen.js";
import { langKop, langslotBlok, langslotVraag } from "./backuplangslot.js";
import { TAG, backupVenster, losNaam, losStand, losVenster } from "./backuplos.js";
import { LAAG, PROFIEL, geldPer, kiesSchema, laagZin, schemaZin } from "./backupschema.js";
import { foldSections, phoneScreen } from "./fold.js";
import { melding } from "./melding.js";
import { kiesProef, weggegooid } from "./weggegooid.js";

/**
 * Back-ups (src/backups): hoe lang ze blijven en in welke soort opslag, losse back-ups, en alles wat er staat. Of terughalen lukt staat bij Back-uptests.
 */
const ALLEEN = { "": "Alle", ouder: "Van langer geleden", los: "Losse" };
const UUR = { 6: "Elke 6 uur", 12: "Elke 12 uur", 24: "Elke dag", 48: "Elke twee dagen" };
const volledig = (n) => (n === 1 ? "1 volledige back-up" : `${nf(n)} volledige back-ups`);

function maak({ api, esc, section, me, houdBij }) {
  const root = section("backups", "Back-ups"), fold = { open: "Hoe lang ze blijven" };
  let d = null, lijst = null, alleen = "", toon = 0;
  const perKeer = () => (phoneScreen() ? 4 : 10);

  function kop() {
    const plekken = d.plekken.filter((p) => !p.stil && p.nieuwste).length;
    return `<div class="meer-status ${d.laatste ? "ok" : ""}"><i></i><span class="grow">${d.bezig ? "Je cloud maakt nu een back-up" : d.laatste ? `Laatste back-up: ${esc(moment(d.laatste))}` : "Nog geen back-up"}<small>${plekken === 1 ? "Op 1 plek buiten je server" : `Op ${plekken} plekken buiten je server`}. Wijzigingen gaan steeds meteen mee.</small></span></div>
      <div class="row wrap bs-knoppen"><button type="button" class="ghost" data-nu ${d.bezig ? "disabled" : ""}>Nu een back-up</button><button type="button" class="ghost" data-los>Losse back-up</button></div>`;
  }
  function schema() {
    const v = d.vanaf ? `<p class="note">Net veranderd. Je cloud haalt niets weg vóór ${esc(moment(d.vanaf))}, dus tot dan kun je je bedenken.</p>` : "";
    return `<ul class="meer-group"><li><button type="button" class="meer-row" data-schema>${icoon("archief")}<span class="grow">${PROFIEL[d.profiel][0]}<small>${schemaZin(d.schema)} ${laagZin(d.schema)}</small></span>${icoon("rechts", "chev")}</button></li></ul>${v}
      <label>Een volledige back-up<select data-uren><option value="0">Volg mijn profiel</option>${d.uren.keuzes.map((u) => `<option value="${u}" ${d.uren.eigen === u ? "selected" : ""}>${UUR[u]}</option>`).join("")}</select></label>
      ${d.uren.eigen ? "" : `<p class="muted">Je profiel zegt nu: ${(UUR[d.uren.nu] ?? `Elke ${d.uren.nu} uur`).toLowerCase()}.</p>`}`;
  }
  function plekSub(p) {
    if (p.stil) return "Geeft nu geen antwoord";
    const groot = `${volledig(p.aantal)}, ${bytes(p.bytes + (p.wijzigingen?.bytes ?? 0))}`, wat = `${groot}, ${geldPer(p.kost)}`;
    if (p.doel === "eigen") return `${groot}. Die machine ruimt zelf op.`;
    if (p.doel === "werk") return `${wat}. Ruimt zelf op.`;
    const weg = p.weg.aantal || p.weg.wijzigingen ? ` Er mag ${bytes(p.weg.bytes)} weg${p.dicht ? ", maar hier mag je cloud dat niet zelf" : ""}.` : "";
    return `${wat}.${p.anders ? ` Eigen keuze: ${PROFIEL[p.profiel][0]}.` : ""}${weg}`;
  }
  const plekken = () => `<ul class="meer-group">${d.plekken.map((p) => { const binnen = `<span class="grow">${vlag(p.land)} ${esc(p.naam)}<small>${plekSub(p)}</small></span>`; return `<li>${p.doel === "backup" ? `<button type="button" class="meer-row" data-plek="${p.id}">${binnen}${icoon("rechts", "chev")}</button>` : `<a class="meer-row" href="${esc(onderdeelLink(p.opslag))}">${binnen}${icoon("rechts", "chev")}</a>`}</li>`; }).join("")}</ul>
    ${d.plekken.some((p) => p.dicht && p.weg?.bytes) ? `<p class="muted">Waar je cloud niets mag weghalen, doe jij dat in Beheer, bij Back-ups opruimen. Zo kan een inbreker je back-ups niet wissen. <a href="#instellingen/naarapp">Je cloud in Beheer zetten</a></p>${window.EigenPhone?.openConsoleAt ? `<button type="button" class="ghost" data-beheer>Opruimen in Beheer</button>` : ""}` : ""}`;
  const los = () => (d.los.length ? `<ul class="meer-group">${d.los.map((r) => `<li><button type="button" class="meer-row" data-r="${r.id}">${icoon(r.slot ? "beveiligd" : "archief")}<span class="grow">${esc(r.naam)}<small>${losStand(r)}${r.reden ? `. ${esc(r.reden)}` : ""}</small></span>${icoon("rechts", "chev")}</button></li>`).join("")}</ul>`
    : `<p class="muted">Een losse back-up blijft zolang jij wilt, met een reden erbij. Handig voor je administratie, of voordat je iets groots verandert.</p>`);
  function rij(b) {
    const laag = [...new Set(b.plekken.map((p) => LAAG[p.laag]))].join(", "), weg = b.plekken.every((p) => p.weg), tags = b.los ? [`<span class="sv-merk goed">Los</span>`] : weg ? [`<span class="sv-merk matig">Gaat weg</span>`] : b.waarom.filter((w) => TAG[w] && !b.waarom.includes("recent")).slice(-1).map((w) => `<span class="sv-merk">${TAG[w]}</span>`);
    return `<li><button type="button" class="meer-row" data-b="${b.naam}"><span class="grow">${esc(begin(moment(b.at)))}<small>${b.los ? `${esc(losNaam(b.los))}. ` : ""}${bytes(b.grootte)}, ${b.plekken.length === 1 ? "1 plek" : `${b.plekken.length} plekken`}, ${laag.toLowerCase()}</small></span>${tags.join("")}${icoon("rechts", "chev")}</button></li>`;
  }
  const alles = () => `<label class="bs-filter">Laat zien<select data-alleen>${Object.entries(ALLEEN).map(([k, t]) => `<option value="${k}" ${k === alleen ? "selected" : ""}>${t}</option>`).join("")}</select></label>
    <div data-lijst>${lijst ? (lijst.lijst.length ? `<ul class="meer-group">${lijst.lijst.slice(0, toon).map(rij).join("")}</ul>${lijst.aantal > toon ? `<button type="button" class="ghost" data-meer>Meer laten zien</button>` : ""}` : `<p class="muted">${alleen ? "Die zijn er nog niet." : "Er staat nog geen back-up."}</p>`) : `<p class="muted">Bezig met laden…</p>`}</div>`;
  const hoe = `<ul><li>Elke volledige back-up bevat alles van dat moment, behalve de inhoud van foto's, mail en bestanden. Die staan er één keer naast, en daar haalt dit schema niets van weg.</li>
    <li>Tussen twee volledige back-ups bewaart je cloud elke wijziging. Daarmee kun je naar elk moment terug, zolang ze er allemaal nog staan.</li>
    <li>Van een week, maand, kwartaal of jaar blijft steeds de eerste back-up. Je cloud telt vanaf de nieuwste. Staat hij lang uit, dan gaat er niets weg.</li>
    <li>Je cloud ruimt op na de dagelijkse controle, bij één opslagplaats per dag, en alleen als alles overal in orde was.</li>
    <li>Snel en Goedkoop zijn allebei meteen te lezen. Goedkoop staat bij Scaleway in één datacenter in plaats van drie. Archief is het goedkoopst, maar moet je eerst laten klaarzetten.</li></ul>`;

  function teken() {
    if (!d.enabled) { root.innerHTML = `<h2>Back-ups</h2><p class="muted">${d.beheerd ? "Je aanbieder regelt de back-ups van deze cloud." : "Deze cloud draait op één losse server en bewaart nog geen back-ups op een andere plek. Dat regel je bij Aanbieders."}</p>${weggegooid(d.weggegooid, esc)}`; return void foldSections(root, fold); }
    root.innerHTML = `<h2>Back-ups</h2>${kop()}
      <h3 data-teken="klok" data-state="${PROFIEL[d.profiel][0]}">Hoe lang ze blijven</h3>${schema()}
      <h3 data-teken="bewaar" data-state="${d.los.length}">Losse back-ups</h3>${los()}
      ${d.langslot ? `<h3 data-teken="beveiligd" data-state="${langKop(d.langslot)}">Op slot voor iedereen</h3>${langslotBlok(d.langslot, esc)}` : ""}
      <h3 data-teken="plek" data-state="${d.plekken.length}">Waar ze staan</h3>${plekken()}
      <h3 data-teken="lijst"${lijst && !alleen ? ` data-state="${nf(lijst.aantal)}"` : ""}>Alle back-ups</h3>${alles()}
      ${weggegooid(d.weggegooid, esc)}
      <h3>Hoe het werkt</h3>${hoe}`;
    foldSections(root, fold);
  }

  const bekijk = (at) => { zetMoment(at); location.hash = "#instellingen/tijdmachine"; };
  const delen = () => ({ api, esc, d, klaar: laad, bekijk });
  root.addEventListener("click", async (e) => {
    const b = e.target.closest("button"); if (!b) return; const w = b.dataset;
    if ("schema" in w) return kiesSchema(delen());
    if (w.plek) return kiesSchema({ ...delen(), plek: d.plekken.find((p) => p.id === w.plek) });
    if ("los" in w) return losVenster(delen());
    if ("beheer" in w) return window.EigenPhone.openConsoleAt("#opruimen");
    if (w.r) return losVenster({ ...delen(), r: d.los.find((r) => r.id === w.r) });
    if (w.b) return backupVenster({ ...delen(), b: lijst.lijst.find((x) => x.naam === w.b), vast: (bron) => losVenster({ ...delen(), bron }) });
    b.disabled = true;
    try {
      if ("nu" in w) { await api("/api/health/fix", { method: "POST", body: { action: "snapshot:run" } }); await laad(); melding("De back-up is gestart. Dat duurt meestal een paar minuten."); }
      if ("meer" in w) { toon += perKeer(); if (lijst.lijst.length < Math.min(lijst.aantal, toon)) { const n = await vraag(lijst.lijst.at(-1).at); lijst.lijst.push(...n.lijst); } teken(); }
    } catch (err) { b.disabled = false; melding(err.message); }
  });
  root.addEventListener("change", async (e) => {
    const v = e.target;
    if ("wegna" in v.dataset) { kiesProef(Number(v.value)); teken(); return root.querySelector("[data-wegna]").focus(); }
    try {
      if ("alleen" in v.dataset) { alleen = v.value; toon = perKeer(); lijst = null; lijst = await vraag(); teken(); root.querySelector("[data-alleen]")?.focus(); }
      if ("langslot" in v.dataset) {
        const n = Number(v.value), was = d.langslot; if (!langslotVraag(n, was.plekken.some((p) => p.tot))) { v.value = String(was.maanden); return; }
        await api("/api/backups/langslot", { method: "PUT", body: { maanden: n } }); await haal(); teken(); root.querySelector("[data-langslot]")?.focus(); melding(n ? "Opgeslagen. Je cloud zet er zo een vast." : "Opgeslagen."); kijkMee();
      }
      if ("uren" in v.dataset) { await api("/api/backups/uren", { method: "PUT", body: { uren: Number(v.value) } }); await haal(); teken(); root.querySelector("[data-uren]")?.focus(); melding("Opgeslagen."); }
    } catch (err) { melding(err.message); }
  });

  const vraag = (voor) => { const q = new URLSearchParams({ ...(voor ? { voor } : {}), ...(alleen ? { alleen } : {}) }).toString(); return api(`/api/backups/lijst${q ? `?${q}` : ""}`); };
  /** Wat je al verder terug had opgevraagd blijft staan. */
  async function haal() {
    d = await api("/api/backups"); if (!d.enabled) return;
    const n = await vraag(), oudste = n.lijst.at(-1)?.at ?? 0; lijst = { ...n, lijst: n.lijst.concat(n.aantal > n.lijst.length ? (lijst?.lijst ?? []).filter((b) => b.at < oudste) : []) };
  }
  const druk = () => !!d?.enabled && (d.bezig || d.plekken.some((p) => p.telt) || (!!d.langslot?.maanden && d.langslot.plekken.some((p) => p.kan && !p.fout && (!p.tot || p.bestanden === "bezig"))) || d.los.some((r) => r.gaatWeg ? r.plekken.some((p) => p.stand === "klaar") : r.plekken.some((p) => p.stand === "wacht" && !p.fout)));
  const kijkMee = houdBij("backups", async (knop) => {
    if (!me()?.owner) return false;
    const was = JSON.stringify([d, lijst?.lijst.slice(0, 30)]); await haal(); if (knop || JSON.stringify([d, lijst?.lijst.slice(0, 30)]) !== was) teken(); return druk();
  });
  async function laad() { toon ||= perKeer(); await haal(); teken(); kijkMee(); }
  async function show() {
    if (!me()?.owner) { root.innerHTML = `<h2>Back-ups</h2><p class="muted">Dit ziet alleen de eigenaar van deze cloud.</p>`; return; }
    toon = perKeer(); if (!d) root.innerHTML = `<h2>Back-ups</h2><p class="muted">Bezig met laden…</p>`;
    try { await laad(); } catch (err) { if (!d) root.innerHTML = `<h2>Back-ups</h2><p class="error" role="alert">${esc(err.message)}</p>`; else melding(err.message); }
  }
  return { show };
}

/** Hoe dit onderdeel in de app komt: zie index.js. */
export const onderdeel = { maak, instellingen: (d, naam) => { if (naam === "backups") return d.show(); } };
