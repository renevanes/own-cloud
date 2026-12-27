/**
 * Herstellen zonder de naam van de bucket: staan er bij die aanbieder meer back-ups van dezelfde cloud, dan telt de nieuwste. Een oude bucket (van
 * de tijd dat je cloud daar draaide) past bij dezelfde herstelsleutel, maar zou je dagen of maanden terugzetten.
 */
import { after, test } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { findAdminConfig } from "../src/cluster/admin.js";
import { keysFor } from "../src/cluster/config.js";
import { sealJson } from "../src/cluster/crypto.js";
import { makeStore } from "../src/cluster/stores.js";
import { fakeS3 } from "./helpers/fake-s3.js";

test("van meer back-ups bij één aanbieder komt de nieuwste terug", async () => {
  const s3 = fakeS3(), endpoint = `http://127.0.0.1:${await s3.listening}`; after(() => s3.close());
  const masterKey = crypto.randomBytes(32).toString("hex"), ander = crypto.randomBytes(32).toString("hex");
  const bij = (bucket: string) => ({ name: bucket, type: "s3" as const, purpose: "backup" as const, endpoint, region: "x", bucket, accessKey: "a", secretKey: "s" });
  const zet = async (bucket: string, sleutel: string, bijgewerkt: number | null) => {
    await fetch(`${endpoint}/${bucket}`, { method: "PUT" });
    const k = keysFor({ masterKey: sleutel }).manifest!, s = makeStore(bij(bucket));
    await s.put("admin-config.enc", sealJson(k, { cluster: "c", masterKey: sleutel, stores: [bij(bucket)] }, "admin-config"));
    if (bijgewerkt) await s.put("manifest.enc", sealJson(k, { cluster: "c", updated: bijgewerkt, nodes: [] }, "manifest"));
  };
  const zoek = async (sleutel = masterKey) => { const { bucket: _, ...zonder } = bij(""); const r = await findAdminConfig(sleutel, zonder as never); return [r.store.bucket, r.config.stores[0].bucket]; };

  await zet("a-half", masterKey, null); // nooit afgemaakt: er staat geen stand bij
  await zet("b-oud", masterKey, 1000); await zet("c-nieuw", masterKey, 3000); await zet("d-ouder", masterKey, 2000);
  await zet("e-iemand-anders", ander, 9000);
  assert.deepEqual(await zoek(), ["c-nieuw", "c-nieuw"]);
  assert.deepEqual(await zoek(ander), ["e-iemand-anders", "e-iemand-anders"]);
  await assert.rejects(zoek(crypto.randomBytes(32).toString("hex")), /past niet bij de opslag/);
  // Eén bucket die er wel is maar geen stand heeft, is nog altijd beter dan niets.
  for (const b of ["b-oud", "c-nieuw", "d-ouder"]) s3.buckets.delete(b);
  assert.deepEqual(await zoek(), ["a-half", "a-half"]);
});
