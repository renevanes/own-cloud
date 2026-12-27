/** Lijsten waar iedereen iets aan toevoegt mogen twee voorstellen niet laten botsen: het tweede moet dan opnieuw door alle controles (AGENTS.md, "Zo botsen wijzigingen niet"). */
import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { erbij } from "../src/taal/nakijken.js";

const MENU = "taal/en/web/shared/menu.js.json";

test("twee voorstellen met nieuwe teksten in hetzelfde vertaalbestand botsen bijna nooit", (t) => {
  const map = fs.mkdtempSync(path.join(os.tmpdir(), "geenbotsing-"));
  t.after(() => fs.rmSync(map, { recursive: true, force: true }));
  const nu = JSON.parse(fs.readFileSync(MENU, "utf8")) as Record<string, string>;
  const schrijf = (naam: string, m: Record<string, string>) => { const f = path.join(map, naam); fs.writeFileSync(f, JSON.stringify(m, null, 1) + "\n"); return f; };
  const met = (wie: string) => [1, 2].reduce((m, n) => erbij(m, `Tekst ${n} van ${wie}`, "x"), nu);
  const basis = schrijf("basis", nu);
  let botst = 0;
  for (let i = 0; i < 40; i++) {
    const r = spawnSync("git", ["merge-file", "-p", schrijf("een", met(`een ${i}`)), basis, schrijf("twee", met(`twee ${i}`))], { encoding: "utf8" });
    if (r.status) { botst++; continue; }
    assert.deepEqual(Object.keys(JSON.parse(r.stdout)).sort(), [...new Set([...Object.keys(met(`een ${i}`)), ...Object.keys(met(`twee ${i}`))])].sort(), "alles van allebei staat erin");
  }
  assert.ok(botst <= 6, `${botst} van de 40 keer een botsing`);
});

test("een nieuwe tekst komt niet onderaan, en de rest blijft staan waar hij stond", () => {
  assert.deepEqual(erbij({}, "a", "b"), { a: "b" });
  const m = { een: "one", twee: "two", drie: "three" };
  for (const k of ["vier", "vijf", "zes", "zeven"]) {
    const uit = Object.keys(erbij(m, k, ""));
    assert.notEqual(uit.at(-1), k);
    assert.deepEqual(uit.filter((x) => x !== k), Object.keys(m));
  }
});

test("de lijst met mogelijkheden in updates.ts groeit niet meer", () => {
  const regel = /^export const FEATURES = \[(.*)\];$/m.exec(fs.readFileSync("src/cluster/updates.ts", "utf8"));
  assert.ok(regel, "de lijst staat op één regel in src/cluster/updates.ts");
  // 87 op 27-12-2026, en twee van voorstellen die toen al open stonden (toestellen-v1 en bedrijf-over-v1).
  assert.ok(regel[1].split(",").length <= 89, "Zet FEATURES.push(\"onderdeel-v1\") in het bestand van je eigen onderdeel, zoals in src/appbackups/routes.ts.");
});
