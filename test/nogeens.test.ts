/** Een uitgave valt niet weg door één hapering van een dienst van buiten (scripts/nogeens.sh). */
import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const draai = (map: string, lukt: number, code = 7) => {
  const f = path.join(map, `teller-${lukt}`);
  const r = spawnSync("scripts/nogeens.sh", ["bash", "-c", `n=$(($(cat "${f}" 2>/dev/null || echo 0) + 1)); echo $n > "${f}"; [ $n -ge ${lukt} ] && echo "gelukt" || exit ${code}`],
    { encoding: "utf8", env: { ...process.env, NOGEENS_WACHT: "0" } });
  return { ...r, keer: Number(fs.readFileSync(f, "utf8")) };
};

test("een opdracht die hapert wordt opnieuw geprobeerd, en stopt zodra hij lukt", (t) => {
  const map = fs.mkdtempSync(path.join(os.tmpdir(), "nogeens-"));
  t.after(() => fs.rmSync(map, { recursive: true, force: true }));
  const meteen = draai(map, 1), derde = draai(map, 3);
  assert.deepEqual([meteen.status, meteen.keer, meteen.stderr], [0, 1, ""]);
  assert.deepEqual([derde.status, derde.keer, derde.stdout], [0, 3, "gelukt\n"], "de waarschuwingen staan niet tussen de uitvoer");
});

test("blijft het misgaan, dan stopt hij na vier keer met de fout van de opdracht zelf", (t) => {
  const map = fs.mkdtempSync(path.join(os.tmpdir(), "nogeens-"));
  t.after(() => fs.rmSync(map, { recursive: true, force: true }));
  const r = draai(map, 99);
  assert.deepEqual([r.status, r.keer], [7, 4]);
});
