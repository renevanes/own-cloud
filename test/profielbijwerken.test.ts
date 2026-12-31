/** Wat elk profiel invult voor bijwerken, volgens de tabel van René. De extra server is alleen een voorstel. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { PAST_BIJ } from "../src/cluster/bijwerktijd.js";
import { PROFIELEN } from "../src/cluster/afweging.js";

test("elk profiel heeft een eigen plan voor bijwerken, en de extra server blijft een voorstel", () => {
  assert.deepEqual(Object.keys(PAST_BIJ), PROFIELEN.map((p) => p.id));
  assert.deepEqual(PAST_BIJ.goedkoopst, { wacht: 0, proef: 0, rust: 1, alleen: 30, extra: "" });
  assert.deepEqual(PAST_BIJ.zuinig, { wacht: 0, proef: 0, rust: 1, alleen: 30, extra: "" });
  assert.deepEqual(PAST_BIJ.voordelig, { wacht: 1, proef: 10, rust: 1, alleen: 120, extra: "" });
  assert.deepEqual(PAST_BIJ.gewoon, { wacht: 1, proef: 10, rust: 5, alleen: 120, extra: "zelfde" });
  assert.deepEqual(PAST_BIJ.veilig, { wacht: 3, proef: 60, rust: 5, alleen: 720, extra: "zelfde" });
  assert.deepEqual(PAST_BIJ.altijd, { wacht: 3, proef: 60, rust: 15, alleen: 1440, extra: "ander" });
});
