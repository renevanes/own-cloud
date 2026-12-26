import { test } from "node:test";
import assert from "node:assert/strict";
// @ts-expect-error gewoon JavaScript, dezelfde code als in de browser
import { haalInkt } from "../web/shared/inkt.js";

/** Een foto van papier met een schaduw en ruis; `streep` tekent er een golf op. */
function foto({ streep = true, tafel = false } = {}) {
  const w = 480, h = 320, data = new Uint8ClampedArray(w * h * 4); let r = 7;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    r = (r * 1103515245 + 12345) & 0x7fffffff; const licht = 1 - .5 * x / w, ruis = (r >> 8) % 11 - 5, golf = Math.abs(y - (160 + 40 * Math.sin(x / 22))), v = tafel && y > 290 ? [60, 40, 30] : streep && x > 100 && x < 380 && golf < 3 ? [30, 40, 110] : [225, 220, 205];
    data.set([...v.map((c) => c * licht + ruis), 255], (y * w + x) * 4);
  }
  return { data, width: w, height: h };
}

test("haalt een handtekening van papier, ook met schaduw en een stuk tafel in beeld", () => {
  for (const tafel of [false, true]) {
    const f = haalInkt(foto({ tafel })); assert.ok(f); assert.ok(Math.abs(f.x - 100) < 6 && Math.abs(f.width - 280) < 14, `breed: ${f.x} ${f.width}`); assert.ok(Math.abs(f.y - 117) < 7 && Math.abs(f.height - 86) < 12, `hoog: ${f.y} ${f.height}`);
    let vol = 0; for (let i = 3; i < f.data.length; i += 4) if (f.data[i] > 200) vol++; const deel = vol / (f.width * f.height); assert.ok(deel > .05 && deel < .25, `inkt ${deel}`);
    const midden = f.data.findIndex((v: number, i: number) => i % 4 === 3 && v > 250); assert.ok(f.data[midden - 1] > f.data[midden - 3], "blauwe inkt blijft blauw");
  }
});
test("op een leeg vel of een egale foto staat geen handtekening", () => { assert.equal(haalInkt(foto({ streep: false })), null); assert.equal(haalInkt({ data: new Uint8ClampedArray(200 * 200 * 4).fill(255), width: 200, height: 200 }), null); });
