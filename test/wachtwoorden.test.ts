/**
 * Wachtwoorden die de console zelf maakt en in de kluis bewaart: het inlogwachtwoord bij het opzetten
 * (bewaarWachtwoord), zelf gemaakte voor accounts bij aanbieders, tonen, wissen, en na op slot en weer open nog
 * steeds daar. De Java-kern (Wachtwoorden.java) doet hetzelfde; zie ConsoleApiTest.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const base = fs.mkdtempSync(path.join(os.tmpdir(), "wachtwoorden-"));
process.env.EIGEN_CONSOLE_LOCAL = "1";
process.env.EIGEN_VAULT = path.join(base, "kluis.json");
process.env.DATA_DIR = path.join(base, "data");

const { buildConsole } = await import("../src/console/server.js");
const PASS = "vier losse woorden hier";
const LOGIN = "Kd7mq-x3vBn-p9raS-wz4hT";

test("wachtwoorden: gemaakt bij het opzetten, later op te vragen", async () => {
  const app = await buildConsole();
  let cookie = "";
  const c = async (method: string, url: string, body?: unknown) => {
    const r = await app.inject({ method: method as "GET", url, payload: body as never, headers: cookie ? { cookie } : {} });
    const sc = r.headers["set-cookie"];
    if (sc) cookie = String(Array.isArray(sc) ? sc[0] : sc).split(";")[0];
    return { status: r.statusCode, json: (() => { try { return r.json(); } catch { return null; } })() };
  };
  try {
    assert.equal((await c("GET", "/api/wachtwoorden")).status, 401, "op slot: niets te zien");
    let r = await c("POST", "/api/setup/create", { domain: "vanes.nl", mailbox: "rene", appPassword: LOGIN, bewaarWachtwoord: true, alertEmail: "rene@elders.example", passphrase: PASS });
    assert.equal(r.status, 200);
    assert.ok(!fs.readFileSync(process.env.EIGEN_VAULT!, "utf8").includes(LOGIN), "kluis is versleuteld");

    r = await c("GET", "/api/wachtwoorden");
    assert.equal(r.json.items.length, 1);
    const login = r.json.items[0];
    assert.deepEqual(Object.keys(login), ["id", "naam", "gebruiker", "at", "vast"]);
    assert.equal(login.naam, "Inloggen in je cloud");
    assert.equal(login.gebruiker, "rene@vanes.nl");
    assert.equal(login.vast, false);
    assert.ok(!JSON.stringify(r.json).includes(LOGIN), "de lijst toont geen wachtwoorden");
    assert.deepEqual((await c("POST", "/api/wachtwoorden/toon", { id: login.id })).json, { naam: "Inloggen in je cloud", gebruiker: "rene@vanes.nl", wachtwoord: LOGIN });

    // Een wachtwoord voor een account bij een aanbieder.
    assert.equal((await c("POST", "/api/wachtwoorden", { naam: " ", wachtwoord: "abcdefghij" })).json.error, "Geef het wachtwoord een naam, bijvoorbeeld UpCloud");
    assert.equal((await c("POST", "/api/wachtwoorden", { naam: "UpCloud", wachtwoord: "kort" })).json.error, "Een wachtwoord heeft 8 tot 200 tekens");
    r = await c("POST", "/api/wachtwoorden", { naam: "UpCloud", gebruiker: "rene@elders.example", wachtwoord: "Ab3de-fGh4j-kMn5p-qRs6t" });
    assert.equal(r.status, 200);
    assert.match(r.json.id, /^[0-9a-f]{12}$/);
    const up = r.json.id;

    // Op slot en weer open: alles nog daar.
    await c("POST", "/api/lock");
    assert.equal((await c("POST", "/api/wachtwoorden/toon", { id: up })).status, 401);
    assert.equal((await c("POST", "/api/unlock", { passphrase: PASS })).status, 200);
    r = await c("GET", "/api/wachtwoorden");
    assert.deepEqual(r.json.items.map((x: { naam: string }) => x.naam), ["Inloggen in je cloud", "UpCloud"]);
    assert.equal((await c("POST", "/api/wachtwoorden/toon", { id: up })).json.wachtwoord, "Ab3de-fGh4j-kMn5p-qRs6t");

    // Wissen.
    assert.equal((await c("POST", "/api/wachtwoorden/toon", { id: "bestaatniet" })).status, 404);
    assert.equal((await c("POST", "/api/wachtwoorden/wissen", { id: "desec" })).json.error, "Dit wachtwoord hoort bij je gratis adres en blijft bewaard");
    assert.deepEqual((await c("POST", "/api/wachtwoorden/wissen", { id: up })).json, { ok: true });
    assert.equal((await c("POST", "/api/wachtwoorden/wissen", { id: up })).status, 400);
    assert.equal((await c("GET", "/api/wachtwoorden")).json.items.length, 1);
  } finally {
    await app.close();
  }
});

test("wachtwoorden: zelf gekozen inlogwachtwoord wordt niet bewaard", async () => {
  fs.rmSync(process.env.EIGEN_VAULT!, { force: true });
  const { buildConsole: build2 } = await import(`../src/console/server.js?zelf=${Date.now()}`);
  const app = await build2();
  let cookie = "";
  const c = async (method: string, url: string, body?: unknown) => {
    const r = await app.inject({ method: method as "GET", url, payload: body as never, headers: cookie ? { cookie } : {} });
    const sc = r.headers["set-cookie"];
    if (sc) cookie = String(Array.isArray(sc) ? sc[0] : sc).split(";")[0];
    return { status: r.statusCode, json: (() => { try { return r.json(); } catch { return null; } })() };
  };
  try {
    assert.equal((await c("POST", "/api/setup/create", { domain: "vanes.nl", mailbox: "rene", appPassword: "mijn-cloud-wachtwoord", alertEmail: "rene@elders.example", passphrase: PASS })).status, 200);
    assert.deepEqual((await c("GET", "/api/wachtwoorden")).json, { items: [] });
  } finally {
    await app.close();
  }
});
