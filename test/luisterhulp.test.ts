import { test } from "node:test";
import assert from "node:assert/strict";
// @ts-expect-error gewoon JavaScript voor de browser
const { knipper } = await import("../web/shared/band.js"), { misschienGemist } = await import("../web/shared/wakker.js" as string);

test("radio terugspoelen: een stroom in hele blokjes knippen, ook met rommel en in kleine stukjes", () => {
  const mp3 = Buffer.concat([Buffer.from([0xff, 0xfb, 0x90, 0xc4]), Buffer.alloc(413)]), aac = Buffer.concat([Buffer.from([0xff, 0xf1, 0x50, 0x80, 0x0c, 0x9f, 0xfc]), Buffer.alloc(93)]);
  for (const [blok, isAac, duur] of [[mp3, false, 1152 / 44100], [aac, true, 1024 / 44100]] as const) {
    const stroom = Buffer.concat([blok.subarray(200 % blok.length), Buffer.from("ID3 rommel ÿ"), ...Array(40).fill(blok)]), knip = knipper(isAac), uit: { duur: number; data: Uint8Array }[] = [];
    for (let i = 0; i < stroom.length; i += 37) uit.push(...knip(new Uint8Array(stroom.subarray(i, i + 37))));
    assert.ok(uit.length >= 39, String(uit.length)); assert.ok(uit.every((f) => f.data.length === blok.length && Math.abs(f.duur - duur) < 1e-9 && Buffer.compare(Buffer.from(f.data), blok) === 0));
  }
});
test("misschien gemist: met de slaapstand, of 's nachts lang doorspelen", () => {
  const op = (dag: number, uur: number, min = 0) => new Date(2026, 11, dag, uur, min).getTime(), kijk = (nu: number, wakker: number, beurt: number, slaapstand = false) => misschienGemist({ nu, wakker, beurt, slaapstand });
  assert.equal(kijk(op(25, 14), op(25, 13, 50), op(25, 13), true), true); assert.equal(kijk(op(25, 14), op(25, 13, 57), op(25, 13), true), false);
  assert.equal(kijk(op(26, 1), op(25, 23), op(25, 22, 50)), true); assert.equal(kijk(op(26, 1), op(26, 0, 45), op(25, 22)), false); assert.equal(kijk(op(25, 15), op(25, 10), op(25, 10)), false);
  assert.equal(kijk(op(25, 21), op(25, 19), op(25, 15)), false, "de avond is nog geen twee uur bezig"); assert.equal(kijk(op(25, 22, 5), op(25, 19), op(25, 15)), true);
});
