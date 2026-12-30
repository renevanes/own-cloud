/**
 * Een pakket zonder derde server, met echte servers en een nagebootste opslag: een nieuwe cloud krijgt de keuze van Beheer mee en is meteen beschermd, en
 * een cloud die er al een had geeft hem pas terug als de opslag het kan. De regels van de aanbieder staan in dienst-zonderderde.test.ts.
 */
import { after, test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { api, killAll, nodeDirs, pidOf, readDb, startFirstNode, waitFor, zetWachtwoord, type Harness } from "./helpers/cluster.js";
import { fakeS3 } from "./helpers/fake-s3.js";
import { consoleSettings } from "../src/cluster/admin.js";
import { pasServersAan } from "../src/console/bundel.js";
import { netGestart } from "../src/console/gelijk.js";
import type { AdminConfig } from "../src/console/vault.js";

const PW = "vier losse woorden achterelkaar", basis = fs.mkdtempSync(path.join(os.tmpdir(), "zonderderde-")), s3 = fakeS3(), clouds: Harness[] = [];
after(async () => { for (const h of clouds) killAll(h); await s3.close(); fs.rmSync(basis, { recursive: true, force: true }); });

const nodes = (h: Harness) => readDb(nodeDirs(h)["n-first"], (d) => d.prepare("SELECT id, kind, status, api_url FROM nodes WHERE status != 'removed'").all() as { id: string; kind: string; status: string; api_url: string }[]) ?? [];
async function cloud(naam: string, witnesses: number, extra: object = {}) {
  s3.buckets.set(naam, { lock: false, versioning: true, retentionDays: 0, objects: new Map() });
  const h = await startFirstNode(path.join(basis, naam), { minDataNodes: 2, witnesses, autoReplaceAfterMin: 60 }, [
    { name: "scaleway-nl-ams", type: "s3", purpose: "replica", country: "NL", region: "nl-ams", endpoint: `http://127.0.0.1:${await s3.listening}`, bucket: naam, accessKey: "a", secretKey: "s" }], undefined, undefined, extra);
  clouds.push(h);
  await waitFor("alle servers", () => nodes(h).filter((n) => n.status === "ready").length === 2 + witnesses, 150_000, 500);
  await zetWachtwoord(h, PW);
  const reserve = nodes(h).find((n) => n.kind === "data" && n.id !== "n-first")!; let hier = h.cfg.advertise.apiUrl!;
  const token = (await waitFor("inloggen", async () => { const r = await api(hier, "/api/login", { method: "POST", body: { password: PW } }); return r.status === 200 && r; })).json.token;
  const vraag = (p: string, body?: unknown) => api(hier, p, { token, method: body ? "POST" : "GET", body, timeout: 20_000 });
  const stemt = async () => (await vraag("/api/cluster/status")).json?.opslagstem as string | null;
  return { h, reserve, stemt, vraag, bewaar: (titel: string) => waitFor(`bewaren: ${titel}`, async () => (await vraag("/api/notities", { titel, tekst: "x" })).status < 300, 30_000),
    /** De hoofdserver valt weg. Alleen de opslag kan dan nog bevestigen dat de reserve het mag overnemen. */
    async neemOver() {
      const weg = Date.now(); process.kill(-pidOf(h, "n-first")!, "SIGSTOP"); hier = reserve.api_url;
      await waitFor("de reserve neemt het over", async () => (await api(hier, "/api/cluster/local", { token, timeout: 1000 })).json?.role === "leader", 60_000, 100); console.log(`# overgenomen na ${Date.now() - weg} ms`);
      await this.bewaar("na de overname");
      process.kill(-pidOf(h, "n-first")!, "SIGCONT");
      // De oude hoofdserver komt terug en ziet dat er al een is: er is er nooit meer dan één.
      const rol = async (url: string) => (await api(url, "/api/cluster/local", { token, timeout: 2000 })).json?.role as string;
      await waitFor("de oude hoofdserver volgt", async () => { const r = [await rol(h.cfg.advertise.apiUrl!), await rol(reserve.api_url)]; assert.notDeepEqual(r, ["leader", "leader"]); return r[0] === "follower" && r[1] === "leader"; }, 60_000, 200);
    } };
}

test("een nieuwe cloud: de opslag beslist mee zonder dat iemand iets instelt, en de reserve neemt het over", { timeout: 300_000 }, async () => {
  // Zoals Beheer hem start (src/console/starten.ts) met een pakket zonder derde server.
  const { opslag_scheids } = consoleSettings({ dns: [], console: { opslagBeslist: true } } as unknown as AdminConfig);
  const c = await cloud("nieuw", 0, { initialSettings: { opslag_scheids } });
  await waitFor("de opslag beslist mee", async () => (await c.stemt()) === "scaleway-nl-ams", 60_000, 200);
  assert.equal(nodes(c.h).length, 2, "er is geen derde server");
  await c.bewaar("voor de storing"); await c.neemOver();
});

test("een cloud met een derde server: die gaat pas weg als de opslag het kan", { timeout: 400_000 }, async () => {
  const c = await cloud("over", 1), beheer = { ...structuredClone(c.h.cfg), console: { done: true, firstLaunch: { clusterUrl: c.h.cfg.advertise.clusterUrl }, dienst: { orderId: "o", serversAanpassen: true } } } as unknown as AdminConfig;
  const getuigen = () => nodes(c.h).filter((n) => n.kind === "witness" && n.status === "ready").length;
  netGestart(beheer); beheer.policy.witnesses = 0; beheer.console.opslagBeslist = true;
  // Een opslag die de voorwaarde negeert, zou twee hoofdservers kunnen geven. Dan blijft de derde server.
  s3.st.voorwaarde = "negeert"; await pasServersAan(beheer, 2);
  assert.equal(beheer.console.dienst!.serversAanpassen, true, "de volgende keer opnieuw"); assert.equal(getuigen(), 1); assert.equal(await c.stemt(), null);
  assert.equal(readDb(nodeDirs(c.h)["n-first"], (d) => d.prepare("SELECT value FROM settings WHERE key = 'opslag_scheids'").pluck().get()), "1", "de keuze van het pakket is aangekomen");
  // Een afgekeurde opslag wordt een dag later weer getest, of meteen als je hem bij Meebeslissen aanzet.
  s3.st.voorwaarde = "goed"; const aan = await c.vraag("/api/cluster/opslagstem", { aan: true }); assert.equal(aan.status, 200, aan.text);
  await waitFor("de derde server is weg", async () => { await pasServersAan(beheer, 1); return getuigen() === 0; }, 90_000, 1000);
  assert.equal(beheer.console.dienst!.serversAanpassen, undefined);
  await waitFor("de opslag beslist mee", async () => (await c.stemt()) === "scaleway-nl-ams", 60_000, 200);
  await c.bewaar("voor de storing"); await c.neemOver();
});
