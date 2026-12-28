/** Waar iemand een lek meldt (src/meldadres.ts), en de lijst met onderdelen van anderen (scripts/softwarelijst.mjs). */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { proefDienst } from "./helpers/dienst.js";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "eigen-meldadres-")); process.env.DATA_DIR = tmp;
const REPO = path.resolve(import.meta.dirname, "..");
test.after(() => fs.rmSync(tmp, { recursive: true, force: true }));

test("security.txt staat op je cloud en op de Dienst, met hetzelfde adres als SECURITY.md", async () => {
  const { buildApp } = await import("../src/server.js"), { db } = await import("../src/db.js"), { securityTxt } = await import("../src/meldadres.js");
  const app = await buildApp(), dienst = await proefDienst();
  try {
    const r = await app.inject({ url: "/.well-known/security.txt" }), d = await dienst.api("GET", "/.well-known/security.txt");
    for (const [status, soort, tekst] of [[r.statusCode, r.headers["content-type"], r.body], [d.status, d.headers.get("content-type"), d.text]] as const) {
      assert.equal(status, 200); assert.match(String(soort), /^text\/plain; charset=utf-8/i);
      const adres = /^Contact: mailto:(\S+)$/m.exec(tekst)![1]; assert.ok(fs.readFileSync(path.join(REPO, "SECURITY.md"), "utf8").includes(adres));
      const tot = Date.parse(/^Expires: (\S+)$/m.exec(tekst)![1]) - Date.now(); assert.ok(tot > 170 * 864e5 && tot < 365 * 864e5, "nooit verlopen, en korter dan een jaar (RFC 9116)");
    }
    assert.match(securityTxt(0), /^Expires: 1970-06-30T00:00:00Z$/m);
  } finally { await app.close(); await dienst.stop(); db.close(); }
});

test("de softwarelijst noemt elk pakket dat meegaat, met versie, en is bij dezelfde code dezelfde", async () => {
  const { softwarelijst } = await import(new URL("../scripts/softwarelijst.mjs", import.meta.url).href), a = softwarelijst("9.9", new Date(0)), b = softwarelijst("9.9", new Date(1e12));
  assert.deepEqual([a.bomFormat, a.specVersion, a.metadata.component.version], ["CycloneDX", "1.6", "9.9"]); assert.equal(a.serialNumber, b.serialNumber); assert.notEqual(a.serialNumber, softwarelijst("9.8").serialNumber); assert.match(a.serialNumber, /^urn:uuid:[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/);
  const purls: string[] = a.components.map((c: any) => c.purl), pkg = JSON.parse(fs.readFileSync(path.join(REPO, "package.json"), "utf8")); assert.equal(new Set(purls).size, purls.length); assert.ok(a.components.every((c: any) => c.name && c.version));
  for (const n of Object.keys(pkg.dependencies)) assert.ok(purls.some((p) => p.startsWith(`pkg:npm/${n.replace("@", "%40")}@`)), n);
  for (const deel of ["pkg:golang/", "pkg:github/ggml-org/llama.cpp@", "pkg:github/ggml-org/whisper.cpp@"]) assert.ok(purls.some((p) => p.startsWith(deel)), deel);
});
