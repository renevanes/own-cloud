/**
 * De korte weg van een klant (web-console/klant.js): een kluis zonder adres, inloggen, een adres kiezen en bestellen. Hoe dat eruitziet staat in
 * browser/klantreis.spec.ts, wat er per maand gebeurt in klantreis.test.ts, en een cloud die echt start in klantreis-cloud.test.ts.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { Vault } from "../src/console/vault.js";
import { klantConsole, mollie, ZIN } from "./helpers/klantreis.js";
import { alleenDeze } from "./helpers/klantscherm.js";
import { twoDiensten } from "./helpers/two-diensten.js";

const KLANT = "klant@elders.test", WACHTWOORD = "mijn-cloud-wachtwoord";

test("van een lege app tot bestellen", { timeout: 120_000 }, async (t) => {
  const w = await twoDiensten(), { A } = w, sluit = await alleenDeze(A), c = await klantConsole(), op = A.cfg.openprovider;
  t.after(async () => { sluit(); await c.stop(); await w.close(); });
  /** Iets in de kluis veranderen buiten de app om. */
  const inKluis = async (f: (x: NonNullable<Vault["config"]>) => void) => { await c.ok("POST", "/api/lock"); const v = new Vault(process.env.EIGEN_VAULT!); v.unlock(ZIN); f(v.config!); v.save(); await c.open(); };

  await t.test("de kluis komt er pas als de aanbieder antwoordt, en begint zonder adres", async () => {
    assert.equal((await c.doe("POST", "/api/setup/klant", { url: "http://127.0.0.1:9", passphrase: ZIN })).status, 400);
    assert.equal((await c.doe("POST", "/api/setup/klant", { url: A.PUBLIC, invite: "BESTAATNIET", passphrase: ZIN })).status, 400);
    assert.equal((await c.ok("GET", "/api/state")).vault, false, "na een fout blijft er niets staan");
    await c.ok("POST", "/api/setup/klant", { url: A.PUBLIC, passphrase: ZIN });
    const s = await c.ok("GET", "/api/state"); assert.equal(s.step, "klant"); assert.equal(s.domain, null);
    assert.equal((await c.doe("POST", "/api/setup/klant", { url: A.PUBLIC, passphrase: ZIN })).status, 409, "niet over een kluis heen");
  });

  await t.test("het adres waarmee je inlogt is ook je meldadres, behalve onder je eigen domein", async () => {
    await c.ok("POST", "/api/dienst/login", { email: KLANT }); await c.ok("POST", "/api/dienst/verify", { code: await w.code(A, KLANT) });
    await c.ok("POST", "/api/setup/cloud", { domain: "vanes.test", domainMode: "own", mailbox: "rene", appPassword: WACHTWOORD, bewaarWachtwoord: true, bij: "aanbieder" });
    let k = (await c.kluis()).console; assert.equal(k.step, "klant"); assert.equal(k.alertEmail, KLANT); assert.ok(!k.alleenDienst);
    await c.ok("POST", "/api/setup/domain", { domain: "elders.test", domainMode: "own", mailbox: "rene" });
    k = (await c.kluis()).console; assert.equal(k.alertEmail, "");
    await c.ok("POST", "/api/setup/domain", { domain: "vanes.test", domainMode: "own", mailbox: "rene" });
  });

  await t.test("een Dienst zonder Openprovider verkoopt geen domeinnamen en zegt dat ook", async () => {
    const naam = op.username, merk = () => c.ok("GET", `/api/aanbieder/brand?url=${encodeURIComponent(A.PUBLIC)}`);
    assert.equal((await w.api(A, "GET", "/v1/info")).json.domeinen, true);
    op.username = "";
    try {
      assert.equal((await w.api(A, "GET", "/v1/info")).json.domeinen, false);
      assert.match((await c.doe("GET", "/api/dienst/check?name=nieuw.nl")).json.error, /registreert geen domeinnamen/);
      const r = await c.doe("POST", "/api/dienst/order", { bundle: "compleet", mode: "transfer", authCode: "abc", registrant: {}, acceptTerms: true });
      assert.notEqual(r.status, 200); assert.equal((await c.kluis()).console.dienst!.orderId, undefined, "er is niets besteld");
    } finally { op.username = naam; }
    assert.equal(typeof (await merk()).domeinen, "boolean");
  });

  await t.test("de app dicht tijdens het starten geeft geen tweede server", async () => {
    const { orderId } = await c.ok("POST", "/api/dienst/order", { bundle: "compleet", mode: "own", acceptTerms: true });
    assert.equal((await c.kluis()).console.dienst!.mode, "own");
    await mollie(w).rondAf(orderId); await w.until("alles staat klaar", async () => (await c.ok("GET", "/api/dienst/status")).status === "ready");
    await c.ok("POST", "/api/key/later"); await c.ok("POST", "/api/dienst/apply");
    await inKluis((x) => { x.console.startPoging = Date.now() - 60_000; });
    const r = await c.doe("POST", "/api/launch"); assert.equal(r.status, 409, r.text); assert.match(r.json.error, /wordt al gestart/);
    assert.ok(!fs.readdirSync(c.map).some((x) => x.startsWith("servers-") && fs.existsSync(path.join(c.map, x, "servers.json"))), "er is geen server aangemaakt");
  });
});
