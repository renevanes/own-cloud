/** De controles op wat een app opstuurt: ze kloppen allemaal, en worden bij het starten nog niet gemaakt. */
import { test, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import Fastify from "fastify";
import { luieSchemas, pasBijGebruik } from "../src/schemas.js";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "schemas-"));
process.env.DATA_DIR = tmp;
const { db } = await import("../src/db.js");
const { buildApp } = await import("../src/server.js");
after(() => { db.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

test("elk schema is te maken: een schrijffout blijkt hier, en niet pas als iemand het scherm gebruikt", async () => {
  process.env.SCHEMAS_METEEN = "1";
  try { const app = await buildApp(); await app.ready(); await app.close(); } finally { delete process.env.SCHEMAS_METEEN; }
});

test("een controle ontstaat bij het eerste gebruik, één keer", () => {
  let gemaakt = 0;
  const lui = pasBijGebruik(() => { gemaakt++; const c = (d: unknown) => { c.errors = d === 1 ? null : ["fout"]; return d === 1; }; c.errors = null as unknown; return c; });
  assert.equal(gemaakt, 0);
  assert.equal(lui(2), false); assert.deepEqual(lui.errors, ["fout"]);
  assert.equal(lui(1), true); assert.equal(lui.errors, null); assert.equal(gemaakt, 1);
});

test("het gedrag is hetzelfde als bij Fastify zelf: weigeren, omzetten en aanvullen", async () => {
  const antwoorden = [];
  for (const opties of [{}, { schemaController: luieSchemas() }]) {
    const app = Fastify({ ...opties, ajv: { customOptions: { removeAdditional: false } } });
    app.post("/proef", { schema: {
      body: { type: "object", properties: { n: { type: "integer", minimum: 1 }, s: { type: "string", default: "leeg" } }, required: ["n"], additionalProperties: false },
      querystring: { type: "object", properties: { v: { type: "integer" } } },
    } }, async (req) => ({ body: req.body, query: req.query }));
    const uit = [];
    for (const [url, payload] of [["/proef?v=3", { n: "4" }], ["/proef", { n: 0 }], ["/proef", { n: 1, x: 1 }], ["/proef?v=a", { n: 1 }], ["/proef", {}], ["/proef", undefined]] as const) {
      const r = await app.inject({ method: "POST", url, payload }); uit.push([r.statusCode, r.json()]);
    }
    antwoorden.push(uit); await app.close();
  }
  assert.deepEqual(antwoorden[1], antwoorden[0]);
  assert.deepEqual(antwoorden[1][0], [200, { body: { n: 4, s: "leeg" }, query: { v: 3 } }]);
  assert.deepEqual(antwoorden[1].slice(1).map(([code]) => code), [400, 400, 400, 400, 400]);
});
