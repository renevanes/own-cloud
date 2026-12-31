/** Je hele cloud is weg, en Beheer laat hem ergens anders verdergaan (src/console/verder.ts): met de laatste back-up, op de plek die je kiest. */
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { api, inOpslag, servers, waitFor } from "./helpers/cluster.js";

const base = fs.mkdtempSync(path.join(os.tmpdir(), "verder-"));
Object.assign(process.env, { EIGEN_CONSOLE_LOCAL: "1", EIGEN_VAULT: path.join(base, "kluis.json"), CLUSTER_FAST: "1", EIGEN_AANBIEDERS_URL: "http://127.0.0.1:1/" });
const { buildConsole } = await import("../src/console/server.js"), { maten } = await import("../src/console/verder.js");
const alle = () => Object.entries(servers(base));
after(() => { for (const [, s] of alle()) try { process.kill(-s.pid, "SIGKILL"); } catch { /* al weg */ } fs.rmSync(base, { recursive: true, force: true }); });

test("van klein, gewoon en ruim steeds de goedkoopste, en niets wat op is", () => {
  const m = (size: string, ramGb: number, monthly: number | null, uit = false) => ({ size, label: size, ramGb, cpus: 2, monthly, ...(uit ? { uit } : {}) });
  assert.deepEqual(maten([m("mini", 1, 2), m("a", 2, 4), m("b", 4, 7), m("c", 4, 6), m("op", 4, 5, true), m("d", 8, 12)] as never).map((x) => x.size), ["a", "c", "d"]);
  assert.deepEqual(maten([m("groot", 16, 9)] as never).map((x) => x.size), ["groot"], "één keer noemen is genoeg");
  assert.deepEqual(maten([m("mini", 1, 2)] as never), []);
  const traag = { ...m("traag", 4, 3), traag: true };
  assert.deepEqual(maten([traag, m("a", 4, 5)] as never).map((x) => [x.size, x.traag]), [["a", undefined], ["traag", true]], "langzamer staat erbij, maar achteraan");
  assert.deepEqual(maten([{ ...traag, monthly: null }, m("a", 4, 5)] as never).map((x) => x.size), ["a"]);
  assert.deepEqual(maten([{ ...m("vreemd", 4, 0), monthly: null }, m("a", 4, 50)] as never).map((x) => x.size), ["a"], "een onbekende prijs wint niet");
  assert.deepEqual(maten([{ ...m("a", 4, 16), gb: 125 }] as never), [{ size: "a", cpus: 2, ram: 4, monthly: 16, schijf: 125 }], "met de schijf waar alles op past");
});

