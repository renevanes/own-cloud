/** Zelf ruimte maken met twee echte servers en een scheidsrechter: elke server ruimt zijn eigen schijf op, en valt er een weg, dan opent de ander alles nog. */
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { keysFor } from "../src/cluster/config.js";
import { S3Store, kenmerk, type StoreConfig } from "../src/cluster/stores.js";
import { rpc } from "../src/cluster/transport.js";
import { vakVan } from "../src/cluster/vakken.js";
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
  /** Op een drukke machine is de leider even kwijt dat hij het is; dan is er niets gewijzigd. */
  const doe = (pad: string, method: string, body: object) => waitFor(pad, async () => { const r = await api(url, pad, { method, token, body }); return r.json?.uncertain || /wisselt van leider/.test(r.json?.error ?? "") ? null : r; }, 20_000);
  const zet = async (wat: "aan" | "vraag" | "uit") => { const r = await doe("/api/cluster/opslagsoorten/vanzelf", "PUT", { stand: wat }); assert.equal(r.status, 200, r.text); };
  const nuGaan = async (body: object) => (await doe("/api/cluster/opslagsoorten/nu", "POST", body)).status;
  const mee = async (id: string, doet: boolean) => (await doe("/api/cluster/opslagsoorten/server", "PUT", { id, mee: doet })).status;
  type Per = { id: string; mee: boolean; stand: { eraf: { aantal: number; bytes: number | null }; terug: { aantal: number; bytes: number }; bezig: boolean; kan?: { gewoon: number; zoveel: number } } | null };
  const per = async (kan = false) => (await api(url, `/api/cluster/opslagsoorten/servers${kan ? "?kan=1" : ""}`, { token, timeout: 60_000 })).json.servers as Per[];
  await waitFor("een nieuwe cloud begint meteen", async () => (await stand())?.bezig === true);
  await zet("uit");

  const obj = (bucket: string, rel: string) => s3.buckets.get(bucket)!.objects.get(`blobs/${rel}`)?.at(-1);
  const stuur = async (naam: string, inhoud = crypto.randomBytes(2 * MB)) => {
    const f = new FormData(); f.append("file", new Blob([new Uint8Array(inhoud)]), naam);
    const r = await fetch(`${url}/api/bestanden/upload`, { method: "POST", headers: { authorization: `Bearer ${token}`, "idempotency-key": crypto.randomUUID() }, body: f }), j = await r.json() as { id: number }[];
    assert.equal(r.status, 200, JSON.stringify(j)); return { id: j[0].id, inhoud, rel: `files/${sha(inhoud).slice(0, 2)}/${sha(inhoud)}` };
  };
  const open = async (id: number) => { const r = await fetch(`${url}/api/bestanden/${id}/inhoud/x`, { headers: { authorization: `Bearer ${token}` } }); return r.status === 200 ? Buffer.from(await r.arrayBuffer()) : null; };
  const staat = (id: string, rel: string) => fs.existsSync(path.join(map(id), rel));
  // De controle van de back-up keurt elke dag een paar vakken goed, ook in een lege cloud. Alleen wat in zo'n vak valt mag straks in de opslag naar de goedkope
  // klasse. In welk vak een bestand komt hangt af van de inhoud: kies die dus zo dat ze er allemaal in vallen, anders is het de ene keer wel en de andere keer niet.
  const goed = await waitFor("de eerste controle van de back-up", () => { const v = readDb(map(data[0].id), (db) => db.prepare("SELECT vak FROM backup_vakken WHERE opslag = ?").pluck().all(kenmerk(stores[1])) as number[]); return v?.length ? new Set(v) : null; });
  const inGoedVak = () => { for (;;) { const b = crypto.randomBytes(2 * MB), h = sha(b); if (goed.has(vakVan(`files/${h.slice(0, 2)}/${h}`))) return b; } };
  const bestanden = [await stuur("een.bin", inGoedVak()), await stuur("twee.bin", inGoedVak()), await stuur("drie.bin", inGoedVak())], jong = await stuur("jong.bin");
  await waitFor("overal", () => [...bestanden, jong].every((b) => obj("werk", b.rel) && obj("kopie", b.rel) && data.every((n) => staat(n.id, b.rel))));
  // Een server leest een bestand soms nog voor de opslag: maak het dus telkens opnieuw oud.
  const maakOud = () => { for (const { rel } of bestanden) { for (const n of data) try { fs.utimesSync(path.join(map(n.id), rel), OUD / 1000, OUD / 1000); } catch { /* al weg */ } for (const b of ["werk", "kopie"]) obj(b, rel)!.at = OUD; } return true; };

  maakOud(); assert.equal(await nuGaan({ hoeveel: "alles" }), 400); assert.equal(await nuGaan({ hoeveel: "gewoon", server: "n-onbekend" }), 404);
  for (let i = 0; i < 16; i++) { maakOud(); await new Promise((r) => setTimeout(r, 500)); }
  assert.ok(bestanden.every((b) => data.every((n) => staat(n.id, b.rel))), "uitgezet: alles blijft op allebei de servers");
  const klassen = (bucket: string) => bestanden.map((b) => obj(bucket, b.rel)!.klasse ?? "gewoon"), gewoon = ["gewoon", "gewoon", "gewoon"]; assert.deepEqual(klassen("werk"), gewoon, "uitgezet: in de opslag verandert er niets");

  // Eerst vragen, en de tweede server houdt alles: na een ja maakt alleen de eerste ruimte.
  const [een, twee] = data; await zet("vraag"); assert.equal(await mee(twee.id, false), 200); assert.equal(await nuGaan({ hoeveel: "gewoon", server: twee.id }), 409, "die houdt alles");
  const kan = await waitFor("allebei de servers rekenen het uit", async () => { maakOud(); const l = await per(true); return l.length === 2 && l.every((x) => x.stand?.kan) && l.find((x) => x.id === een.id)!.stand!.kan!.gewoon >= 6 * MB && l; });
  assert.deepEqual(kan.find((x) => x.id === twee.id)!.stand!.kan, { gewoon: 0, zoveel: 0 }); assert.equal(kan.find((x) => x.id === twee.id)!.mee, false);
  for (let i = 0; i < 8; i++) { maakOud(); await new Promise((r) => setTimeout(r, 500)); } assert.ok(bestanden.every((b) => staat(een.id, b.rel)), "uitrekenen haalt niets weg, en zonder ja gebeurt er niets");
  maakOud(); assert.equal(await nuGaan({ hoeveel: "gewoon" }), 200);
  await waitFor("alleen van de eerste", () => maakOud() && bestanden.every((b) => !staat(een.id, b.rel)), 90_000); assert.ok(bestanden.every((b) => staat(twee.id, b.rel)));
  await waitFor("het scherm weet het", async () => { const l = await per(), e = l.find((x) => x.id === een.id)!.stand!, t = l.find((x) => x.id === twee.id)!.stand!; return e.eraf.aantal === 3 && e.eraf.bytes! >= 6 * MB && !e.bezig && t.eraf.aantal === 0; });
  assert.deepEqual(klassen("werk"), gewoon, "een ja geldt voor de schijf van de server, niet voor de opslag");

  const sleutel = keysFor(h.cfg).cluster, leidt = async (n: Rij) => { const s = await rpc<{ role: string; leaseUntil: number }>(sleutel, n.cluster_url, { type: "status" }, 2000).catch(() => null); return s?.role === "leader" && s.leaseUntil > Date.now(); };
  const wieLeidt = () => waitFor("wie leidt", async () => { for (const n of data) if (await leidt(n)) return n; return null; });

  // De leider zet het eerste bestand in de goedkope klasse. Terwijl hij op de opslag wacht, zet de eigenaar het uit op de andere server: de rest blijft staan.
  let door = () => {}, bezig = false; const wacht = new Promise<void>((klaar) => { door = klaar; }), traag = s3.st.traag; t.after(() => door());
  s3.st.traag = (m, bucket, key) => (m === "PUT" && bucket === "werk" && bestanden.some((b) => key === `blobs/${b.rel}`) ? (bezig = true, wacht) : traag(m, bucket, key));
  assert.equal(await mee(twee.id, true), 200); await zet("aan"); await waitFor("het eerste bestand is onderweg", () => maakOud() && bezig, 90_000);
  const baas = await wieLeidt(), hier = url; url = data.find((n) => n !== baas)!.api_url; await zet("uit"); url = hier;
  await waitFor("de leider weet het", () => JSON.parse(readDb(map(baas.id), (db) => db.prepare("SELECT value FROM settings WHERE key = 'opslag_vanzelf'").pluck().get() as string) ?? "{}").stand === "uit");
  door(); await waitFor("het eerste is over", () => klassen("werk").includes("ONEZONE_IA"));
  for (let i = 0; i < 16; i++) { maakOud(); await new Promise((r) => setTimeout(r, 500)); } assert.equal(klassen("werk").filter((k) => k !== "gewoon").length, 1, "alleen wat al onderweg was");

  await zet("aan"); maakOud();
  await waitFor("van allebei de servers", () => maakOud() && bestanden.every((b) => data.every((n) => !staat(n.id, b.rel))), 90_000);
  assert.ok(data.every((n) => staat(n.id, jong.rel)), "wat nieuw is blijft staan");
  await waitFor("en in de opslag goedkoper", () => maakOud() && klassen("werk").every((k) => k === "ONEZONE_IA"), 90_000); assert.deepEqual(klassen("kopie"), gewoon, "de back-up blijft zoals hij is");

  assert.ok((await open(bestanden[0].id))?.equals(bestanden[0].inhoud), "openen haalt hem terug");
  await waitFor("en dat wordt geteld", async () => (await per()).some((x) => x.stand!.terug.aantal === 1 && x.stand!.terug.bytes === 2 * MB));

  const nu = await wieLeidt();

  // De reserve houdt alles en wordt vervangen: de nieuwe heeft dat meteen ook, en haalt dus op wat van de oude af was.
  const oude = data.find((n) => n !== nu)!; assert.equal(await mee(oude.id, false), 200); assert.equal((await doe("/api/cluster/jobs", "POST", { type: "move", params: { nodeId: oude.id, to: { provider: "local", region: "ams", size: "s", country: "NL" } } })).status, 200);
  const nieuw = await waitFor("de nieuwe reserve", () => { const r = readDb(path.join(map(nu.id)), (db) => db.prepare("SELECT id, kind, api_url, cluster_url, status FROM nodes WHERE status = 'ready' AND kind = 'data'").all() as Rij[])!; return r.length === 2 && r.find((n) => n.id !== nu.id && n.id !== oude.id); }, 120_000);
  assert.deepEqual((await per()).map((x) => [x.id, x.mee]).sort(), [[nu.id, true], [nieuw.id, false]].sort()); data.splice(data.indexOf(oude), 1, nieuw);
  await waitFor("de nieuwe heeft alles", () => bestanden.every((b) => staat(nieuw.id, b.rel)), 60_000); assert.ok(!staat(nu.id, bestanden[1].rel));
  // De eerste is hierboven net geopend. Zodra je cloud dat heeft opgeschreven (na twintig seconden), blijft die hier terecht staan.
  assert.equal(await mee(nieuw.id, true), 200); await waitFor("en doet weer mee", () => maakOud() && bestanden.slice(1).every((b) => !staat(nieuw.id, b.rel)), 90_000);

  // De server die de leiding heeft valt weg.
  const leider = await wieLeidt(), ander = data.find((n) => n !== leider)!;
  process.kill(-pidOf(h, leider.id)!, "SIGKILL");
  await waitFor("de ander neemt over", () => leidt(ander), 90_000);
  url = ander.api_url;
  await new Promise((r) => setTimeout(r, 8000));
  assert.ok(!staat(ander.id, bestanden[1].rel) && !staat(ander.id, bestanden[2].rel), "de nieuwe leider haalt niet alles weer op");
  assert.equal((await waitFor("de keuze ging mee", stand)).stand, "aan");
  for (const b of [...bestanden, jong]) assert.ok((await waitFor("openen na de uitval", () => open(b.id), 60_000)).equals(b.inhoud));
});
