// De adreslijst is een JSON-bestand. Die moet heel blijven terwijl hij wordt bijgewerkt.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { FileDns } from "../src/cluster/dns.js";

test("adreslijst: nieuw record erbij, vorige blijft, bestand is meteen geldig", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "dns-"));
  const file = path.join(dir, "dns.json");
  const dns = new FileDns("test", file);
  await dns.setRecords("mail", "A", ["10.0.0.2", "10.0.0.1"], 300);
  await dns.setRecords("", "MX", ["10 mail.test.nl."], 3600);
  const data = JSON.parse(fs.readFileSync(file, "utf8"));
  assert.deepEqual(data["mail/A"], { values: ["10.0.0.1", "10.0.0.2"], ttl: 300 });
  assert.deepEqual(data["/MX"], { values: ["10 mail.test.nl."], ttl: 3600 });
  assert.equal(fs.readdirSync(dir).filter((n) => n.endsWith(".tmp")).length, 0);
});

test("adreslijst: een leeg bestand wordt opnieuw opgebouwd", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "dns-"));
  const file = path.join(dir, "dns.json");
  fs.writeFileSync(file, "");
  await new FileDns("test", file).setRecords("mail", "A", ["127.0.0.1"], 300);
  const data = JSON.parse(fs.readFileSync(file, "utf8"));
  assert.deepEqual(data["mail/A"].values, ["127.0.0.1"]);
});
