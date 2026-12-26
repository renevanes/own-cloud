import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { freePort } from "../src/cluster/adapters/local.js";

test("een gekozen poort blijft gereserveerd, ook voor een ander proces", async (t) => {
  const poorten = await Promise.all(Array.from({ length: 200 }, () => freePort()));
  t.after(() => { for (const p of poorten) fs.rmSync(path.join(os.tmpdir(), "eigen-poorten", String(p)), { force: true }); });
  assert.equal(new Set(poorten).size, poorten.length);
  assert.ok(poorten.every((p) => fs.existsSync(path.join(os.tmpdir(), "eigen-poorten", String(p)))));
});
