/** Een opdracht naast een server die net start (wachtwoord zetten): beide zetten de database klaar en geen van beide mag daarop stuklopen. */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFile } from "node:child_process";

test("drie processen zetten tegelijk dezelfde lege database klaar", async () => {
  for (let ronde = 0; ronde < 3; ronde++) {
    const map = fs.mkdtempSync(path.join(os.tmpdir(), "samen-"));
    try {
      const fouten = await Promise.all([1, 2, 3].map(() => new Promise<string>((klaar) =>
        execFile(process.execPath, ["--import", "./scripts/ts.mjs", "--input-type=module", "-e", 'await import("./src/db.ts"); process.exit(0)'],
          { env: { ...process.env, DATA_DIR: map } }, (fout, _uit, stderr) => klaar(fout ? stderr || fout.message : "")))));
      assert.deepEqual(fouten, ["", "", ""]);
    } finally { fs.rmSync(map, { recursive: true, force: true }); }
  }
});
