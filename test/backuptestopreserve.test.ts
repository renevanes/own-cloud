/** Echt, met een hoofdserver, een reserve en een getuige: de back-uptest draait op de reserve, en de uitslag staat bij de leider. */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { api, killAll, nodeDirs, readDb, startFirstNode, waitFor, zetWachtwoord } from "./helpers/cluster.js";

test("de back-uptest draait op de reserve", { skip: process.env.SKIP_CLUSTER === "1", timeout: 240_000 }, async (t) => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), "testopreserve-")), PW = "vier losse woorden achterelkaar";
  const h = await startFirstNode(path.join(base, "cluster"));
  t.after(() => { killAll(h); fs.rmSync(base, { recursive: true, force: true }); });
  const url = `http://127.0.0.1:${h.first.http}`, data = path.join(h.first.dir, "data");
  await waitFor("gestart", async () => (await api(url, "/api/health").catch(() => null))?.status, 60_000);
  const token: string = await waitFor("inloggen", async () => { await zetWachtwoord(h, PW); return (await api(url, "/api/login", { method: "POST", body: { password: PW } })).json?.token; }, 60_000, 1000);
  for (let i = 0; i < 3; i++) await api(url, "/api/contacts", { method: "POST", token, body: { name: `Klant ${i}` } });
  const reserve = await waitFor("een reserve die meedoet", async () => {
    const s = (await api(url, "/api/cluster/status", { token })).json;
    return s?.nodes.find((n: { id: string; kind: string; status: string }) => n.kind === "data" && n.id !== "n-first" && n.status === "ready" && s.update?.nodes?.[n.id]?.version && s.update.nodes[n.id].version !== "?")?.id as string | undefined;
  }, 120_000);
  const klaar = (id: string) => waitFor("de test klaar", () => readDb(data, (db) => db.prepare("SELECT state FROM cluster_jobs WHERE id = ? AND status = 'done'").pluck().get(id) as string | undefined), 90_000);
  const id = (await api(url, "/api/cluster/jobs", { method: "POST", token, body: { type: "drill" } })).json.id as string, uit = JSON.parse(await klaar(id)) as { results: { store: string; ok: boolean }[] };
  assert.deepEqual(uit.results.map((r) => [r.store, r.ok]), [["replica-nl", true], ["backup-fi", true]]);
  // De reserve hield bij wat hij nakeek.
  const map = (node: string) => { const m = path.join(nodeDirs(h)[node], "backuptest"); return fs.existsSync(m) ? fs.readdirSync(m).filter((x) => x.startsWith(id)) : []; };
  assert.equal(map(reserve).length, 2);
  const log = (await api(url, "/api/centraallog?zoek=Back-uptest%20van", { token })).json.regels as { tekst: string }[];
  assert.ok(log.some((r) => /klaar na .*Getest op: (?!de hoofdcloud)/.test(r.tekst)), JSON.stringify(log.map((r) => r.tekst)));
});
