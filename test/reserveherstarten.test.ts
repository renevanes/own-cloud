/** 'reserve-herstarten' en 'status' met een leessleutel: alleen de stille reserve start opnieuw, en er wordt niets gewist. */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fakeS3 } from "./helpers/fake-s3.js";
import { fakeScaleway, SCW } from "./helpers/fake-scaleway.js";
import { sealJson } from "../src/cluster/crypto.js";
import { keysFor } from "../src/cluster/config.js";
import { makeStore } from "../src/cluster/stores.js";

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "herstart-"));
const { mijnCloud } = await import("../src/console/mijncloud.js"), { extraConfig, verpakSleutel, SLEUTEL, EXTRA_BUCKET } = await import("../src/console/mijncloud-basis.js");
const snapshotSleutel = (ts: number) => `db/snapshots/${"9".padStart(12, "0")}-1-${ts}.snap`;
const WW = "een-heel-lang-wachtwoord", HOOFD = "203.0.113.2", RESERVE = "203.0.113.1";

test("de reserve herstarten: alleen die server, en alleen als hij stil is", async (t) => {
  const s3 = fakeS3(), scw = fakeScaleway(), backupUrl = `http://127.0.0.1:${await s3.listening}`;
  process.env.EIGEN_SCW_API = `http://127.0.0.1:${await scw.listening}`;
  t.after(async () => { await s3.close(); await scw.close(); delete process.env.EIGEN_SCW_API; fs.rmSync(process.env.DATA_DIR!, { recursive: true, force: true }); });
  let stil = true, hoofdStil = false, binnen = true, opdrachten = 0;
  const regels: string[] = [];
  const o: any = {
    overleg: {
      stand: async () => ({ leaderUrl: "http://fra:7946", live: { leader: true, nodes: [], jobs: [], events: [{ ts: 1e12, level: "warn", message: "Rechtstreeks gemeld" }] } }),
      opdracht: async (_c: unknown, url: string, soort: string) => { assert.deepEqual([url, soort], ["http://fra:7946", "snapshot"]); opdrachten++; assert.ok(!scw.st.servers.some((s) => s.herstart), "eerst de back-up"); await winkel.put(snapshotSleutel(2e12), Buffer.from("x")); return { ok: true }; },
      leeft: async () => "geen antwoord",
    },
    upcloudToken: "up-tok", wachtwoord: WW, domein: "mijn.vanes.nl", wachtMs: 5, maxWachtMs: 200, log: (s: string) => regels.push(s), backup: SCW, backupUrl, webserver: async () => true, zoekAdres: async () => [],
    vraag: async (ip: string, _h: string, pad: string) => {
      if (ip === RESERVE) { if (scw.st.servers.some((s) => s.herstart)) stil = false; return { status: stil ? 502 : 200, json: null }; }
      if (hoofdStil) return { status: 502, json: null };
      if (pad === "/api/login") return binnen ? { status: 200, json: { token: "t" } } : { status: 503, json: { error: "nog niet bevestigd" } };
      if (pad === "/api/cluster/status") return { status: 200, json: { lastSeq: 90, term: 7, nodes: [{ id: "ams", place: "Scaleway Amsterdam", status: "ready", lastContact: 0, lag: 90 }], stores: [], jobs: [], events: [{ ts: 1e12, level: "warn", message: "Er was iets" }] } };
      if (pad === "/api/beheer/extra-backup") return { status: 200, json: { hoofd: "fra", servers: [{ id: "ams", kind: "data", status: "ready", bij: false }] } };
      return { status: 200, json: {} };
    },
  };
  const bucket = `${EXTRA_BUCKET}x`, masterKey = "ab".repeat(32), st = extraConfig(o, bucket);
  s3.buckets.set(bucket, { lock: false, versioning: false, retentionDays: 0, objects: new Map() } as any);
  const c: any = { cluster: "mijn-cloud", masterKey, domain: o.domein, stores: [st], providers: {}, dns: [], policy: {}, image: {}, appEnv: {} }, keys = keysFor(c), winkel = makeStore(st);
  await winkel.put(SLEUTEL, verpakSleutel(masterKey, WW));
  await winkel.put("admin-config.enc", sealJson(keys.manifest!, c, "admin-config"));
  await winkel.put("manifest.enc", sealJson(keys.manifest!, { state: "awake", leader: "fra", updated: Date.now(), nodes: [
    { id: "ams", kind: "data", provider: "scaleway", region: "nl-ams-1", status: "ready", ipv4: RESERVE },
    { id: "fra", kind: "data", provider: "upcloud", region: "de-fra1", status: "ready", ipv4: HOOFD },
    { id: "hel", kind: "witness", provider: "hetzner", region: "hel1", status: "ready", ipv4: "203.0.113.3" }] }, "manifest"));
  const server = (id: string, address: string) => ({ id, state: "running", tags: ["cluster=mijn-cloud"], public_ips: [{ id: `ip-${id}`, address }], volumes: {} });
  scw.st.servers.push(server("ams", RESERVE), server("ander", "203.0.113.9"));

  const stand = (await mijnCloud("status", { ...o, metGezondheid: true })).gezondheid!.join("\n");
  assert.match(stand, /reserve: \/healthz geeft 502, webserver antwoordt/); assert.match(stand, /Scaleway Amsterdam ams: ready.*contact nog niet, achter 90/); assert.match(stand, /warn Er was iets/);
  binnen = false;
  assert.match((await mijnCloud("status", { ...o, metGezondheid: true })).gezondheid!.join("\n"), /503.*\nleidt: fra\nams data: ready, niet bij[^]*Rechtstreeks gemeld/, "zonder inloggen de stand met de hoofdsleutel");

  hoofdStil = true;
  await assert.rejects(mijnCloud("reserve-herstarten", o), /hoofdcloud antwoordt nu niet; er is niets veranderd/);
  hoofdStil = false;
  assert.ok(!scw.st.servers.some((s) => s.herstart), "nog niets herstart");

  await winkel.put(snapshotSleutel(1e12), Buffer.from("x"));
  await mijnCloud("reserve-herstarten", { ...o, maxWachtMs: 5000 });
  assert.equal(opdrachten, 1); assert.ok(regels.some((r) => /eerst een verse volledige back-up/.test(r)));
  assert.deepEqual(scw.st.servers.map((s) => [s.id, s.state, s.herstart ?? 0]), [["ams", "running", 1], ["ander", "running", 0]], "alleen de reserve, en niets weg");
  assert.ok(regels.some((r) => /De reserve antwoordt weer/.test(r)));
  await assert.rejects(mijnCloud("reserve-herstarten", o), /antwoordt gewoon/);
});
