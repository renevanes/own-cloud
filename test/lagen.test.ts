/** Bestanden verdelen over snel en goedkoop: de regels zelf, en een echte server met een nagebootste opslag. */
import { test } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { PROFIELEN, TREDEN } from "../src/cluster/afweging.js";
import { tempoVanTrede } from "../src/cluster/opslagprofiel.js";
import { TEMPO, aanbieder, klasse, laagBijSchrijven, laagVan, magVanServer, telOp, teVerplaatsen, type Lijsten } from "../src/cluster/lagen.js";
import { S3Store, type StoreConfig } from "../src/cluster/stores.js";
import { kijkOpslagsoorten } from "../src/console/opslagsoorten.js";
import { fakeS3 } from "./helpers/fake-s3.js";
import { api, killAll, startFirstNode, waitFor, zetWachtwoord } from "./helpers/cluster.js";

const DAG = 864e5, MB = 1024 ** 2, nu = Date.now();
const werk: StoreConfig = { name: "scaleway-nl-ams", type: "s3", purpose: "replica", region: "nl-ams" };
const kopie: StoreConfig = { name: "tweede-opslag", type: "s3", purpose: "backup", region: "fr-par", endpoint: "https://s3.fr-par.scw.cloud" };
const upcloud: StoreConfig = { name: "upcloud-kopie", type: "s3", purpose: "backup" };
const F = "files/ab/" + "a".repeat(64);
const lijst = (w: Record<string, { size: number; klasse?: string; at?: number }>): Lijsten => new Map(Object.entries(w).map(([naam, o]) => [naam, new Map([[F, { key: F, ...o }]])]));

test("elke trede heeft een tempo, en een zuiniger profiel is nooit trager", () => {
  assert.equal(TEMPO.length, TREDEN.find((t) => t.id === "opslag")!.opties.length);
  const van = (id: string) => PROFIELEN.find((p) => p.id === id)!.v.opslag;
  assert.ok(van("zuinig") > van("gewoon") && van("gewoon") > van("veilig") && van("veilig") > van("altijd"));
  assert.equal(TEMPO[van("altijd")], null);
});

test("klassen per aanbieder: ook aan het adres te herkennen, en alleen waar ze bestaan", () => {
  assert.deepEqual([aanbieder(werk), aanbieder(kopie), aanbieder(upcloud)], ["scaleway", "scaleway", null]);
  assert.equal(klasse({ ...werk, region: "pl-waw" }, "archief"), null, "Warschau heeft geen archief");
  assert.equal(klasse(upcloud, "zuinig"), null);
  assert.deepEqual([laagVan(undefined), laagVan("ONEZONE_IA"), laagVan("GLACIER"), laagVan("NIEUW")], ["gewoon", "zuinig", "archief", "archief"], "een onbekende klasse telt niet als meteen leesbaar");
});

test("archief: hooguit één back-up, nooit de werkopslag, nooit de enige kopie", () => {
  const snel = tempoVanTrede(3, true)!, tweede = { ...kopie, name: "scaleway-extra", region: "nl-ams" };
  const laag = (s: StoreConfig, alle: StoreConfig[], rel = F, size = MB) => laagBijSchrijven(snel, s, alle, rel, size);
  assert.equal(laag(kopie, [werk, kopie, upcloud]), "archief");
  assert.equal(laag(tweede, [werk, kopie, tweede]), "zuinig");
  assert.equal(laag(kopie, [kopie]), "gewoon");
  assert.equal(laag(werk, [werk, kopie]), "gewoon");
  assert.equal(laag(kopie, [werk, kopie], "photos/thumbs/ab/x.webp"), "gewoon");
  assert.equal(laag(kopie, [werk, kopie], F, 1000), "gewoon");
  assert.equal(laagBijSchrijven(null, kopie, [werk, kopie], F, MB), "gewoon");
});

test("van de server af mag alleen met twee gelijke kopieën, waarvan één meteen te lezen", () => {
  const mag = (w: Parameters<typeof lijst>[0]) => magVanServer(lijst(w), F, MB);
  assert.equal(mag({ a: { size: MB }, b: { size: MB, klasse: "GLACIER" } }), true);
  assert.equal(mag({ a: { size: MB, klasse: "GLACIER" }, b: { size: MB, klasse: "GLACIER" } }), false);
  assert.equal(mag({ a: { size: MB } }), false);
  assert.equal(mag({ a: { size: MB }, b: { size: MB - 1 } }), false, "een half bestand telt niet");
});

