import assert from "node:assert/strict";
import { test } from "node:test";
import { dagHier } from "../src/dag.js";

test("net na middernacht is het hier al de volgende dag, ook als de server op wereldtijd loopt", () => {
  assert.equal(dagHier(Date.parse("2026-12-31T22:59:00Z")), "2026-12-31");
  assert.equal(dagHier(Date.parse("2026-12-31T23:01:00Z")), "2027-01-01");
  assert.equal(dagHier(Date.parse("2026-06-30T22:01:00Z")), "2026-07-01");
});
