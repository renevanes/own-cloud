/** Een cloud komt via de Dienst alleen bij zijn eigen DNS-zone, ook niet met een adres dat pas onderweg "een map omhoog" wordt. */
import { test } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { freePort } from "./helpers/cluster.js";
import { proefDienst } from "./helpers/dienst.js";
import { dnsPad } from "../src/broker/dnspad.js";

test("wat er van een zone mag", () => {
  for (const [m, sub] of [["GET", ""], ["GET", "rrsets/"], ["PUT", "rrsets/"], ["GET", "rrsets/@/MX/"], ["DELETE", "rrsets/cloud/A/"], ["GET", "rrsets/_acme-challenge.mail/TXT/"], ["GET", "rrsets/*.cloud/A/"]])
    assert.equal(dnsPad(m, sub), sub, `${m} ${sub}`);
  for (const [m, sub] of [["DELETE", ""], ["PUT", ""], ["GET", "rrsets"], ["GET", "keys/"], ["GET", "rrsets/../../ander.test/"], ["GET", "rrsets/%2e%2e/%2e%2e/"], ["GET", "rrsets/.%2E/A/"], ["GET", "rrsets/.\t./A/"],
    ["GET", "rrsets/\\..\\x/A/"], ["GET", "rrsets/./A/"], ["GET", "rrsets//A/"], ["GET", "rrsets/cloud/A/meer/"], ["GET", "rrsets/cloud/A"], ["GET", "rrsets/a?b/A/"], ["GET", "rrsets/a#b/A/"], ["GET", "rrsets/a..b/A/"]])
    assert.equal(dnsPad(m, sub), null, `${m} ${JSON.stringify(sub)}`);
});

test("de Dienst stuurt niets door naar de zone van een ander", async (t) => {
  const gezien: string[] = [], poort = await freePort();
  const desec = http.createServer((req, res) => { gezien.push(`${req.method} ${req.url}`); res.setHeader("content-type", "application/json"); res.end("[]"); });
  await new Promise<void>((k) => desec.listen(poort, "127.0.0.1", k));
  const d = await proefDienst({ DESEC_TOKEN: "t", DESEC_URL: `http://127.0.0.1:${poort}` });
  t.after(async () => { await d.stop(); desec.closeAllConnections(); await new Promise((k) => desec.close(k)); });
  const anna = d.klant("anna"); d.klant("bob");
  /** Rauw versturen: `fetch` ruimt "een map omhoog" zelf al op. */
  const vraag = (method: string, pad: string) => new Promise<number>((k, fout) => {
    const u = new URL(d.url);
    http.request({ host: u.hostname, port: u.port, method, path: `/v1/desec/domains/anna.test/${pad}`, headers: { authorization: anna.cloud, ...(method === "PUT" ? { "content-type": "application/json", "content-length": "2" } : {}) } },
      (r) => { r.resume(); r.on("end", () => k(r.statusCode!)); }).on("error", fout).end(method === "PUT" ? "[]" : undefined);
  });
  assert.equal(await vraag("GET", "rrsets/"), 200); assert.equal(await vraag("GET", "rrsets/cloud/A/?type=A"), 200);
  assert.deepEqual(gezien.splice(0), ["GET /domains/anna.test/rrsets/", "GET /domains/anna.test/rrsets/cloud/A/?type=A"]);
  for (const op of ["%252e%252e", "%252E.", ".%09.", "%2e%2e", ".."]) for (const method of ["GET", "PUT", "DELETE"]) {
    const status = await vraag(method, `rrsets/${op}/${op}/bob.test/rrsets/`);
    assert.ok(status === 403 || status === 404, `${method} ${op}: ${status}`);
  }
  assert.deepEqual(gezien, [], "er is niets naar deSEC gegaan");
});
