/**
 * Fase 3: servers van klanten van de Dienst ook bij UpCloud en Hetzner, via de serverproxy (src/broker/servers.ts).
 * Tegen een nep-Hetzner/-UpCloud (test/helpers/fake-servers.ts) en nep-Scaleway; de echte adapters van het cluster
 * praten met de proxy zoals ze met de aanbieder zelf zouden praten.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { loadConfig } from "../src/broker/config.js";
import { createBroker } from "../src/broker/app.js";
import { saveKit } from "../src/broker/provision.js";
import { patchState, getOrder, orderState } from "../src/broker/db.js";
import { suspendOrder, resumeOrder, projectServers } from "../src/broker/ops.js";
import { runGuard } from "../src/broker/guard.js";
import * as pl from "../src/broker/placement.js";
import { getAdapter } from "../src/cluster/adapters.js";
import { applyKit, type Kit } from "../src/console/extras.js";
import { freePort } from "./helpers/cluster.js";
import { fakeUpstream } from "./helpers/broker-fakes.js";
import { fakeServers } from "./helpers/fake-servers.js";
import { writeSecrets } from "../src/broker/invoer.js";
import { maakServer } from "../src/cluster/voorraad.js";

test("Dienst: servers bij UpCloud en Hetzner via de serverproxy, per klant afgeschermd", { timeout: 60_000 }, async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "dienst-servers-"));
  const up = fakeUpstream();
  const fake = fakeServers();
  const U = `http://127.0.0.1:${await up.listening}`;
  const F = `http://127.0.0.1:${await fake.listening}`;
  const port = await freePort();
  const PUBLIC = `http://127.0.0.1:${port}`;
  // Een gemengde bundel: gegevens bij Hetzner en UpCloud, de witness bij Scaleway.
  fs.writeFileSync(path.join(dir, "bundles.json"), JSON.stringify({ bundles: [{
    id: "gemengd", title: "Gemengd", monthly: { value: "19.95" },
    placement: [
      { provider: "hetzner", region: "fsn1", size: "cx23", kind: "data" },
      { provider: "upcloud", region: "nl-ams1", size: "2xCPU-4GB", kind: "data" },
      { provider: "scaleway", region: "fr-par-1", size: "DEV1-S", kind: "witness" },
    ],
    storage: [{ region: "nl-ams", purpose: "replica" }, { region: "fr-par", purpose: "backup" }],
  }] }));
  const cfg = loadConfig({
    BROKER_DATA_DIR: dir, BROKER_PORT: String(port), BROKER_PUBLIC_URL: PUBLIC, BROKER_LOOP_MS: "600000",
    SCW_SECRET_KEY: "scw-org-geheim", SCW_ORGANIZATION_ID: "org-1", SCW_API_URL: `${U}/scw`,
    HETZNER_TOKEN: "dienst-token", HETZNER_API_URL: `${F}/hz`, UPCLOUD_TOKEN: "dienst-token", UPCLOUD_API_URL: `${F}/upc`,
  });
  const b = await createBroker(cfg, { zonderSlot: true });
  await b.app.listen({ port, host: "127.0.0.1" });
  t.after(async () => { await b.close(); await up.close(); await fake.close(); fs.rmSync(dir, { recursive: true, force: true }); });
  const ctx = b.ctx;

  // ── Aanbod: alle drie de aanbieders, met formaten (en prijzen bij Hetzner) ──
  const opts = await pl.placementOptions(ctx);
  assert.deepEqual(opts.providers.map((p) => [p.id, p.ready, p.error]), [["scaleway", true, null], ["upcloud", true, null], ["hetzner", true, null], ["ovh", false, "Koppel eerst je account bij OVHcloud"]]);
  assert.deepEqual(opts.providers[2].regions.find((r) => r.id === "fsn1")!.sizes!.map((s) => [s.size, s.monthly]), [["cx23", 4], ["cx33", 7]]);
  const sizes = await pl.placementSizes(ctx);
  assert.deepEqual(pl.checkPlacement([
    { provider: "hetzner", region: "fsn1", size: "CX23", kind: "data" },
    { provider: "upcloud", region: "nl-ams1", size: "2xcpu-4gb", kind: "data" },
    { region: "fr-par-1", size: "dev1-s", kind: "witness" },
  ], sizes, pl.providerReady(ctx)), [
    { provider: "hetzner", region: "fsn1", size: "cx23", country: "DE", kind: "data" },
    { provider: "upcloud", region: "nl-ams1", size: "2xCPU-4GB", country: "NL", kind: "data" },
    { provider: "scaleway", region: "fr-par-1", size: "DEV1-S", country: "FR", kind: "witness" },
  ], "formaatnamen zoals de aanbieder ze schrijft");
  assert.throws(() => pl.checkPlacement([{ provider: "upcloud", region: "us-nyc1", size: "1xCPU-1GB", kind: "data" }], sizes), /kies een regio van UpCloud/, "alleen Europese regio's");
  assert.throws(() => pl.checkPlacement([{ provider: "hetzner", region: "fsn1", size: "cx23", kind: "data" }], sizes, (p) => p !== "hetzner"), /vul eerst het Hetzner-token/);

  // ── Een bestelling die klaarstaat (zoals na provisionOrder) ──
  const mk = (id: string, domain: string) => {
    ctx.db.prepare("INSERT INTO customers (id, email, created_at) VALUES (?, ?, ?)").run(`c-${id}`, `${id}@klant.test`, Date.now());
    ctx.db.prepare("INSERT INTO orders (id, customer_id, bundle, domain, domain_mode, status, amount, state, created_at) VALUES (?, ?, 'gemengd', ?, 'own', 'ready', '19.95', '{}', ?)").run(id, `c-${id}`, domain, Date.now());
    writeSecrets(ctx, id, { apiKey: { accessKey: "SCWACCESS", secretKey: "scw-klant-geheim" }, dnsToken: "d".repeat(64) });
    patchState(ctx.db, id, { projectId: `proj-${id}` });
    return saveKit(ctx, id);
  };
  const kit = mk("aaaa000000000001", "vanes.nl");
  assert.deepEqual(kit.provider, { id: "scaleway", fields: { secretKey: "scw-klant-geheim", projectId: "proj-aaaa000000000001" } }, "oudere consoles houden Scaleway");
  assert.deepEqual(kit.providers.map((p) => [p.id, p.fields.api ?? null]), [["scaleway", null], ["hetzner", `${PUBLIC}/v1/servers/hetzner`], ["upcloud", `${PUBLIC}/v1/servers/upcloud`]], "in de volgorde van de bundel");
  const token = kit.providers[1].fields.token;
  assert.match(token, /^[0-9a-f]{64}$/);
  assert.equal(kit.providers[2].fields.token, token, "één token voor de proxy");
  assert.equal(saveKit(ctx, "aaaa000000000001").providers[1].fields.token, token, "opnieuw samenstellen houdt hetzelfde token");
  assert.ok(!JSON.stringify(kit).includes("dienst-token"), "het token van de Dienst gaat nooit naar de klant");
  const other = mk("bbbb000000000002", "ander.nl").providers[1].fields.token;

  // De console neemt alle aanbieders over.
  const c: any = { domain: "vanes.nl", providers: {}, policy: {}, console: {} };
  await applyKit(c, kit as unknown as Kit, async () => ({ ok: true, steps: [], name: "s3" }));
  assert.deepEqual(Object.keys(c.providers).sort(), ["hetzner", "scaleway", "upcloud"]);
  assert.equal(c.providers.hetzner.api, `${PUBLIC}/v1/servers/hetzner`);

  // ── Hetzner via de proxy, met de echte adapter ──
  const hzA = getAdapter("hetzner")!.servers!;
  const hz = hzA.create(c.providers.hetzner);
  const spec = { cluster: "vanes", kind: "data" as const, userData: "#!/bin/bash\necho hoi" };
  const s1 = await hz.create({ ...spec, nodeId: "n1", region: "fsn1", size: "cx23" });
  assert.ok(s1.serverId && s1.ipv4);
  const made = fake.hz.get(s1.serverId)!;
  assert.deepEqual(made.labels, { cluster: "vanes", node: "n1", kind: "data", "eigen-order": "aaaa000000000001" }, "de proxy zet het label van de bestelling");
  assert.equal(fake.calls.filter((x) => x.path.startsWith("/hz")).every((x) => x.auth === "Bearer dienst-token"), true);
  await assert.rejects(hz.create({ ...spec, nodeId: "n2", region: "nbg1", size: "cx23" }), /Deze plek hoort niet bij je bundel/);
  await assert.rejects(hz.create({ ...spec, nodeId: "n2", region: "fsn1", size: "cx33" }), /hoort niet bij je bundel/);
  // Een server van een andere klant (in hetzelfde account van de Dienst) is onzichtbaar en onaantastbaar.
  const hzOther = hzA.create({ token: other, api: `${PUBLIC}/v1/servers/hetzner` });
  const s9 = await hzOther.create({ ...spec, cluster: "ander", nodeId: "n1", region: "fsn1", size: "cx23" });
  assert.deepEqual((await hz.list("vanes")).map((x) => x.nodeId), ["n1"]);
  assert.deepEqual(await hz.list("ander"), [], "ook niet met het clusterlabel van de ander");
  await hz.destroy(s9.serverId);
  assert.ok(fake.hz.has(s9.serverId), "verwijderen van andermans server doet niets");
  await hz.setPtr!(s1, "mail.vanes.nl");
  assert.equal(made.ptr, "mail.vanes.nl");
  await assert.rejects(hz.setPtr!(s1, "mail.google.com"), /Reverse DNS alleen onder vanes.nl/);
  // Niet meer dan de bundel (1 bij Hetzner) plus 2 reserve.
  await hz.create({ ...spec, nodeId: "n2", region: "fsn1", size: "cx23" });
  await hz.create({ ...spec, nodeId: "n3", region: "fsn1", size: "cx23" });
  await assert.rejects(hz.create({ ...spec, nodeId: "n4", region: "fsn1", size: "cx23" }), /je bundel staat er 1 toe \(plus 2 tijdens verhuizen\)/);
  // Heeft Hetzner er even geen over, dan hoort de cloud van de klant dat ook als Hetzner het met een 5xx zegt.
  await hz.destroy((await hz.list("vanes")).find((x) => x.nodeId === "n3")!.serverId);
  for (const status of [412, 503]) { fake.op.set("fsn1", status); await assert.rejects(maakServer({ provider: "hetzner", region: "fsn1" }, () => hz.create({ ...spec, nodeId: "n3", region: "fsn1", size: "cx23" })), /geen servers van dit formaat over/); }
  fake.op.clear();
  // Velden die de klant niet hoort te sturen, gaan niet door.
  const raw = await fetch(`${PUBLIC}/v1/servers/hetzner/servers`, { method: "POST", headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
    body: JSON.stringify({ name: "x", server_type: "cx23", location: "fsn1", image: "mijn-snapshot", user_data: "" }) });
  assert.equal(raw.status, 400);
  assert.deepEqual((await hzA.fetchSizes(c.providers.hetzner, "fsn1")).map((x) => x.size), ["cx23", "cx33"], "formaten via de proxy");
  assert.deepEqual((await hzA.check!(c.providers.hetzner)).map((x) => [x.id, x.ok]), [["login", true], ["servers", true], ["sizes", true], ["rights", null]]);
  assert.equal((await fetch(`${PUBLIC}/v1/servers/hetzner/servers`, { headers: { authorization: `Bearer ${"0".repeat(64)}` } })).status, 401);
  assert.equal((await fetch(`${PUBLIC}/v1/servers/hetzner/ssh_keys`, { headers: { authorization: `Bearer ${token}` } })).status, 404, "verder niets van het account van de Dienst");
  for (const id of [...fake.hz.values()].filter((s) => s.labels.node !== "n1" && s.labels["eigen-order"] === "aaaa000000000001").map((s) => String(s.id))) await hz.destroy(id);

  // ── UpCloud via de proxy ──
  const upA = getAdapter("upcloud")!.servers!;
  const upc = upA.create(c.providers.upcloud);
  const u1 = await upc.create({ ...spec, nodeId: "n2", region: "nl-ams1", size: "2xCPU-4GB" });
  const um = fake.upc.get(u1.serverId)!;
  assert.equal(fake.calls.findLast((c) => c.method === "POST" && c.path === "/upc/server")!.body.server.storage_devices.storage_device[0].storage, fake.templates[0].uuid, "alleen de openbare template");
  assert.deepEqual(um.labels.label.find((l: any) => l.key === "eigen-order"), { key: "eigen-order", value: "aaaa000000000001" });
  assert.equal(um.login_user.create_password, "no");
  assert.deepEqual((await upc.list("vanes")).map((x) => x.nodeId), ["n2"]);
  await assert.rejects(upc.create({ ...spec, nodeId: "n5", region: "de-fra1", size: "2xCPU-4GB" }), /hoort niet bij je bundel/);
  const privé = await fetch(`${PUBLIC}/v1/servers/upcloud/server`, { method: "POST", headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
    body: JSON.stringify({ server: { zone: "nl-ams1", plan: "2xCPU-4GB", title: "x", hostname: "x.vanes", user_data: "", storage_devices: { storage_device: [{ action: "clone", storage: fake.templates[1].uuid, size: 25 }] } } }) });
  assert.equal(privé.status, 403, "geen kopie van een schijf van de Dienst");
  const acc = await (await fetch(`${PUBLIC}/v1/servers/upcloud/account`, { headers: { authorization: `Bearer ${token}` } })).json();
  assert.ok(!JSON.stringify(acc).includes("dienst-hoofdaccount"), "het account van de Dienst blijft verborgen");
  assert.deepEqual((await upA.check!(c.providers.upcloud)).map((x) => [x.id, x.ok]), [["login", true], ["servers", true], ["sizes", true], ["rights", null]]);

  // ── Beheer: bewaker en opschorten zien alle aanbieders ──
  const o = getOrder(ctx.db, "aaaa000000000001")!;
  const all = await projectServers(ctx, o);
  assert.deepEqual(all.map((x) => [x.provider, x.zone, x.state]).sort(), [["hetzner", "fsn1", "running"], ["upcloud", "nl-ams1", "running"]].sort().map((x) => x) as any, "Hetzner start als initializing: telt als draaiend");
  assert.deepEqual(await runGuard(ctx), [], "binnen de bundel");
  await suspendOrder(ctx, o.id);
  assert.equal(orderState(getOrder(ctx.db, o.id)!).serverTokenHash, null);
  assert.equal(made.status, "off");
  assert.equal(um.state, "stopped");
  assert.equal((await fetch(`${PUBLIC}/v1/servers/hetzner/servers`, { headers: { authorization: `Bearer ${token}` } })).status, 401, "opgeschort: geen toegang meer");
  await resumeOrder(ctx, o.id);
  const { readKit } = await import("../src/broker/provision.js");
  const fresh = readKit(ctx, getOrder(ctx.db, o.id)!)!.providers[2].fields.token;
  assert.notEqual(fresh, token, "hervat: nieuw token in het pakket");
  assert.equal((await fetch(`${PUBLIC}/v1/servers/hetzner/servers`, { headers: { authorization: `Bearer ${fresh}` } })).status, 200);

  // Zonder token bij de Dienst: duidelijke fout bij het samenstellen van het pakket.
  ctx.cfg.upcloud.token = "";
  assert.throws(() => saveKit(ctx, o.id), /De Dienst heeft nog geen UpCloud-token/);
});
