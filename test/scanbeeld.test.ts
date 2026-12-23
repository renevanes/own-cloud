import { test } from "node:test";
import assert from "node:assert/strict";
// @ts-expect-error gewoon JavaScript, dezelfde code als in de browser
import { goedeVorm, ophelderen, rechtzetten, velMaat, vindPapier } from "../web/features/scanbeeld.js";

type P = [number, number];
/** Een foto: lichte vierhoek op een donkerder tafel, met een schaduw van links naar rechts en wat ruis. */
function foto(w: number, h: number, hoeken: P[], papier = 210, tafel = 90) {
  const data = new Uint8ClampedArray(w * h * 4); let ruis = 7;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const binnen = hoeken.every(([ax, ay], i) => { const [bx, by] = hoeken[(i + 1) % 4]; return (bx - ax) * (y - ay) - (by - ay) * (x - ax) >= 0; });
    ruis = (ruis * 1103515245 + 12345) & 0x7fffffff;
    const v = (binnen ? papier : tafel) * (1 - 0.25 * (x / w)) + (ruis % 13) - 6;
    data.set([v, v, v * 0.92, 255], (y * w + x) * 4);
  }
  return { data, width: w, height: h };
}
const dichtbij = (a: P[], b: P[], marge: number) => a.forEach((p, i) => assert.ok(Math.hypot(p[0] - b[i][0], p[1] - b[i][1]) < marge, `hoek ${i}: ${p} is niet ${b[i]}`));

test("vindt een scheef vel papier, ook met schaduw en ruis, en weet wanneer hij het niet weet", () => {
  for (const hoeken of [[[80, 60], [330, 85], [350, 440], [50, 420]], [[200, 40], [370, 220], [190, 460], [30, 260]]] as P[][]) {
    const r = vindPapier(foto(400, 520, hoeken));
    assert.equal(r.gevonden, true);
    dichtbij(r.hoeken.map(([x, y]: P) => [x * 400, y * 520]), hoeken, 9);
  }
  assert.equal(vindPapier(foto(400, 520, [[0, 0], [400, 0], [400, 520], [0, 520]])).gevonden, false, "overal papier");
  assert.deepEqual(vindPapier(foto(400, 520, [[100, 100], [150, 100], [150, 150], [100, 150]])).hoeken, [[0, 0], [1, 0], [1, 1], [0, 1]], "te klein");
});

test("zet het vel recht: elk kwart komt op zijn eigen plek", () => {
  // Vier kleuren in een vel dat in perspectief ligt: de foto wordt gemaakt met dezelfde projectie, andersom uitgerekend.
  const hoeken: P[] = [[60, 40], [330, 80], [380, 380], [20, 300]], w = 400, h = 420, f = foto(w, h, hoeken);
  const midden = ([a, b, c, d]: P[]): P => { const t = ((b[0] - a[0]) * (b[1] - d[1]) - (b[1] - a[1]) * (b[0] - d[0])) / ((c[0] - a[0]) * (b[1] - d[1]) - (c[1] - a[1]) * (b[0] - d[0])); return [a[0] + t * (c[0] - a[0]), a[1] + t * (c[1] - a[1])]; };
  const [mx, my] = midden(hoeken).map(Math.round); // het midden van een vel ligt op het kruispunt van de diagonalen
  for (let y = my - 3; y <= my + 3; y++) for (let x = mx - 3; x <= mx + 3; x++) f.data.set([255, 0, 0], (y * w + x) * 4);
  const r = rechtzetten(f, hoeken, { width: 200, height: 280 }), at = (x: number, y: number) => [...r.data.slice((y * 200 + x) * 4, (y * 200 + x) * 4 + 3)];
  assert.ok(at(100, 140)[0] > 200 && at(100, 140)[1] < 60, `midden is rood: ${at(100, 140)}`);
  for (const [x, y] of [[4, 4], [195, 4], [195, 275], [4, 275]]) assert.ok(at(x, y)[1] > 140, `hoek ${x},${y} is papier: ${at(x, y)}`);
});

test("maten: bijna A4 wordt A4, een bon houdt zijn vorm, en niets wordt groter dan het maximum", () => {
  const a4 = velMaat([[0, 0], [1000, 0], [1000, 1350], [0, 1350]], { width: 1000, height: 1350 }); assert.ok(Math.abs(a4.height / a4.width - Math.SQRT2) < 0.002);
  assert.deepEqual(velMaat([[0, 0], [300, 0], [300, 1200], [0, 1200]], { width: 900, height: 1200 }), { width: 300, height: 1200 });
  assert.equal(velMaat([[0, 0], [6000, 0], [6000, 3000], [0, 3000]], { width: 6000, height: 3000 }).width, 3000);
  // Een A4 op tafel, 30 graden schuin gefotografeerd met een gewone telefoon: op de foto lijkt hij veel korter.
  const f = 3200, hoek = Math.PI / 6, schuin = [[-105, -148.5], [105, -148.5], [105, 148.5], [-105, 148.5]].map(([x, y]): P => { const z = 450 - y * Math.sin(hoek); return [1500 + (f * x) / z, 2000 + (f * y * Math.cos(hoek)) / z]; });
  const s = velMaat(schuin, { width: 3000, height: 4000 }); assert.ok(Math.abs(s.height / s.width - Math.SQRT2) < 0.002, `${s.height / s.width}`);
  assert.equal(goedeVorm([[0, 0], [1, 0], [1, 1], [0, 1]]), true); assert.equal(goedeVorm([[0, 0], [1, 1], [1, 0], [0, 1]]), false);
});

test("ophelderen: grijs papier met schaduw wordt wit en inkt blijft donker", () => {
  const b = foto(600, 800, [[0, 0], [600, 0], [600, 800], [0, 800]], 170);
  for (let y = 100; y < 700; y += 40) for (let x = 60; x < 540; x++) for (let d = 0; d < 5; d++) b.data.set([60, 60, 60], ((y + d) * 600 + x) * 4);
  const r = ophelderen(b, true), at = (x: number, y: number) => r.data[(y * 600 + x) * 4];
  for (const [x, y] of [[30, 30], [570, 30], [300, 85], [570, 770]]) assert.ok(at(x, y) > 245, `papier ${x},${y}: ${at(x, y)}`);
  for (const x of [70, 300, 530]) assert.ok(at(x, 102) < 90, `inkt ${x}: ${at(x, 102)}`);
});
