/** Een update met proefdraaien, met echte servers: valt de reserve weg, dan blijft alles op de vorige versie; gaat het goed, dan volgt de hoofdserver. */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { api, killAll, nodeDirs, readDb, startFirstNode, waitFor, zetWachtwoord, servers } from "./helpers/cluster.js";

const base = fs.mkdtempSync(path.join(os.tmpdir(), "eigen-proef-")), uitgave = path.join(base, "release.json"), PW = "slakkenhuis-geheim";
const release = (v: string) => fs.writeFileSync(uitgave, JSON.stringify({ version: v, image: `lokaal@sha256:${v.at(-1)!.repeat(64)}`, caddyImage: null }));

test("proefdraaien: de reserve leidt met de nieuwe versie terwijl de hoofdserver als vangnet wacht", { skip: process.env.SKIP_CLUSTER === "1", timeout: 480_000 }, async (t) => {
  release("1.0.0.1");
  Object.assign(process.env, { EIGEN_VERSION: "1.0.0.1", EIGEN_LOCAL_UPDATER: "1", EIGEN_RELEASE_URL: `file://${uitgave}`, EIGEN_RELEASE_CHECK_MS: "3000", EIGEN_UPDATE_HEALTH_MS: "15000", EIGEN_UPDATE_TIMEOUT_MS: "120000" });
  const h = await startFirstNode(base, { autoReplaceAfterMin: 10 });
  t.after(() => killAll(h));
  const eerste = `http://127.0.0.1:${h.first.http}`;
  await waitFor("3 servers klaar", () => (readDb(path.join(h.first.dir, "data"), (d) => d.prepare("SELECT COUNT(*) AS n FROM nodes WHERE status = 'ready'").get() as { n: number })?.n ?? 0) === 3, 120_000, 1000);
  await zetWachtwoord(h, PW);
  const token = (await waitFor("inloggen", async () => { const r = await api(eerste, "/api/login", { method: "POST", body: { password: PW } }); return r.status === 200 && r; })).json.token as string;
  const stuur = (p: string, body: object) => waitFor(p, async () => { const r = await api(eerste, p, { method: "POST", token, body }).catch(() => null); return r && r.status < 500 && r; }, 60_000, 1000);
  const stand = async () => { const r = await api(eerste, "/api/cluster/status", { token }).catch(() => null); return r?.status === 200 ? r.json : null; };
  const overal = (s: any, v: string) => Object.values(s.update.nodes).length === 3 && Object.values(s.update.nodes).every((n: any) => n.version === v);
  await waitFor("versies bekend", async () => { const s = await stand(); return s && overal(s, "1.0.0.1"); }, 60_000, 1000);
  assert.equal((await stuur("/api/cluster/proef", { keuze: "door" })).status, 409, "er loopt nog niets");
  assert.equal((await stuur("/api/cluster/hoofd", { nodeId: "n-first" })).status, 200);
  assert.equal((await stuur("/api/cluster/update", { mode: "melden", plan: { proef: 10 } })).status, 200);
  release("1.0.0.2");
  const naarProef = async () => {
    assert.equal((await stuur("/api/cluster/update", { now: true })).status, 200);
    const s = await waitFor("de reserve draait proef", async () => { const x = await stand(); return x?.update.running?.proef && x; }, 180_000, 1000);
    assert.notEqual(s.leader, "n-first"); assert.equal(s.update.current, "1.0.0.2", "de reserve leidt met de nieuwe versie");
    assert.equal(s.update.nodes["n-first"].version, "1.0.0.1", "de hoofdserver staat nog op de vorige");
    return s;
  };

  await t.test("de reserve valt weg: de hoofdserver neemt het over en alles gaat terug", async () => {
    const s = await naarProef(), reserve = Object.values(servers(base)).find((x) => x.nodeId === s.leader)!;
    const ev = await stuur("/api/events", { title: "Tijdens de proef", start: Date.UTC(2026, 10, 3, 9), end: Date.UTC(2026, 10, 3, 10) }); assert.equal(ev.status, 200, ev.text);
    process.kill(-reserve.pid, "SIGSTOP");
    try { await waitFor("de hoofdserver leidt weer", async () => (await stand())?.leader === "n-first", 60_000, 500); } finally { process.kill(-reserve.pid, "SIGCONT"); }
    const na = await waitFor("alles op de vorige versie", async () => { const x = await stand(); return x && !x.update.running && overal(x, "1.0.0.1") && x; }, 180_000, 1000);
    assert.equal(na.leader, "n-first"); assert.ok(na.update.failed.proef); assert.equal(na.update.failed.version, "1.0.0.2"); assert.equal(na.update.available, "1.0.0.2");
    const evs = (await api(eerste, `/api/events?from=${Date.UTC(2026, 10, 1)}&to=${Date.UTC(2026, 10, 30)}`, { token })).json;
    assert.deepEqual(evs.map((e: any) => e.title), ["Tijdens de proef"], "wat er tijdens de proef bij kwam blijft");
  });

  await t.test("het gaat goed: de hoofdserver volgt en leidt daarna weer", async () => {
    await naarProef(); assert.equal((await stuur("/api/cluster/proef", { keuze: "door" })).status, 200);
    const na = await waitFor("alles op de nieuwe versie", async () => { const x = await stand(); return x && !x.update.running && overal(x, "1.0.0.2") && x; }, 180_000, 1000);
    assert.equal(na.leader, "n-first"); assert.equal(na.update.failed, null);
    const eerder = (await api(eerste, "/api/cluster/voortgang", { token })).json.eerder, soorten = eerder[0].stappen.map((x: any) => x.soort).join(" ");
    assert.match(soorten, /wissel proef server.* terug/, "het proefdraaien is een eigen stap"); assert.ok(eerder[0].ok && eerder.some((u: any) => !u.ok && u.fout));
  });
});
