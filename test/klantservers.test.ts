/** De servers van klanten bij Hetzner, en adressen voor klanten onder een stukje van een domein dat je al hebt (src/console/benodigdheden.ts, deeldomein.ts). */
import { test, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import type { AddressInfo } from "node:net";
import { fakeNodig } from "./helpers/fake-nodig.js";

const f = await fakeNodig();
let servers: { labels: Record<string, string> }[] = [];
const hz = http.createServer((req, res) => { const goed = req.headers.authorization === "Bearer hz-goed"; res.writeHead(goed ? 200 : 401, { "content-type": "application/json" }); res.end(JSON.stringify(goed ? { servers } : { error: {} })); });
await new Promise<void>((r) => hz.listen(0, "127.0.0.1", r));
Object.assign(process.env, f.env, { EIGEN_HETZNER_API: `http://127.0.0.1:${(hz.address() as AddressInfo).port}` });
const aan = await import("../src/console/aanbieder.js"), nodig = await import("../src/console/benodigdheden.js"), { deelVan } = await import("../src/console/deeldomein.js");
const { loadConfig } = await import("../src/broker/config.js"), { PUNTEN } = await import("../src/broker/gereed.js"), { openDb } = await import("../src/broker/db.js");
after(async () => { hz.close(); await f.close(); });
const kluis = (): any => ({ providers: {}, stores: [], dns: [], image: {}, console: { alleenDienst: true } });
const punt = async (c: any, id: string) => { const x = (await nodig.benodigdheden(c, true)).items.find((y) => y.id === id)!; return [x.status, x.detail]; };

test("de sleutel van Hetzner: wat er nog moet, en een apart project voor klanten", async () => {
  const c = kluis(), zet = async (hetznerToken: string) => (await aan.saveAccounts(c, { hetznerToken })).checks.find((x) => x.id === "hetzner");
  assert.deepEqual(await punt(c, "klantservers"), ["open", "Nu alleen bij Scaleway. Met de standaardprijzen kost een klant dan meer dan hij opbrengt"]);
  assert.equal((await zet("hz-fout"))!.ok, false); assert.deepEqual(await punt(c, "klantservers"), ["bijna", "Hetzner accepteert de sleutel niet"]);
  assert.deepEqual(await zet("hz-goed"), { id: "hetzner", label: "Hetzner", ok: true, detail: "De sleutel werkt: servers van klanten kunnen bij Hetzner" });
  assert.deepEqual(await punt(c, "klantservers"), ["ok", "Bij Hetzner"]);
  servers = [{ labels: { "eigen-order": "b1" } }]; assert.doesNotMatch((await zet("hz-goed"))!.detail, /andere servers/, "servers van klanten zijn geen andere servers");
  servers.push({ labels: { "eigen-cloud": "mijn" } }); assert.match((await zet("hz-goed"))!.detail, /apart project voor je klanten/);
  assert.equal(await zet(""), undefined); assert.equal((await punt(c, "klantservers"))[0], "open");
});

test("een stukje van een domein", () => {
  assert.deepEqual(deelVan("eigen.esape.nl"), { van: "esape.nl", naam: "eigen" });
  for (const zelf of ["esape.nl", "voorbeeld.co.uk", "vanes.dedyn.io"]) assert.equal(deelVan(zelf), null, zelf);
});

test("adressen onder eigen.esape.nl: alleen een paar regels erbij, en niets kopen", async () => {
  f.reset(); nodig.resetNodigCache(); const c = kluis();
  aan.saveBedrijf(c, { name: "ESAPE", email: "rene@esape.nl" }); aan.saveAdres(c, { url: "dienst.esape.nl" });
  assert.equal(aan.view(c, { serverOffers: () => [], storeOffers: () => [] }).defaultAdressenZone, "eigen.esape.nl");
  f.st.dns.set("esape.nl", { NS: ["ns1.mijndomein.nl", "ns2.mijndomein.nl"] });
  let r = await nodig.domein(c, { voor: "adressen", zone: "eigen.esape.nl" });
  assert.deepEqual([r.geregistreerd, r.bij, r.goed, r.kanDelegeren], [true, "Mijndomein", false, false]);
  assert.deepEqual(r.deel, { van: "esape.nl", naam: "eigen", bestaat: true, bij: "Mijndomein", regels: [{ naam: "eigen", type: "NS", waarde: "ns1.desec.io." }, { naam: "eigen", type: "NS", waarde: "ns2.desec.org." }] });
  assert.match(r.uitleg!, /^Log in bij Mijndomein en open de DNS van esape\.nl\. Zet deze regels erbij en laat de rest staan/); assert.doesNotMatch(r.uitleg!, /vervang|koop/i);
  // Nog een laag dieper: de regels horen bij het domein waar de DNS begint.
  assert.deepEqual((await nodig.domein(c, { voor: "adressen", zone: "eigen.mijn.esape.nl" })).deel!.regels[0], { naam: "eigen.mijn", type: "NS", waarde: "ns1.desec.io." });
  // De regels staan erin.
  f.st.dns.set("eigen.esape.nl", { NS: ["ns1.desec.io", "ns2.desec.org"] });
  r = await nodig.domein(c, { voor: "adressen", zone: "eigen.esape.nl" }); assert.deepEqual([r.goed, r.uitleg], [true, null]);
  c.console.aanbieder.adressen = { zone: "eigen.esape.nl", desecToken: "t", host: "adressen.esape.nl" }; assert.deepEqual(await punt(c, "adressendienst"), ["ok", "eigen.esape.nl staat bij deSEC"]);
  f.st.dns.delete("eigen.esape.nl"); assert.deepEqual(await punt(c, "adressendienst"), ["bijna", "Zet de regels voor eigen.esape.nl bij esape.nl"]);
  // Een domein dat niet bestaat.
  assert.match((await nodig.domein(c, { voor: "adressen", zone: "eigen.bestaat-niet.nl" })).uitleg!, /bestaat-niet\.nl lijkt nog niet geregistreerd/);
});

test("klaar voor klanten zegt het als een pakket meer kost dan het opbrengt", () => {
  const map = fs.mkdtempSync(path.join(os.tmpdir(), "klantservers-")), db = openDb(map), feiten = (env: Record<string, string>) => PUNTEN.find((p) => p.id === "klantweg")!.feiten!({ cfg: loadConfig({ BROKER_DATA_DIR: map, ...env }), db } as never, null).filter((x) => /meer dan het opbrengt/.test(x.tekst)).map((x) => x.tekst.split(" kost")[0]);
  assert.deepEqual(feiten({}), ["Let op: het pakket Compleet", "Let op: het pakket Ruim"]); assert.deepEqual(feiten({ HETZNER_TOKEN: "t" }), []); db.close(); fs.rmSync(map, { recursive: true, force: true });
});
