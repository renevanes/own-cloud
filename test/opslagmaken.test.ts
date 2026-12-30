/** Je cloud maakt zelf een opslagplaats (src/cluster/opslagmaken.ts): met een eigen project en een beperkte sleutel. Op een echte server wordt wat er al stond in een werkopslag daarna goedkoper. */
import { test } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { adminProof, BACKUP_ROUTE } from "../src/cluster/admin.js";
import { S3Store, type StoreConfig } from "../src/cluster/stores.js";
import { fakeS3 } from "./helpers/fake-s3.js";
import { fakeScaleway, SCW } from "./helpers/fake-scaleway.js";
import { fakeServers } from "./helpers/fake-servers.js";
import { api, killAll, startFirstNode, waitFor, zetWachtwoord } from "./helpers/cluster.js";

const base = fs.mkdtempSync(path.join(os.tmpdir(), "werkopslag-")); process.env.DATA_DIR = path.join(base, "console"); test.after(() => fs.rmSync(base, { recursive: true, force: true }));
const { maakOpslag, maakPlekken } = await import("../src/cluster/opslagmaken.js"), { getAdapter } = await import("../src/cluster/adapters.js"), { pasToe } = await import("../src/cluster/aanbiedereigen.js"), MB = 1024 ** 2;
/** Scaleway met zijn opslag op dit adres. */
const naar = (endpoint: string | null) => pasToe(endpoint && JSON.stringify({ zelf: [], aanpassing: { scaleway: { opslagBij: [{ id: "nl-ams", label: "Amsterdam", country: "NL", endpoint }] } } }));

test("bij Scaleway: een eigen project per soort, een back-up kan de sleutel niet wissen, en de sterke sleutel blijft nergens staan", async (t) => {
  const s3 = fakeS3(), scw = fakeScaleway(), endpoint = `http://127.0.0.1:${await s3.listening}`; process.env.EIGEN_SCW_API = `http://127.0.0.1:${await scw.listening}`; naar(endpoint);
  t.after(async () => { naar(null); await s3.close(); await scw.close(); delete process.env.EIGEN_SCW_API; });
  const a = getAdapter("scaleway")!, maak = (doel: "backup" | "replica", velden: Record<string, string> = SCW) => maakOpslag(a, velden, { doel, plek: "nl-ams", naam: `scaleway-nl-ams${doel === "backup" ? "-backup" : ""}`, bucket: `b-${doel}`, soorten: doel === "backup" ? [] : ["ONEZONE_IA", "GLACIER"] }, { wachtMs: 10, maxMs: 200 });
  await assert.rejects(maak("backup", { ...SCW, secretKey: "geen sleutel" }), /8-4-4-4-12/); await assert.rejects(maak("backup", { ...SCW, secretKey: SCW.secretKey.replace("1", "2") }), /accepteert deze sleutel niet/);
  scw.st.weiger = true; await assert.rejects(maak("backup"), /niet voor een toepassing\. Er is niets gekoppeld/); scw.st.weiger = false; assert.deepEqual([scw.st.projecten.length, s3.buckets.size], [0, 0]);

  const b = await maak("backup"), w = await maak("replica"), [pb, pw] = scw.st.projecten; assert.deepEqual(scw.st.projecten.map((p) => p.name), ["eigen-cloud-kopie", "eigen-cloud-werk"]);
  assert.deepEqual(scw.st.policies.map((p) => p.rules[0]), [{ permission_set_names: ["ObjectStorageReadOnly", "ObjectStorageObjectsWrite"], project_ids: [pb.id] }, { permission_set_names: ["ObjectStorageFullAccess"], project_ids: [pw.id] }], "de werkopslag kan niet bij de back-ups");
  for (const { store } of [b, w]) { assert.doesNotMatch(JSON.stringify(store), new RegExp(`${SCW.accessKey}|${SCW.secretKey}`)); assert.ok(scw.st.keys.some((k) => k.access_key === store.accessKey)); }
  assert.deepEqual([b.beschermd, s3.buckets.get("b-backup")!.lock, s3.buckets.get("b-replica")!.versioning], [true, true, false]);
  // De bucket met zijn slot maakt de sterke sleutel, in het nieuwe project; de rest doet de beperkte.
  const met = (bucket: string) => [...s3.st.wie].filter((x) => x.includes(` ${bucket} `)).map((x) => x.split(" ")[2]); assert.ok(met("b-backup").includes(`${SCW.accessKey}@${pb.id}`)); assert.ok(met("b-backup").includes(b.store.accessKey!)); assert.ok(met("b-replica").every((k) => k === w.store.accessKey));
  assert.ok(![...s3.buckets.get("b-replica")!.objects.values()].some((v) => v.at(-1)?.body), "de proef is opgeruimd");

  // Nog eens: hetzelfde project en dezelfde regel. Haalde je het project weg, dan krijgt het nieuwe een eigen regel.
  await maak("replica"); assert.deepEqual([scw.st.projecten.length, scw.st.apps.length, scw.st.policies.length], [2, 2, 2]);
  scw.st.projecten.splice(1, 1, { id: "proj-9", name: "eigen-cloud-werk" }); await maak("replica"); assert.deepEqual(scw.st.policies.at(-1).rules[0].project_ids, ["proj-9"]);

  // Werkt de nieuwe opslag niet, dan staat er waarom en is er niets gekoppeld.
  for (const k of scw.st.keys) s3.st.ingetrokken.add(k.access_key);
  await assert.rejects(maakOpslag({ ...a, storage: { ...a.storage!, maken: { ...a.storage!.maken!, maak: async () => ({ endpoint, region: "nl-ams", accessKey: scw.st.keys[0].access_key, secretKey: "x" }) } } }, SCW, { doel: "replica", plek: "nl-ams", naam: "x", bucket: "x", soorten: [] }, { wachtMs: 10, maxMs: 50 }), /werkt nog niet: .*Er is niets gekoppeld/);
});

