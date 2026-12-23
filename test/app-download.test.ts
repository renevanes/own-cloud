/** De app van je eigen cloud ophalen (src/appDist.ts): alleen ingelogd, en een onderbroken download kan verder. */
import { test } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "eigen-app-download-"));
process.env.DATA_DIR = path.join(tmp, "data");
process.env.APP_DIST_DIR = path.join(tmp, "app-dist");
const { buildApp } = await import("../src/server.js");
const { setPassword, createToken } = await import("../src/auth.js");
const { db } = await import("../src/db.js");

test("app downloaden: heel, alleen de rest, en niet zonder inloggen", async (t) => {
  const app = await buildApp();
  t.after(async () => { await app.close(); db.close(); fs.rmSync(tmp, { recursive: true, force: true }); });
  setPassword("long-test-password");
  const authorization = `Bearer ${createToken()}`, url = "/app/eigen-cloud.apk";
  assert.equal((await app.inject({ url, headers: { authorization } })).statusCode, 404);
  const apk = crypto.randomBytes(5000);
  fs.mkdirSync(process.env.APP_DIST_DIR!);
  fs.writeFileSync(path.join(process.env.APP_DIST_DIR!, "eigen-cloud.apk"), apk);

  assert.equal((await app.inject({ url })).statusCode, 401);
  const heel = await app.inject({ url, headers: { authorization } });
  assert.equal(heel.statusCode, 200);
  assert.deepEqual(heel.rawPayload, apk);
  assert.equal(Number(heel.headers["content-length"]), 5000);
  assert.equal(heel.headers["content-type"], "application/vnd.android.package-archive");
  assert.doesNotMatch(String(heel.headers["cache-control"]), /immutable|max-age=[1-9]/);

  const rest = await app.inject({ url, headers: { authorization, range: "bytes=2000-" } });
  assert.equal(rest.statusCode, 206);
  assert.equal(rest.headers["content-range"], "bytes 2000-4999/5000");
  assert.deepEqual(rest.rawPayload, apk.subarray(2000));
  assert.equal((await app.inject({ url, headers: { authorization, range: "bytes=5000-" } })).statusCode, 416);
});
