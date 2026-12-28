/** Twee teksten samenvoegen (web/shared/tekstverschil.js): er mag nooit stil iets wegvallen, en dezelfde wijziging komt er niet dubbel in. */
import { test } from "node:test";
import assert from "node:assert/strict";
type Stuk = { van: number; tot: number; erin: string };
const { eenStuk, wijzigingen, pasToe, voegSamen } = (await import(new URL("../web/shared/tekstverschil.js", import.meta.url).href)) as {
  eenStuk(a: string, b: string, cursor?: number | null): Stuk | null; wijzigingen(a: string, b: string): Stuk[]; pasToe(t: string, s: Stuk[]): string; voegSamen(basis: string, mijn: string, hun: string): string | null;
};

test("typen wordt één stukje, op de plek van je cursor en nooit door een smiley heen", () => {
  assert.deepEqual(eenStuk("aa", "aaa", 1), { van: 0, tot: 0, erin: "a" }); assert.deepEqual(eenStuk("aa", "aaa", 3), { van: 2, tot: 2, erin: "a" });
  assert.equal(eenStuk("a", "a"), null); assert.deepEqual(eenStuk("dag 😀", "dag 😁"), { van: 4, tot: 6, erin: "😁" });
  assert.deepEqual(eenStuk("een twee drie", "een drie", 4), { van: 4, tot: 9, erin: "" });
});

test("ieder zijn eigen regel, woord of zin: alles komt erin", () => {
  const basis = "melk\nbrood\nkaas";
  assert.equal(voegSamen(basis, "melk halfvol\nbrood\nkaas", "melk\nbrood\nkaas\neieren"), "melk halfvol\nbrood\nkaas\neieren");
  assert.equal(voegSamen(basis, basis, "iets anders"), "iets anders"); assert.equal(voegSamen(basis, "iets anders", basis), "iets anders");
  assert.equal(voegSamen(basis, "melk\nkaas", "melk\nbrood\nkaas\nijs"), "melk\nkaas\nijs");
  const beide = voegSamen(basis, `${basis}\nappels`, `${basis}\nperen`)!; for (const w of ["melk", "brood", "kaas", "appels", "peren"]) assert.ok(beide.includes(w), beide);
});

test("dezelfde wijziging staat er niet dubbel in, en bij dezelfde woorden kiest een mens", () => {
  assert.equal(voegSamen("a b", "a b c", "a b c"), "a b c"); assert.equal(voegSamen("Dag", "Dag allemaal en welkom", "Dag allemaal"), "Dag allemaal en welkom");
  assert.equal(voegSamen("melk", "melk vol", "melk mager"), null); assert.equal(voegSamen("om tien uur", "om elf uur", "om negen uur"), null);
});

test("met willekeurige teksten klopt elk verschil, en gaat er bij samenvoegen niets van iemand verloren", () => {
  let zaad = 7; const rnd = (n: number) => (zaad = (zaad * 48271) % 2147483647) % n, woorden = ["tent", "boot", "😀", "zee", "dag", "\n", "\n", "x", " ", "één"];
  const tekst = (n: number) => Array.from({ length: rnd(n) }, () => woorden[rnd(woorden.length)]).join(rnd(2) ? " " : "");
  const wijzig = (t: string, merk: string) => { const i = rnd(t.length + 1), j = Math.min(t.length, i + rnd(6)), heel = [...t.slice(0, i)].join(""); return `${heel} ${merk} ${t.slice(j)}`; };
  for (let k = 0; k < 3_000; k++) {
    const a = tekst(30), b = tekst(30); assert.equal(pasToe(a, wijzigingen(a, b)), b); const s = eenStuk(a, b); if (s) assert.equal(pasToe(a, [s]), b);
    const mijn = wijzig(a, "MIJN"), hun = wijzig(a, "HUN"), uit = voegSamen(a, mijn, hun);
    if (uit !== null) { assert.equal(uit.split("MIJN").length, 2, JSON.stringify([a, mijn, hun, uit])); assert.equal(uit.split("HUN").length, 2, JSON.stringify([a, mijn, hun, uit])); }
  }
});
