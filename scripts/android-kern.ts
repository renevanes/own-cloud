/**
 * De gedeelde console-code, dezelfde bundel als in de app (test/helpers/telefoonkern.ts), voor de Java-tests van de Android-kern, in Node in plaats van in een webweergave.
 * Gebruik: npx tsx scripts/android-kern.ts <poort>
 * GET geeft de vragen die hij kent, POST beantwoordt er één (met in `bewaard` wat er in de kluis moet), GET /later geeft wat er na een antwoord nog bij kwam. Stopt bij SIGTERM/SIGINT.
 */
import http from "node:http";
import type { Vraag } from "../src/console/telefoon.js";
import { telefoonkern } from "../test/helpers/telefoonkern.js";

const later: unknown[] = [];
const { routes, vraag } = await telefoonkern((b, tijdens) => { if (!tijdens) later.push(b); });
http.createServer((req, res) => {
  const d: Buffer[] = [];
  req.on("data", (x: Buffer) => d.push(x)).on("end", () => {
    const uit = req.method === "GET" ? Promise.resolve(req.url === "/later" ? later.splice(0) : routes) : vraag(JSON.parse(Buffer.concat(d).toString("utf8")) as Vraag);
    void uit.then((r) => { res.setHeader("content-type", "application/json"); res.end(JSON.stringify(r)); });
  });
}).listen(Number(process.argv[2]), "127.0.0.1");
