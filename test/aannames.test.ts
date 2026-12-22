/**
 * Snel beginnen met aannames: een gratis adres kan zonder meldadres (dat vraagt de deSEC-stap later zelf), en je
 * mailadres (het deel vóór de @) is later nog te wijzigen; het bewaarde inlogwachtwoord gaat mee naar het nieuwe adres.
 * De Java-kern doet hetzelfde (ConsoleApi.java, Extras.changeDomain).
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const base = fs.mkdtempSync(path.join(os.tmpdir(), "aannames-"));
process.env.EIGEN_CONSOLE_LOCAL = "1";
process.env.EIGEN_VAULT = path.join(base, "kluis.json");
process.env.DATA_DIR = path.join(base, "data");

const { buildConsole } = await import("../src/console/server.js");

test("aannames: gratis adres zonder meldadres, mailadres later te wijzigen", async () => {
  const app = await buildConsole();
  let cookie = "";
  const c = async (method: string, url: string, body?: unknown) => {
    const r = await app.inject({ method: method as "GET", url, payload: body as never, headers: cookie ? { cookie } : {} });
    const sc = r.headers["set-cookie"];
    if (sc) cookie = String(Array.isArray(sc) ? sc[0] : sc).split(";")[0];
    return { status: r.statusCode, json: (() => { try { return r.json(); } catch { return null; } })() };
  };
  try {
    let r = await c("POST", "/api/setup/create", { domain: "cloud-k3f9", domainMode: "free", mailbox: "post", appPassword: "Kd7mq-x3vBn-p9raS-wz4hT", bewaarWachtwoord: true, passphrase: "vier losse woorden hier" });
    assert.equal(r.status, 200, JSON.stringify(r.json));
    let cfg = (await c("GET", "/api/config")).json;
    assert.equal(cfg.domain, "cloud-k3f9.dedyn.io");
    assert.equal(cfg.alertEmail, "");

    assert.equal((await c("POST", "/api/setup/domain", { domain: "rene-cloud", domainMode: "free", mailbox: "rene van es" })).json.error, "Vul het deel vóór de @ in, zoals rene");
    r = await c("POST", "/api/setup/domain", { domain: "rene-cloud", domainMode: "free", mailbox: "Rene" });
    assert.equal(r.status, 200);
    cfg = (await c("GET", "/api/config")).json;
    assert.equal(cfg.mailFrom, "rene@rene-cloud.dedyn.io");
    const items = (await c("GET", "/api/wachtwoorden")).json.items;
    assert.equal(items[0].gebruiker, "rene@rene-cloud.dedyn.io", "het inlogwachtwoord hoort bij het nieuwe adres");

    // Zonder mailbox blijft het deel vóór de @ zoals het was.
    await c("POST", "/api/setup/domain", { domain: "vanes.nl", domainMode: "own" });
    assert.equal((await c("GET", "/api/config")).json.mailFrom, "rene@vanes.nl");
  } finally {
    await app.close();
  }
});
