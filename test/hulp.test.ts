// De hulp op de openbare site (scripts/hulp.ts) en de weg ernaartoe vanuit de app (web/shared/hulpadres.js): elk scherm heeft uitleg, en een nieuwe app ook.
import test, { after, before } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { anker } from "../scripts/hulp.js";
import { bouw } from "../scripts/site.js";
import { BASIS, TALEN } from "../src/taal/index.js";
import { HULP } from "../src/wegwijzer/hulp.js";
import { hulpAdres, hulpPagina } from "../web/shared/hulpadres.js";
import { hulpBestand, SITE } from "../web/shared/hulplink.js";
import { MENU } from "../web/shared/menu.js";

const doel = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "hulpsite-")), "uit"), er = (f: string) => fs.existsSync(path.join(doel, f)), lees = (f: string) => fs.readFileSync(path.join(doel, f), "utf8");
before(() => bouw(doel));
after(() => fs.rmSync(path.dirname(doel), { recursive: true, force: true }));

test("bij elk scherm van de app hoort een pagina die bestaat, in elke taal", () => {
  const tabs = JSON.parse(/const TABS = (\[.*?\]);/.exec(fs.readFileSync("web/schermen/tabs.js", "utf8"))![1]).filter((t: string) => t !== "deel").map((t: string) => `#${t}`);
  const schermen = Object.entries(MENU as Record<string, { regels: { sec?: string }[] }>).flatMap(([id, m]) => [id, ...m.regels.flatMap((r) => r.sec ?? [])]).map((s) => `#instellingen/${s}`);
  const kluis = ["", "#bestanden", "#wachtwoorden", "#authenticator", "#stamgegevens", "#formulieren", "#id-kopie", "#reisverzoek", "#instellingen"].map((k) => `/kluis/${k}`);
  assert.ok(tabs.length > 8 && schermen.length > 80);
  for (const s of [...tabs, ...schermen, ...kluis, "#nodes", "#meer", "#meer/anderen", "#instellingen", "#inloggen"]) for (const taal of TALEN) assert.ok(er((taal === BASIS ? "" : `${taal}/`) + hulpBestand(hulpPagina(s))), `${s} wijst naar ${hulpBestand(hulpPagina(s))}`);
});

test("een app die zich op de server aanmeldt krijgt vanzelf een pagina", () => {
  const bronnen = (fs.readdirSync("src", { recursive: true }) as string[]).filter((f) => f.endsWith(".ts")).map((f) => ({ map: path.dirname(f), code: fs.readFileSync(path.join("src", f), "utf8") }));
  // Staat de naam in DEEL, dan staat die in hetzelfde bestand of in een bestand ernaast.
  const deel = (b: { map: string; code: string }) => [b, ...bronnen.filter((x) => x.map === b.map)].map((x) => /\bDEEL = "([\w-]+)"/.exec(x.code)?.[1]).find(Boolean)!;
  const ids = bronnen.flatMap((b) => [...b.code.matchAll(/registreerOnderdeel\(\{\s*id: (?:"([\w-]+)"|DEEL)/g)].map((m) => m[1] ?? deel(b)));
  assert.ok(ids.length > 20, `${ids.length} apps gevonden`);
  for (const id of ids) for (const adres of [`#deel/${id}`, `#meer/${id}`]) assert.ok(er(hulpBestand(hulpPagina(adres))), `${adres} heeft geen pagina`);
});

test("elk antwoord uit de app staat op de site, met een eigen adres", () => {
  let n = 0;
  for (const h of HULP) {
    if (/René Tools/.test(h.nl.join(" "))) continue;
    for (const taal of TALEN) { const html = lees((taal === BASIS ? "" : `${taal}/`) + hulpBestand(hulpPagina(h.naar))); assert.equal(html.split(`id="${anker(h)}"`).length, 2, `${h.nl[0]} (${taal})`); }
    n++;
  }
  assert.ok(n > 250);
  assert.match(lees("hulp-bestanden.html"), /<summary>Een bestand of map delen<\/summary><p>Open Bestanden en kies de drie puntjes\./);
  assert.match(lees("en/hulp-bestanden.html"), /id="een-bestand-of-map-delen"><summary>(?!Een )/);
});

test("de lijst om in te zoeken wijst alleen naar wat er is, en noemt geen andere app van de maker", () => {
  for (const taal of TALEN) {
    const map = taal === BASIS ? "" : `${taal}/`, { regels, zelfde } = JSON.parse(lees(`${map}zoek.json`)) as { regels: { p: string; t: string; u: string }[]; zelfde: string[][] };
    assert.ok(regels.length > 350 && zelfde.length > 10);
    for (const r of regels) { const [f, a] = r.p.split("#"); assert.ok(er(map + f) && (!a || lees(map + f).includes(`id="${a}"`)), r.p); assert.ok(r.t && r.u, JSON.stringify(r)); assert.doesNotMatch(`${r.t} ${r.u}`, /René|Claude/, r.p); }
  }
});

test("het adres van de uitleg volgt de taal en zegt niets over wie het vraagt", () => {
  assert.equal(hulpAdres("#mail", "nl"), `${SITE}hulp-mail.html`);
  assert.equal(hulpAdres("#instellingen/toestellen", "en"), `${SITE}en/hulp-beveiliging.html`);
  assert.equal(hulpAdres("#bestanden/12", "nl"), `${SITE}hulp-bestanden.html`, "geen nummer van een map");
  assert.equal(hulpAdres("#instellingen/onbekend"), `${SITE}hulp.html`);
});
