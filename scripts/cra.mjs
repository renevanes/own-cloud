#!/usr/bin/env node
// Het technische dossier van een versie voor de Cyber Resilience Act: risicoanalyse, hoe elke eis is ingevuld, tot wanneer er updates komen, het verschil
// met de vorige versie en de verklaring als concept. De inhoud staat in cra/ (uitleg: cra/LEESMIJ.md); hier wordt er één document van gemaakt.
//   node scripts/cra.mjs maak <map> [vorige dossier.json] [proeven.json]   technisch-dossier.html en dossier.json van deze versie
//   node scripts/cra.mjs verschil <vorige dossier.json>                    wat er sinds die versie veranderde, en wat de maker moet beoordelen
// De CI doet het bij elke uitgave (scripts/cra-uitgave.sh). Versie, datum en commit komen uit changelog.json en git, of uit CRA_VERSIE, CRA_DATUM en CRA_COMMIT.
import { execFileSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { APPDELEN, POORTEN, TOESTEMMINGEN, WEB } from "../cra/ingangen.mjs";
import { EISEN, NORMEN } from "../cra/eisen.mjs";
import { DELEN, GEBRUIKERS, INDELING, MAKER, PRODUCT } from "../cra/product.mjs";
import { niveau, RISICOS } from "../cra/risicos.mjs";
import { INVULLEN, VRAGEN } from "../cra/vragen.mjs";
import { GEKOZEN, JAREN, STOPT, updatesTot, VERKLARING } from "../web/shared/cra.js";
import { softwarelijst } from "./softwarelijst.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const json = (p) => JSON.parse(fs.readFileSync(path.join(ROOT, p), "utf8"));
const afdruk = (x) => crypto.createHash("sha256").update(JSON.stringify(x)).digest("hex").slice(0, 8);
const dag = (d) => (d ? new Date(`${d}T12:00:00Z`).toLocaleDateString("nl-NL", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" }) : "");

/** Alle ingangen in één vorm: groep, naam, en wat er precies open staat. */
const INGANGEN = [
  ...WEB.map((i) => ({ ...i, id: `web:${i.id}`, open: i.adressen })),
  ...POORTEN.map((p) => ({ ...p, id: `poort:${p.poort}`, open: [String(p.poort)] })),
  ...TOESTEMMINGEN.map((t) => ({ ...t, id: `toestemming:${t.id}`, open: t.rechten })),
  ...APPDELEN.map((a) => ({ ...a, id: `appdeel:${a.id}`, open: a.delen })),
];

/** Wat er van een versie onthouden wordt om de volgende ermee te vergelijken. */
export function stand({ versie, datum, commit = null, onderdelen = [] }) {
  return {
    formaat: 1, product: PRODUCT.naam, versie, datum, commit, updatesTot: updatesTot(datum), termijnGekozen: GEKOZEN, getekend: VERKLARING,
    doel: afdruk([PRODUCT.doel, PRODUCT.voor, PRODUCT.nietVoor]), indeling: afdruk(INDELING.groep),
    risicos: Object.fromEntries(RISICOS.map((r) => [r.id, { naam: r.naam, wat: afdruk(r.wat), voor: r.voor.kans * r.voor.gevolg, na: r.na.kans * r.na.gevolg }])),
    ingangen: Object.fromEntries(INGANGEN.map((i) => [i.id, { naam: i.naam, open: [...i.open].sort(), risicos: i.risicos }])),
    onderdelen: Object.fromEntries(onderdelen.map((o) => [`${o.name}${o.version ? "" : " (geen versie)"}`, o.version ?? ""])),
    open: [],
  };
}

/**
 * Is deze versie een ingrijpende wijziging? Volgens de uitleg van de Europese Commissie (27-07-2026) gaat het om een ander doel, een nieuw soort gevaar, of een
 * gevaar dat groter werd. Een nieuwe functie of ingang die al onder een beschreven risico valt is dat in de regel niet. Wat de maker moet beoordelen blijft
 * staan tot er een oordeel in cra/oordelen.json staat, ook in latere versies.
 */
export function vergelijk(vorige, nu, oordelen = []) {
  if (!vorige) return { eerste: true, gewoon: [], beoordelen: [], open: [], beoordeeld: [], ingrijpend: false };
  const gewoon = [], beoordelen = [], bij = (id, wat) => beoordelen.push({ id, wat, sinds: nu.versie });
  if (vorige.doel !== nu.doel) bij(`doel@${nu.doel}`, "Het doel van het product is anders beschreven.");
  if (vorige.indeling !== nu.indeling) bij(`indeling@${nu.indeling}`, "Het product valt in een andere groep.");
  for (const [id, r] of Object.entries(nu.risicos)) {
    const oud = vorige.risicos[id], nr = `risico:${id}@${afdruk([r.wat, r.voor, r.na])}`;
    if (!oud) bij(nr, `Nieuw risico: ${r.naam}.`);
    else if (r.voor > oud.voor || r.na > oud.na) bij(nr, `Dit risico is groter geworden: ${r.naam}.`);
    else if (r.wat !== oud.wat) bij(nr, `Dit risico is anders beschreven: ${r.naam}.`);
  }
  for (const [id, r] of Object.entries(vorige.risicos)) if (!nu.risicos[id]) bij(`risico-weg:${id}@${afdruk(r)}`, `Dit risico staat er niet meer in: ${r.naam}.`);
  for (const [id, i] of Object.entries(nu.ingangen)) {
    const oud = vorige.ingangen[id], valt = `Valt onder: ${i.risicos.map((r) => nu.risicos[r]?.naam ?? r).join("; ")}.`;
    if (!oud) { gewoon.push(`Nieuwe ingang: ${i.naam}. ${valt}`); continue; }
    const erbij = i.open.filter((a) => !oud.open.includes(a)), weg = oud.open.filter((a) => !i.open.includes(a));
    if (erbij.length) gewoon.push(`${i.naam}: erbij ${erbij.join(", ")}. ${valt}`);
    if (weg.length) gewoon.push(`${i.naam}: weg ${weg.join(", ")}.`);
  }
  for (const [id, i] of Object.entries(vorige.ingangen)) if (!nu.ingangen[id]) gewoon.push(`Ingang weg: ${i.naam}.`);
  const o = nu.onderdelen, v = vorige.onderdelen, nieuw = Object.keys(o).filter((n) => !(n in v)), weg = Object.keys(v).filter((n) => !(n in o)), anders = Object.keys(o).filter((n) => n in v && v[n] !== o[n]);
  if (nieuw.length) gewoon.push(`Nieuwe onderdelen van anderen: ${nieuw.join(", ")}.`);
  if (weg.length) gewoon.push(`Onderdelen van anderen weg: ${weg.join(", ")}.`);
  if (anders.length) gewoon.push(`Bijgewerkte onderdelen van anderen: ${anders.map((n) => `${n} ${v[n]} naar ${o[n]}`).join(", ")}.`);
  const alles = [...(vorige.open ?? []).filter((x) => !beoordelen.some((b) => b.id === x.id)), ...beoordelen], wie = (x) => oordelen.find((k) => k.id === x.id);
  const beoordeeld = alles.filter(wie).map((x) => ({ ...x, ...wie(x) }));
  return { eerste: false, gewoon, beoordelen, open: alles.filter((x) => !wie(x)), beoordeeld, ingrijpend: beoordeeld.some((x) => x.oordeel === "ingrijpend") };
}

const h = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
const vul = (s) => (s ? h(s) : `<mark>[vul in]</mark>`);
const pad = (p) => `<code>${h(p)}</code>`;
const bewijs = (lijst) => `<p class="bewijs">Na te kijken in ${lijst.map(pad).join(", ")}</p>`;
const tabel = (koppen, rijen) => `<table>${koppen ? `<thead><tr>${koppen.map((k) => `<th>${h(k)}</th>`).join("")}</tr></thead>` : ""}<tbody>${rijen.map((r) => `<tr>${r.map((c) => `<td>${c}</td>`).join("")}</tr>`).join("")}</tbody></table>`;
const lijst = (items) => `<ul>${items.map((i) => `<li>${i}</li>`).join("")}</ul>`;
const merk = (n) => `<span class="n ${n}">${n}</span>`;
const risicoNaam = (id) => h(RISICOS.find((r) => r.id === id)?.naam ?? id);

const CSS = `@page{size:A4;margin:18mm 16mm 20mm}*{box-sizing:border-box}body{font:10.5pt/1.5 "Liberation Sans",Arial,sans-serif;color:#1c2430;max-width:180mm;margin:0 auto;padding:0}
h1{font-size:25pt;line-height:1.15;margin:0 0 4mm}h2{font-size:16pt;line-height:1.25;margin:0 0 3mm;padding-bottom:1.5mm;border-bottom:2px solid #1f5fa8;break-after:avoid}h3{font-size:11.5pt;margin:5mm 0 1mm;break-after:avoid}
section{break-before:page}section.door{break-before:auto;margin-top:10mm}p{margin:0 0 2.5mm}ul{margin:0 0 3mm;padding-left:5mm}li{margin-bottom:.8mm}table{width:100%;border-collapse:collapse;margin:0 0 4mm;font-size:9.3pt}th{text-align:left;background:#e9f0f8;font-weight:700}
th,td{padding:1.6mm 2mm;border-bottom:1px solid #ccd6e2;vertical-align:top}tr{break-inside:avoid}thead{display:table-header-group}code{font:8.3pt "Liberation Mono",monospace;overflow-wrap:anywhere;color:#34506f}.bewijs{font-size:8.6pt;color:#4d5b6b}
mark{background:#ffe9a8;padding:0 1mm}.let{border:1px solid #d9a400;background:#fff8e2;padding:3mm 4mm;margin:0 0 4mm;break-inside:avoid}.goed{border:1px solid #9dbfa6;background:#eef7f0;padding:3mm 4mm;margin:0 0 4mm;break-inside:avoid}
.n{display:inline-block;padding:0 1.5mm;border-radius:1mm;font-weight:700;font-size:8.8pt;white-space:nowrap}.laag{background:#dcefe0;color:#1d5a2c}.gemiddeld{background:#fdeec2;color:#6b4c00}.hoog{background:#f9d9d5;color:#8c1d12}
.voor{padding-top:28mm}.klein{font-size:9pt;color:#4d5b6b}.risico{break-inside:avoid;margin-bottom:5mm}.risico h3{margin-top:0}.eis{white-space:nowrap;font-weight:700}.verklaring{border:1.5px solid #1c2430;padding:8mm 9mm}.streep{border-bottom:1px solid #1c2430;height:12mm;width:70mm}`;

/** Wat er nog open staat voordat iemand kan tekenen: voor de voorkant van het dossier. */
export function mist(st, verschil) {
  const uit = INVULLEN.filter((i) => (i.waar.endsWith("tekent") ? !MAKER.tekent.naam : !MAKER.adres)).map((i) => i.wat);
  if (!GEKOZEN) uit.push(`Vaststellen tot wanneer er updates komen (het voorstel is ${dag(st.updatesTot)})`);
  if (verschil.open.length) uit.push(`Beoordelen of ${verschil.open.length === 1 ? "één wijziging" : `${verschil.open.length} wijzigingen`} ingrijpend ${verschil.open.length === 1 ? "is" : "zijn"} (deel 8)`);
  const v = VRAGEN.filter((x) => !x.antwoord).length;
  if (v) uit.push(`${v} vragen aan de jurist beantwoorden (deel 12)`);
  if (!VERKLARING) uit.push("De verklaring tekenen (deel 9). Pas daarna mag er een CE-markering bij");
  return uit;
}

export function dossier(st, { verschil, onderdelen, proeven = null, aantal = null, lekken = [] }) {
  const term = st.updatesTot, open = mist(st, verschil);
  const delen = [
    ["Beschrijving van het product", "VII 1", "1 en 10"], ["Ontwerp, maken en omgaan met lekken", "VII 2", "2"], ["Risicoanalyse, en hoe de eisen zijn ingevuld", "VII 3", "3 en 4"], ["Hoe lang er updates komen, en waarom", "VII 4", "5"],
    ["Normen", "VII 5", "6"], ["Uitslagen van de proeven", "VII 6", "7"], ["De verklaring", "VII 7", "9"], ["De lijst van onderdelen", "VII 8", "11"],
  ];
  const perDeel = new Map();
  for (const o of onderdelen) for (const d of o.properties[0].value.split(", ")) perDeel.set(d, (perDeel.get(d) ?? 0) + 1);
  const web = (deel) => WEB.filter((i) => i.deel === deel).map((i) => [`<b>${h(i.naam)}</b><br>${i.adressen.map((a) => pad(a === "*" ? "/ en alle vaste bestanden" : a)).join(" ")}`, h(i.slot), i.risicos.map(risicoNaam).join("; ")]);
  const vast = STOPT ? `Eigen Cloud stopt. De laatste updates komen op ${dag(term)}.` : `Voor deze versie komen er veiligheidsupdates tot en met <b>${dag(term)}</b>.`;
  return `<!doctype html><html lang="nl"><head><meta charset="utf-8"><title>Technisch dossier Eigen Cloud ${h(st.versie)}</title><style>${CSS}</style></head><body>
<div class="voor"><p class="klein">Cyber Resilience Act, verordening (EU) 2024/2847</p><h1>Technisch dossier<br>${h(PRODUCT.naam)} ${h(st.versie)}</h1>
<p>Uitgegeven op ${dag(st.datum)}${st.commit ? `, gemaakt van ${pad(st.commit.slice(0, 12))}` : ""}. Dit document wordt bij elke versie opnieuw gemaakt uit de code en de beschrijvingen die daarbij horen.</p>
<div class="let"><p><b>${VERKLARING ? "De verklaring is getekend" : "Concept, klaar om door een jurist na te kijken"}</b></p>${open.length ? `<p>Dit moet nog gebeuren voordat iemand kan tekenen:</p>${lijst(open.map(h))}` : "<p>Er staat niets meer open.</p>"}</div>
<h3>Wat de wet in het dossier vraagt, en waar het staat</h3>${tabel(["Onderdeel", "Bijlage", "Hier in deel"], delen.map((d) => d.map(h)))}
<p class="klein">De plichten van de wet gelden vanaf 11 december 2027. Het melden van een misbruikt lek of een ernstig voorval geldt al sinds 11 september 2026. Dit dossier is geen juridisch advies en geen keurmerk. Het is openbaar; een zwakke plek die nog niet is opgelost staat er daarom nooit in.</p></div>

<section><h2>1. Wat het product is</h2>
${tabel(null, [["Naam", h(PRODUCT.naam)], ["Versie", h(st.versie)], ["Soort", h(PRODUCT.soort)], ["Maker", `${h(MAKER.naam)}, ${vul(MAKER.adres)}, KvK ${vul(MAKER.kvk)}`], ["Contact, ook voor lekken", h(MAKER.contact)], ["Broncode", `${h(PRODUCT.bron)}, licentie ${h(PRODUCT.licentie)}`]])}
<h3>Waar het voor bedoeld is</h3><p>${h(PRODUCT.doel)}</p><p>${h(PRODUCT.voor)}</p><h3>Waar het niet voor bedoeld is</h3>${lijst(PRODUCT.nietVoor.map(h))}
<h3>Uit welke delen het bestaat</h3>${tabel(["Deel", "Waar het draait", "Wat het doet"], DELEN.map((d) => [`<b>${h(d.naam)}</b>`, h(d.plek), `${h(d.wat)}<br>${d.code.map(pad).join(" ")}`]))}
<h3>Indeling</h3><p><b>${h(INDELING.groep)}.</b> ${h(INDELING.route)}.</p>${INDELING.waarom.map((w) => `<p>${h(w)}</p>`).join("")}</section>

<section class="door"><h2>2. Ontwerp, maken en omgaan met lekken</h2>
<h3>Hoe het in elkaar zit</h3><p>De telefoon, de browser, het computerprogramma en mailprogramma's praten versleuteld met één cloud. Die draait op één of meer servers. Zijn het er meer, dan leidt er één en houden de andere alles gelijk; valt de leider weg, dan neemt een ander het over. Elke wijziging gaat ook versleuteld naar opslag bij een of meer aanbieders. Beheer maakt servers en opslag aan en staat daar los van. Uitgebreid: ${pad("CLUSTER.md")}, ${pad("TRUST.md")} en ${pad("BROKER.md")}.</p>
<h3>Hoe een versie wordt gemaakt</h3><p>Een wijziging komt binnen als voorstel. Daarbij draaien de proeven, CodeQL en de controle op bekende lekken in onderdelen. Na het samenvoegen maakt GitHub Actions de app en de servers, draait wat nog niet precies zo getest was, ondertekent alles, laat de vorige versie nakijken of hij deze zou installeren, en geeft hem dan pas uit. Er komt geen computer van een ontwikkelaar aan te pas: ${pad(".github/workflows/ci.yml")}.</p>
<h3>Hoe we met een lek omgaan</h3>${lijst([`Melden kan bij ${h(MAKER.contact)}. De afspraken staan in ${pad("SECURITY.md")}: binnen twee werkdagen antwoord, tijd om het op te lossen, en de melder blijft op de hoogte.`, `Een herstel is een nieuwe versie, gratis. Is het ernstig, dan werkt elke cloud meteen bij (${pad("rustig.json")}).`, `Is het herstel uit, dan staat op de openbare pagina Veiligheid wat het was (${pad("cra/lekken.json")}).`, "Wordt een lek misbruikt, of is er een ernstig voorval bij het maken of uitgeven, dan meldt de maker dat binnen 24 uur, met een aanvulling binnen 72 uur en een eindverslag. In Nederland gaat dat via het NCSC. De Dienst houdt de termijnen bij, bij Datalekken."])}
<h3>Opgeloste lekken</h3>${lekken.length ? tabel(["Lek", "Hoe ernstig", "In welke versies", "Opgelost in"], lekken.map((l) => [h(l.wat), h(l.ernst), h(l.versies), h(l.opgelost)])) : "<p>Er is nog geen lek openbaar gemaakt.</p>"}</section>

<section class="door"><h2>3. Risicoanalyse</h2><p>Kans en gevolg krijgen elk 1, 2 of 3. Samen vermenigvuldigd is 1 of 2 laag, 3 of 4 gemiddeld en 6 of 9 hoog. "Zonder" is wat er zou zijn als er niets aan gedaan was. "Met" is wat er overblijft. De eisen zijn die van bijlage I.</p>
${tabel(["Risico", "Zonder", "Met", "Eisen"], RISICOS.map((r) => [h(r.naam), merk(niveau(r.voor)), merk(niveau(r.na)), h(r.eisen.join(", "))]))}
<h3>Per risico</h3>${RISICOS.map((r) => `<div class="risico"><h3>${h(r.naam)} ${merk(niveau(r.na))}</h3><p>${h(r.wat)}</p>${lijst(r.maatregelen.map((m) => `${h(m.wat)}${bewijs(m.bewijs)}`))}<p><b>Wat overblijft:</b> ${h(r.rest)}</p></div>`).join("")}
<h3>Alle ingangen</h3><p>Waar iemand bij kan zonder in te loggen, en wat de app van een telefoon mag. Bij elke versie vergelijkt een proef deze lijst met wat er echt open staat.</p>
<h3>Webadressen van een cloud</h3>${tabel(["Ingang", "Wat het tegenhoudt", "Risico's"], [...web("server"), ...web("kastje")])}
<h3>Webadressen van de Dienst en de adressendienst</h3>${tabel(["Ingang", "Wat het tegenhoudt", "Risico's"], [...web("dienst"), ...web("adressen")])}
<h3>Poorten van een server</h3>${tabel(["Poort", "Waarvoor", "Wat het tegenhoudt"], POORTEN.map((p) => [`<b>${p.poort}</b>`, h(p.naam), h(p.slot)]))}
<h3>De Android-app</h3>${tabel(["Wat de app mag vragen", "Waarvoor"], TOESTEMMINGEN.map((t) => [`<b>${h(t.naam)}</b>`, h(t.waarvoor)]))}
${tabel(["Wat een andere app kan aanroepen", "Wat het tegenhoudt"], APPDELEN.map((a) => [`<b>${h(a.naam)}</b>`, h(a.slot)]))}</section>

<section><h2>4. Hoe elke eis is ingevuld</h2><p>De eisen uit bijlage I, kort in onze woorden. De wettekst geldt.</p>
${tabel(["Eis", "Wat de wet vraagt", "Hoe Eigen Cloud dat doet"], EISEN.map((e) => [`<span class="eis">${h(e.id)}</span>`, h(e.vraagt), `${h(e.hoe)}${bewijs(e.bewijs)}`]))}</section>

<section><h2>5. Hoe lang er updates komen</h2><div class="${GEKOZEN ? "goed" : "let"}"><p>${vast}</p>${GEKOZEN ? "" : "<p>Dit is een voorstel. De maker heeft de termijn nog niet vastgesteld, dus deze datum staat nog nergens voor gebruikers.</p>"}</div>
<p>De regel is: tot het eind van het jaar, ${JAREN} jaar na de uitgave. Elke nieuwe versie schuift de datum dus op. Besluit de maker te stoppen, dan blijft de laatste datum staan en loopt hij af.</p>
<h3>Waarom deze termijn</h3>${lijst(["De wet vraagt minstens vijf jaar, tenzij mensen het product korter gebruiken (artikel 13, lid 8). Mail en foto's bewaar je juist langer.", "Bijwerken is gratis en gaat vanzelf. Daarom krijgt alleen de nieuwste versie een herstel (artikel 13, lid 10).", "De onderdelen van anderen waar het op steunt, zoals Node, SQLite en Debian, brengen zelf ook langer dan vijf jaar nieuwe versies uit of zijn te vervangen.", "Elke uitgave blijft daarna op GitHub staan, zodat een herstel minstens tien jaar te krijgen is (artikel 13, lid 9)."])}</section>

<section class="door"><h2>6. Normen</h2><p>${h(NORMEN.uitleg)}</p>${tabel(["Norm", `Stand op ${dag(NORMEN.peildatum)}`], NORMEN.stand.map((n) => [h(n.norm), h(n.stand)]))}</section>

<section class="door"><h2>7. Uitslagen van de proeven</h2>${aantal ? `<p>Er zijn ongeveer ${aantal.proeven.toLocaleString("nl-NL")} proeven in ${aantal.bestanden} bestanden. Ze spelen de cloud, de app, storingen en aanvallen na, zonder echte accounts.</p>` : ""}
${proeven?.uitgave?.length ? `<h3>Bij het maken van deze versie</h3>${tabel(["Proef", "Uitslag"], proeven.uitgave.map((p) => [h(p.naam), h(p.uitslag)]))}` : "<p>De uitslagen van deze uitgave zijn hier niet bijgevoegd. Ze staan bij de uitgave op GitHub Actions.</p>"}
${proeven?.voorstellen?.length ? `<h3>Bij de voorstellen die in deze versie zitten</h3>${tabel(["Voorstel", "Geslaagd", "Niet geslaagd"], proeven.voorstellen.map((p) => [`#${h(p.nummer)} ${h(p.titel)}`, h(p.goed), h(p.fout.length ? p.fout.join(", ") : "geen")]))}${proeven.meer ? `<p>Er waren nog ${proeven.meer} oudere voorstellen. Die staan op GitHub.</p>` : ""}` : ""}
<p class="klein">Een proef die bij het voorstel slaagde met precies dezelfde code, wordt bij de uitgave niet nog eens gedaan (${pad("scripts/getest.sh")}).</p></section>

<section class="door"><h2>8. Verschil met de vorige versie</h2>${verschil.eerste ? "<p>Dit is het eerste dossier. De volgende versie wordt hiermee vergeleken.</p>" : `
<div class="${verschil.open.length || verschil.ingrijpend ? "let" : "goed"}"><p><b>${verschil.ingrijpend ? "Dit is een ingrijpende wijziging. Het hele dossier en de verklaring moeten opnieuw worden nagekeken." : verschil.open.length ? "De maker moet nog beoordelen of dit een ingrijpende wijziging is." : "Geen aanwijzing voor een ingrijpende wijziging: het doel is hetzelfde, er is geen nieuw soort gevaar bij gekomen en geen risico is groter geworden."}</b></p></div>
${verschil.open.length ? `<h3>Nog te beoordelen</h3>${lijst(verschil.open.map((o) => `${h(o.wat)} Sinds ${h(o.sinds)}. ${pad(o.id)}`))}` : ""}
${verschil.beoordeeld.length ? `<h3>Beoordeeld door de maker</h3>${lijst(verschil.beoordeeld.map((o) => `${h(o.wat)} <b>${h(o.oordeel === "ingrijpend" ? "Ingrijpend" : "Niet ingrijpend")}</b>: ${h(o.waarom)} (${dag(o.datum)}, ${h(o.door)})`))}` : ""}
<h3>Wat er verder veranderde</h3>${verschil.gewoon.length ? lijst(verschil.gewoon.map(h)) : "<p>Aan de ingangen en de onderdelen veranderde niets.</p>"}`}
<p class="klein">Een ingrijpende wijziging is een ander doel, een nieuw soort gevaar of een gevaar dat groter wordt (artikel 3, punt 30, en de uitleg van de Europese Commissie van 27 juli 2026). Alleen dan telt een nieuwe versie als een nieuw product.</p></section>

<section><h2>9. EU-conformiteitsverklaring</h2>${VERKLARING ? "" : `<div class="let"><p><b>Concept.</b> Niet getekend, dus nog niet geldig. Zolang dat zo is staat er nergens een CE-markering.</p></div>`}<div class="verklaring">
<p>1. Product: ${h(PRODUCT.naam)}, versie ${h(VERKLARING?.versie ?? st.versie)}, en latere versies zonder ingrijpende wijziging.</p><p>2. Maker: ${h(MAKER.naam)}, ${vul(MAKER.adres)}.</p><p>3. Deze verklaring wordt verstrekt onder de volledige verantwoordelijkheid van de maker.</p>
<p>4. Voorwerp van de verklaring: de software ${h(PRODUCT.naam)}, te herkennen aan het versienummer en aan de vingerafdruk in het echtheidskenmerk van elke uitgave (${h(PRODUCT.bron)}/releases).</p><p>5. Het hierboven beschreven voorwerp is in overeenstemming met verordening (EU) 2024/2847 (Cyber Resilience Act).</p>
<p>6. Toegepaste normen: geen norm volledig. Hoe elke eis is ingevuld staat in deel 4 van dit dossier.</p><p>7. Aangemelde instantie: niet van toepassing. De maker heeft het product zelf beoordeeld (module A).</p><p>8. Aanvullend: veiligheidsupdates tot en met ${GEKOZEN ? dag(term) : `<mark>[vast te stellen, voorstel ${dag(term)}]</mark>`}.</p>
<p>Plaats en datum: ${vul(VERKLARING && `${VERKLARING.plaats}, ${dag(VERKLARING.datum)}`)}</p><p>Naam en functie: ${vul(VERKLARING && `${VERKLARING.naam}, ${VERKLARING.functie}`)}</p>${VERKLARING ? "" : `<p>Handtekening:</p><div class="streep"></div>`}</div></section>

<section><h2>10. Informatie voor gebruikers</h2><p>Wat bijlage II vraagt, en waar een gebruiker het vindt.</p>${tabel(["Punt", "Wat", "Waar de gebruiker het vindt"], GEBRUIKERS.map((g) => [`<span class="eis">${h(g.nr)}</span>`, h(g.wat), h(g.tekst)]))}</section>

<section class="door"><h2>11. Onderdelen van anderen</h2><p>De hele lijst staat bij de uitgave als ${pad("softwarelijst.cdx.json")} (CycloneDX 1.6), met versie en licentie: ${onderdelen.length} onderdelen.</p>${tabel(["In welk deel", "Onderdelen"], [...perDeel].sort((a, b) => b[1] - a[1]).map(([d, n]) => [h(d), String(n)]))}
<p class="klein">Een onderdeel kan in meer delen zitten.</p></section>

<section><h2>12. Vragen voor de jurist</h2>${VRAGEN.map((v, i) => `<div class="risico"><h3>${i + 1}. ${h(v.vraag)}</h3><p>${h(v.nu)}</p>${v.antwoord ? `<p><b>Antwoord:</b> ${h(v.antwoord)}</p>` : ""}</div>`).join("")}</section></body></html>\n`;
}

/** Hoeveel proeven er zijn, geteld in de bestanden zelf. */
export function telProeven() {
  const doe = (m) => fs.readdirSync(path.join(ROOT, m)).filter((f) => /\.(test|spec)\.ts$/.test(f)).map((f) => fs.readFileSync(path.join(ROOT, m, f), "utf8"));
  const alle = [...doe("test"), ...doe("test/browser")];
  return { bestanden: alle.length, proeven: alle.reduce((n, t) => n + (t.match(/^\s*(?:await )?(?:\w+\.)?test\(/gm)?.length ?? 0), 0) };
}

export function dezeVersie() {
  const [laatste] = json("changelog.json"), git = () => { try { return execFileSync("git", ["rev-parse", "HEAD"], { cwd: ROOT, stdio: ["ignore", "pipe", "ignore"] }).toString().trim(); } catch { return null; } };
  const versie = process.env.CRA_VERSIE || laatste.version, onderdelen = softwarelijst(versie).components;
  return { st: stand({ versie, datum: process.env.CRA_DATUM || laatste.date, commit: process.env.CRA_COMMIT || git(), onderdelen }), onderdelen };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [wat, eerste, tweede, derde] = process.argv.slice(2), lees = (p) => (p && fs.existsSync(p) ? JSON.parse(fs.readFileSync(p, "utf8")) : null);
  if (!["maak", "verschil"].includes(wat) || !eerste) { console.error("Gebruik: node scripts/cra.mjs maak <map> [vorige dossier.json] [proeven.json], of: verschil <vorige dossier.json>"); process.exit(1); }
  const { st, onderdelen } = dezeVersie(), verschil = vergelijk(lees(wat === "maak" ? tweede : eerste), st, json("cra/oordelen.json"));
  if (wat === "verschil") {
    for (const g of verschil.gewoon) console.log(`- ${g}`);
    for (const o of verschil.open) console.log(`- BEOORDELEN ${o.id}: ${o.wat}`);
    if (!verschil.gewoon.length && !verschil.open.length) console.log("Geen verschil.");
  } else {
    fs.mkdirSync(eerste, { recursive: true });
    fs.writeFileSync(path.join(eerste, "dossier.json"), `${JSON.stringify({ ...st, open: verschil.open }, null, 1)}\n`);
    fs.writeFileSync(path.join(eerste, "technisch-dossier.html"), dossier(st, { verschil, onderdelen, proeven: lees(derde), aantal: telProeven(), lekken: json("cra/lekken.json") }));
    console.log(`Technisch dossier van versie ${st.versie} in ${eerste}${verschil.open.length ? `; ${verschil.open.length} wijziging(en) nog te beoordelen` : ""}`);
  }
}
