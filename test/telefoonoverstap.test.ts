/**
 * Wat in de app lang op de achtergrond loopt, met de echte bundel: overstappen naar een andere aanbieder en weer terug, en je cloud starten. Dezelfde
 * code als op de computer (test/overstappen.test.ts doet het met een echte cloud); hier gaat het om wat de app anders doet: elke vraag krijgt een
 * eigen kopie van de kluis, en bestanden gaan via de schijf van de telefoon.
 */
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { getOrder } from "../src/broker/db.js";
import { keysFor } from "../src/cluster/config.js";
import { sealJson } from "../src/cluster/crypto.js";
import { makeStore } from "../src/cluster/stores.js";
import type { AdminConfig } from "../src/console/vault.js";
import { fakeS3 } from "./helpers/fake-s3.js";
import { telefoon } from "./helpers/telefoonkern.js";
import { twoDiensten } from "./helpers/two-diensten.js";

const EMAIL = "rene@elders.test", SLOT = { passphrase: "vier losse woorden hier" };
let w: Awaited<ReturnType<typeof twoDiensten>>, s3: ReturnType<typeof fakeS3>, tel: Awaited<ReturnType<typeof telefoon>>, omgeving: Record<string, string>;
const doe = async (method: string, pad: string, body?: unknown) => { const r = await tel.doe(method, pad, body); assert.equal(r.status, 200, `${pad}: ${r.text}`); return r.json; };
const mis = async (method: string, pad: string, body?: unknown) => { const r = await tel.doe(method, pad, body); assert.ok(r.status >= 400, r.text); return r.json.error as string; };

before(async () => {
  w = await twoDiensten();
  s3 = fakeS3();
  omgeving = {
    EIGEN_DIENST_URL: w.A.PUBLIC, EIGEN_AANBIEDERS_URL: "http://127.0.0.1:1/", EIGEN_TEST_S3: `http://127.0.0.1:${await s3.listening}`, EIGEN_SCW_API: `${w.U}/scw`, EIGEN_DESEC_URL: `${w.U}/desec`,
    EIGEN_OVERSTAP_POLL_MS: "50", EIGEN_OVERSTAP_WAKE_MS: "1500", EIGEN_OVERSTAP_SLEEP_MS: "10000", EIGEN_OVERSTAP_NEW_MS: "30000",
  };
  tel = await telefoon(omgeving);
  // De nep-Scaleway kent ook de projectsleutels uit de pakketten.
  sleutels = setInterval(() => { for (const k of w.up.st.scw.apiKeys) w.up.st.scw.keys.add(k.secret_key); }, 50);
});
let sleutels: NodeJS.Timeout;
after(async () => { clearInterval(sleutels); tel.stop(); await w.close(); await s3.close(); });

const opslag = (c: AdminConfig) => c.stores.map((s) => makeStore({ ...s, endpoint: omgeving.EIGEN_TEST_S3 }));
const tot = async (wat: string, goed: (v: any) => boolean) => {
  for (const eind = Date.now() + 30_000; ;) { const v = await doe("GET", "/api/overstap"); if (goed(v)) return v; if (Date.now() > eind) throw new Error(`${wat}: ${JSON.stringify(v)}`); await new Promise((r) => setTimeout(r, 50)); }
};
const zone = () => w.up.st.desec.zones.get("overstap.test")?.account;
let orderA = "", orderB = "";

