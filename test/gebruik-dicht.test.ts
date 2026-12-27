/** Bijhouden wanneer een bestand geopend is loopt een paar tellen achter; stopt de server in de tussentijd, dan mag dat niet omvallen. */
import { test, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "gebruik-"));
process.env.DATA_DIR = tmp;
const { db } = await import("../src/db.js");
const { geopendDoorMens, bewaarGebruik } = await import("../src/opslag/gebruik.js");
after(() => fs.rmSync(tmp, { recursive: true, force: true }));

test("een geopend bestand wordt bijgehouden, en een database die net dicht is laat niets omvallen", () => {
  const rel = "files/aa/een.pdf";
  geopendDoorMens(rel, 50 << 20); bewaarGebruik();
  assert.equal(db.prepare("SELECT COUNT(*) FROM bestand_gebruik WHERE rel = ?").pluck().get(rel), 1);
  geopendDoorMens(`${rel}b`, 50 << 20); db.close();
  assert.doesNotThrow(bewaarGebruik);
});
