/**
 * De gedeelde console-code, dezelfde bundel als in de app (test/helpers/telefoonkern.ts), voor de Java-tests van de Android-kern, in Node in plaats van in een webweergave.
 * Gebruik: npx tsx scripts/android-kern.ts <poort>
 * GET geeft de vragen die hij kent, POST beantwoordt er één. Stopt bij SIGTERM/SIGINT.
 */
import http from "node:http";
import type { Vraag } from "../src/console/telefoon.js";
import { telefoonkern } from "../test/helpers/telefoonkern.js";

const { routes, vraag } = await telefoonkern();
http.createServer((req, res) => {
  const d: Buffer[] = [];
  req.on("data", (x: Buffer) => d.push(x)).on("end", () => {
    const uit = req.method === "GET" ? Promise.resolve(routes) : vraag(JSON.parse(Buffer.concat(d).toString("utf8")) as Vraag);
    void uit.then((r) => { res.setHeader("content-type", "application/json"); res.end(JSON.stringify(r)); });
  });
}).listen(Number(process.argv[2]), "127.0.0.1");
