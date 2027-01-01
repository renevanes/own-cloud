/** De bouwstraat maakt en ondertekent wat op je telefoon en server komt; deze regels houden hem dicht. */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

const MAP = ".github/workflows";
const bestanden = fs.readdirSync(MAP).filter((f) => f.endsWith(".yml")).map((f) => [f, fs.readFileSync(`${MAP}/${f}`, "utf8")] as const);

test("elke actie van een ander staat vast op een commit, niet op een naam die later iets anders kan zijn", () => {
  for (const [f, tekst] of bestanden) for (const m of tekst.matchAll(/^\s*-?\s*uses:\s*(\S+)/gm)) {
    if (!m[1].startsWith("./")) assert.match(m[1], /@[0-9a-f]{40}$/, `${f}: ${m[1]}`);
  }
});

test("rechten staan standaard op alleen lezen, en code uit een voorstel krijgt nooit geheimen", () => {
  for (const [f, tekst] of bestanden) {
    assert.match(tekst, /^permissions:\n {2}contents: read$/m, f);
    assert.doesNotMatch(tekst, /pull_request_target|workflow_run:/, f);
    // Een onderdeel met geheimen in een workflow die ook bij voorstellen draait, mag alleen met de hand starten.
    if (/^ {2}pull_request:/m.test(tekst)) for (const deel of tekst.slice(tekst.indexOf("\njobs:")).split(/^ {2}(?=[\w-]+:$)/m)) {
      if (/secrets\./.test(deel)) assert.match(deel, /^ {4}if: .*workflow_dispatch/m, f);
    }
  }
});

test("tekst van buiten komt nooit rechtstreeks in een opdracht", () => {
  for (const [f, tekst] of bestanden) assert.doesNotMatch(tekst, /\$\{\{[^}]*(?:head_ref|\.title|\.body|\.message|head\.ref)[^}]*\}\}/, f);
});

test("een lek van niveau hoog of kritiek in een bouwsteen houdt een voorstel tegen", () => {
  const tekst = fs.readFileSync(`${MAP}/beveiliging.yml`, "utf8");
  assert.match(tekst, /npm audit --omit=dev --audit-level=high/);
  assert.doesNotMatch(tekst, /--audit-level=critical/);
});

test("staat het ophalen van de code bij GitHub stil, dan begint het opnieuw; een push van een versie wordt nooit afgebroken", () => {
  for (const f of ["ci", "checks", "webapp", "toestel", "android", "beveiliging"]) {
    assert.match(fs.readFileSync(`${MAP}/${f}.yml`, "utf8"), /^env: \{ GIT_HTTP_LOW_SPEED_LIMIT: 250000, GIT_HTTP_LOW_SPEED_TIME: 20 \}/m, f);
  }
  for (const [f, tekst] of bestanden) for (const stap of tekst.split(/^ {6}- /m)) {
    if (/git push/.test(stap) && /^env: .*GIT_HTTP_LOW_SPEED_TIME/m.test(tekst)) assert.match(stap, /^ {8}env: .*GIT_HTTP_LOW_SPEED_TIME: 0\b/m, f);
  }
});
