/** Datum en plek uit een foto lezen (src/photos/exif.ts): in stukjes, en zonder dat er een bestand open blijft staan. */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import sharp from "sharp";
import { leesExif } from "../src/photos/exif.js";

test("datum en plek komen uit de foto, en alles wat openging gaat weer dicht", async (t) => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "exif-")), foto = path.join(tmp, "f.jpg"), stuk = path.join(tmp, "stuk.jpg");
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
  await sharp({ create: { width: 900, height: 700, channels: 3, background: "blue", noise: { type: "gaussian", mean: 128, sigma: 60 } } }).withExif({
    IFD2: { DateTimeOriginal: "2026:05:04 10:20:30" }, IFD3: { GPSLatitudeRef: "N", GPSLatitude: "52/1 30/1 0/1", GPSLongitudeRef: "E", GPSLongitude: "4/1 30/1 0/1" },
  }).jpeg({ quality: 95 }).toFile(foto);
  fs.writeFileSync(stuk, Buffer.concat([fs.readFileSync(foto).subarray(0, 60), Buffer.alloc(10)]));
  const echt = fs.promises.open, open: { fd: number }[] = [];
  fs.promises.open = async (...a: Parameters<typeof echt>) => { const f = await echt(...a); open.push(f); return f; };
  t.after(() => { fs.promises.open = echt; });

  const e = await leesExif(foto, { gps: true, pick: ["DateTimeOriginal", "GPSLatitude", "GPSLatitudeRef", "GPSLongitude", "GPSLongitudeRef"] });
  assert.equal(e?.DateTimeOriginal.getFullYear(), 2026);
  assert.deepEqual([e?.latitude, e?.longitude], [52.5, 4.5]);
  assert.equal((await leesExif(stuk, ["DateTimeOriginal"]))?.DateTimeOriginal, undefined, "een kapotte foto geeft geen fout");
  assert.equal(await leesExif(path.join(tmp, "weg.jpg"), ["DateTimeOriginal"]), undefined, "een foto die er niet is ook niet");
  assert.equal(open.length, 2);
  assert.ok(open.every((f) => f.fd === -1), "alles is weer dicht");
});
