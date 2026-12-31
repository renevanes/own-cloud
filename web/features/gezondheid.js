/**
 * Gezondheid: wat er mis is staat bovenaan, helemaal open, met wat je eraan kunt doen. Alles wat goed is staat eronder per
 * onderdeel, op de telefoon dichtgeklapt.
 */
import { icoon } from "/shared/iconen.js";
import { tijd } from "/shared/weergave.js";
import { oneOpen, phoneScreen } from "./fold.js";
import { melding } from "./melding.js";
import { wijsAan } from "./wijzen.js";

const GLYPH = { ok: icoon("vink", "klein"), warn: "!", fail: icoon("sluit", "klein"), skip: "–" };
const NAAM = { ok: "In orde", warn: "Waarschuwing", fail: "Probleem", skip: "Niet nodig" };
const ORDE = { fail: 0, warn: 1, ok: 2, skip: 3 }, TEGELIJK = 3;
/** Wat je zelf kunt doen als er geen knop bij staat. Het deel voor de laatste punt telt ook: backup.store geldt voor elke opslagplaats. */
const RAAD = {
  alerts: "Zet in de app op je telefoon meldingen aan. Of vul een mailadres in dat niet van deze cloud afhangt; daarvoor moet mail naar buiten aan staan.",
  disk: "Bekijk waar de ruimte aan opgaat en wat je kunt opruimen. Is het vooral mail en foto's die je wilt houden, neem dan op tijd een grotere schijf.",
  "backup.spread": "Je back-up werkt, maar staat op één plek. Zet er bij Beheer een tweede opslagplaats bij, het liefst in een ander land.",
  "backup.store": "Je cloud gaat hier zelf mee verder. Alleen als hierboven staat dat de aanbieder niets aanneemt, kijk je daar of er genoeg tegoed is en of de sleutel nog geldt.",
  noodkopie: "Koppel opslag op een andere plek, het liefst in een ander land. Een bestand dat je opent, staat daarna ook weer op je server.",
  "backup.files": "Je cloud gaat vanzelf verder. Blijft dit staan, kijk dan hierboven of er iets mis is met de opslag of de schijf.",
  "backup.kwijt": "Staat er nog een oude server uit? Zet hem weer aan, dan zoekt je cloud daar ook.",
  tls: "Je cloud vernieuwt dit zelf. Blijft het langer dan een dag, kijk dan of je domein nog naar je servers wijst.",
  credit: "Log in bij de aanbieder en vul je tegoed aan. Zet daar automatisch aanvullen aan als dat kan.",
  costs: "Kijk waar het geld naartoe gaat. Ruim op wat je niet nodig hebt, of zet het budget hoger als dit bedrag goed is.",
  gmail: "Vaak lost dit zichzelf op. Blijft het zo, koppel Gmail dan opnieuw met een nieuw app-wachtwoord.",
  mailkopie: "Meld je bij dat postvak opnieuw aan. Daarna gaat het kopiëren vanzelf verder.",
  "cluster.lang": "Je hoeft niets te doen. Zit een taak echt vast, dan merkt je cloud dat en start hij zichzelf opnieuw. Er wordt niets gewist.",
  "cluster.nodes": "Kijk bij Servers welke er niet meedoet. Staat hij uit, zet hem dan aan bij de aanbieder.",
  "disk.growth": "Bekijk wat er het hardst groeit en ruim op wat je niet nodig hebt, of neem op tijd een grotere schijf.",
  "dns.ptr": "Dit stel je in bij de aanbieder van je server. Het is alleen nodig om zelf mail naar buiten te sturen.",
};

