/**
 * Losgekoppeld: de app hoort dat snel te merken en te stoppen, ook als één van de servers er net een tijd niet was. De telefoon is de Java-code uit de
 * app; daarom draait dit alleen met TELEFOON_JAVA (android/core/test.sh). De servers zijn nagebootst.
 */
import { after, test } from "node:test";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import type { AddressInfo } from "node:net";
import { waitFor } from "./helpers/cluster.js";
import { JavaTelefoon } from "./helpers/telefoonlijn.js";

const map = fs.mkdtempSync(path.join(os.tmpdir(), "telefoon-los-")), servers: http.Server[] = []; let tel: JavaTelefoon | undefined;
after(() => { tel?.stop(); for (const s of servers) { s.closeAllConnections(); s.close(); } fs.rmSync(map, { recursive: true, force: true }); });

test("losgekoppeld terwijl een server net terug is: de app vergeet het binnen een paar tellen", { timeout: 60_000, skip: !process.env.TELEFOON_JAVA }, async () => {
  let weg = true, los = false, mis = 0; const open = new Set<() => void>();
  const nee = (r: http.ServerResponse) => { r.writeHead(401, { "content-type": "application/json" }); r.end("{}"); };
  const start = (doe: (r: http.ServerResponse) => void) => new Promise<string>((klaar) => {
    const s = http.createServer((q, r) => { q.resume(); q.on("end", () => (los ? nee(r) : doe(r))); }); servers.push(s);
    s.listen(0, "127.0.0.1", () => klaar(`http://127.0.0.1:${(s.address() as AddressInfo).port}`));
  });
  const a = await start((r) => { if (weg) { mis++; r.socket!.destroy(); } }), b = await start((r) => { open.add(() => nee(r)); });
  tel = new JavaTelefoon(process.env.TELEFOON_JAVA!, { id: "tel-1", sleutel: "s".repeat(43), host: "cloud.test.nl", servers: [{ id: "a", adres: a }, { id: "b", adres: b }] }, map);
  // Na vier keer niets wacht hij een halve minuut voordat hij het weer bij deze server probeert.
  await waitFor("vier keer mis", () => mis >= 4 && open.size === 1, 25_000, 50); await new Promise((r) => setTimeout(r, 500));
  weg = false; los = true; for (const f of open) f();
  await waitFor("de app vergeet het", () => tel!.regels.includes("geweigerd"), 10_000, 50);
});