test("in de werkopslag gaat alleen over wat oud en ongebruikt is, en ook ergens anders staat", () => {
  const oud = nu - 100 * DAG, doe = (w: Parameters<typeof lijst>[0], gebruikt: number | null = null, t = TEMPO[2]) => teVerplaatsen(() => t, werk, lijst(w), { nu, alle: [werk, { ...kopie, name: "b" }, { ...kopie, name: "zelfde", region: "nl-ams", endpoint: "https://s3.nl-ams.scw.cloud" }], gebruikt: () => gebruikt }).map((x) => x.naar);
  const twee = { "scaleway-nl-ams": { size: MB, at: oud }, b: { size: MB } };
  assert.deepEqual(doe(twee), ["zuinig"]);
  assert.deepEqual(doe(twee, nu - DAG), [], "net nog geopend");
  assert.deepEqual(doe(twee, null, TEMPO[1]), [], "nog geen jaar oud");
  assert.deepEqual(doe({ "scaleway-nl-ams": { size: MB, at: oud } }), [], "enige kopie");
  assert.deepEqual(doe({ "scaleway-nl-ams": { size: MB, at: oud }, zelfde: { size: MB } }), [], "één gebouw alleen met een kopie in een andere stad, ook bij een eigen keuze");
  assert.deepEqual(doe({ "scaleway-nl-ams": { size: MB, at: oud, klasse: "ONEZONE_IA" }, b: { size: MB } }, null, null), ["gewoon"], "terug naar gewoon");
  const k = telOp(werk, [{ key: "a", size: 1e9 }, { key: "b", size: 1e9, klasse: "ONEZONE_IA" }], 0.016);
  assert.equal(k.kosten!.toFixed(5), "0.02403"); assert.equal(k.zonder, 0.032);
});

