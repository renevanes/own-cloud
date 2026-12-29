/** Beheer maakt zelf opslag met een sterke sleutel (src/console/opslaglaten.ts, sterk.ts): je cloud en je servers krijgen die sleutel nooit te zien. */
import { after, test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { recoverAdminConfig } from "../src/cluster/admin.js";
import { pasToe } from "../src/cluster/aanbiedereigen.js";
import { makeStore } from "../src/cluster/stores.js";
import { openKluis } from "../src/console/herstelsleutel.js";
import type { AdminConfig } from "../src/console/vault.js";
import { fakeS3 } from "./helpers/fake-s3.js";
import { fakeScaleway, SCW } from "./helpers/fake-scaleway.js";
import { waitFor } from "./helpers/cluster.js";

const base = fs.mkdtempSync(path.join(os.tmpdir(), "sterk-")), ZIN = "vier losse woorden hier";
process.env.EIGEN_CONSOLE_LOCAL = "1"; process.env.EIGEN_VAULT = path.join(base, "kluis.json"); process.env.EIGEN_TEST_WACHT = "50";
const s3 = fakeS3(), scw = fakeScaleway(), endpoint = `http://127.0.0.1:${await s3.listening}`; process.env.EIGEN_SCW_API = `http://127.0.0.1:${await scw.listening}`;
pasToe(JSON.stringify({ zelf: [], aanpassing: { scaleway: { opslagBij: [{ id: "nl-ams", label: "Amsterdam", country: "NL", endpoint }, { id: "fr-par", label: "Parijs", country: "FR", endpoint }] } } }));
const { buildConsole } = await import("../src/console/server.js"), { bijgewerkt } = await import("../src/console/herstelkopie.js"), { Vault } = await import("../src/console/vault.js");
const app = await buildConsole(); let cookie = "";
after(async () => { await app.close(); await s3.close(); await scw.close(); pasToe(null); fs.rmSync(base, { recursive: true, force: true }); });
async function doe(method: "GET" | "POST" | "DELETE", url: string, payload?: object) {
  const r = await app.inject({ method, url, payload, headers: cookie ? { cookie } : {} }), sc = r.headers["set-cookie"];
  if (sc) cookie = String(Array.isArray(sc) ? sc[0] : sc).split(";")[0]; return { status: r.statusCode, json: r.json(), text: r.body };
}
const kluis = (): AdminConfig => { const v = new Vault(process.env.EIGEN_VAULT!); v.unlock(ZIN); return v.config!; };
/** Iets in de kluis veranderen buiten de schermen om. */
async function zet(f: (c: AdminConfig) => void) {
  const v = new Vault(process.env.EIGEN_VAULT!); v.unlock(ZIN); f(v.config!); v.save();
  await doe("POST", "/api/lock"); assert.equal((await doe("POST", "/api/unlock", { passphrase: ZIN })).status, 200);
}
const klaar = () => waitFor("het maken", async () => { const b = (await doe("GET", "/api/sterk")).json.bezig; return b && (b.klaar || b.fout) ? b : null; });
const geheim = new RegExp(SCW.secretKey);

test("Beheer maakt een back-up, en de sterke sleutel staat alleen in je kluis", async () => {
  assert.equal((await doe("POST", "/api/setup/create", { domain: "sterk.test", mailbox: "ik", appPassword: "mijn-cloud-wachtwoord", passphrase: ZIN })).status, 200);
  await zet((c) => { c.console.done = true; c.console.step = "klaar"; });
  const begin = (await doe("GET", "/api/sterk")).json, a = begin.aanbod.find((x: any) => x.id === "scaleway");
  assert.deepEqual([begin.kan, begin.bezig, a.bewaard, a.plekken.find((p: any) => p.id === "nl-ams")], [true, null, null, { id: "nl-ams", naam: "Amsterdam", er: { backup: false, werk: false } }]);
  const maak = (b: object) => doe("POST", "/api/sterk/opslag", { id: "scaleway", plek: "nl-ams", doel: "backup", ...b });
  assert.match((await maak({})).json.error, /Vul nog in/); assert.match((await maak({ id: "hetzner", velden: SCW })).json.error, /Kies een aanbieder/); assert.match((await maak({ plek: "maan", velden: SCW })).json.error, /locatie/);

  // Een verkeerde sleutel: er staat waarom, zonder de sleutel zelf, en hij komt niet in je kluis.
  const fout = SCW.secretKey.replace("1", "2"); assert.equal((await maak({ velden: { ...SCW, secretKey: fout }, bewaren: true })).status, 200);
  const mis = await klaar(); assert.match(mis.fout, /accepteert deze sleutel niet/); assert.ok(!mis.fout.includes(fout)); assert.deepEqual([kluis().stores, kluis().console.sterk], [[], undefined]);
  await doe("POST", "/api/sterk/gezien");

  assert.equal((await maak({ velden: SCW, bewaren: true })).status, 200); assert.match((await maak({ velden: SCW })).json.error, /al opslag gemaakt/);
  assert.equal((await klaar()).klaar, true); await doe("POST", "/api/sterk/gezien"); await bijgewerkt();
  const c = kluis(), s = c.stores[0]; assert.deepEqual([c.stores.length, s.name, s.purpose, s.country], [1, "scaleway-nl-ams-backup", "backup", "NL"]);
  assert.doesNotMatch(JSON.stringify(s), geheim); assert.equal(c.console.sterk!.scaleway.velden.secretKey, SCW.secretKey);
  for (const pad of ["/api/sterk", "/api/config"]) assert.doesNotMatch((await doe("GET", pad)).text, geheim, pad);
  // In de opslag: niet in wat je servers kunnen openen, wel in de kluis die alleen met je herstelblad opengaat.
  const cloud = JSON.stringify(await recoverAdminConfig(c.masterKey!, s)); assert.match(cloud, /sterk\.test/); assert.doesNotMatch(cloud, geheim);
  const dicht = (await makeStore(s).getBuffer("kluis.enc"))!; assert.equal(openKluis(dicht, c.masterKey!), null);
  assert.equal(openKluis(dicht, c.console.herstel!.sleutel)!.config.console.sterk!.scaleway.velden.secretKey, SCW.secretKey);
});

test("de volgende keer hoef je niets in te vullen, en wissen kan altijd", async () => {
  const doel = { id: "scaleway", plek: "fr-par", doel: "werk" };
  assert.match((await doe("POST", "/api/sterk/opslag", { ...doel, plek: "nl-ams", doel: "backup" })).json.error, /heb je al/);
  assert.equal((await doe("POST", "/api/sterk/opslag", doel)).status, 200); assert.equal((await klaar()).fout, undefined); await bijgewerkt();
  assert.deepEqual(kluis().stores.map((s) => [s.name, s.purpose]), [["scaleway-nl-ams-backup", "backup"], ["scaleway-fr-par", "replica"]]);
  assert.equal((await doe("DELETE", "/api/sterk/scaleway")).status, 200); await bijgewerkt(); assert.deepEqual(kluis().console.sterk, {}); assert.equal(kluis().stores.length, 2);
  assert.equal((await doe("DELETE", "/api/sterk/scaleway")).status, 400);
  // Een kluis van vroeger heeft nog geen eigen sleutel op het blad: dan bewaren we niets, want je servers kennen de sleutel op dat blad.
  await zet((c) => { delete c.console.herstel; }); await doe("POST", "/api/sterk/gezien");
  assert.equal((await doe("GET", "/api/sterk")).json.kan, false); assert.match((await doe("POST", "/api/sterk/opslag", { ...doel, doel: "backup", velden: SCW, bewaren: true })).json.error, /nieuw herstelblad/);
});
