/** Er is ingebroken terwijl je cloud gewoon draait: Beheer laat hem ergens anders verdergaan zoals hij op een eerder moment was (src/console/verder.ts), met echte servers. */
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { api, inOpslag, servers, waitFor } from "./helpers/cluster.js";

const base = fs.mkdtempSync(path.join(os.tmpdir(), "verdertoen-"));
Object.assign(process.env, { EIGEN_CONSOLE_LOCAL: "1", EIGEN_VAULT: path.join(base, "kluis.json"), CLUSTER_FAST: "1", EIGEN_AANBIEDERS_URL: "http://127.0.0.1:1/" });
const { buildConsole } = await import("../src/console/server.js");
const alle = () => Object.values(servers(base)), wacht = (ms: number) => new Promise((r) => setTimeout(r, ms));
after(() => { for (const s of alle()) try { process.kill(-s.pid, "SIGKILL"); } catch { /* al weg */ } fs.rmSync(base, { recursive: true, force: true }); });

test("ingebroken: verder op een andere plek, zoals het voor de inbraak was", { skip: process.env.SKIP_CLUSTER === "1", timeout: 300_000 }, async (t) => {
  const app = await buildConsole(); let cookie = ""; t.after(() => app.close());
  const c = async (method: "GET" | "POST", url: string, body?: unknown) => {
    const r = await app.inject({ method, url, payload: body as never, headers: cookie ? { cookie } : {} }), sc = r.headers["set-cookie"];
    if (sc) cookie = String(Array.isArray(sc) ? sc[0] : sc).split(";")[0];
    return { status: r.statusCode, json: r.json() as any };
  };
  const goed = async (method: "GET" | "POST", url: string, body?: unknown) => { const r = await c(method, url, body); assert.equal(r.status, 200, `${url}: ${JSON.stringify(r.json)}`); return r.json; };
  const mis = async (url: string, body: unknown) => { const r = await c("POST", url, body); assert.equal(r.status, 400, JSON.stringify(r.json)); return r.json.error as string; };
  await goed("POST", "/api/setup/create", { domain: "toen.test", mailbox: "ik", appPassword: "mijn-cloud-wachtwoord", passphrase: "vier losse woorden hier" });
  const { groups } = await goed("GET", "/api/key"); await goed("POST", "/api/key/confirm", { g3: groups[2], g7: groups[6] });
  for (const purpose of ["replica", "backup"]) await goed("POST", "/api/stores", { offer: "localfs", region: "nl", purpose });
  await goed("POST", "/api/providers", { id: "local", fields: {} }); await goed("POST", "/api/presets/choose", { id: "europa" }); await goed("POST", "/api/dns", { mode: "manual" });
  await goed("POST", "/api/launch");
  const klaar = (n: number) => waitFor(`${n} servers klaar`, async () => { const s = (await c("GET", "/api/status")).json; return s.state === "awake" && s.live?.nodes?.filter((x: { status: string }) => x.status === "ready").length === n && s; }, 180_000);
  const eerst = await klaar(3); await waitFor("het starten is af", async () => (await c("GET", "/api/launch")).json?.done);
  const inloggen = async (url: string) => (await waitFor("inloggen", async () => { const r = await api(url, "/api/login", { method: "POST", body: { password: "mijn-cloud-wachtwoord" } }); return r.status === 200 && r; })).json.token as string;
  const token = await inloggen(eerst.appUrl), schrijf = async (titel: string) => assert.equal((await api(eerst.appUrl, "/api/notities", { method: "POST", token, body: { titel, tekst: "x" } })).status, 200);
  const titels = async (url: string, tk: string) => (await api(url, "/api/notities", { token: tk })).json.items.map((n: { titel: string }) => n.titel).sort();
  // De opslag kent alleen hele seconden, dus het moment ligt ruim een seconde na wat er nog in moet staan.
  await schrijf("Van mij"); await inOpslag(eerst.appUrl, token); await wacht(1500); const moment = Date.now(); await wacht(1500); await schrijf("Van de inbreker"); await inOpslag(eerst.appUrl, token);
  assert.deepEqual(await titels(eerst.appUrl, token), ["Van de inbreker", "Van mij"]);

  // Zonder dat je zegt dat er is ingebroken begint er niets naast een cloud die gewoon draait.
  const plek = { id: "local", plek: "hel", maat: "s" };
  assert.match(await mis("/api/verder", { ...plek, moment }), /draait gewoon/); assert.match(await mis("/api/verder", { ...plek, inbraak: true }), /Kies een moment/);
  assert.match(await mis("/api/verder/moment", { moment: Date.now() + 60_000 }), /al geweest/); assert.match(await mis("/api/verder/moment", { moment: "gisteren" }), /al geweest/);
  const vroeg = await goed("POST", "/api/verder/moment", { moment: 1e12 }); assert.equal(vroeg.tot, null); assert.ok(vroeg.oudste > 1e12); assert.match(await mis("/api/verder", { ...plek, moment: 1e12, inbraak: true }), /later moment/);
  const b = await goed("POST", "/api/verder/moment", { moment }); assert.ok(b.tot <= moment && b.tot > moment - 60_000); assert.deepEqual(b.stil, []);
  const oud = alle().length; assert.equal((await goed("GET", "/api/config")).stores.some((s: { over?: unknown }) => s.over), false, "alleen kijken verandert niets");

  await goed("POST", "/api/verder", { ...plek, moment, inbraak: true });
  const na = await waitFor("de nieuwe cloud", async () => { const s = (await c("GET", "/api/status")).json; return s.appUrl !== eerst.appUrl && s.live?.nodes?.some((x: { status: string; country: string }) => x.status === "ready" && x.country === "FI") && s; }, 120_000);
  const tokenNa = await inloggen(na.appUrl); assert.deepEqual(await titels(na.appUrl, tokenNa), ["Van mij"]); assert.equal(alle().length, oud + 1, "de oude servers blijven staan");
  // De oude cloud neemt niets meer aan, en de nieuwe gaat gewoon door, ook na een herstart en met de back-up van nu.
  await waitFor("de oude cloud gaat op slot", async () => (await api(eerst.appUrl, "/api/notities", { method: "POST", token, body: { titel: "Te laat", tekst: "x" } }).catch(() => ({ status: 503 }))).status !== 200, 90_000);
  assert.equal((await api(na.appUrl, "/api/notities", { method: "POST", token: tokenNa, body: { titel: "Van daarna", tekst: "x" } })).status, 200); await inOpslag(na.appUrl, tokenNa); await wacht(1500);
  const later = await goed("POST", "/api/verder/moment", { moment: Date.now() }); assert.ok(later.tot > b.tot + 10_000, "wat de nieuwe cloud bewaart telt weer mee"); assert.deepEqual(await titels(na.appUrl, tokenNa), ["Van daarna", "Van mij"]);
});
