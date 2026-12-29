/** Opslag laten maken in de app, met de echte bundel: het duurt langer dan de vraag, en wat je intussen op een ander scherm verandert blijft staan. */
import assert from "node:assert/strict";
import { after, test } from "node:test";
import { fakeS3 } from "./helpers/fake-s3.js";
import { fakeScaleway, SCW } from "./helpers/fake-scaleway.js";
import { telefoon } from "./helpers/telefoonkern.js";
import { waitFor } from "./helpers/cluster.js";

const s3 = fakeS3(), scw = fakeScaleway(), nep = `http://127.0.0.1:${await s3.listening}`;
const tel = await telefoon({ EIGEN_SCW_API: `http://127.0.0.1:${await scw.listening}`, EIGEN_AANBIEDERS_URL: "http://127.0.0.1:1/", EIGEN_TEST_WACHT: "50" }, { "https://s3.nl-ams.scw.cloud": nep });
after(async () => { tel.stop(); await s3.close(); await scw.close(); });
const doe = async (method: string, pad: string, body?: unknown) => { const r = await tel.doe(method, pad, body); assert.equal(r.status, 200, `${pad}: ${r.text}`); return r; };

test("de telefoon maakt de opslag, en houdt wat er intussen veranderde", async () => {
  await doe("POST", "/api/setup/create", { domain: "sterk.test", mailbox: "ik", appPassword: "mijn-cloud-wachtwoord", passphrase: "vier losse woorden hier" });
  await doe("POST", "/api/sterk/opslag", { id: "scaleway", plek: "nl-ams", doel: "backup", velden: SCW, bewaren: true });
  assert.equal(tel.stand.bezig, true, "zolang dit loopt gaat de kluis niet op slot");
  // Een ander scherm koppelt intussen iets anders.
  tel.kluis.c!.stores.push({ name: "thuis", type: "fs", purpose: "backup", path: "/thuis" });
  tel.kluis.c!.console.budget = 25;
  const b = await waitFor("het maken", async () => { const x = (await doe("GET", "/api/sterk")).json.bezig; return x.klaar || x.fout ? x : null; });
  assert.equal(b.fout, undefined);
  const c = tel.kluis.c!;
  assert.deepEqual([c.stores.map((s) => s.name), c.console.budget, c.console.sterk!.scaleway.velden.secretKey, tel.stand.bezig], [["thuis", "scaleway-nl-ams-backup"], 25, SCW.secretKey, false]);
  for (const pad of ["/api/sterk", "/api/config"]) assert.ok(!(await doe("GET", pad)).text.includes(SCW.secretKey), pad);
});
