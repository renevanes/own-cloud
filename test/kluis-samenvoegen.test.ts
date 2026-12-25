import assert from "node:assert/strict";
import { test } from "node:test";
import { pathToFileURL } from "node:url";
const { voegSamen } = await import(pathToFileURL(`${process.cwd()}/web/kluis/samenvoegen.js`).href);

test("samenvoegen: per veld wint wat hier is gewijzigd, de rest komt van de andere plek", () => {
  const oud = { naam: "Jan", velden: { telefoon: "1", mail: "a@b.nl", plaats: "Breda" }, lijst: [1] };
  const mijn = { naam: "Jan", velden: { telefoon: "2", mail: "a@b.nl", plaats: "Breda" }, lijst: [1, 2] };
  const ander = { naam: "Jan Jansen", velden: { telefoon: "1", mail: "c@d.nl", plaats: "Breda" }, lijst: [1] };
  assert.deepEqual(voegSamen(oud, mijn, ander), { naam: "Jan Jansen", velden: { telefoon: "2", mail: "c@d.nl", plaats: "Breda" }, lijst: [1, 2] });
});
test("samenvoegen: weggehaald en nieuw", () => {
  assert.deepEqual(voegSamen({ a: 1, b: 2 }, { b: 2, c: 3 }, { a: 1, b: 2, d: 4 }), { b: 2, c: 3, d: 4 });
  assert.deepEqual(voegSamen({ a: 1 }, { a: 1 }, {}), {}, "elders weggehaald en hier niet aangeraakt: weg");
  assert.deepEqual(voegSamen({ a: 1 }, { a: 2 }, {}), { a: 2 }, "hier gewijzigd: blijft");
  assert.deepEqual(voegSamen({}, { a: 1 }, { a: 2 }), { a: 1 }, "op beide plekken nieuw: hier wint");
});
