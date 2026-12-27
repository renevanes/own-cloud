/** Verkeer naar buiten gaat altijd over HTTP/1.1 (src/verkeer.ts), ook als de ander HTTP/2 aanbiedt. */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import http2 from "node:http2";
import path from "node:path";
import os from "node:os";
import { execFileSync } from "node:child_process";
import type { AddressInfo } from "node:net";

test("alleen src/verkeer.ts haalt undici zelf binnen", () => {
  const fout = fs.readdirSync("src", { recursive: true, encoding: "utf8" }).filter((f) => f.endsWith(".ts") && f !== "verkeer.ts" && /from "undici"|import\("undici"\)/.test(fs.readFileSync(path.join("src", f), "utf8")));
  assert.deepEqual(fout, [], "Haal request, fetch en maakAgent uit src/verkeer.ts");
});

test("een server die HTTP/2 kan, krijgt toch HTTP/1.1, zowel met request als met fetch en een eigen agent", async () => {
  const map = fs.mkdtempSync(path.join(os.tmpdir(), "verkeer-")), key = path.join(map, "k.pem"), cert = path.join(map, "c.pem");
  execFileSync("openssl", ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "2", "-subj", "/CN=localhost", "-addext", "subjectAltName=DNS:localhost", "-keyout", key, "-out", cert], { stdio: "ignore" });
  const server = http2.createSecureServer({ key: fs.readFileSync(key), cert: fs.readFileSync(cert), allowHTTP1: true }, (req, res) => { res.end(req.httpVersion); });
  await new Promise<void>((r) => server.listen(0, r));
  const url = `https://localhost:${(server.address() as AddressInfo).port}/`, script = path.join(map, "vraag.ts");
  // In een eigen proces: alleen daar geldt dit certificaat, en is te zien wat src/verkeer.ts vanaf het begin instelt.
  fs.writeFileSync(script, `const { request, fetch: haal, maakAgent } = await import(${JSON.stringify(path.resolve("src/verkeer.ts"))});
const uit = [await (await request(${JSON.stringify(url)})).body.text(), await (await haal(${JSON.stringify(url)})).text(), await (await haal(${JSON.stringify(url)}, { dispatcher: maakAgent({ connect: { timeout: 5000 } }) })).text(), await (await fetch(${JSON.stringify(url)})).text()];
console.log(uit.join(" ")); process.exit(0);`);
  try {
    const { execFile } = await import("node:child_process");
    const uit = await new Promise<string>((goed, fout) => execFile(process.execPath, ["--import", path.resolve("scripts/ts.mjs"), script], { env: { ...process.env, NODE_EXTRA_CA_CERTS: cert } }, (e, o, err) => (e ? fout(new Error(err)) : goed(o.trim()))));
    assert.equal(uit, "1.1 1.1 1.1 1.1");
  } finally { server.close(); fs.rmSync(map, { recursive: true, force: true }); }
});
