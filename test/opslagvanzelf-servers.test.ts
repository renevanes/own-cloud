/** Zelf ruimte maken met twee echte servers en een scheidsrechter: elke server ruimt zijn eigen schijf op, en valt er een weg, dan opent de ander alles nog. */
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { keysFor } from "../src/cluster/config.js";
import { S3Store, type StoreConfig } from "../src/cluster/stores.js";
import { rpc } from "../src/cluster/transport.js";
import { fakeS3 } from "./helpers/fake-s3.js";
import { api, killAll, nodeDirs, pidOf, readDb, startFirstNode, waitFor, zetWachtwoord } from "./helpers/cluster.js";

const MB = 1024 ** 2, OUD = Date.now() - 200 * 864e5, PW = "wachtwoord-voor-de-proef";
const base = fs.mkdtempSync(path.join(os.tmpdir(), "vanzelf-servers-"));
const sha = (b: Buffer) => crypto.createHash("sha256").update(b).digest("hex");

test("twee servers: uit laat alles staan, aan ruimt op beide op, en na uitval opent alles nog", { timeout: 300_000 }, async (t) => {
  const s3 = fakeS3(), endpoint = `http://127.0.0.1:${await s3.listening}`;
  const winkel = (name: string, bucket: string, purpose: "replica" | "backup", region: string): StoreConfig => ({ name, type: "s3", purpose, region, endpoint, bucket, accessKey: "a", secretKey: "b" });
  const stores = [winkel("scaleway-nl-ams", "werk", "replica", "nl-ams"), winkel("scaleway-fr-par-backup", "kopie", "backup", "fr-par")];
  await new S3Store(stores[0]).createBucket(false); await new S3Store(stores[1]).createBucket(true);
  const h = await startFirstNode(base, { autoReplaceAfterMin: 60 }, stores);
  t.after(async () => { killAll(h); await s3.close(); fs.rmSync(base, { recursive: true, force: true }); });
  let url = h.cfg.advertise.apiUrl!;
  await waitFor("gestart", async () => (await api(url, "/api/health").catch(() => null))?.status);
  const token: string = await waitFor("inloggen", async () => { await zetWachtwoord(h, PW); return (await api(url, "/api/login", { method: "POST", body: { password: PW } })).json?.token; }, 60_000, 1000);
  type Rij = { id: string; kind: string; api_url: string; cluster_url: string; status: string };
  const data = await waitFor("twee servers en een scheidsrechter", () => {
    const r = readDb(path.join(h.first.dir, "data"), (db) => db.prepare("SELECT id, kind, api_url, cluster_url, status FROM nodes WHERE status = 'ready'").all() as Rij[])!;
    return r.length === 3 && r.filter((n) => n.kind === "data").length === 2 && r.filter((n) => n.kind === "data");
  }, 120_000);
  const map = (id: string) => nodeDirs(h)[id];

  const stand = async () => (await api(url, "/api/cluster/opslagsoorten", { token, timeout: 60_000 })).json?.vanzelf;
  const zet = async (wat: "aan" | "uit") => { const r = await api(url, "/api/cluster/opslagsoorten/vanzelf", { method: "PUT", token, body: { stand: wat } }); assert.equal(r.status, 200, r.text); };
  const nuGaan = async () => (await api(url, "/api/cluster/opslagsoorten/nu", { method: "POST", token, body: {} })).status;
  await waitFor("een nieuwe cloud begint meteen", async () => (await stand())?.bezig === true);
  await zet("uit");

  const obj = (bucket: string, rel: string) => s3.buckets.get(bucket)!.objects.get(`blobs/${rel}`)?.at(-1);
  const stuur = async (naam: string) => {
    const inhoud = crypto.randomBytes(2 * MB), f = new FormData(); f.append("file", new Blob([new Uint8Array(inhoud)]), naam);
    const r = await fetch(`${url}/api/bestanden/upload`, { method: "POST", headers: { authorization: `Bearer ${token}`, "idempotency-key": crypto.randomUUID() }, body: f }), j = await r.json() as { id: number }[];
    assert.equal(r.status, 200, JSON.stringify(j)); return { id: j[0].id, inhoud, rel: `files/${sha(inhoud).slice(0, 2)}/${sha(inhoud)}` };
  };
  const open = async (id: number) => { const r = await fetch(`${url}/api/bestanden/${id}/inhoud/x`, { headers: { authorization: `Bearer ${token}` } }); return r.status === 200 ? Buffer.from(await r.arrayBuffer()) : null; };
  const staat = (id: string, rel: string) => fs.existsSync(path.join(map(id), rel));
  const bestanden = [await stuur("een.bin"), await stuur("twee.bin"), await stuur("drie.bin")], jong = await stuur("jong.bin");
  await waitFor("overal", () => [...bestanden, jong].every((b) => obj("werk", b.rel) && obj("kopie", b.rel) && data.every((n) => staat(n.id, b.rel))));
  // Een server leest een bestand soms nog voor de opslag: maak het dus telkens opnieuw oud.
  const maakOud = () => { for (const { rel } of bestanden) { for (const n of data) try { fs.utimesSync(path.join(map(n.id), rel), OUD / 1000, OUD / 1000); } catch { /* al weg */ } for (const b of ["werk", "kopie"]) obj(b, rel)!.at = OUD; } return true; };

  maakOud(); assert.equal(await nuGaan(), 409, "uitgezet: ook niet met Nu verplaatsen");
  for (let i = 0; i < 16; i++) { maakOud(); await new Promise((r) => setTimeout(r, 500)); }
  assert.ok(bestanden.every((b) => data.every((n) => staat(n.id, b.rel))), "uitgezet: alles blijft op allebei de servers");

  await zet("aan"); maakOud(); assert.equal(await nuGaan(), 200);
  await waitFor("van allebei de servers", () => maakOud() && bestanden.every((b) => data.every((n) => !staat(n.id, b.rel))), 90_000);
  assert.ok(data.every((n) => staat(n.id, jong.rel)), "wat nieuw is blijft staan");
  for (const b of bestanden) for (const w of ["werk", "kopie"]) assert.equal(obj(w, b.rel)!.klasse, undefined, "de opslag zelf verandert niet");

  assert.ok((await open(bestanden[0].id))?.equals(bestanden[0].inhoud), "openen haalt hem terug");

  // De server die de leiding heeft valt weg.
  const sleutel = keysFor(h.cfg).cluster, leidt = async (n: Rij) => { const s = await rpc<{ role: string; leaseUntil: number }>(sleutel, n.cluster_url, { type: "status" }, 2000).catch(() => null); return s?.role === "leader" && s.leaseUntil > Date.now(); };
  const leider = await waitFor("wie leidt", async () => { for (const n of data) if (await leidt(n)) return n; return null; }), ander = data.find((n) => n !== leider)!;
  process.kill(-pidOf(h, leider.id)!, "SIGKILL");
  await waitFor("de ander neemt over", () => leidt(ander), 90_000);
  url = ander.api_url;
  await new Promise((r) => setTimeout(r, 8000));
  assert.ok(!staat(ander.id, bestanden[1].rel) && !staat(ander.id, bestanden[2].rel), "de nieuwe leider haalt niet alles weer op");
  assert.equal((await waitFor("de keuze ging mee", stand)).stand, "aan");
  for (const b of [...bestanden, jong]) assert.ok((await waitFor("openen na de uitval", () => open(b.id), 60_000)).equals(b.inhoud));
});
