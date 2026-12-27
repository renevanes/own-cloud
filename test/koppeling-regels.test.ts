/** Elke koppeling in de cloud houdt zich aan de afspraken uit BOUWEN.md. Een nieuwe koppeling hoeft hier niets te wijzigen. */
import { test, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "koppelregels-")); process.env.DATA_DIR = tmp;
await import("../src/koppelingen/diensten.js");
const { alleDiensten, SOORTEN } = await import("../src/koppelingen/basis.js");
const { db } = await import("../src/db.js");
after(() => { db.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

for (const d of alleDiensten()) test(`koppeling ${d.id}`, () => {
  assert.ok(SOORTEN.includes(d.soort)); assert.ok(d.naam && d.uitleg.endsWith("."), "naam, en uitleg in hele zinnen");
  // Brengt de dienst de toegang zelf, dan valt er niets in te vullen en maakt iemand hem op een eigen scherm.
  assert.equal(!!d.velden.length, !d.gebracht, "er is iets om in te vullen, of de dienst brengt de toegang zelf"); assert.equal(new Set(d.velden.map((v) => v.id)).size, d.velden.length);
  if (d.site) assert.match(d.site, /^https:\/\//);
  for (const v of d.velden) if (/sleutel|geheim|wachtwoord|token|secret|key/i.test(v.id)) assert.equal(v.geheim, true, `${v.id} hoort geheim te zijn`);
  if (d.gebracht || d.velden.some((v) => v.geheim)) {
    assert.ok(d.gebracht || d.test, "een sleutel wordt eerst getest"); assert.ok(d.kop, "de sleutel gaat in de kop, niet in het adres");
    const hosts = typeof d.hosts === "function" ? d.hosts(Object.fromEntries(d.velden.map((v) => [v.id, "x"]))) : d.hosts ?? [];
    assert.ok(hosts.length && hosts.every((h) => /^(\*\.)?[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(h)), "zegt waar de sleutel heen mag");
  }
  if (d.soort === "betalen") { assert.ok(d.betalen); assert.ok(!d.betalen.stop || d.betalen.stand, "wie een link kan sluiten, kan ook zeggen of er betaald is"); }
  if (d.soort === "videobellen") assert.ok(d.vergaderlink);
});