test("een nieuwe kluis met een pakket bij A", async () => {
  const s = await doe("GET", "/api/state");
  assert.deepEqual([s.vault, s.unlocked, s.phone, s.step, s.dienst], [false, false, true, null, true]);
  const nieuw = { domain: "overstap.test", domainMode: "own", mailbox: "rene", appPassword: "mijn-cloud-wachtwoord", bewaarWachtwoord: true, alertEmail: EMAIL };
  assert.match(await mis("POST", "/api/setup/create", { ...nieuw, passphrase: "kort" }), /minstens 12 tekens/);
  assert.equal(await mis("GET", "/api/config"), "Onbekende route", "zonder open kluis kan de rest niet");
  await doe("POST", "/api/setup/create", { ...nieuw, ...SLOT });
  assert.equal(tel.kluis.c!.console.wachtwoorden![0].wachtwoord, "mijn-cloud-wachtwoord");
  const { verifyPassword } = await import("../src/auth.js");
  assert.ok(verifyPassword("mijn-cloud-wachtwoord", tel.kluis.c!.console.appPasswordHash!));
  assert.match(await mis("POST", "/api/setup/create", { ...nieuw, ...SLOT }), /al een kluis/);
  assert.match((await doe("GET", "/api/herstelblad")).html, /<h1>Herstelblad<\/h1>/);
  await doe("POST", "/api/dienst/login", { email: EMAIL });
  await doe("POST", "/api/dienst/verify", { code: await w.code(w.A, EMAIL) });
  orderA = (await doe("POST", "/api/dienst/order", { bundle: "compleet", mode: "own", acceptTerms: true })).orderId;
  await w.pay(w.A, orderA);
  await w.until("A klaar", async () => (await doe("GET", "/api/dienst/status")).status === "ready");
  await doe("POST", "/api/dienst/apply");
  assert.equal(zone(), "dienst");
  assert.match(await mis("POST", "/api/overstap/start", { naar: w.B.PUBLIC }), /nog niet gestart/);
});

test("naar B: bestellen, overzetten, en als hij daar niet wakker wordt terug naar A", async () => {
  // Een slapende cloud nabootsen: een manifest en wat gegevens in de opslag van A.
  const c = tel.kluis.c!, manifest = { cluster: c.cluster, state: "asleep", term: 3, lastSeq: 7, updated: Date.now(), leader: "n-1", nodes: [], topology: [{ kind: "data", provider: "scaleway", region: "nl-ams-1", size: "DEV1-S" }] };
  c.console.done = true;
  const bucketsA = c.stores.map((s) => s.bucket);
  for (const s of opslag(c)) {
    await s.put("manifest.enc", sealJson(keysFor(c).manifest!, manifest, "manifest"));
    for (const [k, v] of [["db/snapshot-1.enc", "snapshot"], ["blobs/ab/cdef", "foto"], ["bootstrap/n-1.enc", "niet mee"]]) await s.put(k, Buffer.from(v));
  }

  let v = await doe("POST", "/api/overstap/start", { naar: w.B.PUBLIC });
  assert.deepEqual([v.stap, v.naarNaam, v.dnsNodig, v.schatting.objects >= 3], ["inloggen", "Aanbieder B", true, true]);
  await doe("POST", "/api/overstap/login", { email: EMAIL });
  await doe("POST", "/api/overstap/verify", { code: await w.code(w.B, EMAIL) });
  orderB = (await doe("POST", "/api/overstap/order", { bundle: "compleet", acceptTerms: true })).orderId;
  assert.match(await mis("POST", "/api/overstap/nu", { confirm: true }), /Nog niet klaar/);
  await w.pay(w.B, orderB);
  await tot("klaar om over te zetten", (x) => x.stap === "gereed");
  assert.match(await mis("POST", "/api/overstap/nu", {}), /Bevestig/);

  v = await doe("POST", "/api/overstap/nu", { confirm: true });
  assert.deepEqual([v.stap, tel.stand.bezig], ["overzetten", true], "zolang dit loopt gaat de kluis niet op slot");
  // Ondertussen verandert een ander scherm iets: dat blijft staan.
  await doe("POST", "/api/costs/budget", { budget: "25" });
  v = await tot("mislukt bij wekken", (x) => x.stap === "mislukt");
  assert.match(v.fout, /komt niet op/);
  assert.deepEqual(v.stappen.map((s: any) => `${s.id}:${s.state}`), ["voorbereiden:done", "slapen:done", "dns:done", "nieuw:done", "kopieren:done", "omzetten:done", "wekken:fail", "opruimen:wait"]);
  assert.deepEqual([zone(), tel.stand.bezig, tel.kluis.c!.console.budget, tel.kluis.c!.console.dienst!.url], ["b", false, 25, w.B.PUBLIC]);
  for (const s of opslag(tel.kluis.c!)) {
    assert.ok(!bucketsA.includes(s.config.bucket));
    assert.deepEqual([(await s.getBuffer("blobs/ab/cdef"))?.toString(), (await s.getBuffer("db/snapshot-1.enc"))?.toString()], ["foto", "snapshot"]);
    assert.equal((await s.list("bootstrap/")).some((x) => x.key === "bootstrap/n-1.enc"), false, "zonder bootstrap/");
  }
  assert.ok(tel.stand.gehaald >= 12, "elk bestand heen en ter controle terug");
  assert.equal(tel.stand.bestanden.size, 0, "geen tijdelijke bestanden achtergebleven");
  assert.match(await mis("POST", "/api/overstap/stoppen"), /Terug naar/);

  assert.equal((await doe("POST", "/api/overstap/terug")).stap, "terug");
  v = await tot("terug tot het wekken", (x) => !!x.fout);
  assert.deepEqual(v.stappen.map((s: any) => `${s.id}:${s.state}`), ["terug:servers:done", "terug:instellingen:done", "terug:dns:done", "terug:wekken:fail"], "ook A's nep-server start niet");
  assert.deepEqual([zone(), tel.kluis.c!.stores.map((s) => s.bucket), tel.kluis.c!.console.dienst!.orderId], ["dienst", bucketsA, orderA]);
  assert.deepEqual([getOrder(w.B.broker.ctx.db, orderB)!.status, getOrder(w.A.broker.ctx.db, orderA)!.status], ["cancelled", "ready"]);
});

