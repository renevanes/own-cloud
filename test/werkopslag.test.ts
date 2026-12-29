/** Een werkopslag naast de back-ups (src/console/werkopslag.ts): een eigen project en sleutel, nooit duurder dan afgesproken, en op een echte server wordt wat er al stond daarna goedkoper. */
import { test } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { BACKUP_ROUTE } from "../src/cluster/admin.js";
import { S3Store, type StoreConfig } from "../src/cluster/stores.js";
import type { AdminConfig } from "../src/console/vault.js";
import { fakeS3 } from "./helpers/fake-s3.js";
import { fakeScaleway, SCW } from "./helpers/fake-scaleway.js";
import { api, killAll, startFirstNode, waitFor, zetWachtwoord } from "./helpers/cluster.js";

const base = fs.mkdtempSync(path.join(os.tmpdir(), "werkopslag-")); process.env.DATA_DIR = path.join(base, "console"); test.after(() => fs.rmSync(base, { recursive: true, force: true }));
const { WERK, koppelWerkopslag } = await import("../src/console/werkopslag.js"), MB = 1024 ** 2;

test("werkopslag: vooraf wat het kost, een eigen project en sleutel, en daarna gaat ook het oude naar het archief", { timeout: 240_000 }, async (t) => {
  const s3 = fakeS3(), scw = fakeScaleway(), endpoint = `http://127.0.0.1:${await s3.listening}`, PW = "wachtwoord-voor-de-proef"; process.env.EIGEN_SCW_API = `http://127.0.0.1:${await scw.listening}`;
  const stores = ["nl-ams", "fr-par"].map((region): StoreConfig => ({ name: `scaleway-${region}-backup`, type: "s3", purpose: "backup", region, endpoint, bucket: `kopie-${region}`, accessKey: "a", secretKey: "b" }));
  for (const s of stores) await new S3Store(s).createBucket(true);
  const h = await startFirstNode(path.join(base, "cluster"), { minDataNodes: 1, witnesses: 0 }, stores); t.after(async () => { killAll(h); await s3.close(); await scw.close(); delete process.env.EIGEN_SCW_API; });
  const url = h.cfg.advertise.apiUrl!, data = path.join(h.first.dir, "data");
  await waitFor("gestart", async () => (await api(url, "/api/health").catch(() => null))?.status, 60_000);
  const token: string = await waitFor("inloggen", async () => { await zetWachtwoord(h, PW); return (await api(url, "/api/login", { method: "POST", body: { password: PW } })).json?.token; }, 60_000, 1000);
  const doe = async (pad: string, body?: unknown) => { const r = await api(url, pad, { method: body ? "POST" : "GET", token, timeout: 60_000, body }); assert.equal(r.status, 200, `${pad}: ${JSON.stringify(r.json)}`); return r.json as any; };
  const inhoud = crypto.randomBytes(2 * MB), sha = crypto.createHash("sha256").update(inhoud).digest("hex"), rel = `files/${sha.slice(0, 2)}/${sha}`, f = new FormData(); f.append("file", new Blob([new Uint8Array(inhoud)]), "oud.bin");
  const id = ((await (await fetch(`${url}/api/bestanden/upload`, { method: "POST", headers: { authorization: `Bearer ${token}`, "idempotency-key": crypto.randomUUID() }, body: f })).json()) as any)[0].id as number;
  const obj = (bucket: string) => s3.buckets.get(bucket)?.objects.get(`blobs/${rel}`)?.at(-1); await waitFor("in beide back-ups", () => stores.every((s) => obj(s.bucket!)));
  const kan = (await doe("/api/bestanden/archief")).kan; assert.deepEqual([kan.archief, kan.werk], [true, false]);

  const c = { cluster: h.cfg.cluster, masterKey: h.cfg.masterKey, stores: [...stores], providers: {}, dns: [], nodes: [] } as unknown as AdminConfig, regels: string[] = [], pogingen: string[] = [];
  let antwoord: number | null = null;
  const x = { c, masterKey: h.cfg.masterKey!, geheim: SCW.secretKey, project: "proj-1", url: endpoint, wachtMs: 100, maxWachtMs: 60_000, log: (s: string) => { regels.push(s); }, vraag: async (body: unknown) => { pogingen.push("vraag"); return antwoord ? { status: antwoord, json: null } : api(url, BACKUP_ROUTE, { method: "POST", body }) as any; } };
  // Te duur, geen rechten, of een cloud die het nog niet kent: dan verandert er niets.
  const groot = s3.buckets.get("kopie-nl-ams")!.objects, lijst = S3Store.prototype.list; S3Store.prototype.list = async function (p) { const l = await lijst.call(this, p); return this.name === stores[0].name ? [...l, { key: "blobs/groot", size: 80e9 } as never] : l; };
  await assert.rejects(koppelWerkopslag(x), /meer kosten dan € 1 per maand/); S3Store.prototype.list = lijst; assert.deepEqual([scw.st.projecten.length, scw.st.keys.length, pogingen.length], [0, 0, 0]); void groot;
  scw.st.weiger = true; await assert.rejects(koppelWerkopslag(x), /geen apart project/); scw.st.weiger = false; assert.equal(pogingen.length, 0);
  antwoord = 400; await assert.rejects(koppelWerkopslag(x), /Kies eerst 'bijwerken'/); assert.equal(c.stores.length, 2); antwoord = null;

  await koppelWerkopslag(x);
  const werk = c.stores.find((s) => s.name === WERK)!; assert.deepEqual([werk.purpose, werk.region, c.stores.length], ["replica", "nl-ams", 3]); assert.match(werk.bucket!, /^eigen-cloud-werk-[0-9a-f]{12}$/);
  assert.equal(scw.st.projecten.length, 1, "één project, ook na een mislukte poging"); assert.notEqual(scw.st.projecten[0].id, "proj-1");
  assert.deepEqual(scw.st.policies.map((p) => p.rules), [[{ permission_set_names: ["ObjectStorageFullAccess"], project_ids: [scw.st.projecten[0].id] }]], "de sleutel kan niet bij de back-ups"); assert.ok(scw.st.keys.every((k) => k.default_project_id === scw.st.projecten[0].id));
  assert.match(regels.join("\n"), /minder dan € 1 per maand[^]*los van je back-ups[^]*diepe archief zetten werkt[^]*Alles staat er nu ook/); assert.ok(!/\d+ ?(GB|MB)|kopie-|proj-|http/.test(regels.join("\n")), "het logboek is openbaar");
  assert.ok(obj(werk.bucket!)); assert.ok(![...s3.buckets.get(werk.bucket!)!.objects.keys()].some((k) => k.startsWith("test/") && s3.buckets.get(werk.bucket!)!.objects.get(k)!.at(-1)!.body), "de proef is opgeruimd");
  const keer = scw.st.keys.length; await koppelWerkopslag(x); assert.equal(scw.st.keys.length, keer, "nog eens verandert niets");

  // Wat er al stond wordt nu goedkoper, en met diep nog meer. In de back-ups verandert niets.
  assert.equal((await doe("/api/bestanden/archief")).kan.werk, true); const v = await doe("/api/bestanden/archief/vooraf", { ids: [id] }); assert.ok(v.zonder.diep.scheelt > v.zonder.archief.scheelt && v.zonder.archief.scheelt > 0);
  await doe("/api/bestanden/archief", { ids: [id], wijze: "archief" }); await waitFor("goedkoper", () => obj(werk.bucket!)!.klasse === "ONEZONE_IA" && !fs.existsSync(path.join(data, rel)), 60_000);
  await doe("/api/bestanden/archief", { ids: [id], wijze: "diep" }); await waitFor("diep", () => obj(werk.bucket!)!.klasse === "GLACIER", 60_000); assert.ok(stores.every((s) => !["GLACIER"].includes(obj(s.bucket!)!.klasse!)));
  const open = await fetch(`${url}/api/bestanden/${id}/inhoud/x`, { headers: { authorization: `Bearer ${token}` } }); assert.ok(Buffer.from(await open.arrayBuffer()).equals(inhoud), "een back-up leest nog meteen");
});
