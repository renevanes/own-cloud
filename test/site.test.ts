// De openbare site (scripts/site.ts): elke link klopt, er komt niets van buiten, en er staat niets op wat er niet hoort.
import test, { after, before } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { bouw, REPO, verdeling } from "../scripts/site.js";
import { HETZNER_BUNDLES } from "../src/broker/config.js";
import { BASIS, TALEN } from "../src/taal/index.js";

const doel = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "site-")), "uit");
/** Alleen de knop naar de wachtlijst van de standaardaanbieder mag naar buiten; die is hier al nagekeken en telt verder niet mee. */
const LIJST = /<a class="knop" href="https:\/\/[a-z0-9.-]+\/wachtlijst(?:\?taal=[a-z]+)?">/g;
const lees = (f: string) => fs.readFileSync(path.join(doel, f), "utf8").replace(LIJST, '<a class="knop">');
/** Het programma waarmee je het bestand voor een kastje op een kaartje zet. Alleen een link: er wordt niets van geladen. */
const NAAR_BUITEN = new Set(["https://www.raspberrypi.com/software/"]);
let alle: string[] = [];
before(async () => { const paginas = await bouw(doel); alle = TALEN.flatMap((t) => paginas.map((p) => (t === BASIS ? p : `${t}/${p}`))); });
after(() => fs.rmSync(path.dirname(doel), { recursive: true, force: true }));

test("elke pagina is er in elke taal, zonder lege plekken", () => {
  for (const f of alle) {
    const html = lees(f), taal = f.includes("/") ? f.split("/")[0] : BASIS;
    assert.match(html, new RegExp(`<html lang="${taal}"`), f);
    assert.doesNotMatch(html, /%%|undefined|NaN/, f);
    assert.equal(html.match(/<h1>/g)?.length, 1, f);
  }
});

test("elke link naar de site zelf en naar de broncode bestaat", () => {
  for (const f of alle) for (const [, soort, doelwit] of lees(f).matchAll(/ (href|src|poster)="([^"]+)"/g)) {
    if (doelwit.startsWith(`${REPO}/blob/main/`)) { assert.ok(fs.existsSync(doelwit.slice(`${REPO}/blob/main/`.length)), `${f}: ${doelwit}`); continue; }
    if (/^https:/.test(doelwit)) { assert.equal(soort, "href", `${f} laadt iets van buiten: ${doelwit}`); if (!NAAR_BUITEN.has(doelwit)) assert.match(doelwit, /^https:\/\/(renevanes\.github\.io|github\.com\/renevanes)\/own-cloud/, f); continue; }
    const [pad, anker] = doelwit.split("#"), bestand = pad ? path.join(path.dirname(f), pad) : f;
    assert.ok(fs.existsSync(path.join(doel, bestand)), `${f}: ${doelwit}`);
    if (anker) assert.ok(lees(bestand).includes(`id="${anker}"`), `${f}: ${doelwit}`);
  }
  assert.doesNotMatch(lees("stijl.css"), /url\("?(?:https?:|\/)/);
});

test("een opgelost lek staat op de pagina Veiligheid, in elke taal, het nieuwste bovenaan", async () => {
  const uit = path.join(path.dirname(doel), "lek"), lek = { ernst: "hoog", versies: "1.10 tot en met 1.12", opgelost: "1.13", gevolg: "Iemand kon meekijken.", doen: "Werk bij.", en: { wat: "A leak", gevolg: "Someone could look along.", doen: "Update." } };
  await bouw(uit, undefined, [{ ...lek, datum: "2027-01-05", wat: "Een oud lek" }, { ...lek, datum: "2027-02-05", wat: "Een nieuw lek" }]);
  const nl = fs.readFileSync(path.join(uit, "veiligheid.html"), "utf8"), en = fs.readFileSync(path.join(uit, "en/veiligheid.html"), "utf8");
  assert.ok(nl.indexOf("Een nieuw lek") > 0 && nl.indexOf("Een nieuw lek") < nl.indexOf("Een oud lek"));
  assert.match(nl, /opgelost in versie 1\.13 op 5 februari 2027/); assert.match(en, /A leak/); assert.doesNotMatch(en, /Een nieuw lek|Werk bij/);
  assert.match(lees("veiligheid.html"), /Er is nog geen lek dat hier hoort te staan|opgelost in versie/);
});

test("de prijzen zijn die uit de code, en niemand denkt dat hij al kan bestellen", () => {
  for (const b of HETZNER_BUNDLES) { assert.ok(lees("prijzen.html").includes(`€&nbsp;${b.monthly.value.replace(".", ",")}`)); assert.ok(lees("en/prijzen.html").includes(`€&nbsp;${b.monthly.value}`)); }
  assert.match(lees("prijzen.html"), /Laat weten dat je interesse hebt[^]*Bestellen is nog niet open|Zet me op de wachtlijst[^]*als je aan de beurt bent/);
  assert.match(lees("en/prijzen.html"), /Ordering is not open yet|order when it is your turn/);
  for (const f of alle) assert.doesNotMatch(lees(f), /\bstraks\b|binnenkort|zo moet het worden|coming soon/i, f);
});

test("staat de wachtlijst van de aanbieder open, dan wijst de knop daarheen", async () => {
  const uit = path.join(path.dirname(doel), "wachtlijst"), kijk = (f: string) => fs.readFileSync(path.join(uit, f), "utf8");
  await bouw(uit, [{ url: "https://dienst.test/", standaard: true, wachtlijst: true }]);
  assert.match(kijk("prijzen.html"), /href="https:\/\/dienst\.test\/wachtlijst">Zet me op de wachtlijst</); assert.doesNotMatch(kijk("prijzen.html"), /issues\/new|nog niet open/);
  assert.match(kijk("en/prijzen.html"), /href="https:\/\/dienst\.test\/wachtlijst\?taal=en">Put me on the waiting list</);
  await bouw(uit, [{ url: "https://dienst.test", standaard: true }, { url: "https://ander.test", wachtlijst: true }]);
  assert.match(kijk("prijzen.html"), /issues\/new/, "alleen de standaardaanbieder telt");
});

test("de licentie van de stem vraagt om deze vermelding; hij staat in de voet van elke pagina", () => {
  for (const f of alle) assert.match(lees(f), f.startsWith("en/") ? /voice in the films is computer-generated/ : /stem in de films is een computerstem/, f);
});

test("de verdeling van de prijs telt op tot de prijs, en er blijft iets over", () => {
  for (const b of HETZNER_BUNDLES) {
    const v = verdeling(b);
    assert.equal(v.servers + v.opslag + v.betaling + v.service + v.btw, v.totaal);
    assert.ok(v.service > 0, `${b.id} levert verlies op`);
  }
  assert.deepEqual(verdeling(HETZNER_BUNDLES[1]), { servers: 1797, opslag: 336, betaling: 135, service: 620, btw: 607, totaal: 3495 });
  assert.ok(lees("prijzen.html").includes("€&nbsp;42,45") && lees("prijzen.html").includes("€&nbsp;8,49"));
});

test("geen adressen van iemands eigen cloud of mail", () => {
  for (const f of alle) assert.doesNotMatch(lees(f), /esape|mijndomein|@[\w-]+\.\w|\b\d{1,3}(?:\.\d{1,3}){3}\b/i, f);
});

test("onderaan elke pagina staan de versie van de site en de dag van de laatste wijziging", () => {
  for (const f of alle) assert.match(lees(f), f.startsWith("en/") ? /Version \d+ of this site, updated on \d+ \w+ \d{4}/ : /Versie \d+ van deze site, bijgewerkt op \d+ \w+ \d{4}/, f);
});