test("bij UpCloud: een eigen instantie op de plek die je koos, met een eigen sleutel", async (t) => {
  const upc = fakeServers("up-tok"); process.env.EIGEN_UPCLOUD_API = `http://127.0.0.1:${await upc.listening}/upc`; t.after(async () => { delete process.env.EIGEN_UPCLOUD_API; await upc.close(); });
  const a = getAdapter("upcloud")!, plek = maakPlekken(a).find((p) => p.label === "Frankfurt")!, w = { doel: "backup" as const, plek, bucket: "eigen-cloud-kopie-1", naam: "eigen-cloud-kopie-1", wachtMs: 10 };
  const n = await a.storage!.maken!.maak({ token: "up-tok" }, w); assert.equal(n.region, "europe-2"); assert.match(n.endpoint, /^https:\/\//); assert.ok(n.accessKey && n.secretKey); assert.doesNotMatch(JSON.stringify(n), /up-tok/);
  // Je cloud kan er alleen iets aan toevoegen. Instellen gaat met een andere sleutel, en die gaat meteen weer weg.
  const alle = () => [...upc.diensten.values()].flatMap((d) => [...d.gebruikers.values()].flatMap((g: any) => g.keys.map((k: any) => k.access_key_id)));
  assert.equal(n.alleenToevoegen, true); assert.deepEqual([upc.mag(n.accessKey, "s3:PutObject", w.bucket), upc.mag(n.accessKey, "s3:DeleteObjectVersion", w.bucket), upc.mag(n.beheer!.accessKey, "s3:DeleteObjectVersion", w.bucket)], [true, false, true]);
  await n.klaar!(); assert.deepEqual(alle(), [n.accessKey]);
  assert.equal((await a.storage!.maken!.maak({ token: "up-tok" }, w)).endpoint, n.endpoint, "nog eens gebruikt wat er al staat");
  await assert.rejects(a.storage!.maken!.maak({ token: "fout" }, w), /weigert deze sleutel voor opslag/);
  // De opslag van een oefening gaat ook weer weg, met alles erin. Alleen die met precies deze naam.
  const oefen = { ...w, bucket: "eigen-cloud-werk-2", naam: "eigen-cloud-werk-2" }, weg = () => a.storage!.maken!.weg!({ token: "up-tok" }, oefen), namen = () => upc.calls.filter((c) => c.method === "DELETE" && /object-storage-2\/[^/]+$/.test(c.path)).length;
  await a.storage!.maken!.maak({ token: "up-tok" }, oefen); assert.equal(await weg(), false, "nog niet zeker weg: de volgende ronde kijkt hij het na"); assert.equal(await weg(), true); assert.equal(namen(), 1);
  assert.equal((await a.storage!.maken!.maak({ token: "up-tok" }, w)).endpoint, n.endpoint); assert.equal(upc.calls.filter((c) => c.method === "POST" && /object-storage-2$/.test(c.path)).length, 2, "de andere opslag stond er nog");
});

test("in een nieuwe werkopslag gaat ook wat er al stond naar het archief", { timeout: 240_000 }, async (t) => {
  const s3 = fakeS3(), scw = fakeScaleway(), endpoint = `http://127.0.0.1:${await s3.listening}`, PW = "wachtwoord-voor-de-proef"; process.env.EIGEN_SCW_API = `http://127.0.0.1:${await scw.listening}`; naar(endpoint);
  const stores = ["nl-ams", "fr-par"].map((region): StoreConfig => ({ name: `scaleway-${region}-backup`, type: "s3", purpose: "backup", region, endpoint, bucket: `kopie-${region}`, accessKey: "a", secretKey: "b" }));
  for (const s of stores) await new S3Store(s).createBucket(true);
  const h = await startFirstNode(path.join(base, "cluster"), { minDataNodes: 1, witnesses: 0 }, stores); t.after(async () => { killAll(h); await s3.close(); await scw.close(); naar(null); delete process.env.EIGEN_SCW_API; });
  const url = h.cfg.advertise.apiUrl!, data = path.join(h.first.dir, "data");
  await waitFor("gestart", async () => (await api(url, "/api/health").catch(() => null))?.status, 60_000);
  const token: string = await waitFor("inloggen", async () => { await zetWachtwoord(h, PW); return (await api(url, "/api/login", { method: "POST", body: { password: PW } })).json?.token; }, 60_000, 1000);
  const doe = async (pad: string, body?: unknown) => { const r = await api(url, pad, { method: body ? "POST" : "GET", token, timeout: 60_000, body }); assert.equal(r.status, 200, `${pad}: ${JSON.stringify(r.json)}`); return r.json as any; };
  const inhoud = crypto.randomBytes(2 * MB), sha = crypto.createHash("sha256").update(inhoud).digest("hex"), rel = `files/${sha.slice(0, 2)}/${sha}`, f = new FormData(); f.append("file", new Blob([new Uint8Array(inhoud)]), "oud.bin");
  const id = ((await (await fetch(`${url}/api/bestanden/upload`, { method: "POST", headers: { authorization: `Bearer ${token}`, "idempotency-key": crypto.randomUUID() }, body: f })).json()) as any)[0].id as number;
  const obj = (bucket: string) => s3.buckets.get(bucket)?.objects.get(`blobs/${rel}`)?.at(-1); await waitFor("in beide back-ups", () => stores.every((s) => obj(s.bucket!)));
  const kan = (await doe("/api/bestanden/archief")).kan; assert.deepEqual([kan.archief, kan.werk], [true, false]);

  const { store: werk, beschermd } = await maakOpslag(getAdapter("scaleway")!, SCW, { doel: "replica", plek: "nl-ams", naam: "scaleway-nl-ams", bucket: "eigen-cloud-werk-1", soorten: ["ONEZONE_IA", "GLACIER"] }, { wachtMs: 100 });
  assert.deepEqual([werk.purpose, werk.region, werk.country, werk.endpoint, beschermd], ["replica", "nl-ams", "NL", endpoint, true]);
  const koppel = async () => (await api(url, BACKUP_ROUTE, { method: "POST", body: { store: werk, proof: adminProof(h.cfg.masterKey!, werk) }, timeout: 60_000 })).json?.complete;
  await waitFor("alles staat er", koppel, 60_000); assert.ok(obj(werk.bucket!));

  // Een andere sleutel voor een aanbieder die er al is: alleen ondertekend, en nooit een aanbieder erbij.
  const geef = async (sleutel: object, bewijs = sleutel) => { const r = await api(url, BACKUP_ROUTE, { method: "POST", body: { sleutel, proof: adminProof(h.cfg.masterKey!, { sleutel: bewijs }) } }); return [r.status, r.json?.ok]; }, eigen = () => JSON.parse(fs.readFileSync(path.join(h.first.dir, "data", "cluster.json"), "utf8")).providers, had = eigen();
  const nieuw = { id: "local", velden: { ...had.local, naam: "nieuw" } }; assert.deepEqual(await geef(nieuw, { id: "local", velden: {} }), [403, undefined]); assert.deepEqual(await geef({ id: "hetzner", velden: { token: "x" } }), [200, false]); assert.deepEqual(eigen(), had);
  assert.deepEqual(await geef(nieuw), [200, true]); assert.equal(eigen().local.naam, "nieuw");

  // Wat er al stond wordt nu goedkoper, en met diep nog meer. In de back-ups verandert niets.
  assert.equal((await doe("/api/bestanden/archief")).kan.werk, true); const v = await doe("/api/bestanden/archief/vooraf", { ids: [id] }); assert.ok(v.zonder.diep.scheelt > v.zonder.archief.scheelt && v.zonder.archief.scheelt > 0);
  await doe("/api/bestanden/archief", { ids: [id], wijze: "archief" }); await waitFor("goedkoper", () => obj(werk.bucket!)!.klasse === "ONEZONE_IA" && !fs.existsSync(path.join(data, rel)), 60_000);
  await doe("/api/bestanden/archief", { ids: [id], wijze: "diep" }); await waitFor("diep", () => obj(werk.bucket!)!.klasse === "GLACIER", 60_000); assert.ok(stores.every((s) => !["GLACIER"].includes(obj(s.bucket!)!.klasse!)));
  const open = await fetch(`${url}/api/bestanden/${id}/inhoud/x`, { headers: { authorization: `Bearer ${token}` } }); assert.ok(Buffer.from(await open.arrayBuffer()).equals(inhoud), "een back-up leest nog meteen");
});
