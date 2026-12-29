import { onderdeelLink } from "/shared/onderdeellink.js";
import { bytes } from "/shared/weergave.js";
import { geld, nf } from "./backupdoelen.js";
import { melding } from "./melding.js";

/** Kiezen hoe lang back-ups blijven en in welke soort opslag (src/cluster/bewaarschema.ts): de standaardprofielen, zelf samenstellen, en meteen zien wat er weg zou gaan. */
export const PROFIEL = {
  alles: ["Altijd alles bewaren", "Elke back-up blijft altijd. Je kunt naar elk moment terug."],
  generaties: ["Grootvader, vader, zoon", "De bekende indeling: 7 dagen, 4 weken en 12 maanden."],
  jaar: ["Een jaar terug", "30 dagen alles, en verder 12 maanden, 4 kwartalen en 1 jaar."],
  maanden: ["Drie maanden, daarna elke maand", "Drie maanden alles, en van daarvoor altijd één per maand."],
  administratie: ["Administratie, zeven jaar", "30 dagen alles, 12 maanden, en van zeven hele jaren elk één. Zo lang bewaart een bedrijf zijn administratie."],
  zuinig: ["Zuinig", "14 dagen alles, 4 weken en 3 maanden, in goedkope opslag."],
  eigen: ["Zelf samenstellen", "Kies zelf hoeveel dagen, weken, maanden, kwartalen en jaren."],
};
const TEKEN = { alles: "altijd", generaties: "personen", jaar: "agenda", maanden: "herhaal", administratie: "bon", zuinig: "spaarpot", eigen: "instellingen", mee: "opslag" };
export const LAAG = { gewoon: "Snel", zuinig: "Goedkoop", archief: "Archief" };
const TREDEN = ["dag", "week", "maand", "kwartaal", "jaar"];
const TREDE = { dag: ["Dagen", "1 dag", (n) => `${n} dagen`], week: ["Weken", "1 week", (n) => `${n} weken`], maand: ["Maanden", "1 maand", (n) => `${n} maanden`], kwartaal: ["Kwartalen", "1 kwartaal", (n) => `${n} kwartalen`], jaar: ["Jaren", "1 jaar", (n) => `${n} jaar`] };
const PER = { dag: "elke dag", week: "elke week", maand: "elke maand", kwartaal: "elk kwartaal", jaar: "elk jaar" };
const ALLES = { 0: "Altijd", 7: "7 dagen", 14: "14 dagen", 30: "30 dagen", 92: "Drie maanden", 183: "Een half jaar", 365: "Een jaar", 730: "Twee jaar", 1826: "Vijf jaar" };
const aantal = (t, n) => (n < 0 ? "altijd" : n === 1 ? TREDE[t][1] : TREDE[t][2](n));
export const duur = (dagen) => ALLES[dagen] ?? `${dagen} dagen`;
const ouder = (s) => !!s.alles && TREDEN.some((t) => s[t]);
export const geldPer = (n) => (n === null ? "prijs onbekend" : n < 0.005 ? "minder dan een cent per maand" : `ongeveer ${geld(n)} per maand`);

/** Het schema in één zin. */
export function schemaZin(s) {
  if (!s.alles) return "Elke back-up blijft altijd. Je kunt naar elk moment terug.";
  const delen = TREDEN.filter((t) => s[t]).map((t) => (s[t] < 0 ? `van ${PER[t]} één, voor altijd` : `van ${PER[t]} één, ${aantal(t, s[t])} lang`));
  return `${duur(s.alles)} lang kun je naar elk moment terug. ${delen.length ? `Verder blijft ${delen.join("; ")}.` : "Wat ouder is gaat weg."}`;
}
export function laagZin(s) {
  if (!ouder(s) || s.kort === s.lang) return `Staat in opslag: ${LAAG[s.kort].toLowerCase()}.`;
  return `Nieuwe back-ups staan in opslag: ${LAAG[s.kort].toLowerCase()}. Wat ouder is: ${LAAG[s.lang].toLowerCase()}.`;
}

