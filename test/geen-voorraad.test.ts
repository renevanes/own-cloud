/** Een aanbieder heeft even geen servers over: gewone taal, een andere plek uit het pakket, en de eigenaar van de Dienst hoort het één keer. */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fakeServers } from "./helpers/fake-servers.js";
import { GeenVoorraad, maakServer } from "../src/cluster/voorraad.js";
import * as starten from "../src/console/starten.js";
import { ApiError } from "../src/broker/aanroep.js";
import { grensVan, meldGrens } from "../src/broker/grenzen.js";
import { openDb } from "../src/broker/db.js";

test("de ruwe fout van een aanbieder wordt gewone taal, een andere fout blijft wat hij was", async () => {
  const mis = (tekst: string) => maakServer({ provider: "hetzner", region: "fsn1" }, async () => { throw new Error(tekst); });
  for (const t of ['POST https://x/servers → 412 {"error":{"code":"resource_unavailable"}}', 'POST https://x/servers → 409 {"error":{"code":"placement_error"}}', 'POST https://x → 503 {"type":"out_of_stock"}'])
    await assert.rejects(mis(t), (e) => e instanceof GeenVoorraad && e.message === "Bij Hetzner Falkenstein zijn nu geen servers van dit formaat over");
  await assert.rejects(mis('POST https://x/servers → 403 {"error":{"code":"resource_limit_exceeded"}}'), /resource_limit_exceeded/);
});

test("starten: is de eerste plek vol, dan de volgende uit het pakket", async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "voorraad-")), fake = fakeServers("tok"), api = `http://127.0.0.1:${await fake.listening}/hz`;
  t.after(async () => { starten.vergeet(); await fake.close(); fs.rmSync(dir, { recursive: true, force: true }); });
  const plek = (region: string, kind = "data") => ({ provider: "hetzner", region, size: "cx23", kind });
  const c: any = { cluster: "vanes", domain: "vanes.test", masterKey: "ab".repeat(32), clusterPort: 7946, image: { ref: "x" }, appEnv: { MAIL_FROM: "rene@vanes.test" }, dns: [], providers: { hetzner: { token: "tok", api } }, console: {},
    stores: [{ name: "werk", type: "fs", purpose: "replica", dir }], policy: { minDataNodes: 2, witnesses: 1, placement: [plek("fsn1"), plek("nbg1", "witness"), plek("hel1")] } };
  const k: any = { serverOffers: () => [{ id: "hetzner", name: "Hetzner", regions: [{ id: "fsn1", city: "Falkenstein" }, { id: "hel1", city: "Helsinki" }] }], bewaar() {}, appUrl: () => null };
  const start = () => starten.startLaunch(k, c, c.policy.placement[0], 0);

  fake.op.set("fsn1", 412); fake.op.set("hel1", 412);
  await assert.rejects(start(), (e: any) => e.statusCode === 503 && /Hetzner Falkenstein/.test(e.message));
  assert.equal(fake.hz.size, 0); assert.equal(starten.bezig(), false, "je kunt het meteen weer proberen"); assert.equal(c.console.startPoging, undefined); assert.ok(!c.console.done);

  fake.op.delete("hel1"); fake.calls.length = 0;
  await start(); starten.vergeet();
  assert.deepEqual(fake.calls.filter((x) => x.method === "POST" && x.path.endsWith("/servers")).map((x) => x.body.location), ["fsn1", "hel1"], "nooit op de plek van de scheidsrechter");
  assert.equal(fake.hz.size, 1); assert.equal(c.console.firstLaunch.region, "hel1"); assert.match(starten.stand()!.steps[0].label, /Helsinki/);
});

test("de eigenaar hoort het één keer per dag, met wat hij kan doen", async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "voorraad-")), db = openDb(dir), post: string[][] = [];
  t.after(() => { db.close(); fs.rmSync(dir, { recursive: true, force: true }); });
  const ctx: any = { db, cfg: { adminEmail: "ik@dienst.test" }, mail: { send: async (...x: string[]) => { post.push(x); } } };
  const g = grensVan(new ApiError("Hetzner", 412, "op", { error: { code: "resource_unavailable" } }))!;
  await meldGrens(ctx, g); await meldGrens(ctx, g);
  assert.equal(post.length, 1); assert.match(JSON.stringify(post[0]), /Even geen servers over bij Hetzner.*Je hoeft niets te doen/);
});
