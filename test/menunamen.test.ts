/** Eén naam per scherm: wat in het menu staat, staat ook boven het scherm. En in een lijst heeft elke regel een eigen plaatje. */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

interface Regel { sec?: string; naam: string; icoon: string; ook?: boolean }
const { MENU } = await import(new URL("../web/shared/menu.js", import.meta.url).href) as { MENU: Record<string, { naam: string; regels: Regel[] }> };
const { icoon } = await import(new URL("../web/shared/iconen.js", import.meta.url).href) as { icoon: (naam: string) => string };

test("de naam in het menu is de titel van het scherm", () => {
  const titels = new Map<string, string>(), html = fs.readFileSync("web/index.html", "utf8");
  for (const m of html.matchAll(/data-sec="(\w+)"[^>]*>\s*<header class="sec-head"><h2>([^<]+)<\/h2>/g)) titels.set(m[1], m[2]);
  for (const map of ["web/features", "web/schermen"]) for (const f of fs.readdirSync(map)) for (const m of fs.readFileSync(`${map}/${f}`, "utf8").matchAll(/\bsection\("(\w+)", "([^"]+)"/g)) titels.set(m[1], m[2]);
  assert.ok(titels.size > 40, `${titels.size}`);
  // Voor een gezinslid heet zo'n regel soms anders; die heeft `ook`, net als elke andere tweede weg erheen.
  const anders = Object.values(MENU).flatMap((m) => m.regels).filter((r) => r.sec && !r.ook && !MENU[r.sec] && titels.has(r.sec) && titels.get(r.sec) !== r.naam).map((r) => `${r.naam} opent ${titels.get(r.sec!)}`);
  assert.deepEqual(anders, []);
});

test("elke regel in een lijst heeft een eigen plaatje", () => {
  for (const [id, m] of Object.entries(MENU)) {
    const per = new Map<string, string[]>(); for (const r of m.regels) per.set(r.icoon, [...(per.get(r.icoon) ?? []), r.naam]);
    assert.deepEqual([...per].filter(([, l]) => l.length > 1), [], id);
    for (const r of m.regels) assert.ok(!icoon(r.icoon).includes("\"true\"></svg>"), `${r.naam}: ${r.icoon} bestaat niet`);
  }
});
