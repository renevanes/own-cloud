/**
 * De oefening zonder je servers, zonder derde server: de eerste server valt weg, en de opslag met de tijdelijke map beslist dat de reserve het over mag
 * nemen. Met echte processen. Kan de opslag het niet, dan komt er alsnog een scheidsrechter bij en loopt de oefening gewoon af: een opslag die niet mee
 * kan beslissen zegt niets over je back-up.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fakeS3 } from "./helpers/fake-s3.js";
import { api, killAll, servers, startFirstNode, waitFor, zetWachtwoord } from "./helpers/cluster.js";

const base = fs.mkdtempSync(path.join(os.tmpdir(), "eigen-oefenopslag-")), PW = "slakkenhuis-geheim";

test("je opslag beslist mee, en kan die het niet, dan een derde server", { skip: process.env.SKIP_CLUSTER === "1", timeout: 400_000 }, async (t) => {
  const s3 = fakeS3(), endpoint = `http://127.0.0.1:${await s3.listening}`, emmer = { lock: false, versioning: false, retentionDays: 0, objects: new Map() }; s3.buckets.set("wolk", emmer);
  const h = await startFirstNode(base, { autoReplaceAfterMin: 10, minDataNodes: 1, witnesses: 0, placement: [{ provider: "local", region: "fra", size: "s", country: "DE" }] },
    [{ name: "scaleway-nl-ams", type: "s3", purpose: "replica", country: "NL", region: "nl-ams", endpoint, bucket: "wolk", accessKey: "a", secretKey: "b" }]);
  t.after(async () => { killAll(h); await s3.close(); fs.rmSync(base, { recursive: true, force: true }); });
  const url = `http://127.0.0.1:${h.first.http}`;
  await waitFor("server klaar", async () => (await api(url, "/healthz")).status === 200, 60_000);
  await zetWachtwoord(h, PW);
  const token = (await waitFor("inloggen", async () => { const r = await api(url, "/api/login", { method: "POST", body: { password: PW } }); return r.status === 200 && r; })).json.token as string;
  const ga = async (pad: string, opties: { method?: string; body?: unknown } = {}) => (await api(url, pad, { token, ...opties }));
  assert.equal((await ga("/api/events", { method: "POST", body: { title: "Afspraak", start: Date.UTC(2027, 1, 1, 9), end: Date.UTC(2027, 1, 1, 10) } })).status, 200);
  const testen = async () => (await ga("/api/backuptests")).json;
  await waitFor("volledige proef", async () => (await testen()).doelen.find((x: any) => x.id === "terug").gelukt || ((await ga("/api/backuptests/terug/nu", { method: "POST" })) && false), 60_000, 1500);
  await waitFor("geen proef meer bezig", async () => !(await testen()).bezig, 60_000, 500);

  /** Een hele oefening, en wie er de derde stem had. */
  const oefen = async () => {
    const begin = Date.now(), al = (await testen()).tests.filter((x: any) => x.buiten).length;
    await waitFor("de oefening begint", async () => (await ga("/api/backuptests/ramp/nu", { method: "POST" })).status === 200 || (await ga("/api/backuptests/oefening")).json.bezig, 60_000, 500);
    const uit = await waitFor("oefening klaar", async () => { const l = (await testen()).tests.filter((x: any) => x.buiten); return l.length > al && l[0]; }, 180_000, 250);
    await waitFor("alles opgeruimd", async () => !(await ga("/api/backuptests/oefening")).json.bezig, 60_000, 500);
    assert.deepEqual(Object.keys(servers(base)), [], "geen tijdelijke server blijft staan"); assert.equal(uit.uit, "goed", JSON.stringify(uit)); assert.ok(uit.oefening.stil > 0);
    assert.deepEqual([...emmer.objects].filter(([k, v]) => k.startsWith("oefening/") && v.at(-1)?.body).map(([k]) => k), [], "ook de stem staat er niet meer"); console.log(`# oefening van ${Date.now() - begin} ms, ${uit.oefening.stil} ms niets op te slaan`);
    return uit.oefening.scheids as string;
  };
  assert.equal(await oefen(), "opslag");
  s3.st.voorwaarde = "negeert"; assert.equal(await oefen(), "server");
  // Je eigen cloud merkt er niets van: die laat de opslag alleen meebeslissen als jij dat aanzet.
  const stand = (await ga("/api/cluster/status")).json; assert.equal(stand.nodes.length, 1); assert.equal(stand.opslagstem, null);
});