test("de cloud is weg: met de laatste back-up verder op een andere plek", { timeout: 300_000 }, async (t) => {
  const app = await buildConsole(); let cookie = ""; t.after(() => app.close());
  const c = async (method: "GET" | "POST", url: string, body?: unknown) => {
    const r = await app.inject({ method, url, payload: body as never, headers: cookie ? { cookie } : {} }), sc = r.headers["set-cookie"];
    if (sc) cookie = String(Array.isArray(sc) ? sc[0] : sc).split(";")[0];
    return { status: r.statusCode, json: r.json() as any };
  };
  const goed = async (method: "GET" | "POST", url: string, body?: unknown) => { const r = await c(method, url, body); assert.equal(r.status, 200, `${url}: ${JSON.stringify(r.json)}`); return r.json; };
  await goed("POST", "/api/setup/create", { domain: "verder.test", mailbox: "ik", appPassword: "mijn-cloud-wachtwoord", passphrase: "vier losse woorden hier" });
  const { groups } = await goed("GET", "/api/key"); await goed("POST", "/api/key/confirm", { g3: groups[2], g7: groups[6] });
  for (const purpose of ["replica", "backup"]) await goed("POST", "/api/stores", { offer: "localfs", region: "nl", purpose });
  await goed("POST", "/api/providers", { id: "local", fields: {} }); await goed("POST", "/api/presets/choose", { id: "europa" }); await goed("POST", "/api/dns", { mode: "manual" });
  assert.equal((await goed("GET", "/api/verder")).toestand, "leeg"); assert.match((await c("POST", "/api/verder", { id: "local", plek: "fra", maat: "s" })).json.error, /geen back-up/);

  await goed("POST", "/api/launch");
  const klaar = (n: number) => waitFor(`${n} servers klaar`, async () => { const s = (await c("GET", "/api/status")).json; return s.state === "awake" && s.live?.nodes?.filter((x: { status: string }) => x.status === "ready").length === n && s; }, 180_000);
  const eerst = await klaar(3); await waitFor("het starten is af", async () => (await c("GET", "/api/launch")).json?.done);
  const inloggen = async (url: string) => (await waitFor("inloggen", async () => { const r = await api(url, "/api/login", { method: "POST", body: { password: "mijn-cloud-wachtwoord" } }); return r.status === 200 && r; })).json.token as string;
  const token = await inloggen(eerst.appUrl); assert.equal((await api(eerst.appUrl, "/api/notities", { method: "POST", token, body: { titel: "Van voor de ramp", tekst: "x" } })).status, 200);
  assert.equal((await goed("GET", "/api/verder")).toestand, "draait"); assert.match((await c("POST", "/api/verder", { id: "local", plek: "fra", maat: "s" })).json.error, /draait gewoon/);
  await inOpslag(eerst.appUrl, token);

  // De hele aanbieder valt weg: alles staat nog, maar niets geeft antwoord.
  const oud = alle().map(([, s]) => s), wie = eerst.live.nodes as { id: string; kind: string }[], rechter = oud.find((s) => wie.find((n) => n.id === s.nodeId)!.kind === "witness")!, data = oud.filter((s) => s !== rechter);
  const stil = (s: { pid: number }, uit: boolean) => process.kill(-s.pid, uit ? "SIGSTOP" : "SIGCONT"), toestand = (wat: string) => waitFor(wat, async () => { const x = await goed("GET", "/api/verder"); return x.toestand === wat && x; });
  // Eén dataserver kan niet alleen verder. En is alleen de scheidsrechter nog over, dan is je cloud echt weg.
  stil(data[0], true); stil(rechter, true); await toestand("half"); assert.equal((await goed("GET", "/api/status")).half, true);
  stil(data[1], true); stil(rechter, false);
  const v = await toestand("weg"); assert.ok(v.gezien > Date.now() - 120_000); assert.deepEqual(v.opslag.map((s: { ok: boolean }) => s.ok), [true, true]);
  assert.deepEqual(v.aanbieders.filter((a: { sleutel: boolean }) => a.sleutel).map((a: { id: string; was: boolean }) => [a.id, a.was]), [["local", true]]);
  assert.match((await c("POST", "/api/verder/plekken", { id: "bestaat-niet" })).json.error, /uit de lijst/); assert.match((await c("POST", "/api/verder/plekken", { id: "hetzner" })).json.error, /Vul nog in/);
  const p = await goed("POST", "/api/verder/plekken", { id: "local" }); assert.deepEqual(p.plekken.map((x: { id: string; maten: unknown[] }) => [x.id, x.maten.length]), [["ams", 1], ["fra", 1], ["hel", 1]]);
  assert.match((await c("POST", "/api/verder", { id: "local", plek: "maan", maat: "s" })).json.error, /Kies eerst/);

  await goed("POST", "/api/verder", { id: "local", plek: "hel", maat: "s" });
  assert.match((await c("POST", "/api/verder", { id: "local", plek: "fra", maat: "s" })).json.error, /al gestart/);
  const na = await klaar(1); assert.deepEqual(na.live.nodes.map((n: { country: string }) => n.country), ["FI"], "één server, op de gekozen plek");
  const tokenNa = await inloggen(na.appUrl); assert.deepEqual((await api(na.appUrl, "/api/notities", { token: tokenNa })).json.items.map((n: { titel: string }) => n.titel), ["Van voor de ramp"]);
  await new Promise((r) => setTimeout(r, 5000)); assert.equal(alle().length, oud.length + 1, "er komen vanzelf geen servers bij, en de oude blijven staan");

  // De oude cloud komt terug: Beheer blijft bij de nieuwe.
  for (const s of data) stil(s, false);
  await new Promise((r) => setTimeout(r, 8000));
  const st = await goed("GET", "/api/status"); assert.equal(st.appUrl, na.appUrl); assert.deepEqual(st.live.nodes.map((n: { country: string }) => n.country), ["FI"]);
  assert.deepEqual((await api(na.appUrl, "/api/notities", { token: tokenNa })).json.items.length, 1);
});
