import { AANBIEDERS, SOEV_CSS, afhankelijkHtml, bronRegel, feitenHtml, inGebruik, klasse, koppelSoev, merk, metenHtml, venster, vlag, zoekWoorden } from "/shared/soevereiniteit.js";
import { zoekLijst } from "/shared/zoeklijst.js";
import { createEisen } from "./aanbiedereisen.js";
import { foldSections } from "./fold.js";
import { melding } from "./melding.js";
import { eur } from "./profielschuiven.js";
import { eisVerschillen, telVerschil } from "/shared/profielverschil.js";

const CIJFER = { goed: ["Goed", "goed"], redelijk: ["Redelijk", "matig"], zwak: ["Zwak", "slecht"], onbekend: ["Onbekend", "onbekend"] };
const STAND = { ja: ["In orde", "goed"], deels: ["Deels", "matig"], nee: ["Niet in orde", "slecht"] };
const RANG = { goed: 0, redelijk: 1, onbekend: 2, zwak: 3 };
const label = ([tekst, toon]) => `<span class="sv-merk ${toon}">${tekst}</span>`;
const dag = (d) => new Date(d).toLocaleDateString("nl-NL", { day: "numeric", month: "long", year: "numeric" });
const CSS = `
.sv-dlg details { border-bottom: 1px solid var(--line); }
.sv-dlg details > summary { display: flex; align-items: center; gap: 10px; min-height: 48px; cursor: pointer; font-weight: 600; }
.sv-dlg details > summary > span:first-of-type { flex: 1; min-width: 0; }
.sv-dlg details dl { margin-top: 0; }
.sv-dlg details label { display: block; margin: 0 0 12px; }
.bo-kies { display: grid; grid-template-columns: auto minmax(0, 1fr); align-items: center; gap: 10px; margin: 0 0 8px; }
.bo-uitleg summary { min-height: 40px; padding: 8px 0; cursor: pointer; box-sizing: border-box; }
`;

/**
 * Beoordeling van aanbieders: hoe goed ze zijn op vaste criteria, met bronnen, wat jij van ze eist, en wat er veranderde. De feiten en het
 * rekenen staan op de server (src/cluster/toets), behalve wie de eigenaar is (web/shared/soevereiniteit.js).
 */
