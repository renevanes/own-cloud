/** Bijwerken met een tijdelijke extra server, met echte processen: één server zonder reserve blijft bereikbaar, en de extra servers verdwijnen weer. */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { api, killAll, startFirstNode, waitFor, zetWachtwoord } from "./helpers/cluster.js";
import { magWeer, plekVoor } from "../src/cluster/extraserver.js";

const base = fs.mkdtempSync(path.join(os.tmpdir(), "eigen-extra-")), uitgave = path.join(base, "release.json"), PW = "slakkenhuis-geheim";
const release = (v: string) => fs.writeFileSync(uitgave, JSON.stringify({ version: v, image: `lokaal@sha256:${v.at(-1)!.repeat(64)}`, caddyImage: null }));

test("waar de extra server komt, en hooguit eens per week", () => {
  const rij = (id: string, provider: string) => ({ id, provider, region: "r", size: "s", country: "NL", kind: "data" }), hoofd = rij("a", "scaleway") as any;
  const svc: any = { cfg: { providers: { scaleway: {}, upcloud: {}, hetzner: {} } }, nodes: () => [hoofd, rij("f", "upcloud")], getSetting: () => String(Date.now() - 6 * 864e5),
    policy: () => ({ placement: [{ provider: "scaleway", region: "x", size: "s" }, { provider: "upcloud", region: "x", size: "s" }, { provider: "hetzner", region: "y", size: "s" }, { provider: "hetzner", region: "w", size: "s", kind: "witness" }] }) };
  assert.equal(plekVoor(svc, "zelfde", hoofd)!.provider, "scaleway"); assert.deepEqual([plekVoor(svc, "ander", hoofd)!.provider, plekVoor(svc, "ander", hoofd)!.region], ["hetzner", "y"], "het liefst een cloud waar nog niets staat");
  assert.equal(plekVoor(svc, "", hoofd), null); assert.equal(plekVoor(svc, "zelfde", { ...hoofd, provider: "manual" }), null); assert.ok(!magWeer(svc, 7)); assert.ok(magWeer({ ...svc, getSetting: () => undefined }, 7));
});

test("één server: de extra server neemt het over tijdens het bijwerken en gaat daarna weg", { skip: process.env.SKIP_CLUSTER === "1", timeout: 480_000 }, async (t) => {
  release("1.0.0.1");
  Object.assign(process.env, { EIGEN_VERSION: "1.0.0.1", EIGEN_LOCAL_UPDATER: "1", EIGEN_RELEASE_URL: `file://${uitgave}`, EIGEN_RELEASE_CHECK_MS: "3000", EIGEN_UPDATE_HEALTH_MS: "15000", EIGEN_UPDATE_TIMEOUT_MS: "120000" });
  const h = await startFirstNode(base, { autoReplaceAfterMin: 10, minDataNodes: 1, witnesses: 0, placement: [{ provider: "local", region: "ams", size: "s", country: "NL" }] });
  t.after(() => killAll(h));
  const url = `http://127.0.0.1:${h.first.http}`;
  await waitFor("server klaar", async () => (await api(url, "/healthz")).status === 200, 60_000);
  await zetWachtwoord(h, PW);
  const token = (await waitFor("inloggen", async () => { const r = await api(url, "/api/login", { method: "POST", body: { password: PW } }); return r.status === 200 && r; })).json.token as string;
  const stand = async () => { const r = await api(url, "/api/cluster/status", { token }).catch(() => null); return r?.status === 200 ? r.json : null; };
  // De eerste server in deze proef is met de hand gemaakt; voor "een andere cloud" is dat genoeg.
  assert.equal((await api(url, "/api/cluster/update", { method: "POST", token, body: { mode: "melden", plan: { extra: "ander" } } })).status, 200);
  await waitFor("versie bekend", async () => (await stand())?.update.nodes["n-first"]?.version === "1.0.0.1", 60_000, 500);
  assert.equal((await api(url, "/api/events", { method: "POST", token, body: { title: "Ervoor", start: Date.UTC(2026, 10, 3, 9), end: Date.UTC(2026, 10, 3, 10) } })).status, 200);
  release("1.0.0.2");
  assert.equal((await api(url, "/api/cluster/update", { method: "POST", token, body: { now: true } })).status, 200);
  const na = await waitFor("bijgewerkt en opgeruimd", async () => { const s = await stand(), live = s?.nodes.filter((n: any) => !["removed", "failed"].includes(n.status)); return live?.length === 1 && s.update.nodes["n-first"]?.version === "1.0.0.2" && !s.update.running && s; }, 240_000, 1000);
  assert.equal(na.leader, "n-first"); assert.equal(na.nodes.filter((n: any) => n.status === "removed").length, 2, "een dataserver en een scheidsrechter, allebei weer weg");
  assert.equal(na.nodes.find((n: any) => n.id === "n-first").status, "ready"); assert.equal(na.update.failed, null);
  const zeg = na.events.map((e: any) => e.message).join("\n"); assert.match(zeg, /tijdelijke extra server/); assert.match(zeg, /Leiding naar n-/); assert.match(zeg, /gaat weer weg/);
  const evs = (await api(url, `/api/events?from=${Date.UTC(2026, 10, 1)}&to=${Date.UTC(2026, 10, 30)}`, { token })).json; assert.deepEqual(evs.map((e: any) => e.title), ["Ervoor"]);
});
