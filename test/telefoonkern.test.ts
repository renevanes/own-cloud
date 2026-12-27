/** De console in de app draait dezelfde code als op de computer (src/console/telefoon.ts). Hier de echte bundel, zonder iets van Node, tegen de gewone code. */
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import vm from "node:vm";
import { storeOffers } from "../src/console/catalog.js";
import * as overzicht from "../src/console/overzicht.js";
import { overzichtDecor } from "./helpers/overzicht-decor.js";

let decor: Awaited<ReturnType<typeof overzichtDecor>>, map: string, vraag: (method: string, pad: string, body?: unknown) => Promise<any>;
const kopie = <T>(x: T): T => JSON.parse(JSON.stringify(x)) as T;

/** Wat JsKern.java doet, hier met Node. */
function brug(klaar: (nr: number, r: any) => void, wereld: () => any) {
  const u = (s: string) => Buffer.from(s, "base64");
  const kan: Record<string, (a: any) => Buffer> = {
    hash: (a) => crypto.createHash(a.soort).update(u(a.data)).digest(),
    hmac: (a) => crypto.createHmac("sha256", u(a.key)).update(u(a.data)).digest(),
    hkdf: (a) => Buffer.from(crypto.hkdfSync("sha256", u(a.key), u(a.zout), u(a.doel), a.len)),
    seal: (a) => { const c = crypto.createCipheriv("aes-256-gcm", u(a.key), u(a.nonce)); c.setAAD(u(a.aad)); return Buffer.concat([c.update(u(a.data)), c.final(), c.getAuthTag()]); },
    open: (a) => { const d = u(a.data), c = crypto.createDecipheriv("aes-256-gcm", u(a.key), u(a.nonce)); c.setAAD(u(a.aad)); c.setAuthTag(d.subarray(-16)); return Buffer.concat([c.update(d.subarray(0, -16)), c.final()]); },
  };
  return {
    reken: (wat: string, json: string) => { try { return JSON.stringify({ uit: kan[wat](JSON.parse(json)).toString("base64") }); } catch (e) { return JSON.stringify({ fout: (e as Error).message }); } },
    http: (nr: number, json: string) => {
      const v = JSON.parse(json);
      delete v.headers.host; delete v.headers["content-length"];
      void fetch(v.url, { method: v.method, headers: v.headers, body: v.body ? u(v.body) : undefined })
        .then(async (r) => ({ status: r.status, headers: Object.fromEntries(r.headers), body: Buffer.from(await r.arrayBuffer()).toString("base64") }), (e: Error) => ({ fout: e.message }))
        .then((r) => wereld().__kernAntwoord(nr, r));
    },
    klaar: (nr: number, json: string) => klaar(nr, JSON.parse(json)),
  };
}

before(async () => {
  decor = await overzichtDecor();
  map = fs.mkdtempSync(path.join(os.tmpdir(), "telefoonkern-"));
  const { bundel } = await import("../scripts/telefoonkern.mjs" as string);
  await bundel(path.join(map, "kern.js"));
  const wacht = new Map<number, (r: any) => void>();
  // Alleen wat een webweergave ook heeft: geen require, process of Buffer.
  const w: any = vm.createContext({ console, setTimeout, clearTimeout, URL, URLSearchParams, TextEncoder, TextDecoder, AbortSignal, AbortController, crypto: globalThis.crypto, EigenKern: brug((nr, r) => wacht.get(nr)!(r), () => w) });
  vm.runInContext(fs.readFileSync(path.join(map, "kern.js"), "utf8"), w);
  let nr = 0;
  vraag = (method, pad, body = {}) => new Promise((r) => { wacht.set(++nr, r); w.__kernVraag(nr, { method, path: pad, body, config: kopie(decor.config), launch: null }); });
});
after(async () => { await decor.close(); fs.rmSync(map, { recursive: true, force: true }); });

const status = async () => kopie(await overzicht.status(kopie(decor.config), null, "https://cloud.proef.test"));

test("cloud aan: de app geeft hetzelfde overzicht als de computer", async () => {
  const app = await vraag("GET", "/api/status");
  assert.equal(app.status, 200, JSON.stringify(app));
  assert.equal(app.body.state, "awake");
  assert.equal(app.body.live.naam, "Café Wolk ☁");
  assert.deepEqual(app.body, await status());
});

test("cloud uit: het overzicht komt uit de opslag", async () => {
  await decor.cloudUit();
  const app = await vraag("GET", "/api/status");
  assert.equal(app.body.state, "unreachable", JSON.stringify(app));
  assert.equal(app.body.manifest.lastSeq, 42);
  assert.deepEqual(app.body, await status());
  decor.manifest("asleep");
  assert.equal((await vraag("GET", "/api/status")).body.state, "asleep");
  decor.manifest("awake");
});

test("kosten en budget zijn gelijk, en alleen een wijziging gaat terug naar de kluis", async () => {
  const app = await vraag("GET", "/api/costs?fresh=1"), hier = kopie(await overzicht.kosten(kopie(decor.config), storeOffers(), true));
  assert.ok(app.body.total > 0, JSON.stringify(app));
  assert.deepEqual({ ...app.body, updatedAt: 0 }, { ...hier, updatedAt: 0 });
  assert.equal(app.config, undefined);
  const b = await vraag("POST", "/api/costs/budget", { budget: "25" });
  assert.deepEqual([b.body, b.config.console.budget], [{ ok: true, budget: 25 }, 25]);
  const fout = await vraag("POST", "/api/costs/budget", { budget: "veel" });
  assert.equal(fout.status, 400);
  assert.equal(fout.config, undefined);
});

test("een onbekende vraag geeft een nette fout", async () => {
  assert.equal((await vraag("GET", "/api/bestaat-niet")).status, 404);
});

test("herstelsleutel en wachtwoorden: de app doet wat de computer doet, zonder geheimen in de lijsten", async () => {
  const sleutel = await vraag("GET", "/api/key");
  assert.deepEqual([sleutel.body.groups.join(""), sleutel.body.check.length], [decor.config.masterKey, 6]);
  assert.equal(sleutel.config.console.keyAsk, sleutel.body.ask);
  const conf = await vraag("GET", "/api/config"), tekst = JSON.stringify(conf);
  assert.ok(!tekst.includes("geheim-van-de-proef") && !tekst.includes(decor.config.masterKey!), tekst);
  const w = await vraag("POST", "/api/wachtwoorden", { naam: "UpCloud", gebruiker: "rene", wachtwoord: "Ab3de-fGh4j" });
  assert.deepEqual(w.config.console.wachtwoorden.map((x: any) => [x.id, x.wachtwoord]), [[w.body.id, "Ab3de-fGh4j"]]);
  const routes = JSON.parse(fs.readFileSync(path.join(map, "kern-routes.json"), "utf8"));
  assert.ok(routes.includes("GET /api/status") && routes.includes("PUT /api/policy"), routes.join());
});