test("wekken: de server wordt gemaakt en de voortgang blijft lopen na het antwoord", async () => {
  // Een verse webweergave: die weet niets meer van de vorige keer starten.
  const c = tel.kluis.c!, voor = w.up.st.scw.servers.length;
  tel.stop();
  tel = await telefoon(omgeving);
  tel.kluis.c = c;
  delete c.console.overstap;
  const r = await doe("POST", "/api/wake");
  assert.equal(w.up.st.scw.servers.length, voor + 1);
  assert.equal(tel.kluis.c!.console.firstLaunch!.nodeId, r.nodeId, "staat al in de kluis");
  const l = await doe("GET", "/api/launch");
  assert.deepEqual([l.done, l.steps[0].state, l.steps[1].state, l.steps[2].label], [false, "done", "busy", "Gegevens terugzetten"]);
  assert.equal(await mis("POST", "/api/wake"), "Er wordt al gestart");
});

test("herstellen op een nieuwe telefoon: met de sleutel en je pakket, of met één opslag", async () => {
  const { saveAdminCopy } = await import("../src/cluster/admin.js");
  const oud = tel.kluis.c!, masterKey = oud.masterKey!, st = oud.stores[0];
  process.env.EIGEN_TEST_S3 = omgeving.EIGEN_TEST_S3;
  try { assert.ok(await saveAdminCopy({ ...oud, stores: oud.stores.map((s) => ({ ...s, endpoint: omgeving.EIGEN_TEST_S3 })) }) > 0); } finally { delete process.env.EIGEN_TEST_S3; }
  tel.kluis.c = null;
  assert.equal(await mis("POST", "/api/setup/recover-dienst", { ...SLOT, masterKey }), "Log eerst in bij de dienst");
  await doe("POST", "/api/recover/dienst/login", { email: EMAIL });
  await doe("POST", "/api/recover/dienst/verify", { code: await w.code(w.A, EMAIL) });
  assert.match(await mis("POST", "/api/setup/recover-dienst", { ...SLOT, masterKey: "abc" }), /64 tekens/);
  await doe("POST", "/api/setup/recover-dienst", { ...SLOT, masterKey });
  assert.deepEqual([tel.kluis.c!.domain, tel.kluis.c!.console.dienst!.orderId, tel.kluis.c!.console.step], ["overstap.test", orderA, "klaar"]);

  tel.kluis.c = null;
  // Bucketnaam vergeten: opzoeken met de sleutel van de opslag.
  await doe("POST", "/api/setup/recover", { useKey: true, masterKey: masterKey.toUpperCase().replace(/(.{8})/g, "$1 "), store: { name: "x", type: "s3", purpose: "backup", endpoint: omgeving.EIGEN_TEST_S3, region: st.region, accessKey: st.accessKey, secretKey: st.secretKey } });
  assert.deepEqual([(tel.kluis.c as AdminConfig | null)?.masterKey, (await doe("GET", "/api/state")).done], [masterKey, true]);
});