const kies = (naam, lijst, nu) => `<select name="${naam}">${lijst.map(([w, t]) => `<option value="${w}" ${String(w) === String(nu) ? "selected" : ""}>${t}</option>`).join("")}</select>`;

/** `plek`: voor één opslagplaats, met de keuze om met de rest mee te doen. */
export function kiesSchema({ api, esc, d, plek, klaar }) {
  const mee = !!plek && !plek.anders, begin = plek?.schema ?? d.schema, dlg = document.createElement("dialog"); dlg.className = "dlg files-dlg clouds-dlg"; dlg.id = "backupSchemaDlg"; document.body.append(dlg); dlg.onclose = () => dlg.remove();
  const heeft = (laag) => (plek ? [plek] : d.plekken.filter((p) => p.schema && !p.anders)).some((p) => p.soorten[laag]), soort = (l) => `${LAAG[l]}${l === "gewoon" || heeft(l) ? "" : " (heeft jouw opslag niet)"}`;
  const optie = (id, [naam, uitleg], aan) => `<label class="check os-wijze" data-teken="${TEKEN[id]}"><input type="radio" name="profiel" value="${id}" ${aan ? "checked" : ""}><span>${naam}<small>${uitleg}</small></span></label>`;
  dlg.innerHTML = `<form><h3>${plek ? esc(plek.naam) : "Hoe lang back-ups blijven"}</h3>${plek ? `<p class="bs-alles"><a href="${esc(onderdeelLink(plek.opslag))}">Alle gegevens hiervan</a></p>` : ""}
    ${plek ? optie("mee", ["Zoals de andere opslagplaatsen", esc(PROFIEL[d.profiel][0])], mee) : ""}
    ${Object.keys(PROFIEL).map((id) => optie(id, PROFIEL[id], !mee && id === (plek?.profiel ?? d.profiel))).join("")}
    <div class="bs-zelf" data-zelf><label>Alles van de laatste${kies("alles", d.keuzes.alles.map((n) => [n, duur(n)]), begin.alles)}</label>
      ${TREDEN.map((t) => `<label data-trede>${TREDE[t][0]}${kies(t, d.keuzes[t].map((n) => [n, n === 0 ? "Geen" : n < 0 ? "Altijd" : aantal(t, n)]), begin[t])}</label>`).join("")}</div>
    <div class="bs-zelf" data-soort><label>Nieuwe back-ups in${kies("kort", ["gewoon", "zuinig"].map((l) => [l, soort(l)]), begin.kort)}</label><label data-lang>Wat ouder is in${kies("lang", ["gewoon", "zuinig", "archief"].map((l) => [l, soort(l)]), begin.lang)}</label></div>
    <p class="note" data-archief>Uit het archief halen duurt een paar minuten tot een dag en kost bij Scaleway € 0,009 per GB. Van de laatste dagen kun je altijd meteen iets terughalen.</p>
    <div class="bs-gevolg" data-gevolg aria-live="polite"></div>
    <p class="error" role="alert"></p><div class="row"><span class="grow"></span><button type="button" class="ghost" data-dicht>Annuleren</button><button class="primary">Opslaan</button></div></form>`;
  const f = dlg.querySelector("form"), el = f.elements, vak = (s) => dlg.querySelector(`[data-${s}]`), gevolg = vak("gevolg"); let keer = 0, wacht = 0;
  const schema = () => ({ alles: Number(el.alles.value), ...Object.fromEntries(TREDEN.map((t) => [t, Number(el[t].value)])), kort: el.kort.value, lang: el.lang.value });
  const vul = (s) => { for (const k of ["alles", ...TREDEN, "kort", "lang"]) el[k].value = s[k]; };
  function toon() {
    const id = el.profiel.value, s = schema(), eigen = id === "eigen";
    vak("zelf").hidden = !eigen; vak("soort").hidden = id === "mee"; vak("lang").hidden = !ouder(s); vak("archief").hidden = id === "mee" || !ouder(s) || s.lang !== "archief";
    dlg.querySelectorAll("[data-trede]").forEach((l) => { l.hidden = !s.alles; });
  }
  const back = (n) => (n === 1 ? "1 volledige back-up" : `${nf(n)} volledige back-ups`);
  /** Wat er bij één opslagplaats gebeurt. */
  function regel(p) {
    if (p.stil) return "Deze opslagplaats geeft nu geen antwoord.";
    const w = p.weg, j = p.straks?.jaar, v = p.straks?.vol;
    return [p.slot && `Alles staat hier na het maken op slot. Het blijft daarom ${duur(p.slot).toLowerCase()}.`,
      p.telt ? "Je cloud telt nog wat er staat." : p.gat ? "Deze back-up is niet aaneengesloten. Zolang dat zo is, gaat er niets weg." : w.aantal || w.wijzigingen ? `Er gaat ${bytes(w.bytes)} weg, waaronder ${back(w.aantal)}.` : schema().alles ? "Er gaat nu nog niets weg." : "Er gaat niets weg.",
      p.naarLang && `Naar ${LAAG[schema().lang].toLowerCase()}: ${back(p.naarLang)}.`,
      p.dicht && w.bytes > 0 && "Hier mag je cloud niets weghalen. Dat doe jij in Beheer, bij Back-ups opruimen.",
      j && `Na een jaar: ${back(j.recent + j.ouder)}, samen ${bytes(j.bytes)}, ${geldPer(j.kost)}.`, v && `Na ${Math.round(v.dagen / 365)} jaar: ${back(v.recent + v.ouder)}, ${bytes(v.bytes)}, ${geldPer(v.kost)}.`].filter(Boolean).join(" ");
  }
  async function reken() {
    const nr = ++keer, s = el.profiel.value === "mee" ? d.schema : schema();
    if (!gevolg.innerHTML) gevolg.innerHTML = `<p class="muted">Bezig met uitrekenen…</p>`;
    try { const r = await api("/api/backups/voorbeeld", { method: "POST", body: { schema: s, ...(plek ? { plek: plek.id } : {}) } }); if (nr !== keer || !dlg.isConnected) return;
      gevolg.innerHTML = `<h4>Wat dit doet</h4>${el.profiel.value === "eigen" ? `<p>${schemaZin(s)}</p>` : ""}${r.plekken.length ? `<ul class="feature-list">${r.plekken.map((p) => `<li><span class="grow"><b>${esc(p.naam)}</b><small>${regel(p)}</small></span></li>`).join("")}</ul>` : `<p>Geen opslagplaats volgt dit schema: ze hebben allemaal een eigen keuze.</p>`}`;
    } catch (e) { if (nr === keer) gevolg.innerHTML = `<p class="error" role="alert">${esc(e.message)}</p>`; }
  }
  f.addEventListener("change", (e) => {
    const p = d.profielen.find((x) => x.id === el.profiel.value); if (e.target.name === "profiel" && p) vul(p.schema);
    toon(); clearTimeout(wacht); wacht = setTimeout(reken, 150);
  });
  vak("dicht").onclick = () => dlg.close();
  f.onsubmit = async (e) => {
    e.preventDefault(); const knop = f.querySelector(".primary"), id = el.profiel.value, s = schema(), geldt = id === "mee" ? d.schema : s;
    if (geldt.alles && !confirm(`${schemaZin(geldt)}\n\nWat daar niet in past gaat voorgoed weg, vanaf morgen. Tot dan kun je het nog terugdraaien. Aan foto's, mail en bestanden in je back-up verandert dit niets.\n\nKlopt dit?`)) return;
    knop.disabled = true;
    try {
      const pad = `/api/backups/schema${plek ? `/${plek.id}` : ""}`; await (id === "mee" ? api(pad, { method: "DELETE" }) : api(pad, { method: "PUT", body: s }));
      dlg.close(); await klaar(); melding(geldt.alles ? "Opgeslagen. Je cloud ruimt op zijn vroegst morgen op." : "Opgeslagen. Er gaat niets weg.");
    } catch (err) { dlg.querySelector(".error").textContent = err.message; knop.disabled = false; }
  };
  toon(); dlg.showModal(); void reken();
}
