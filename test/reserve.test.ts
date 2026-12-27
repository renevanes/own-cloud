/** Een reserve aanzetten: de cloud zelf (echte processen, lokale aanbieder) en de kant van "Mijn cloud" (nagebootste Scaleway). */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { adminProof, BACKUP_ROUTE } from "../src/cluster/admin.js";
import { DEFAULT_POLICY, keysFor } from "../src/cluster/config.js";
import type { ReserveOpdracht } from "../src/cluster/reserve.js";
import { fakeScaleway, SCW } from "./helpers/fake-scaleway.js";
import { fakeServers } from "./helpers/fake-servers.js";
import { api, killAll, startFirstNode, waitFor } from "./helpers/cluster.js";

const base = fs.mkdtempSync(path.join(os.tmpdir(), "reserve-"));
process.env.DATA_DIR = path.join(base, "console");

test("reserve: één server wordt hoofdcloud, reserve en getuige", { skip: process.env.SKIP_CLUSTER === "1", timeout: 180_000 }, async (t) => {
  const h = await startFirstNode(path.join(base, "cluster"), { minDataNodes: 1, witnesses: 0, placement: [] });
  t.after(() => killAll(h));
  const url = `http://127.0.0.1:${h.first.http}`, hoofd = h.cfg.masterKey!;
  const plek = (region: string, kind: "data" | "witness") => ({ provider: "local", region, size: "s", country: region === "ams" ? "NL" : "DE", kind });
  const reserve: ReserveOpdracht = { providers: { local: h.cfg.providers.local }, size: "klein", policy: { minDataNodes: 2, witnesses: 1, autoReplaceAfterMin: 1440, placement: [plek("ams", "data"), plek("fra", "data"), plek("fra", "witness")] } };
  const stuur = (r: unknown, proof = adminProof(hoofd, { reserve: r })) => api(url, BACKUP_ROUTE, { method: "POST", body: { reserve: r, proof } });
  await waitFor("leider", async () => (await stuur({}).catch(() => null))?.status === 200, 60_000);
  assert.equal((await stuur(reserve, adminProof("00".repeat(32), { reserve }))).status, 403, "alleen met de hoofdsleutel");
  assert.equal((await stuur({ ...reserve, policy: { ...reserve.policy, placement: [{ ...plek("ams", "data"), provider: "vreemd" }] } })).json.ok, false, "geen aanbieder zonder sleutel");
  const eerste = await stuur(reserve);
  assert.deepEqual([eerste.json.ok, eerste.json.klaar], [true, false]);
  const klaar = await waitFor("reserve klaar", async () => { const r = await stuur(reserve); return r.json?.klaar && r.json; }, 120_000, 1000);
  assert.deepEqual(klaar.servers.map((s: { kind: string }) => s.kind).sort(), ["data", "data", "witness"]);
  assert.equal(klaar.servers.length, 3, "opnieuw vragen maakt geen extra servers");

  // Een andere plek voor de getuige: hij verhuist, de rest blijft staan.
  const elders: ReserveOpdracht = { ...reserve, policy: { ...reserve.policy, placement: [...reserve.policy.placement.slice(0, 2), { ...plek("hel", "witness"), country: "FI" }] } };
  assert.equal((await stuur(elders)).json.klaar, false, "pas klaar als hij verhuisd is");
  const verhuisd = await waitFor("getuige verhuisd", async () => { const r = await stuur(elders).catch(() => null); return r?.json?.klaar && r.json; }, 120_000, 1000);
  assert.deepEqual(verhuisd.servers.map((s: { kind: string; region: string }) => s.kind === "witness" ? s.region : s.kind).sort(), ["data", "data", "hel"]);

  // Van hoofdcloud wisselen met een ondertekende opdracht, zoals 'overname-proef' doet.
  const hoofdOpdracht = (x: { id?: string }, proof = adminProof(hoofd, { hoofd: x })) => api(url, BACKUP_ROUTE, { method: "POST", body: { hoofd: x, proof } });
  assert.equal((await hoofdOpdracht({}, adminProof("00".repeat(32), { hoofd: {} }))).status, 403);
  // Net na het verhuizen schrijft de leider nog; de andere server loopt dan even een wijziging achter.
  const ander = await waitFor("de andere dataserver is bij", async () => { const stand = (await hoofdOpdracht({})).json, x = stand?.servers?.find((s: any) => s.kind === "data" && s.id !== stand.hoofd); return x?.bij && x; }, 30_000);
  await waitFor("andere hoofdcloud", async () => { const r = await hoofdOpdracht({}).catch(() => null); if (r?.json?.hoofd === ander.id) return true; if (r?.status === 200) await hoofdOpdracht({ id: ander.id }).catch(() => null); return false; }, 60_000, 2000);
});

