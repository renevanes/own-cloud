/** "Ergens anders verder" in de app, met de echte bundel en een echte aanbieder die is nagebootst: een nieuwe sleutel, een server met genoeg schijf, en de cloud begint daar. */
import assert from "node:assert/strict";
import { after, test } from "node:test";
import { keysFor } from "../src/cluster/config.js";
import { sealJson } from "../src/cluster/crypto.js";
import { lees } from "../src/cluster/opvolging.js";
import { makeStore } from "../src/cluster/stores.js";
import { fakeS3 } from "./helpers/fake-s3.js";
import { fakeScaleway, SCW } from "./helpers/fake-scaleway.js";
import { telefoon } from "./helpers/telefoonkern.js";
import { waitFor } from "./helpers/cluster.js";

const s3 = fakeS3(), scw = fakeScaleway(), nep = `http://127.0.0.1:${await s3.listening}`;
const tel = await telefoon({ EIGEN_SCW_API: `http://127.0.0.1:${await scw.listening}`, EIGEN_AANBIEDERS_URL: "http://127.0.0.1:1/", EIGEN_TEST_WACHT: "50" }, { "https://s3.nl-ams.scw.cloud": nep });
after(async () => { tel.stop(); await s3.close(); await scw.close(); });
const doe = async (method: string, pad: string, body?: unknown) => { const r = await tel.doe(method, pad, body); assert.equal(r.status, 200, `${pad}: ${r.text}`); return r.json; };
const mis = async (pad: string, body: unknown) => { const r = await tel.doe("POST", pad, body); assert.equal(r.status, 400, r.text); return r.json.error as string; };

test("op de telefoon: alles weg bij UpCloud, verder bij Scaleway", async () => {
  await doe("POST", "/api/setup/create", { domain: "verder.test", mailbox: "ik", appPassword: "mijn-cloud-wachtwoord", passphrase: "vier losse woorden hier" });
  await doe("POST", "/api/sterk/opslag", { id: "scaleway", plek: "nl-ams", doel: "backup", velden: SCW, bewaren: false });
  await waitFor("de opslag", async () => (await doe("GET", "/api/sterk")).bezig.klaar);
  const c = tel.kluis.c!, winkel = makeStore({ ...c.stores[0], endpoint: nep }), slot = keysFor(c).manifest!, gezien = Date.now() - 3600e3;
  assert.equal((await doe("GET", "/api/verder")).toestand, "leeg");
  const dood = { kind: "data", provider: "upcloud", region: "nl-ams1", country: "NL", ipv4: "127.0.0.1", clusterUrl: "http://127.0.0.1:1", status: "ready" };
  await winkel.put("manifest.enc", sealJson(slot, { cluster: c.cluster, state: "awake", term: 4, lastSeq: 9, updated: gezien, leader: "n-a", nodes: [{ id: "n-a", ...dood }, { id: "n-b", ...dood }], topology: [{ kind: "data", provider: "upcloud", region: "nl-ams1", size: "x" }], schijf: 120 }, "manifest"));

  const v = await doe("GET", "/api/verder"); assert.deepEqual([v.toestand, v.gezien, v.opslag[0].ok], ["weg", gezien, true]);
  assert.equal(v.aanbieders.find((a: { id: string }) => a.id === "upcloud").was, true); assert.equal(v.aanbieders.at(-1).id, "upcloud", "waar het misging staat achteraan");
  assert.match(await mis("/api/verder/plekken", { id: "scaleway" }), /Vul nog in/);
  assert.match(await mis("/api/verder/plekken", { id: "scaleway", velden: { secretKey: "verkeerd", projectId: "proj-1" } }), /Inloggen bij Scaleway lukt niet/); assert.equal(tel.kluis.c!.providers.scaleway, undefined, "een foute sleutel komt niet in de kluis");
  const p = await doe("POST", "/api/verder/plekken", { id: "scaleway", velden: { secretKey: SCW.secretKey, projectId: "proj-1" } }), ams = p.plekken.find((x: { id: string }) => x.id === "nl-ams-1");
  assert.deepEqual(ams.maten.map((m: { size: string; schijf: number }) => [m.size, m.schijf]), [["DEV1-S", 120], ["DEV1-L", 120]]); assert.ok(ams.maten[0].monthly > 8.98, "de grotere schijf telt mee in de prijs");
  assert.equal(tel.kluis.c!.providers.scaleway.secretKey, SCW.secretKey);

  await doe("POST", "/api/verder", { id: "scaleway", plek: "nl-ams-1", maat: "DEV1-S" });
  assert.equal(scw.st.servers.length, 1); const s = scw.st.servers[0]; assert.deepEqual([s.commercial_type, s.volumes[0].size, s.state], ["DEV1-S", 120e9, "running"]);
  const nu = tel.kluis.c!; assert.deepEqual([nu.policy.minDataNodes, nu.policy.witnesses, nu.policy.placement], [1, 0, [{ provider: "scaleway", region: "nl-ams-1", size: "DEV1-S", country: "NL", kind: "data", disk: 120 }]]);
  assert.equal((await lees([winkel], slot)).laatste!.node, nu.console.firstLaunch!.nodeId, "de oude cloud gaat op slot zodra hij terug is");
  assert.equal(tel.stand.bezig || !(await doe("GET", "/api/launch")).done, true); assert.match(await mis("/api/verder", { id: "scaleway", plek: "nl-ams-1", maat: "DEV1-S" }), /al gestart/);
  assert.equal(scw.st.servers.length, 1, "nooit twee");
});

test("lukt het bestellen niet, dan blijft de kluis zoals hij was", async () => {
  // Een andere telefoon met dezelfde stand, waar de aanbieder niets over heeft.
  const oud = structuredClone(tel.kluis.c!); oud.policy = { ...oud.policy, minDataNodes: 2, witnesses: 1, placement: [{ provider: "upcloud", region: "nl-ams1", size: "x", kind: "data" }] };
  const tel2 = await telefoon({ EIGEN_SCW_API: `http://127.0.0.1:${await scw.listening}`, EIGEN_AANBIEDERS_URL: "http://127.0.0.1:1/" }, { "https://s3.nl-ams.scw.cloud": nep });
  tel2.kluis.c = structuredClone(oud); scw.st.vol = true;
  try { const r = await tel2.doe("POST", "/api/verder", { id: "scaleway", plek: "nl-ams-1", maat: "DEV1-S" }); assert.equal(r.status, 400, r.text); assert.deepEqual(tel2.kluis.c!.policy, oud.policy); assert.equal(scw.st.servers.length, 1); } finally { scw.st.vol = false; tel2.stop(); }
});
