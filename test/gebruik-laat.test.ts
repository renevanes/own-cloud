/** Wanneer je een bestand opende wordt pas later weggeschreven (src/opslag/gebruik.ts). Is de cloud dan net gestopt, dan valt er niets om. */
import { after, test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "gebruik-laat-"));
process.env.DATA_DIR = path.join(tmp, "data");
const { db } = await import("../src/db.js");
const { bewaarGebruik, geopendDoorMens } = await import("../src/opslag/gebruik.js");
after(() => { if (db.open) db.close(); fs.rmSync(tmp, { recursive: true, force: true }); });
const rel = (n: number) => `files/aa/${String(n).padStart(64, "a")}`;

test("geopende bestanden komen in de database, en na het sluiten daarvan valt er niets om", (t) => {
  geopendDoorMens(rel(1), 1e6); bewaarGebruik();
  assert.equal(db.prepare("SELECT COUNT(*) FROM bestand_gebruik WHERE rel = ?").pluck().get(rel(1)), 1);
  geopendDoorMens(rel(2), 1e6); db.close();
  const fout = t.mock.method(console, "error", () => {});
  assert.doesNotThrow(() => bewaarGebruik()); assert.match(String(fout.mock.calls[0]?.arguments[1]), /not open/);
});
