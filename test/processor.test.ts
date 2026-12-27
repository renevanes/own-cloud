/** Wat voor machine is dit, en welke keuzes hangen daarvan af? */
import { test } from "node:test";
import assert from "node:assert/strict";
import Database from "better-sqlite3";
import { apparaat, kanAi } from "../src/processor.js";
import { FEATURES, terugKeuzes } from "../src/cluster/updates.js";
import type { ClusterService } from "../src/cluster/service.js";

const PI4 = "processor\t: 0\nBogoMIPS\t: 108.00\nFeatures\t: fp asimd evtstrm crc32 cpuid\nCPU part\t: 0xd08\n\nRevision\t: c03115\nModel\t\t: Raspberry Pi 4 Model B Rev 1.5\n";
const PI5 = "processor\t: 0\nFeatures\t: fp asimd evtstrm aes pmull sha1 sha2 crc32 atomics fphp asimdhp cpuid asimdrdm lrcpc dcpop asimddp\n\nModel\t\t: Raspberry Pi 5 Model B Rev 1.0\n";

test("de AI-programma's draaien alleen op een processor die hun rekenopdrachten kent", () => {
  assert.deepEqual([kanAi("arm64", PI4), kanAi("arm64", PI5)], [false, true]);
  assert.deepEqual([kanAi("x64", "flags\t\t: fpu sse4_2 avx f16c fma avx2\n"), kanAi("x64", "flags\t\t: fpu sse4_2\n")], [true, false]);
  assert.deepEqual([kanAi("arm64", ""), kanAi("riscv64", "")], [true, false], "zegt de machine niets, dan gewoon proberen; voor een andere soort is er geen programma");
});

test("de naam van het apparaat, zonder uitvoering en revisie", () => {
  const model = (s: string) => apparaat(`Model\t\t: ${s}\n`);
  assert.deepEqual([apparaat(PI4), apparaat(PI5), model("Raspberry Pi 3 Model B Plus Rev 1.3"), model("Raspberry Pi Compute Module 4 Rev 1.0"), model("Raspberry Pi 500 Rev 1.0")],
    ["Raspberry Pi 4", "Raspberry Pi 5", "Raspberry Pi 3", "Raspberry Pi Compute Module 4", "Raspberry Pi 500"]);
  assert.equal(apparaat("model name\t: Intel(R) Xeon(R)\n"), undefined); assert.equal(model("<b>Raspberry Pi 5</b>"), undefined);
});

test("terug naar een versie zonder ARM kan niet zolang er een ARM-machine meedoet", () => {
  const nu = Date.now(), was = process.env.EIGEN_VERSION; process.env.EIGEN_VERSION = "1.4";
  const gedraaid = [["1.1", false], ["1.2", true], ["1.3", true], ["1.4", true]].map(([version, arm], i) => ({ version, image: `x@${version}`, caddyImage: null, at: nu - (5 - i) * 3600e3, slot: true, ...(arm ? { arm } : {}) }));
  const svc = (soort?: string) => {
    const inst: Record<string, string> = { versies_gedraaid: JSON.stringify(gedraaid), node_info: JSON.stringify({ b: { version: "1.4", updater: true, result: null, features: FEATURES, at: nu, soort } }) };
    return { self: { id: "a" }, cfg: { image: {}, stores: [], dns: [] }, stores: [], db: new Database(":memory:"), getSetting: (k: string) => inst[k], nodes: () => [{ id: "a", provider: "scaleway" }, { id: "b", provider: "manual" }] } as unknown as ClusterService;
  };
  try { assert.deepEqual([undefined, "x64", "arm64"].map((s) => terugKeuzes(svc(s)).map((k) => k.version)), [["1.3", "1.2", "1.1"], ["1.3", "1.2", "1.1"], ["1.3", "1.2"]]); }
  finally { if (was === undefined) delete process.env.EIGEN_VERSION; else process.env.EIGEN_VERSION = was; }
});
