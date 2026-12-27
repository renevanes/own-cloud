/** Overal hetzelfde: een onderdeel laat zien wat in je cloud staat, en wat op je telefoon staat zit achter het tandwiel (web/features/vantelefoon.js). */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

interface Regel { sec?: string; doe?: string; naam: string; icoon: string; deel?: string }
const { MENU } = await import(new URL("../web/shared/menu.js", import.meta.url).href) as { MENU: Record<string, { naam: string; tab?: string; regels: Regel[] }> };

test("geen keuze tussen cloud en telefoon boven een onderdeel", () => {
  const html = fs.readFileSync("web/index.html", "utf8");
  assert.doesNotMatch(html, /data-onphone|class="where"/);
  for (const [, tab, inhoud] of html.matchAll(/<main id="tab-(\w+)"[^>]*>(.*?)<\/main>/gs)) if (tab !== "instellingen") assert.doesNotMatch(inhoud, />\s*(In je cloud|Op deze telefoon)\s*</, tab);
});

test("achter elk tandwiel heet je telefoon hetzelfde, en hij opent het goede blok", () => {
  const blokken = [...fs.readFileSync("web/schermen/telefoon.js", "utf8").matchAll(/<h3>([^<]+)<\/h3>/g)].map((m) => m[1]), gezien: string[] = [];
  for (const [id, m] of Object.entries(MENU)) if (m.tab) for (const r of m.regels.filter((x) => x.sec === "telefoon")) {
    gezien.push(m.tab); assert.equal(r.naam, "Op je telefoon", id); assert.equal(r.icoon, "telefoon", id); assert.ok(blokken.includes(r.deel ?? ""), `${id}: ${r.deel}`);
  }
  assert.deepEqual(gezien.sort(), ["agenda", "contacten", "fotos"]);
  const bron = fs.readFileSync("web/features/vantelefoon.js", "utf8"); // de regel bovenaan opent dezelfde blokken
  for (const [, deel] of bron.matchAll(/deel: "([^"]+)"/g)) assert.ok(blokken.includes(deel), deel);
});

test("de webapp zegt overal dit apparaat, niet ook nog dit toestel", () => {
  const map = "taal/en/web", anders: string[] = [];
  for (const f of fs.readdirSync(map, { recursive: true }) as string[]) if (f.endsWith(".json")) for (const zin of Object.keys(JSON.parse(fs.readFileSync(`${map}/${f}`, "utf8")))) if (/dit toestel/i.test(zin)) anders.push(`${f}: ${zin}`);
  assert.deepEqual(anders, []);
});