export function createBeoordeling({ api, esc, section, me }) {
  const root = section("beoordeling", "Beoordeling"), pad = "/api/cluster/toets", fold = { open: "Wat je nu gebruikt" }, zoek = {};
  const stijl = document.createElement("style"); stijl.textContent = SOEV_CSS + CSS; document.head.append(stijl);
  koppelSoev(root);
  let d = null, cloud = null, kijk = "";

  const groot = (html) => { const v = document.createElement("dialog"); v.className = "dlg files-dlg clouds-dlg"; document.body.append(v); v.onclose = () => v.remove(); v.innerHTML = html; v.querySelector("[data-dicht]").onclick = () => v.close(); v.showModal(); return v; };
  const eisen = createEisen({ api, esc, venster: groot });
  const naam = (c) => d.criteria.find((x) => x.id === c)?.naam ?? c;
  const profiel = () => d.profielen.find((p) => p.id === d.voorkeur?.profiel) ?? d.profielen.find((p) => p.aanrader);
  const bijgesteld = () => telVerschil(eisVerschillen({ ...d, profiel: profiel() }));
  /** Voldoet hij aan wat je eist? Zonder eisen is er niets om aan te voldoen. */
  const oordeel = (a) => (!d.eisen ? "" : a.mist.length ? label(["Voldoet niet", "slecht"]) : label(["Voldoet", "goed"]));
  const rij = (id, titel, sub, rechts) => `<li data-zoek="${esc(zoekWoorden(id))}"><button type="button" data-bekijk="${esc(id)}"><span class="sv-naam"><b>${esc(titel)}</b><small>${sub}</small></span>${rechts}</button></li>`;

  /** Wat je cloud nu gebruikt. Een partij die alleen je adres regelt heeft geen cijfers, wel een eigenaar. */
  function nu(ids, vreemd, van) {
    if (!ids.size && !vreemd.length) return `<p class="muted">Deze cloud draait niet bij een aanbieder die we kennen.</p>`;
    return `<ul class="sv-lijst">${[...ids].map(([id, rollen]) => { const a = van.get(id); return a ? rij(id, a.naam, esc(a.mist.length ? `${rollen.join(", ")}. Mist: ${a.mist.map(naam).join(", ")}` : rollen.join(", ")), oordeel(a)) : `<li><button type="button" data-soev="${esc(id)}"><span class="sv-naam"><b>${esc(AANBIEDERS[id].naam)}</b><small>${esc(rollen.join(", "))}</small></span>${merk(klasse(AANBIEDERS[id]))}</button></li>`; }).join("")}
      ${vreemd.map((n) => `<li><div><span class="sv-naam"><b>${esc(n)}</b><small>Deze aanbieder is nog niet beoordeeld</small></span>${label(CIJFER.onbekend)}</div></li>`).join("")}</ul>`;
  }

  /** Iedereen naast elkaar, op één criterium of op alles samen. De beste staat bovenaan. */
  function vergelijk() {
    const tel = (a, c) => Object.values(a.cijfers).filter((x) => x.telt === c).length;
    const score = (a) => (kijk ? RANG[a.cijfers[kijk].telt] : (d.eisen && a.mist.length ? 100 : 0) - tel(a, "goed") + tel(a, "zwak"));
    const wie = (id) => { const a = AANBIEDERS[id]; return a ? `${vlag(a.eigenaar.land ?? a.bedrijf.land)} ${esc(a.eigenaar.wie)}` : "Door jou toegevoegd"; };
    const samen = (a) => [["goed", "goed"], ["redelijk", "redelijk"], ["zwak", "zwak"], ["onbekend", "onbekend"]].filter(([c]) => tel(a, c)).map(([c, t]) => `${tel(a, c)} ${t}`).join(", ");
    return `<label class="bo-kies">Kijk naar<select data-kijk><option value="">Alle criteria</option>${d.criteria.map((c) => `<option value="${esc(c.id)}" ${c.id === kijk ? "selected" : ""}>${esc(c.naam)}</option>`).join("")}</select></label>
      <ul class="sv-lijst" data-vergelijk>${[...d.aanbieders].sort((a, b) => score(a) - score(b) || a.naam.localeCompare(b.naam)).map((a) => rij(a.id, a.naam, kijk ? wie(a.id) : samen(a), kijk ? label(CIJFER[a.cijfers[kijk].telt]) : oordeel(a))).join("")}</ul>`;
  }

  const anders = () => (d.wijzigingen.length ? `<ul class="sv-lijst">${d.wijzigingen.slice(0, 8).map((w) => rij(w.aanbieder, w.bedrijf, `${esc(w.criteriumNaam)}, ${dag(w.at)}. ${w.zwakker ? "Slechter geworden." : "Beter geworden."}${w.punten.length ? ` ${esc(w.punten.map((p) => p.naam).join(", "))}` : ""}`, label(CIJFER[w.nieuw]))).join("")}</ul>` : `<p class="muted">Nog niets. Elke week zoeken we naar nieuws over datalekken, storingen en overnames. Elke maand lopen we alles na. Dat komt mee met een nieuwe versie van je cloud.</p>`);

  const keuzes = () => `<form class="form narrow-form" data-keuzes>
    ${d.beheerd ? `<input type="hidden" name="slechter" value="${d.slechter}">` : `<label>Wat je cloud dan doet<select name="slechter">${d.keuzes.slechter.map((t, i) => `<option value="${i}" ${i === d.slechter ? "selected" : ""}>${esc(t)}</option>`).join("")}</select><small>Je krijgt altijd een advies. Verhuizen gaat pas nadat herstellen uit je back-up is getest, en vanzelf alleen als dat bij Profiel aan staat.</small></label>`}
    <label>Hoe oud een beoordeling mag zijn<select name="oud">${d.keuzes.oud.map((n) => `<option value="${n}" ${n === d.oud ? "selected" : ""}>${n} dagen</option>`).join("")}</select><small>Ouder telt niet meer als goed. Je cloud gaat daarvoor nooit weg bij een aanbieder.</small></label></form>`;

  const meten = () => `${d.criteria.map((c) => `<details class="bo-uitleg"><summary>${esc(c.naam)}</summary><p>${esc(c.waarom)} ${esc(c.meten)}</p>${c.punten.length ? `<ul>${c.punten.map((p) => `<li>${esc(p.naam)}${p.zwaar ? "<br><small>Klopt dit niet, dan is de score zwak.</small>" : ""}</li>`).join("")}</ul>` : ""}</details>`).join("")}
    <details class="bo-uitleg"><summary>Van punten naar een score</summary><p>Goed: alles is bekend en in orde, met hooguit één punt dat deels klopt. Zwak: minder dan de helft klopt. Onbekend: van de meeste punten weten we niets. Al het andere is redelijk. Een datalek telt twee jaar mee, een storing een jaar.</p></details>
    <details class="bo-uitleg"><summary>Soevereiniteit en keurmerken</summary>${metenHtml()}</details>`;

  function teken() {
    const { ids, vreemd } = inGebruik(cloud), van = new Map(d.aanbieders.map((a) => [a.id, a])), mist = [...ids.keys()].filter((id) => van.get(id)?.mist.length);
    root.innerHTML = `<h2>Beoordeling</h2><p data-nofold data-stand>${!d.eisen ? "Je koos nog geen profiel. Tot dan stel je geen eisen." : mist.length ? "Niet alles wat je gebruikt voldoet aan je eisen." : "Alles wat je gebruikt voldoet aan je eisen."}</p>
      <h3 data-state="${ids.size + vreemd.length || ""}">Wat je nu gebruikt</h3>${nu(ids, vreemd, van)}
      <h3 data-state="${d.eisen ? esc(bijgesteld() || profiel().naam) : "Nog geen"}">Jouw eisen</h3>
      ${d.eisen ? `${eisen.html(d)}<button type="button" class="ghost" data-eisen>Eisen aanpassen</button>` : d.beheerd ? `<p class="muted">Kies een profiel. Dat vult per criterium in wat je belangrijk vindt. Je aanbieder regelt waar je cloud draait; hier zie je of dat bij je past.</p><button type="button" class="ghost" data-eisen>Eisen kiezen</button>`
        : d.enabled ? `<p class="muted">Een profiel vult per criterium in wat je belangrijk vindt. Daarna kun je alles aanpassen.</p><p><a href="#instellingen/profiel">Een profiel kiezen</a></p>` : `<p class="muted">Deze cloud draait op een eigen server. Je kunt aanbieders wel vergelijken.</p>`}
      <h3>Vergelijk aanbieders</h3><div data-lijst>${vergelijk()}</div>
      <h3 data-state="${d.wijzigingen.length || ""}">Wat er veranderde</h3>${anders()}
      ${d.enabled ? `<h3>Als een aanbieder slechter wordt</h3>${keuzes()}` : ""}
      <h3>Ook van afhankelijk</h3><p class="muted">Dit gebruikt elke Eigen Cloud, welke aanbieder je ook kiest.</p>${afhankelijkHtml()}
      <h3>Hoe we meten</h3>${meten()}`;
    const vul = () => {
      const vak = root.querySelector("[data-lijst]"); vak.innerHTML = vergelijk();
      zoekLijst(vak.querySelector("[data-vergelijk]"), { per: 5, onthoud: zoek });
      vak.querySelector("[data-kijk]").onchange = (e) => { kijk = e.target.value; zoek.blad = 0; vul(); root.querySelector("[data-kijk]").focus(); };
    };
    vul(); foldSections(root, fold);
    const knop = root.querySelector("[data-eisen]"); if (knop) knop.onclick = pasAan;
    const f = root.querySelector("[data-keuzes]");
    if (f) f.onchange = async () => { try { await api(pad, { method: "PUT", body: { slechter: Number(f.elements.slechter.value), oud: Number(f.elements.oud.value) } }); await laad(); melding("Opgeslagen."); } catch (e) { melding(e.message); teken(); } };
  }

  function pasAan() {
    const van = profiel();
    eisen.open({ criteria: d.criteria, wegingen: d.wegingen, eisen: d.eisen ?? van.eisen, profiel: van, ...(d.beheerd ? { profielen: d.profielen } : { voorkeur: d.voorkeur }), bewaar: async (k) => {
      await (d.beheerd ? api(`${pad}/eisen`, { method: "PUT", body: k }) : api("/api/cluster/profiel", { method: "PUT", body: { ...d.voorkeur, ...k } }));
      await laad(); melding(d.beheerd ? "Opgeslagen." : "Opgeslagen. Bij Profiel zie je of het advies verandert.");
    } });
  }

  /** Alles over één aanbieder: per criterium de punten met hun bron, wat er gebeurde, en je eigen oordeel. */
  async function bekijk(id) {
    let a;
    try { a = await api(`${pad}/${encodeURIComponent(id)}`); } catch (e) { return melding(e.message); }
    const keur = (p) => AANBIEDERS[id].keuren.find((k) => k.keur === p.keur), wie = AANBIEDERS[id];
    const punt = (p) => { const f = p.keur ? keur(p) : p; return `<dt>${esc(p.naam)}</dt><dd>${p.stand ? `${label(STAND[p.stand])} ${p.keur ? `${esc(p.keur)}: ` : ""}${esc(f.tekst)}${bronRegel(f)}` : `${label(CIJFER.onbekend)} Dit konden we nog niet vinden.`}</dd>`; };
    const gebeurd = (c) => (c.voorvallen.length > 1 || c.voorvallen.some((v) => !v.ernst) ? `<p><b>Wat er gebeurde</b></p><ul>${c.voorvallen.map((v) => `<li>${dag(v.datum)}: ${esc(v.tekst)}${bronRegel(v)}</li>`).join("")}</ul>` : "");
    const prijs = () => `<p>${a.prijs.servers === null ? "De prijs van een server kennen we pas als je cloud een sleutel van deze aanbieder heeft." : `De goedkoopste server met ${a.prijs.ram} GB geheugen kost ${eur(a.prijs.servers)} per maand.`}${a.prijs.opslag === null ? "" : ` 100 GB opslag kost ${eur(a.prijs.opslag)} per maand.`}</p>`;
    const zelf = (c) => (a.wijzigen && c.id !== "prijs" ? `<label>Jouw oordeel<select data-zelf="${esc(c.id)}"><option value="">Zoals wij het beoordelen</option>${Object.entries(CIJFER).map(([k, [t]]) => `<option value="${k}" ${c.eigen?.cijfer === k ? "selected" : ""}>${t}</option>`).join("")}</select></label>` : "");
    const v = venster(`<h2>${esc(a.naam)}</h2>${a.mist.length ? `<p class="note">Voldoet niet aan je eis voor: ${esc(a.mist.map(naam).join(", "))}.</p>` : ""}
      ${a.criteria.map((c) => `<details><summary><span>${esc(c.naam)}</span>${label(CIJFER[c.telt])}</summary>
        ${c.zelf ? `<p class="muted">Dit is jouw oordeel, van ${dag(c.eigen.sinds)}.</p>` : c.oud ? `<p class="note">Dit is lang niet nagekeken en telt daarom niet als goed.</p>` : ""}
        ${c.id === "soevereiniteit" ? (wie && !wie.eigen ? feitenHtml(id, false) : `<p>We weten alleen wat je zelf invulde.</p>`) : c.id === "prijs" ? prijs() : `<dl>${c.punten.map(punt).join("")}</dl>${gebeurd(c)}`}${zelf(c)}
        ${c.nagekeken ? `<p class="muted">Nagekeken op ${dag(c.nagekeken)}.</p>` : ""}</details>`).join("")}`);
    v.querySelectorAll("[data-zelf]").forEach((s) => { s.onchange = async () => {
      s.disabled = true;
      try { await api(`${pad}/${encodeURIComponent(id)}/oordeel`, { method: "PUT", body: { criterium: s.dataset.zelf, cijfer: s.value || null } }); v.close(); await laad(); melding(s.value ? "Jouw oordeel telt nu." : "Onze beoordeling telt weer."); } catch (e) { melding(e.message); s.disabled = false; }
    }; });
  }
  root.addEventListener("click", (e) => { const b = e.target.closest("[data-bekijk]"); if (b) void bekijk(b.dataset.bekijk); });

  async function laad() { const [t, c] = await Promise.all([api(pad), api("/api/cluster/status")]); d = t; cloud = c.enabled ? c : {}; teken(); }
  async function render() {
    if (!me()?.owner) { root.innerHTML = `<h2>Beoordeling</h2><p class="muted">Dit ziet alleen de eigenaar van deze cloud.</p>`; return; }
    if (!d) root.innerHTML = `<h2>Beoordeling</h2><p class="muted">Ophalen…</p>`;
    try { await laad(); } catch (e) { root.innerHTML = `<h2>Beoordeling</h2><p class="error" role="alert">${esc(e.message)}</p>`; }
  }
  return { show: (n) => (n === "beoordeling" ? render() : undefined) };
}

/** Hoe dit onderdeel in de app komt: zie index.js. */
export const onderdeel = { maak: createBeoordeling, instellingen: (deel, n) => deel.show(n) };
