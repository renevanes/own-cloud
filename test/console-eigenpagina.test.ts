/** De beheerconsole antwoordt alleen op zijn eigen naam en alleen aan zijn eigen pagina. */
import { test } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "eigenpagina-"));
process.env.EIGEN_VAULT = path.join(dir, "kluis.json");
const { buildConsole } = await import("../src/console/server.js");
const { eigenNaam } = await import("../src/console/eigenpagina.js");

test("welke namen van deze computer zelf zijn", () => {
  for (const h of ["localhost:4000", "127.0.0.1:4000", "[::1]:4000", "192.168.1.20", "raspberrypi:4000", "raspberrypi.local", "nas.home.arpa:80", "LOCALHOST"]) assert.equal(eigenNaam(h, ""), true, h);
  for (const h of ["kwaad.example", "kwaad.example:4000", "localhost.kwaad.example", "127.0.0.1.nip.io", "local", undefined, "", "a b", "x.local.kwaad.example", "localhost@kwaad.example"]) assert.equal(eigenNaam(h, ""), h === "local", String(h));
  assert.equal(eigenNaam("console.thuis.nl:4000", "a.nl, console.thuis.nl"), true); assert.equal(eigenNaam("thuis.nl", "console.thuis.nl"), false);
});

test("een andere website komt er niet bij en kan de kluis niet wissen", async (t) => {
  const app = await buildConsole();
  t.after(async () => { await app.close(); fs.rmSync(dir, { recursive: true, force: true }); });
  fs.writeFileSync(process.env.EIGEN_VAULT!, "{}");
  const vraag = (method: "GET" | "POST", url: string, headers: Record<string, string>) => app.inject({ method, url, headers, ...(method === "POST" ? { payload: { confirm: true } } : {}) });
  assert.equal((await vraag("GET", "/api/state", { host: "kwaad.example:4000" })).statusCode, 403);
  for (const headers of [{ host: "kwaad.example:4000", origin: "http://kwaad.example:4000" }, { host: "localhost:4000", origin: "https://kwaad.example" }, { host: "localhost:4000", origin: "null" }, { host: "localhost:4000", origin: "http://localhost:3000" }])
    assert.equal((await vraag("POST", "/api/vault/forget", headers)).statusCode, 403, JSON.stringify(headers));
  assert.ok(fs.existsSync(process.env.EIGEN_VAULT!), "de kluis staat er nog");
  const pagina = await vraag("GET", "/", { host: "localhost:4000" });
  assert.equal(pagina.statusCode, 200); assert.match(String(pagina.headers["content-security-policy"]), /script-src 'self'.*frame-ancestors 'none'/); assert.equal(pagina.headers["x-content-type-options"], "nosniff");
  const staat = await vraag("GET", "/api/state", { host: "127.0.0.1:4000" });
  assert.equal(staat.statusCode, 200); assert.equal(staat.headers["cache-control"], "no-store");
  assert.equal((await vraag("POST", "/api/vault/forget", { host: "localhost:4000", origin: "http://localhost:4000" })).statusCode, 200);
});

test("de knop op het herstelblad past bij wat de pagina toelaat", () => {
  const bron = fs.readFileSync(new URL("../src/console/eigenpagina.ts", import.meta.url), "utf8");
  const knoppen = [...fs.readFileSync(new URL("../src/console/herstelblad.ts", import.meta.url), "utf8").matchAll(/onclick="([^"]*)"/g)].map((m) => m[1]);
  assert.ok(knoppen.length); for (const k of knoppen) assert.ok(bron.includes(`'sha256-${crypto.createHash("sha256").update(k).digest("base64")}'`), k);
});
