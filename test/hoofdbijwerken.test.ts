/** 'hoofd-bijwerken': alleen de hoofdcloud, met eerst een verse back-up, en nooit via de taak die een stille server vervangt. */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { hoofdBijwerken } from "../src/console/hoofdbijwerken.js";
import { makeStore } from "../src/cluster/stores.js";

const pin = (r: string) => `${r.replace(/:[^/:]+$/, "")}@sha256:${"a".repeat(64)}`;

test("de hoofdcloud alleen bijwerken", async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "hoofd-")); t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const store = makeStore({ name: "a", type: "fs", purpose: "backup", dir });
  let versie = "1.170", backup = true, goed = true, result: any = null, ts = 1e12, leider: string | null = "http://fra:7946", updater = true;
  const gedaan: string[] = [], berichten: any[] = [];
  const o: any = {
    c: { image: { ref: "ghcr.io/rene/eigen-cloud:latest", caddyRef: "ghcr.io/rene/eigen-caddy:latest" } }, stores: [store], log: () => {}, wachtMs: 5, maxWachtMs: 300,
    met: { stand: async () => ({ leaderUrl: leider, live: null }), opdracht: async (_c: unknown, _u: string, soort: string) => { gedaan.push(soort); if (backup) await store.put(`db/snapshots/${"9".padStart(12, "0")}-1-${++ts}.snap`, Buffer.from("x")); return { ok: true }; } },
    zoek: async (r: string) => { gedaan.push(r); return { pinned: pin(r), version: "1.174" }; },
    bericht: async (url: string, m: any) => {
      assert.equal(url, "http://fra:7946"); berichten.push(m.type);
      if (m.type === "nodeInfo") return { version: versie, updater, result };
      assert.deepEqual([m.app, m.caddy, m.version], [pin("ghcr.io/rene/eigen-cloud:x"), pin("ghcr.io/rene/eigen-caddy:x"), "1.174"]);
      result = { id: m.id, ok: goed, rolledBack: !goed, error: goed ? null : "kwam niet gezond op" }; if (goed) versie = "1.174";
      return { ok: true };
    },
  };
  leider = null; await assert.rejects(hoofdBijwerken(o), /antwoordt nu niet; er is niets veranderd/);
  leider = "http://fra:7946"; updater = false; await assert.rejects(hoofdBijwerken(o), /niet bijwerken; er is niets veranderd/);
  updater = true; backup = false; await assert.rejects(hoofdBijwerken(o), /verse volledige back-up lukte niet/);
  assert.ok(!berichten.includes("applyUpdate"), "zonder back-up verandert er niets");
  backup = true; goed = false; await assert.rejects(hoofdBijwerken(o), /kwam niet gezond op\. De vorige versie draait weer/);
  goed = true; assert.deepEqual(await hoofdBijwerken(o), { ok: true, versie: "1.174" });
  assert.ok(gedaan.includes("ghcr.io/rene/eigen-caddy:v1.174"), "webserver van dezelfde uitgave"); assert.ok(!gedaan.includes("update"), "nooit de gewone update-taak");
  const n = berichten.length; assert.deepEqual(await hoofdBijwerken(o), { ok: true, versie: "1.174" }); assert.equal(berichten.length, n + 1, "al bij: alleen gekeken");
});
