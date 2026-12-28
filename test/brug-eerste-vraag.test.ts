import assert from "node:assert/strict";
import fs from "node:fs";
import { test } from "node:test";

const MAP = "android/app/src/main/java/nl/eigencloud/app/";

// De app luistert alleen naar zijn eigen pagina's en kijkt daarvoor naar `currentUrl`. Werd dat pas in onPageStarted ingevuld, dan was de pagina soms
// eerder: haar eerste vraag viel stil weg en het scherm (de Kluis bijvoorbeeld) bleef op "Laden…" staan.
test("de app kent het adres van een scherm al voordat de pagina iets kan vragen", () => {
  const schermen = fs.readdirSync(MAP).filter((f) => f.endsWith("Activity.java")).map((f) => [f, fs.readFileSync(MAP + f, "utf8")] as const).filter(([, java]) => /volatile String currentUrl/.test(java));
  assert.ok(schermen.length >= 6, schermen.map(([f]) => f).join());
  for (const [f, java] of schermen) {
    const begin = /volatile String currentUrl = ([^;]+);/.exec(java)![1], gezet = java.search(/^\s+currentUrl = (?!url == null)/m), laden = java.search(/web\.(loadUrl|restoreState)\(/);
    assert.ok(begin !== '""' || (gezet > 0 && gezet < java.lastIndexOf("web.loadUrl(") && laden > 0), `${f}: vul currentUrl in vóór het laden`);
  }
});
