import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";

const vraag = (...v: string[]) => spawnSync("python3", ["scripts/is-nieuwste.py", ...v], { encoding: "utf8" });

test("latest gaat alleen vooruit, en stopt bij een onleesbare versie", () => {
  for (const [v, uit] of [
    [["1.62", "1.59", "v1.59"], "true"], [["1.62", "1.62", "v1.62"], "true"], [["1.100", "1.99", "v1.99"], "true"], [["2.0", "1.99", "v1.99"], "true"],
    [["1.61", "1.62", "v1.59"], "false"], [["1.61", "1.59", "v1.62"], "false"], [["1.9", "1.10", "v1.10"], "false"],
  ] as [string[], string][]) assert.equal(vraag(...v).stdout.trim(), uit, v.join(" "));
  for (const v of [["1.62"], ["1.62", ""], ["1.62", "null"]]) assert.notEqual(vraag(...v).status, 0, v.join(" "));
});
