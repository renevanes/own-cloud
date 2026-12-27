/** Hoort bij src/koppelingen/voorbeeld.ts: kopieer beide als je zelf een koppeling bouwt (BOUWEN.md). */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import type { AddressInfo } from "node:net";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "koppelvoorbeeld-")); process.env.DATA_DIR = tmp;
const { VOORBEELD } = await import("../src/koppelingen/voorbeeld.js"); // in jouw kopie: je eigen bestand
const { maak } = await import("../src/koppelingen/index.js"), { dienst } = await import("../src/koppelingen/basis.js");
const { lokaalVoorTests } = await import("../src/veiligophalen.js");
const { db } = await import("../src/db.js");

/** De nagebootste dienst: antwoordt zoals de documentatie van de echte het beschrijft. */
let betaald: string | null = null; const links: unknown[] = [];
const nep = http.createServer((req, res) => {
  let body = ""; req.on("data", (d) => { body += d; }); req.on("end", () => {
    if (req.headers.authorization !== "Bearer goed") return res.writeHead(401).end("{}");
    if (req.url === "/v1/account") return res.end('{"name":"Studio"}');
    if (req.method === "POST") links.push({ ...JSON.parse(body), eens: req.headers["idempotency-key"] });
    res.end(JSON.stringify({ id: "l1", url: "https://voorbeeldpay.example/l1", paid_on: betaald, cents: 12100 }));
  });
});
before(async () => { await new Promise<void>((r) => nep.listen(0, "127.0.0.1", r)); VOORBEELD.basis = `http://127.0.0.1:${(nep.address() as AddressInfo).port}/v1`; lokaalVoorTests(true); });
after(() => { lokaalVoorTests(false); nep.close(); db.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

const d = dienst("voorbeeldpay")!, met = (sleutel: string) => maak("proef", d, { sleutel });
test("een goede sleutel krijgt een naam, een foute een uitleg", async () => {
  assert.equal(await d.test!(met("goed")), "Voorbeeldpay, Studio"); await assert.rejects(d.test!(met("fout")), /niet aan/);
});
test("een link maken en zien dat er betaald is", async () => {
  const l = await d.betalen!.maak(met("goed"), { bedrag: 12100, nummer: "2027-0001", tekst: "Factuur 2027-0001", eens: "e1" });
  assert.deepEqual(l, { extern: "l1", adres: "https://voorbeeldpay.example/l1" }); assert.deepEqual(links, [{ cents: 12100, text: "Factuur 2027-0001", eens: "e1" }]);
  assert.equal(await d.betalen!.stand!(met("goed"), "l1"), null); betaald = "2027-01-20"; assert.deepEqual(await d.betalen!.stand!(met("goed"), "l1"), { dag: "2027-01-20", bedrag: 12100 });
});