/** Waar je het regelt: de knop brengt je erheen en wijst het veld aan (wijzen.js). */
const HEEN = {
  domain: [{ naam: "Adres invullen", naar: "#instellingen/mail", plek: ["Adressen", "Je e-mailadres"] }],
  alerts: [{ naam: "Meldingen instellen", naar: "#instellingen/telefoon", plek: ["Meldingen"] }, { naam: "Mailadres invullen", naar: "#instellingen/mail", plek: ["Adressen", "Bericht als er iets misgaat"] }],
  "backup.schijf": [{ naam: "Je kastje openen", naar: "#instellingen/kastje" }],
  "backup.telefoon": [{ naam: "Kopie bekijken", naar: "#instellingen/thuiskopie" }],
  "backup.kastje": [{ naam: "Naar Kastjes thuis", naar: "#instellingen/kastjes" }],
  "backup.thuis": [{ naam: "Kopie thuis bekijken", naar: "#instellingen/thuiskopie" }],
  disk: [{ naam: "Zien waar de ruimte aan opgaat", naar: "#instellingen/opslaggebruik", server: true }],
  "disk.growth": [{ naam: "Zien waar de ruimte aan opgaat", naar: "#instellingen/opslaggebruik" }],
  noodkopie: [{ naam: "Bekijken bij Opslag en kosten", naar: "#instellingen/opslagsoorten" }],
  "cluster.nodes": [{ naam: "Servers bekijken", naar: "#nodes" }],
  "backup.store": [{ naam: "Opslag bekijken", naar: "#nodes" }],
  software: [{ naam: "Voortgang bekijken", naar: "#instellingen/voortgang" }],
  credit: [{ naam: "Naar Kosten", naar: "#instellingen/kosten" }],
  costs: [{ naam: "Naar Kosten", naar: "#instellingen/kosten" }],
  gmail: [{ naam: "Gmail koppelen", naar: "#instellingen/gmail" }],
  mailkopie: [{ naam: "Naar het postvak", naar: "#instellingen/mailkopie" }],
  "load.mem": [{ naam: "Naar Bewaking", naar: "#instellingen/bewaking" }],
  "load.cpu": [{ naam: "Naar Bewaking", naar: "#instellingen/bewaking" }],
  "load.heavy": [{ naam: "Op de achtergrond bekijken", naar: "#instellingen/achtergrond" }],
};
/** Het raad of de weg bij een controle: eerst die van hemzelf ("disk.growth"), anders die van zijn soort ("disk" voor "disk.server-2"). */
function bij(lijst, id) { for (let k = id; k; k = k.includes(".") ? k.slice(0, k.lastIndexOf(".")) : "") if (Object.hasOwn(lijst, k)) return lijst[k]; }

/** Een controle van één server ("disk.server-2") opent het scherm bij die server. */
function waarheen(id, i) { const h = bij(HEEN, id)[i], punt = id.indexOf("."); return h.server && punt > 0 ? { ...h, naar: `${h.naar}/${encodeURIComponent(id.slice(punt + 1))}` } : h; }

const aantal = (n, een, meer) => `${n} ${n === 1 ? een : meer}`;
/** "1 probleem en 2 waarschuwingen", of leeg als alles goed is. */
export const watErIs = (s) => [s.fail && aantal(s.fail, "probleem", "problemen"), s.warn && aantal(s.warn, "waarschuwing", "waarschuwingen")].filter(Boolean).join(" en ");

