/** Een getuige start ook in productie, zoals in de container: zonder hoofdsleutel en zonder SESSION_SECRET. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { DEFAULT_POLICY, writeClusterConfig, type ClusterConfig } from "../src/cluster/config.js";
import { freePort, waitFor } from "./helpers/cluster.js";

const root = path.resolve(import.meta.dirname, "..");

test("getuige: start in productie met alleen de clustersleutel", { timeout: 60_000 }, async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "getuige-")), poort = await freePort();
  writeClusterConfig(path.join(dir, "cluster.json"), {
    cluster: "c", nodeId: "n-getuige", kind: "witness", clusterKey: "ab".repeat(32), clusterPort: poort, domain: "vanes.nl", image: {}, policy: DEFAULT_POLICY,
    seeds: [], stores: [], providers: {}, dns: [], appEnv: {}, advertise: { clusterUrl: `http://127.0.0.1:${poort}` }, bootstrapLeader: false,
  } as unknown as ClusterConfig);
  const { SESSION_SECRET: _s, ICAL_TOKEN: _i, CLUSTER_CONFIG: _c, ...env } = process.env;
  const p = spawn(process.execPath, ["--import", "./scripts/ts.mjs", path.join(root, "src/main.ts")], { cwd: root, env: { ...env, NODE_ENV: "production", DATA_DIR: dir, CLUSTER_PORT: String(poort) } });
  let uit = "", weg = false;
  p.stdout.on("data", (d) => { uit += d; }); p.stderr.on("data", (d) => { uit += d; }); p.on("exit", () => { weg = true; });
  t.after(() => { p.kill("SIGKILL"); });
  const luistert = () => new Promise<boolean>((res) => { const s = net.connect(poort, "127.0.0.1", () => { s.destroy(); res(true); }); s.on("error", () => res(false)); });
  await waitFor("getuige luistert", async () => { assert.ok(!weg, uit); return luistert(); }, 45_000);
});
