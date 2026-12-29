#!/usr/bin/env node
// Een nagebootste clamd en freshclam (ClamAV), met alleen wat src/virus/clamav.ts ervan gebruikt. "nepvirus" in een bestand is een virus.
import fs from "node:fs";
import net from "node:net";
import path from "node:path";
const conf = fs.readFileSync(process.argv.find((a) => a.startsWith("--config-file=")).slice(14), "utf8"), lees = (k) => new RegExp(`^${k} (.+)$`, "m").exec(conf)?.[1];
const logboek = process.env.NEP_CLAM_LOG ?? path.join(lees("DatabaseDirectory"), "..", "nep.log");
if (path.basename(process.argv[1]).includes("freshclam")) {
  fs.appendFileSync(logboek, "lijst\n"); fs.writeFileSync(path.join(lees("DatabaseDirectory"), "daily.cvd"), "nep"); process.exit(0);
}
fs.appendFileSync(logboek, "start\n");
net.createServer((c) => {
  let b = Buffer.alloc(0), klaar = false;
  c.on("error", () => {});
  c.on("data", (d) => {
    b = Buffer.concat([b, d]); if (klaar) return;
    const kop = "zINSTREAM\0"; if (b.length < kop.length) return;
    if (b.toString("latin1", 0, kop.length) !== kop) { c.end("UNKNOWN COMMAND\0"); return; }
    const inhoud = []; let at = kop.length;
    while (at + 4 <= b.length) {
      const n = b.readUInt32BE(at); if (!n) { klaar = true; break; }
      if (at + 4 + n > b.length) return; inhoud.push(b.subarray(at + 4, at + 4 + n)); at += 4 + n;
    }
    if (!klaar) return;
    const alles = Buffer.concat(inhoud).toString("latin1"); fs.appendFileSync(logboek, `kijk ${alles.length}\n`);
    c.end(alles.includes("stukbestand") ? "stream: Can't allocate memory ERROR\0" : alles.includes("nepvirus") ? "stream: Win.Test.Nep-1 FOUND\0" : "stream: OK\0");
  });
}).listen(lees("LocalSocket"));
process.on("SIGTERM", () => process.exit(0));
