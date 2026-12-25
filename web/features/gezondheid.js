/**
 * Gezondheid: wat er mis is staat bovenaan, helemaal open, met wat je eraan kunt doen. Alles wat goed is staat eronder per
 * onderdeel, op de telefoon dichtgeklapt.
 */
import { icoon } from "/shared/iconen.js";
import { tijd } from "/shared/weergave.js";
import { oneOpen, phoneScreen } from "./fold.js";
import { wijsAan } from "./wijzen.js";

const GLYPH = { ok: icoon("vink", "klein"), warn: "!", fail: icoon("sluit", "klein"), skip: "–" };
const NAAM = { ok: "In orde", warn: "Waarschuwing", fail: "Probleem", skip: "Niet nodig" };
const ORDE = { fail: 0, warn: 1, ok: 2, skip: 3 }, TEGELIJK = 3;
/** Wat je zelf kunt doen als er geen knop bij staat. */
const RAAD = {
  alerts: "Zet in de app op je telefoon meldingen aan. Of vul een mailadres in dat niet van deze cloud afhangt; daarvoor moet mail naar buiten aan staan.",
  disk: "Gooi weg wat je niet meer nodig hebt en leeg de prullenbak. Helpt dat niet, geef je server dan een nieuwe of grotere schijf.",
  "backup.spread": "Je back-up werkt, maar staat op één plek. Zet er bij Beheer een tweede opslagplaats bij, het liefst in een ander land.",
  "dns.ptr": "Dit stel je in bij de aanbieder van je server. Het is alleen nodig om zelf mail naar buiten te sturen.",
};

/** Waar je het regelt: de knop brengt je erheen en wijst het veld aan (wijzen.js). */
const HEEN = {
  domain: [{ naam: "Adres invullen", naar: "#instellingen/mail", plek: ["Adressen", "Je e-mailadres"] }],
  alerts: [{ naam: "Meldingen instellen", naar: "#instellingen/telefoon", plek: ["Meldingen"] }, { naam: "Mailadres invullen", naar: "#instellingen/mail", plek: ["Adressen", "Bericht als er iets misgaat"] }],
  "backup.thuis": [{ naam: "Kopie thuis bekijken", naar: "#instellingen/thuiskopie" }],
  disk: [{ naam: "Naar Bestanden", naar: "#bestanden" }],
  "cluster.nodes": [{ naam: "Servers bekijken", naar: "#nodes" }],
};

const aantal = (n, een, meer) => `${n} ${n === 1 ? een : meer}`;
/** "1 probleem en 2 waarschuwingen", of leeg als alles goed is. */
export const watErIs = (s) => [s.fail && aantal(s.fail, "probleem", "problemen"), s.warn && aantal(s.warn, "waarschuwing", "waarschuwingen")].filter(Boolean).join(" en ");

export function tekenGezondheid({ checks, summary, checkedAt }, { lijst, kop, esc }) {
  const klein = phoneScreen(), mis = checks.filter((c) => c.status === "fail" || c.status === "warn").sort((a, b) => ORDE[a.status] - ORDE[b.status]);
  const wanneer = `gecontroleerd om ${tijd(checkedAt)}`;
  kop.textContent = mis.length ? `${watErIs(summary)} · ${wanneer}` : `Alles in orde · ${wanneer}`;
  const glyph = (c) => `<span class="glyph" role="img" aria-label="${NAAM[c.status]}">${GLYPH[c.status]}</span>`;
  const records = (c) => (c.manual ? `<details class="gezond-dns"${klein ? "" : " open"}><summary>Zet dit bij de beheerder van je domein</summary><div class="records">${c.manual.map((r) => `<div class="rec"><span class="rtype">${r.type}</span><code>${esc(r.name)}</code><code>${esc(r.value)}</code><button class="ghost" data-copytext="${esc(r.value)}">Kopiëren</button></div>`).join("")}</div></details>` : "");
  const open = (c) => `<li class="${c.status}">${glyph(c)}<div><small class="gezond-soort">${NAAM[c.status]}</small><b class="title">${esc(c.title)}</b><p class="detail">${esc(c.detail)}</p>
    ${!c.fix && !c.manual && RAAD[c.id] ? `<p class="gezond-raad">${esc(RAAD[c.id])}</p>` : ""}${records(c)}${!c.fix && HEEN[c.id] ? `<div class="row-actions">${HEEN[c.id].map((h, i) => `<button type="button" class="ghost" data-heen="${esc(c.id)}/${i}">${h.naam}</button>`).join("")}</div>` : ""}${c.fix ? `<button class="ghost" data-fix="${esc(c.fix.action)}">${esc(c.fix.label)}</button>` : ""}</div></li>`;
  // Op de telefoon hooguit een paar tegelijk; de rest zit achter één regel die zegt hoeveel het er zijn.
  const nu = klein && mis.length > TEGELIJK + 1 ? mis.slice(0, TEGELIJK) : mis, rest = mis.slice(nu.length);
  const goed = checks.filter((c) => !mis.includes(c)), groepen = [...new Set(goed.map((c) => c.group))];
  lijst.innerHTML = `${mis.length ? `<ul class="gezond-nu">${nu.map(open).join("")}</ul>` : ""}
    ${rest.length ? `<details class="fold"><summary>Nog ${aantal(rest.length, "punt", "punten")}</summary><ul class="gezond-nu">${rest.map(open).join("")}</ul></details>` : ""}
    ${groepen.map((g) => {
    const items = goed.filter((c) => c.group === g).sort((a, b) => ORDE[a.status] - ORDE[b.status]);
    return `${klein ? `<details class="fold"><summary>${esc(g)} · in orde</summary>` : `<div><h3>${esc(g)}</h3>`}<ul class="checks">${items.map((c) => (klein
      ? `<li class="${c.status} klap"><details><summary>${glyph(c)}<span class="title">${esc(c.title)}</span></summary><p class="detail">${esc(c.detail)}</p></details></li>`
      : `<li class="${c.status}">${glyph(c)}<span class="title">${esc(c.title)}</span><span class="detail">${esc(c.detail)}</span></li>`)).join("")}</ul>${klein ? "</details>" : "</div>"}`;
  }).join("")}`;
  for (const b of lijst.querySelectorAll("[data-heen]")) b.onclick = (e) => { const [id, i] = b.dataset.heen.split("/"); e.stopPropagation(); wijsAan(HEEN[id][i]); };
  if (!klein) return;
  const blokken = [...lijst.querySelectorAll(":scope > details")];
  oneOpen(blokken);
  for (const g of blokken) oneOpen([...g.querySelectorAll("li.klap > details")]);
}
