/** De webapp ziet aan /api/login/info dat de cloud wordt bijgewerkt, en alleen zolang dat duurt. */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "eigen-bijwerken-"));
process.env.DATA_DIR = path.join(tmp, "data");
const { buildApp } = await import("../src/server.js");
const { db } = await import("../src/db.js");

test("login/info zegt het alleen tijdens een update", async (t) => {
  const app = await buildApp();
  t.after(async () => { await app.close(); db.close(); fs.rmSync(tmp, { recursive: true, force: true }); });
  const info = async () => (await app.inject({ url: "/api/login/info" })).json();
  const job = (id: string, type: string, status: string) => db.prepare("INSERT INTO cluster_jobs (id, type, params, state, status, created, updated) VALUES (?, ?, '{}', '{}', ?, 1, 1)").run(id, type, status);
  job("a", "snapshot", "running"); job("b", "update", "done");
  assert.ok(!("bijwerken" in await info()));
  job("c", "update", "running");
  assert.equal((await info()).bijwerken, true);
  db.prepare("UPDATE cluster_jobs SET status = 'done'").run();
  assert.ok(!("bijwerken" in await info()));
});
