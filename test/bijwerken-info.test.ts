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

const { createToken, setPassword } = await import("../src/auth.js");

test("login/info zegt het alleen tijdens een update, en hoe ver hij is alleen aan wie is ingelogd", async (t) => {
  const app = await buildApp();
  t.after(async () => { await app.close(); db.close(); fs.rmSync(tmp, { recursive: true, force: true }); });
  setPassword("een-lang-wachtwoord");
  const headers = { authorization: `Bearer ${createToken()}` };
  const info = async (h = {}) => (await app.inject({ url: "/api/login/info", headers: h })).json();
  const job = (id: string, type: string, status: string, van = 1, tot = 1, params = {}, state = {}) => db.prepare("INSERT INTO cluster_jobs (id, type, params, state, status, created, updated) VALUES (?, ?, ?, ?, ?, ?, ?)").run(id, type, JSON.stringify(params), JSON.stringify(state), status, van, tot);
  const server = db.prepare("INSERT INTO nodes (id, kind, provider, region, status, created, updated) VALUES (?, ?, ?, ?, 'ready', 1, 1)");
  server.run("a", "data", "scaleway", "nl-ams-1"); server.run("f", "data", "upcloud", "de-fra1"); server.run("h", "witness", "hetzner", "hel1");
  job("a", "snapshot", "running"); job("b", "update", "done", 1000, 301_000);
  assert.ok(!("bijwerken" in await info(headers)));

  job("c", "update", "running", Date.now() - 120_000, 1, { version: "9.9" });
  assert.equal((await info()).bijwerken, true); // wie niet is ingelogd, ziet alleen dat hij bezig is
  let b = (await info(headers)).bijwerken;
  assert.deepEqual([b.versie, b.klaar, b.totaal, b.reserve, b.meestal], ["9.9", 0, 3, true, 300_000]);
  assert.ok(b.bezig >= 120_000 && b.bezig < 180_000);

  db.prepare("UPDATE cluster_jobs SET state = ? WHERE id = 'c'").run(JSON.stringify({ step: "waiting", queue: ["f", "a"], current: "f", stil: [] }));
  b = (await info(headers)).bijwerken;
  assert.deepEqual(b.servers, [{ naam: "Hetzner Helsinki", stand: "klaar" }, { naam: "UpCloud Frankfurt", stand: "bezig" }, { naam: "Scaleway Amsterdam", stand: "wacht" }]);

  // Een server die niet antwoordt telt niet mee, en dan is er ook geen reserve.
  db.prepare("UPDATE cluster_jobs SET state = ? WHERE id = 'c'").run(JSON.stringify({ step: "next", queue: ["a"], stil: ["f"] }));
  b = (await info(headers)).bijwerken;
  assert.deepEqual([b.klaar, b.totaal, b.reserve, b.servers.at(-1).stand], [1, 2, false, "stil"]);

  db.prepare("UPDATE cluster_jobs SET status = 'done'").run();
  assert.ok(!("bijwerken" in await info(headers)));
});
