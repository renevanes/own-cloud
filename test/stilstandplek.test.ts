/** Staat de cloud stil doordat hij rekent, dan zegt het logboek welk stuk van het programma dat was (src/stilstandplek.ts). */
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import path from "node:path";
import { letOpStilstand, zwaarstePad, type Knoop } from "../src/stilstandplek.js";

const k = (id: number, functionName: string, url: string, children: number[] = [], lineNumber = 9): Knoop => ({ id, callFrame: { functionName, url, lineNumber }, children });
const keer = (id: number, n: number) => Array<number>(n).fill(id);

test("het zwaarste pad: eigen functies met hun bestand, en waar het daarin aan opging", () => {
  const nodes = [k(1, "(root)", "", [2, 3, 7]), k(2, "ronde", "file:///app/dist/rondes.js", [4, 5]), k(3, "(idle)", ""), k(4, "telOp", "file:///app/dist/werk/klanten.js", [6]), k(5, "klein", "file:///app/dist/x.js"),
    k(6, "parse", "file:///app/node_modules/ical/src/lees.js"), k(7, "(garbage collector)", "")];
  assert.equal(zwaarstePad({ nodes, samples: [...keer(6, 70), ...keer(4, 10), ...keer(5, 10), ...keer(7, 10), ...keer(3, 500)] }), "80% in ronde (rondes.js:10) > telOp (werk/klanten.js:10) > parse (node_modules/ical/src/lees.js:10)");
  assert.equal(zwaarstePad({ nodes, samples: [...keer(7, 90), ...keer(5, 10)] }), "90% in (garbage collector)", "ook als het geheugen opruimen was");
  assert.equal(zwaarstePad({ nodes, samples: [...keer(3, 500), ...keer(6, 5)] }), null, "te weinig gezien om iets te zeggen");
});

test("een echte stilstand: de draad ernaast ziet welke functie het was, en zwijgt als alles loopt", { timeout: 30_000 }, async () => {
  const paden: string[] = [], wacht = (ms: number) => new Promise((r) => setTimeout(r, ms)), l = letOpStilstand((p) => void paden.push(p)), tik = setInterval(l.tik, 200);
  function houdtOp(ms: number) { const tot = performance.now() + ms; let n = 0; while (performance.now() < tot) for (let i = 0; i < 1e6; i++) n += Math.sqrt(n + i); return n; }
  await wacht(2500); assert.deepEqual(paden, []);
  houdtOp(5000); for (let i = 0; i < 100 && !paden.length; i++) await wacht(100);
  clearInterval(tik); l.stop(); assert.equal(paden.length, 1); assert.match(paden[0], /^\d+% in .*stilstandplek\.test\.ts/);
});

test("de draad houdt het programma niet open, ook niet na een stilstand", { timeout: 30_000 }, () => {
  const code = `import { letOpStilstand } from ${JSON.stringify(path.resolve("src/stilstandplek.ts"))};
    const l = letOpStilstand((p) => console.log(p)); setInterval(l.tik, 200).unref(); await new Promise((r) => setTimeout(r, 1000));
    for (const tot = Date.now() + 4000; Date.now() < tot; ) for (let i = 0, n = 0; i < 1e6; i++) n += Math.sqrt(n + i);
    await new Promise((r) => setTimeout(r, 1500)); console.log("klaar");`;
  const r = spawnSync(process.execPath, ["--import", path.resolve("scripts/ts.mjs"), "--input-type=module", "-e", code], { encoding: "utf8", timeout: 20_000 });
  assert.equal(r.status, 0, `${r.signal ?? ""} ${r.stderr}`); assert.match(r.stdout, /^\d+% in .*\nklaar/s);
});
