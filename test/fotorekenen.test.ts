import test from "node:test";
import assert from "node:assert/strict";
const { scheefHoeken, gradenVan, vanzelf } = await import(new URL("../web/features/fotorekenen.js", import.meta.url).href);
const { goedeVorm } = await import(new URL("../web/features/scanbeeld.js", import.meta.url).href);

test("scheef rechtzetten: de uitsnede past in de foto, houdt zijn verhouding en is terug te lezen", () => {
  for (const [b, h] of [[400, 300], [300, 400], [1600, 500]]) for (const g of [-20, -3.5, 0, 0.5, 12, 20]) {
    const v = scheefHoeken(g, b, h) as number[], lang = (i: number, j: number) => Math.hypot((v[j] - v[i]) * b, (v[j + 1] - v[i + 1]) * h);
    assert.ok(v.every((n) => n > -1e-9 && n < 1 + 1e-9), `${g}: ${v}`); assert.ok(Math.abs(lang(0, 2) / lang(2, 4) - b / h) < 1e-6); assert.ok(goedeVorm([[v[0], v[1]], [v[2], v[3]], [v[4], v[5]], [v[6], v[7]]]));
    assert.equal(gradenVan(v.map((n) => Math.round(n * 1e4) / 1e4), b, h), g);
  }
  assert.ok(scheefHoeken(10, 400, 300)[1] > scheefHoeken(10, 400, 300)[3]); // de foto met de klok mee: het stuk dat overblijft ligt er tegenin
  assert.equal(gradenVan([0.1, 0.1, 0.9, 0.2, 0.8, 0.9, 0, 1], 400, 300), null);
});

test("vanzelf verbeteren: donker wordt lichter, flauw krijgt contrast, goed blijft bijna zo", () => {
  const foto = (van: number, tot: number) => ({ data: Uint8ClampedArray.from({ length: 4000 }, (_, i) => (i % 4 === 3 ? 255 : van + ((i >> 2) / 1000) * (tot - van))) });
  const donker = vanzelf(foto(0, 120)), flauw = vanzelf(foto(90, 170)), goed = vanzelf(foto(0, 255)); assert.ok(donker.licht >= 30, JSON.stringify(donker)); assert.ok(flauw.contrast >= 40, JSON.stringify(flauw)); assert.ok(Math.abs(goed.licht) <= 5 && Math.abs(goed.contrast) <= 5, JSON.stringify(goed));
});
