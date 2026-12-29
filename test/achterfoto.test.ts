/** De foto's achter de app: van elke foto zijn er drie maten, een naam en een maker, en een foto die niet van iedereen is staat met zijn licentie in de lijst. */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import sharp from "sharp";
import { FOTOS } from "../web/shared/achterfotos.js";

const MAP = "web/beelden/achterfotos", bestanden = fs.readdirSync(MAP);
type Foto = { id: string; letters: string; kleur: string; maker: string; deel?: string; gelijkDelen?: boolean; tel: string; pc: string };

test("elke foto is compleet, en klein genoeg voor een telefoon", async () => {
  const uitleg = fs.readFileSync(`${MAP}/LEESMIJ.md`, "utf8").split("\n"), namen = fs.readFileSync("web/features/achterfoto.js", "utf8").match(/const NAMEN = \{(.*?)\}/s)![1];
  for (const f of FOTOS as Foto[]) {
    assert.match(f.id, /^[a-z]{3,16}$/); assert.match(f.kleur, /^#[0-9a-f]{6}$/); assert.ok(["wit", "inkt"].includes(f.letters)); assert.ok(f.maker); assert.ok(namen.includes(`${f.id}: "`), `${f.id} heeft een naam`);
    for (const [maat, breed, hoog, kb] of [["", 2000, 1000, 600], ["-tel", 1080, 2340, 300], ["-klein", 256, 320, 30]] as const) {
      const pad = `${MAP}/${f.id}${maat}.webp`, m = await sharp(pad).metadata(); assert.ok(m.width! >= breed && m.height! >= hoog, `${pad} is te klein`); assert.ok(fs.statSync(pad).size < kb * 1000, `${pad} is te zwaar`); assert.equal(m.exif, undefined, "geen plaats of toestel in de foto");
    }
    for (const klein of [f.tel, f.pc]) { assert.ok(klein.length < 400); assert.equal((await sharp(Buffer.from(klein, "base64")).metadata()).format, "webp"); }
    const regel = uitleg.find((r) => r.startsWith("|") && r.split("|")[1].split(",").some((n) => n.trim() === f.id)); assert.ok(regel?.includes(f.maker), `${f.id} staat met zijn maker in LEESMIJ.md`); assert.equal(regel!.includes("CC BY-SA"), !!f.gelijkDelen, `${f.id}: de licentie komt in beeld als dat moet`);
  }
  assert.deepEqual(bestanden.filter((b) => b.endsWith(".webp")).sort(), (FOTOS as Foto[]).flatMap((f) => [`${f.id}-klein.webp`, `${f.id}-tel.webp`, `${f.id}.webp`]).sort(), "geen bestanden over");
});

test("bij elk deel van de dag hoort precies één foto", () => assert.deepEqual((FOTOS as Foto[]).flatMap((f) => f.deel ?? []).sort(), ["avond", "dag", "nacht", "ochtend"]));