const glyph = (c) => `<span class="glyph" role="img" aria-label="${NAAM[c.status]}">${GLYPH[c.status]}</span>`;
const records = (c, esc) => (c.manual ? `<details class="gezond-dns"${phoneScreen() ? "" : " open"}><summary>Zet dit bij de beheerder van je domein</summary><div class="records">${c.manual.map((r) => `<div class="rec"><span class="rtype">${r.type}</span><code>${esc(r.name)}</code><code>${esc(r.value)}</code><button type="button" class="ghost" data-copytext="${esc(r.value)}">Kopiëren</button></div>`).join("")}</div></details>` : "");
/** Een controle die aandacht vraagt, met wat je eraan kunt doen. Ook in het venster bij een melding (meldingdetail.js). */
export function punt(c, esc) {
  const raad = !c.fix && !c.manual && bij(RAAD, c.id), heen = !c.fix && bij(HEEN, c.id);
  return `<li class="${c.status}">${glyph(c)}<div><small class="gezond-soort">${NAAM[c.status]}</small><b class="title">${esc(c.title)}</b><p class="detail">${esc(c.detail)}</p>
    ${raad ? `<p class="gezond-raad">${esc(raad)}</p>` : ""}${records(c, esc)}${heen ? `<div class="row-actions">${heen.map((h, i) => `<button type="button" class="ghost" data-heen="${esc(c.id)}/${i}">${h.naam}</button>`).join("")}</div>` : ""}${c.fix ? `<button type="button" class="ghost" data-fix="${esc(c.fix.action)}">${esc(c.fix.label)}</button>` : ""}</div></li>`;
}
/** De knoppen in die lijst. `weg` sluit eerst het venster waar de lijst in staat; `klaar` krijgt wat er na een reparatie te zeggen is. */
export function puntKnoppen(lijst, { api, weg = () => {}, klaar }) {
  lijst.onclick = async (e) => {
    const b = e.target.closest("[data-fix], [data-copytext], [data-heen]"); if (!b) return;
    if (b.dataset.copytext) { navigator.clipboard?.writeText(b.dataset.copytext); b.textContent = "Gekopieerd"; return; }
    if (b.dataset.heen) { const i = b.dataset.heen.lastIndexOf("/"); e.stopPropagation(); weg(); wijsAan(waarheen(b.dataset.heen.slice(0, i), b.dataset.heen.slice(i + 1))); return; }
    b.disabled = true; b.textContent = "Bezig…";
    try { const r = await api("/api/health/fix", { method: "POST", body: { action: b.dataset.fix } }); b.textContent = "✓"; klaar(r.message); }
    catch (err) { b.textContent = "Opnieuw"; b.disabled = false; melding(err.message); }
  };
}

export function tekenGezondheid({ checks, summary, checkedAt }, { lijst, kop, esc }) {
  const klein = phoneScreen(), mis = checks.filter((c) => c.status === "fail" || c.status === "warn").sort((a, b) => ORDE[a.status] - ORDE[b.status]);
  const wanneer = `gecontroleerd om ${tijd(checkedAt)}`;
  document.querySelector("#healthKopie").hidden = !mis.length; // om door te geven: probleem.js
  kop.textContent = mis.length ? `${watErIs(summary)} · ${wanneer}` : `Alles in orde · ${wanneer}`;
  const open = (c) => punt(c, esc);
  // Op de telefoon hooguit een paar tegelijk; de rest zit achter één regel die zegt hoeveel het er zijn.
  const nu = klein && mis.length > TEGELIJK + 1 ? mis.slice(0, TEGELIJK) : mis, rest = mis.slice(nu.length);
  const goed = checks.filter((c) => !mis.includes(c)), groepen = [...new Set(goed.map((c) => c.group))];
  lijst.innerHTML = `${mis.length ? `<ul class="gezond-nu">${nu.map(open).join("")}</ul>` : ""}
    ${rest.length ? `<details class="fold"><summary data-teken="let-op">Nog ${aantal(rest.length, "punt", "punten")}</summary><ul class="gezond-nu">${rest.map(open).join("")}</ul></details>` : ""}
    ${groepen.map((g) => {
    const items = goed.filter((c) => c.group === g).sort((a, b) => ORDE[a.status] - ORDE[b.status]);
    return `${klein ? `<details class="fold"><summary>${esc(g)} · in orde</summary>` : `<div><h3>${esc(g)}</h3>`}<ul class="checks">${items.map((c) => (klein
      ? `<li class="${c.status} klap"><details><summary>${glyph(c)}<span class="title">${esc(c.title)}</span></summary><p class="detail">${esc(c.detail)}</p></details></li>`
      : `<li class="${c.status}">${glyph(c)}<span class="title">${esc(c.title)}</span><span class="detail">${esc(c.detail)}</span></li>`)).join("")}</ul>${klein ? "</details>" : "</div>"}`;
  }).join("")}`;
  if (!klein) return;
  const blokken = [...lijst.querySelectorAll(":scope > details")];
  oneOpen(blokken);
  for (const g of blokken) oneOpen([...g.querySelectorAll("li.klap > details")]);
}