const base = fs.mkdtempSync(path.join(os.tmpdir(), "lagen-"));
test("op een echte server: van de schijf, goedkoper bewaard, en weer terug bij openen", { timeout: 240_000 }, async (t) => {
  const s3 = fakeS3(), endpoint = `http://127.0.0.1:${await s3.listening}`, PW = "wachtwoord-voor-de-proef";
  const maak = (s: StoreConfig, bucket: string): StoreConfig => ({ ...s, endpoint, bucket, accessKey: "a", secretKey: "b" });
  const stores = [maak(werk, "werk"), maak({ ...kopie, name: "scaleway-fr-par-backup" }, "kopie")];
  await new S3Store(stores[0]).createBucket(false); await new S3Store(stores[1]).createBucket(true);
  const h = await startFirstNode(base, { minDataNodes: 1, witnesses: 0 }, stores);
  t.after(async () => { killAll(h); await s3.close(); fs.rmSync(base, { recursive: true, force: true }); });
  const url = h.cfg.advertise.apiUrl!, data = path.join(h.first.dir, "data");
  await waitFor("gestart", async () => (await api(url, "/api/health").catch(() => null))?.status, 60_000);
  const token: string = await waitFor("inloggen", async () => {
    await zetWachtwoord(h, PW);
    return (await api(url, "/api/login", { method: "POST", body: { password: PW } })).json?.token;
  }, 60_000, 1000);
  const kies = async (id: string) => {
    const r = await api(url, "/api/cluster/profiel", { method: "PUT", token, timeout: 60_000, body: { profiel: id, ...PROFIELEN.find((p) => p.id === id)!.v, max: null, zelf: false } });
    assert.equal(r.status, 200, r.text);
  };
  const stand = async () => (await api(url, "/api/cluster/profiel", { token, timeout: 60_000 })).json?.verdeling;
  const stuur = async (naam: string, inhoud: Buffer) => {
    const f = new FormData(); f.append("file", new Blob([new Uint8Array(inhoud)]), naam);
    const r = await fetch(`${url}/api/bestanden/upload`, { method: "POST", headers: { authorization: `Bearer ${token}`, "idempotency-key": crypto.randomUUID() }, body: f });
    const j = await r.json() as any; assert.equal(r.status, 200, JSON.stringify(j));
    assert.ok(j[0]?.id, JSON.stringify(j)); return { id: j[0].id as number, rel: `files/${sha(inhoud).slice(0, 2)}/${sha(inhoud)}` };
  };
  const sha = (b: Buffer) => crypto.createHash("sha256").update(b).digest("hex");
  const obj = (bucket: string, rel: string) => s3.buckets.get(bucket)!.objects.get(`blobs/${rel}`)?.at(-1);
  const open = async (id: number) => { const r = await fetch(`${url}/api/bestanden/${id}/inhoud/x`, { headers: { authorization: `Bearer ${token}` } }); return r.status === 200 ? Buffer.from(await r.arrayBuffer()) : null; };

  const eerst = crypto.randomBytes(2 * MB), a = await stuur("oud.bin", eerst);
  await waitFor("in beide", () => obj("werk", a.rel) && obj("kopie", a.rel));
  assert.equal(obj("kopie", a.rel)!.klasse, undefined, "zonder profiel gebeurt er niets");

  await kies("zuinig"); const archief = await api(url, "/api/cluster/opslagkosten", { method: "PUT", token, timeout: 60_000, body: { trede: 3, archief: true } }); assert.equal(archief.status, 200, archief.text);
  const tweede = crypto.randomBytes(2 * MB), b = await stuur("nieuw.bin", tweede), klein = await stuur("klein.bin", crypto.randomBytes(200 * 1024));
  await waitFor("nieuw in het archief", () => obj("kopie", b.rel)?.klasse === "GLACIER" && obj("werk", b.rel));
  const oud = nu - 40 * DAG;
  // Telkens opnieuw oud maken: leest de server het bestand nog voor de tweede opslag, dan telt het anders als net gebruikt en gebeurt er niets.
  const maakOud = () => { for (const rel of [a.rel, klein.rel]) { const abs = path.join(data, rel), o = obj("werk", rel); if (fs.existsSync(abs)) fs.utimesSync(abs, oud / 1000, oud / 1000); if (o && !o.klasse) o.at = oud; } return true; };
  await waitFor("van de server", () => maakOud() && !fs.existsSync(path.join(data, a.rel)));
  await waitFor("goedkoper", () => maakOud() && obj("werk", a.rel)!.klasse === "ONEZONE_IA" && obj("werk", klein.rel)!.klasse === "ONEZONE_IA");
  assert.ok(fs.existsSync(path.join(data, klein.rel)), "kleine bestanden blijven op de server");
  assert.ok(fs.existsSync(path.join(data, b.rel)), "nieuwe ook");
  assert.equal(obj("werk", b.rel)!.klasse, undefined);
  const s = await waitFor("stand", async () => { const x = await stand(); return x?.server.aantal === 1 && x.opslag[1].bytes.archief > 0 && x; });
  assert.ok(s.server.bytes >= 2 * MB && s.opslag[0].bytes.zuinig > 2 * MB);

  // De hersteltest telt wat in het archief staat apart, en keurt de back-up niet af.
  assert.ok([200, 202].includes((await api(url, "/api/cluster/jobs", { method: "POST", token, body: { type: "drill" } })).status));
  const proef = await waitFor("hersteltest", async () => { const j = (await api(url, "/api/cluster/status", { token })).json?.jobs?.find((x: any) => x.type === "drill"); return ["done", "failed"].includes(j?.status) && j; }, 60_000);
  assert.equal(proef.status, "done", proef.error);

  const terug = await open(a.id); assert.ok(terug?.equals(eerst), `openen haalt hem terug (${terug?.length})`);
  assert.ok(fs.existsSync(path.join(data, a.rel)));

  await kies("altijd");
  await waitFor("weer gewoon", () => !obj("werk", a.rel)!.klasse && !obj("werk", klein.rel)!.klasse); // opnieuw gestuurd, want Scaleway zet het niet zelf terug
});

test("opslagsoorten: probeert het echt bij de aanbieder en laat in de werkopslag niets achter", async (t) => {
  const s3 = fakeS3(), endpoint = `http://127.0.0.1:${await s3.listening}`; t.after(() => s3.close());
  const maak = (s: StoreConfig, bucket: string): StoreConfig => ({ ...s, endpoint, bucket, accessKey: "a", secretKey: "b" });
  const stores = [maak(werk, "werk"), maak({ ...kopie, name: "scaleway-kopie" }, "kopie"), maak(upcloud, "ander")];
  await new S3Store(stores[0]).createBucket(false); await new S3Store(stores[1]).createBucket(true);
  const regels: string[] = [], doe = async () => { regels.length = 0; return kijkOpslagsoorten(stores, (r) => regels.push(r)); };
  assert.equal(await doe(), true, regels.join("; "));
  assert.equal(regels.filter((r) => r.startsWith("✓")).length, 2); assert.match(regels.at(-1)!, /maar één soort/);
  assert.equal(s3.buckets.get("werk")!.objects.size, 0);
  assert.equal([...s3.buckets.get("kopie")!.objects.values()][0].at(-1)!.klasse, "ONEZONE_IA");
  s3.buckets.get("werk")!.versioning = true;
  assert.equal(await doe(), false); assert.match(regels[0], /bewaart oude versies/);
});
