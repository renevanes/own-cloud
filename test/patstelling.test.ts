/**
 * De patstelling van 26 december 2026: één dataserver ligt stil, en de andere krijgt daardoor de versie niet die het probleem oplost. Met echte
 * processen: de werkende server wacht even, gaat dan alleen verder, verliest niets, en de stille server volgt zodra hij weer meedoet.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { api, killAll, nodeDirs, pidOf, readDb, startFirstNode, waitFor, zetWachtwoord } from "./helpers/cluster.js";

const base = fs.mkdtempSync(path.join(os.tmpdir(), "patstelling-")), PW = "slakkenhuis-geheim", releaseFile = path.join(base, "release.json");
const release = (version: string, n: number) => fs.writeFileSync(releaseFile, JSON.stringify({ version, image: `ghcr.io/test/eigen-cloud@sha256:${String(n).repeat(64)}`, caddyImage: `ghcr.io/test/eigen-caddy@sha256:${String(n + 1).repeat(64)}` }));

test("een stille server houdt de oplossing niet tegen", { skip: process.env.SKIP_CLUSTER === "1", timeout: 480_000 }, async (t) => {
  release("1.0.0.1", 1);
  Object.assign(process.env, { EIGEN_VERSION: "1.0.0.1", EIGEN_LOCAL_UPDATER: "1", EIGEN_RELEASE_URL: `file://${releaseFile}`, EIGEN_RELEASE_CHECK_MS: "2000", EIGEN_ALLEEN_FACTOR: "0.005", EIGEN_UPDATE_HEALTH_MS: "30000", EIGEN_UPDATE_TIMEOUT_MS: "120000" });
  const h = await startFirstNode(base, { autoReplaceAfterMin: 60 }), dirA = path.join(h.first.dir, "data"), url = `http://127.0.0.1:${h.first.http}`;
  t.after(() => killAll(h));
  await waitFor("3 servers klaar", () => (readDb(dirA, (d) => d.prepare("SELECT COUNT(*) FROM nodes WHERE status='ready'").pluck().get() as number) ?? 0) === 3, 120_000, 500);
  await zetWachtwoord(h, PW);
  const token = (await waitFor("inloggen", async () => { const r = await api(url, "/api/login", { method: "POST", body: { password: PW } }); return r.status === 200 && r; })).json.token as string;
  const status = async () => (await api(url, "/api/cluster/status", { token })).json;
  await waitFor("versies bekend", async () => { const n = Object.values((await status()).update.nodes); return n.length === 3 && n.every((x: any) => x.version === "1.0.0.1" && x.updater); }, 60_000, 500);
  const stil = readDb(dirA, (d) => d.prepare("SELECT id FROM nodes WHERE kind='data' AND id != 'n-first'").pluck().get() as string)!;

  // Bevroren: bewaker en cloud allebei, zoals een server die niet meer antwoordt.
  process.kill(-pidOf(h, stil)!, "SIGSTOP");
  await waitFor("schrijven kan nog", async () => (await api(url, "/api/events", { token, method: "POST", body: { title: "Tijdens de storing", start: Date.UTC(2026, 11, 26, 9), end: Date.UTC(2026, 11, 26, 10) } })).status === 200);
  await waitFor("hij is echt stil", async () => { const n = (await status())?.nodes?.find((x: any) => x.id === stil); return n && Date.now() - n.lastContact > 31_000; }, 60_000, 500);
  release("1.0.0.2", 3);
  await waitFor("eerst wachten, met uitleg", async () => (await status()).update.wacht?.op.length === 1, 30_000, 200);

  const na = await waitFor("de werkende servers op 1.0.0.2", async () => { const s = await status().catch(() => null); return s?.jobs?.some((x: any) => x.type === "update" && x.status === "done") && s; }, 120_000, 500);
  assert.equal(na.update.nodes["n-first"].version, "1.0.0.2");
  assert.equal(na.nodes.find((n: any) => n.id === stil)?.status, "ready", "de stille server is niet vervangen of gewist");
  assert.ok(na.events.some((e: any) => /volgt zodra hij weer antwoordt/.test(e.message)));
  assert.deepEqual(na.update.volgt?.length, 1);
  assert.equal(readDb(dirA, (d) => d.prepare("SELECT COUNT(*) FROM meldingen WHERE soort = 'cloud.server' AND titel LIKE '%even weg voor een update'").pluck().get()), 1);

  process.kill(-pidOf(h, stil)!, "SIGCONT");
  await waitFor("de stille server volgt vanzelf", async () => { const s = await status().catch(() => null); return s?.update?.nodes?.[stil]?.version === "1.0.0.2" && !s.update.running; }, 120_000, 500);
  const dirB = nodeDirs(h)[stil];
  await waitFor("en heeft alles", () => readDb(dirB, (d) => d.prepare("SELECT COUNT(*) FROM events WHERE title = 'Tijdens de storing'").pluck().get()) === 1);

  // Nu andersom: 1.0.0.2 legt een server stil en de eigenaar wil terug. Ook daar houdt de stille server niets tegen.
  await waitFor("terug te kiezen", async () => (await status()).update.terug[0]?.version === "1.0.0.1", 60_000, 500);
  process.kill(-pidOf(h, stil)!, "SIGSTOP");
  await waitFor("weer stil", async () => (await status().catch(() => null))?.update.stil.length === 1, 60_000, 500);
  await waitFor("teruggaan begint", async () => (await api(url, "/api/cluster/terug", { token, method: "POST", body: { version: "1.0.0.1" } })).status === 200, 30_000, 1000);
  await waitFor("de werkende servers terug", async () => { const s = await status().catch(() => null); return s?.update?.nodes?.["n-first"]?.version === "1.0.0.1" && !s.update.running; }, 120_000, 500);
  const los = await status();
  assert.equal(los.update.teruggegaan.van, "1.0.0.2");
  assert.equal(los.nodes.find((n: any) => n.id === stil)?.status, "ready", "niet vervangen of gewist");
  assert.equal((await api(url, "/api/events", { token, method: "POST", body: { title: "Na het teruggaan", start: Date.UTC(2026, 11, 26, 9), end: Date.UTC(2026, 11, 26, 10) } })).status, 200);
  process.kill(-pidOf(h, stil)!, "SIGCONT");
  await waitFor("de stille server gaat ook terug", async () => { const s = await status().catch(() => null); return s?.update?.nodes?.[stil]?.version === "1.0.0.1" && !s.update.running; }, 120_000, 500);
  await waitFor("en heeft weer alles", () => readDb(dirB, (d) => d.prepare("SELECT COUNT(*) FROM events WHERE title = 'Na het teruggaan'").pluck().get()) === 1);
  assert.equal((await status()).update.available, "1.0.0.2", "het bijwerken wacht nog steeds");
});