test("reserve: eigen sleutel voor servers, plaatsen met prijs, en dan de opdracht", async (t) => {
  const scw = fakeScaleway();
  process.env.EIGEN_SCW_API = `http://127.0.0.1:${await scw.listening}`;
  t.after(async () => { await scw.close(); delete process.env.EIGEN_SCW_API; });
  const { zetReserveAan } = await import("../src/console/reserve.js");
  const { verifyAdminProof } = await import("../src/cluster/admin.js");
  const { FsStore } = await import("../src/cluster/stores.js");
  const masterKey = "ab".repeat(32), dir = path.join(base, "opslag"), regels: string[] = [], gevraagd: any[] = [];
  const c = { cluster: "mijn-cloud", masterKey, stores: [{ name: "a", type: "fs", purpose: "backup", dir }], providers: {}, policy: { ...DEFAULT_POLICY, minDataNodes: 1, witnesses: 0 } } as any;
  const doe = (reserve = { provider: "scaleway", region: "fr-par-1", velden: {} as Record<string, string> }) => zetReserveAan({
    c, masterKey, geheim: SCW.secretKey, project: "proj-1", hoofdRegio: "nl-ams-1", size: "DEV1-S", reserve, getuige: { provider: "scaleway", region: "pl-waw-1", velden: {} },
    log: (s) => regels.push(s), wachtMs: 1, maxWachtMs: 5000,
    vraag: async (body: any) => { gevraagd.push(body); return { status: 200, json: { ok: true, klaar: gevraagd.length % 2 === 0 } }; },
  });
  await doe();
  const { reserve, proof } = gevraagd[0];
  assert.ok(verifyAdminProof(masterKey, { reserve }, proof));
  assert.deepEqual(reserve.policy.placement.map((p: any) => [p.region, p.size, p.kind]), [["nl-ams-1", "DEV1-S", "data"], ["fr-par-1", "DEV1-S", "data"], ["pl-waw-1", "DEV1-S", "witness"]]);
  assert.notEqual(reserve.providers.scaleway.secretKey, SCW.secretKey, "de sleutel van de eigenaar komt niet op de server");
  assert.deepEqual(scw.st.policies[0].rules, [{ permission_set_names: ["InstancesFullAccess", "BlockStorageFullAccess"], project_ids: ["proj-1"] }]);
  assert.ok(fs.existsSync(path.join(dir, "admin-config.enc")) && new FsStore(c.stores[0]) && keysFor(c).manifest);
  await doe();
  // De reserve bij een ander bedrijf: die sleutel gaat mee, de rest blijft gelijk.
  const upc = fakeServers("up-tok");
  process.env.EIGEN_UPCLOUD_API = `http://127.0.0.1:${await upc.listening}/upc`;
  t.after(async () => { await upc.close(); delete process.env.EIGEN_UPCLOUD_API; });
  await doe({ provider: "upcloud", region: "de-fra1", velden: { token: "up-tok", disk: "50" } });
  const bijUp = gevraagd.at(-1).reserve;
  assert.deepEqual(bijUp.policy.placement.map((p: any) => [p.provider, p.region]), [["scaleway", "nl-ams-1"], ["upcloud", "de-fra1"], ["scaleway", "pl-waw-1"]]);
  assert.deepEqual(bijUp.providers.upcloud, { token: "up-tok", disk: "50" });
  assert.equal(scw.st.keys.length, 1, "nog eens: dezelfde sleutel");
  assert.ok(!regels.join("\n").includes(SCW.secretKey));
});

test("verbruik-lezen: een los beleid met alleen lezen erbij, en het oude beleid blijft zoals het is", async (t) => {
  const scw = fakeScaleway(); process.env.EIGEN_SCW_API = `http://127.0.0.1:${await scw.listening}`;
  t.after(async () => { await scw.close(); delete process.env.EIGEN_SCW_API; });
  const { laatVerbruikLezen } = await import("../src/console/rekeninglezen.js"), { APP } = await import("../src/console/reserve.js");
  const regels: string[] = [], oud = { id: "pol-0", name: APP, application_id: "app-9", rules: [{ permission_set_names: ["InstancesFullAccess"], project_ids: ["proj-1"] }] };
  const doe = (cloud: string | undefined = "cloud-sleutel") => laatVerbruikLezen({ geheim: SCW.secretKey, project: "proj-1", cloud, app: APP, log: (s) => regels.push(s), wachtMs: 1 });
  scw.st.keys.push({ access_key: "SCWCLOUD", secret_key: "cloud-sleutel" }); scw.st.policies.push(oud);
  await assert.rejects(laatVerbruikLezen({ geheim: SCW.secretKey, project: "proj-1", cloud: undefined, app: APP, log: () => {}, wachtMs: 1 }), /niets veranderd/);
  await assert.rejects(doe(), /eigen toepassing/); assert.equal(scw.st.policies.length, 1);
  scw.st.apps.push({ id: "app-9", name: APP }); await doe(); await doe();
  assert.deepEqual(scw.st.policies.map((x) => x.rules), [oud.rules, [{ permission_set_names: ["BillingReadOnly"], organization_id: "org-1" }]]);
  assert.match(regels[0], /nu lezen/); assert.match(regels[1], /al lezen/); assert.ok(!regels.join().includes("sleutel-"));
});
