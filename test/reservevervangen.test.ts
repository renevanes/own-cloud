/** 'reserve-vervangen': eerst een back-up en een kopie van de oude schijf, dan pas de opdracht om te vervangen. */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fakeScaleway, SCW } from "./helpers/fake-scaleway.js";
import { ScalewayProvider } from "../src/cluster/adapters/scaleway.js";
import { startVersie } from "../src/cluster/jobs.js";
import { makeStore } from "../src/cluster/stores.js";
import { NIEUWE_SCHIJF, vervangReserve } from "../src/console/reservevervangen.js";

test("een stille reserve vervangen: niets weg voordat er een back-up en een kopie zijn", async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vervang-")), scw = fakeScaleway();
  process.env.EIGEN_SCW_API = `http://127.0.0.1:${await scw.listening}`;
  t.after(async () => { await scw.close(); delete process.env.EIGEN_SCW_API; fs.rmSync(dir, { recursive: true, force: true }); });
  scw.st.servers.push({ id: "ams", state: "running", tags: [], public_ips: [], volumes: { 0: { id: "schijf-oud", volume_type: "sbs_volume" } } });
  const beheer = new ScalewayProvider({ secretKey: SCW.secretKey, projectId: "proj-1" }), store = makeStore({ name: "a", type: "fs", purpose: "backup", dir });
  let ts = 1e12, backup = true, contact = Date.now(), kopie: () => Promise<number> = () => beheer.bewaarSchijven("nl-ams-1/ams/ip", "oud", 1), uitslag = "done";
  const gedaan: string[] = [], jobs: any[] = [], nodes: any[] = [{ id: "ams", status: "ready", ipv4: "203.0.113.1", get lastContact() { return contact; } }, { id: "fra", status: "ready", isLeader: true, ipv4: "203.0.113.2", lastContact: Date.now() }];
  const o: any = {
    c: {}, stores: [store], nodeId: "ams", naar: { provider: "scaleway", region: "nl-ams-1", size: "DEV1-S", country: "NL" }, log: () => {}, wachtMs: 5, maxWachtMs: 300, bewaar: () => kopie(),
    met: {
      stand: async () => ({ leaderUrl: "http://fra:7946", live: { nodes: [...nodes], jobs: [...jobs] } }),
      opdracht: async (_c: unknown, _u: string, soort: string, params: any) => {
        gedaan.push(soort);
        if (soort === "snapshot") { if (backup) await store.put(`db/snapshots/${"9".padStart(12, "0")}-1-${++ts}.snap`, Buffer.from("x")); return { ok: true }; }
        assert.equal(scw.st.kopieen[0]?.status, "available", "eerst de kopie van de schijf");
        assert.deepEqual(params, { nodeId: "ams", kind: "data", to: { provider: "scaleway", region: "nl-ams-1", size: "DEV1-S", country: "NL", kind: "data", disk: NIEUWE_SCHIJF } });
        jobs.push({ id: `j${jobs.length}`, type: "move", status: uitslag, error: uitslag === "failed" ? "geen plek" : null }); if (uitslag === "done") nodes.push({ id: "nieuw", status: "ready", ipv4: "203.0.113.9", lastContact: Date.now() });
        return { ok: true, id: jobs.at(-1).id };
      },
    },
  };
  await assert.rejects(vervangReserve(o), /kort geleden nog van zich horen/); assert.deepEqual(gedaan, []);
  await assert.rejects(vervangReserve({ ...o, nodeId: "fra" }), /doet al niet meer mee/);
  contact = Date.now() - 3600_000; backup = false; await assert.rejects(vervangReserve(o), /back-up lukte niet/);
  backup = true; kopie = async () => { throw new Error("mag niet"); }; await assert.rejects(vervangReserve(o), /mag niet/);
  assert.ok(!gedaan.includes("move"), "zonder back-up en kopie wordt er niets vervangen");
  kopie = () => beheer.bewaarSchijven("nl-ams-1/ams/ip", "oud", 1); uitslag = "failed"; await assert.rejects(vervangReserve(o), /geen plek\. De oude server staat er nog/);
  uitslag = "done"; assert.deepEqual(await vervangReserve(o), { ipv4: "203.0.113.9" });
  assert.equal(scw.st.kopieen[0].volume_id, "schijf-oud");
  jobs.push({ id: "x", type: "spawn", status: "running" }); await assert.rejects(vervangReserve(o), /al met een server bezig/);
});

test("een nieuwe server begint niet met een oudere versie dan de leider", () => {
  const r = (version: string) => ({ version, image: `x:${version}` });
  assert.equal(startVersie(r("1.170"), r("1.177"), "1.177")!.version, "1.177");
  assert.equal(startVersie(r("1.170"), r("1.176"), "1.177")!.version, "1.170", "een oudere uitgave is geen verbetering");
  assert.equal(startVersie(r("1.177"), r("1.178"), "1.177")!.version, "1.177", "na een gewone update precies die versie");
  assert.equal(startVersie(null, r("1.178"), "1.177"), null);
});
