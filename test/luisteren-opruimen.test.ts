import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "eigen-opruimen-"));
process.env.DATA_DIR = path.join(tmp, "data"); process.env.MAIL_DOMAINS = "opruimen.test"; process.env.MAIL_FROM = "owner@opruimen.test";
const { buildApp } = await import("../src/server.js");
const { setPassword, createToken } = await import("../src/auth.js");
const { db, getSetting, setSetting } = await import("../src/db.js");
const { runtime } = await import("../src/cluster/runtime.js");
const { opruimRonde, OPRUIM_FEATURE } = await import("../src/luisteren/opruimen.js");
let app: Awaited<ReturnType<typeof buildApp>>, token: string;
before(async () => { app = await buildApp(); setPassword("long-test-password"); token = createToken(); });
after(async () => { await app.close(); db.close(); fs.rmSync(tmp, { recursive: true, force: true }); });
const tel = (t: string) => db.prepare(`SELECT COUNT(*) FROM ${t}`).pluck().get();

test("podcasts, radio en nieuws zijn weg; de rest van het pakket blijft", async () => {
  const headers = { authorization: `Bearer ${token}` }, r = await app.inject({ url: "/api/uitbreidingen", headers }); assert.equal(r.statusCode, 200, r.body);
  for (const id of ["podcasts", "radio", "nieuws"]) { assert.ok(!r.body.includes(`"id":"${id}"`), id); assert.equal((await app.inject({ url: `/api/${id}`, headers })).statusCode, 404); }
  for (const id of ["ereader", "later-lezen", "spotify"]) assert.ok(r.body.includes(`"id":"${id}"`), id);
});

test("wat bewaard was wordt gewist, maar pas als elke server de nieuwe versie heeft", async () => {
  db.prepare("INSERT INTO radio_zenders (user_id, bron, naam, url) VALUES (1, 'x', 'Radio Polder', 'https://a.test/')").run();
  const p = db.prepare("INSERT INTO podcasts (user_id, feed, titel, gemaakt) VALUES (1, 'https://a.test/feed', 'Proef', 1)").run().lastInsertRowid;
  const af = db.prepare("INSERT INTO podcast_afleveringen (user_id, podcast_id, guid, titel, url, datum) VALUES (1, ?, ?, 'Aflevering', 'https://a.test/1.mp3', 1)"); db.transaction(() => { for (let i = 0; i < 1200; i++) af.run(p, `g${i}`); })();
  setSetting("podcasts:1", "{}"); setSetting("podcasts-anders", "blijft");
  const oud = runtime.featureMissing; runtime.featureMissing = (f) => f === OPRUIM_FEATURE; await opruimRonde(); assert.equal(tel("podcast_afleveringen"), 1200);
  runtime.featureMissing = oud; await opruimRonde();
  for (const t of ["radio_zenders", "podcasts", "podcast_afleveringen"]) assert.equal(tel(t), 0, t);
  assert.equal(getSetting("podcasts:1"), undefined); assert.equal(getSetting("podcasts-anders"), "blijft");
});
