/**
 * Een cloud met een hoofdserver en een reserve, zonder scheidsrechter, en je eigen opslag die meestemt. Met echte servers en een nagebootste opslag.
 * De regels staan in opslag-stem.test.ts, en veel verkiezingen achter elkaar in opslag-verkiezing.test.ts.
 */
import { after, test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { api, killAll, nodeDirs, pidOf, readDb, startFirstNode, waitFor, zetWachtwoord, type Harness } from "./helpers/cluster.js";
import { fakeS3 } from "./helpers/fake-s3.js";

const PW = "vier losse woorden achterelkaar", basis = fs.mkdtempSync(path.join(os.tmpdir(), "opslag-cloud-")), s3 = fakeS3(); let h: Harness;
after(async () => { if (h) killAll(h); await s3.close(); fs.rmSync(basis, { recursive: true, force: true }); });

interface Stand { nodig: boolean; opslag: { aan: boolean; lijst: { id: string; stemt: boolean; er: boolean; getest: boolean; niet: string | null }[] } }

test("je opslag beslist mee: eerst de test, dan neemt de reserve het over, en zonder die opslag werkt alles ook", { timeout: 300_000 }, async () => {
  const endpoint = `http://127.0.0.1:${await s3.listening}`; s3.buckets.set("wolk", { lock: false, versioning: true, retentionDays: 0, objects: new Map() });
  h = await startFirstNode(basis, { minDataNodes: 2, witnesses: 0, autoReplaceAfterMin: 60 }, [
    { name: "scaleway-nl-ams", type: "s3", purpose: "replica", country: "NL", region: "nl-ams", endpoint, bucket: "wolk", accessKey: "a", secretKey: "s" }, { name: "backup-fi", type: "fs", purpose: "backup", country: "FI", dir: path.join(basis, "backup") }]);
  await waitFor("twee servers", () => (readDb(nodeDirs(h)["n-first"], (d) => d.prepare("SELECT COUNT(*) FROM nodes WHERE status = 'ready'").pluck().get() as number) ?? 0) === 2, 150_000, 500);
  await zetWachtwoord(h, PW);
  const adressen = readDb(nodeDirs(h)["n-first"], (d) => d.prepare("SELECT id, api_url FROM nodes WHERE kind = 'data'").all() as { id: string; api_url: string }[])!, reserve = adressen.find((x) => x.id !== "n-first")!, eerste = adressen.find((x) => x.id === "n-first")!;
  let hier = eerste.api_url; const token = (await waitFor("inloggen", async () => { const r = await api(hier, "/api/login", { method: "POST", body: { password: PW } }); return r.status === 200 && r; })).json.token;
  const vraag = (p: string, body?: unknown) => api(hier, p, { token, method: body ? "POST" : "GET", body, timeout: 20_000 });
  const stand = async () => (await vraag("/api/cluster/telefoon")).json as Stand, eigen = async () => (await stand()).opslag?.lijst.find((o) => o.id === "scaleway-nl-ams");
  const leidt = (id: string) => waitFor(`${id} leidt`, async () => ((await vraag("/api/cluster/status")).json.nodes as { id: string; isLeader?: boolean }[]).find((n) => n.id === id)?.isLeader, 60_000, 200);
  const bewaart = (titel: string) => waitFor(`opslaan: ${titel}`, async () => (await vraag("/api/notities", { titel, tekst: "x" })).status < 300, 30_000);
  const stem = () => (s3.buckets.get("wolk")!.objects.get([...s3.buckets.get("wolk")!.objects.keys()].find((k) => k.endsWith("stem.enc")) ?? "") ?? []);

  const begin = await stand(); assert.equal(begin.nodig, true); assert.equal(begin.opslag.aan, false); assert.deepEqual(begin.opslag.lijst.map((o) => [o.id, o.niet, o.getest]), [["scaleway-nl-ams", null, false], ["backup-fi", "soort", false]]);
  assert.equal((await api(hier, "/api/cluster/opslagstem", { method: "POST", body: { aan: true } })).status, 401, "alleen wie is ingelogd"); assert.equal(stem().length, 0, "uit is echt uit");

  // Een opslag die de voorwaarde negeert, zou twee hoofdservers kunnen geven. Dan blijft het uit.
  s3.st.voorwaarde = "negeert"; const nee = await vraag("/api/cluster/opslagstem", { aan: true }); assert.equal(nee.status, 409, nee.text); assert.match(nee.json.error, /niet goed door de test/); assert.equal((await stand()).opslag.aan, false); assert.equal((await eigen())!.niet, "negeert");
  s3.st.voorwaarde = "goed"; const ja = await vraag("/api/cluster/opslagstem", { aan: true }); assert.equal(ja.status, 200, ja.text); assert.equal(ja.json.opslag.aan, true); assert.equal((await eigen())!.niet, null);

  const op = Date.now(); await waitFor("de opslag stemt mee", async () => (await eigen())?.stemt, 60_000, 200); console.log(`# stemt mee na ${Date.now() - op} ms`); await bewaart("met opslag");
  const status = (await vraag("/api/cluster/status")).json; assert.equal(status.opslagstem, "scaleway-nl-ams"); assert.equal(status.telefoon, false); assert.equal(status.nodes.length, 2, "opslag is geen server");
  const waar = (await vraag("/api/zekerheid")).json; assert.partialDeepStrictEqual(waar.plekken.find((p: { soort: string }) => p.soort === "getuige"), { opslag: true, stad: "Amsterdam", cloud: "scaleway", werkt: true, onderdeel: "scaleway-nl-ams" });
  assert.match((await vraag("/api/verband")).text, /Je opslag beslist mee/);

  // De hoofdserver valt weg.
  const weg = Date.now(); process.kill(-pidOf(h, "n-first")!, "SIGSTOP"); hier = reserve.api_url;
  // Deze server zelf vragen: al het andere gaat eerst nog naar de hoofdserver die niets zegt.
  await waitFor("de reserve neemt het over", async () => (await api(hier, "/api/cluster/local", { token, timeout: 1000 })).json?.role === "leader", 60_000, 100); console.log(`# overgenomen na ${Date.now() - weg} ms`); await leidt(reserve.id); await bewaart("na het overnemen");
  await waitFor("de opslag telt niet meer mee zonder reserve", async () => (await eigen())?.stemt === false, 30_000, 200);
  process.kill(-pidOf(h, "n-first")!, "SIGCONT"); await waitFor("en doet weer mee", async () => (await eigen())?.stemt, 90_000, 300); await bewaart("met alles terug");

  // In rust schrijft je cloud hier bijna niets: elke versie blijft in opslag met versiebeheer staan.
  const voor = stem().length; await new Promise((r) => setTimeout(r, 5000)); assert.ok(stem().length - voor <= 1, `${stem().length - voor} keer geschreven in rust`);

  // De opslag geeft geen antwoord meer: je cloud werkt door, en telt hem niet meer mee.
  s3.st.hangt = true; await waitFor("zonder opslag", async () => { await bewaart("opslag weg"); return (await eigen())?.stemt === false; }, 90_000, 500);
  s3.st.hangt = false; await waitFor("weer met opslag", async () => (await eigen())?.stemt, 90_000, 300);
  const uit = await vraag("/api/cluster/opslagstem", { aan: false }); assert.equal(uit.status, 200, uit.text); await waitFor("uit", async () => (await eigen())?.stemt === false, 30_000, 200); await bewaart("na het uitzetten");
});
