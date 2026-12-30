/** Een back-up die er al staat op slot (src/console/opslot.ts): je cloud kan er alleen iets aan toevoegen, je servers kunnen niet meer bij je opslag, en gaat er iets mis dan blijft alles zoals het was. */
import assert from "node:assert/strict";
import { after, beforeEach, test } from "node:test";
import { UpCloudOpslag } from "../src/cluster/adapters/upcloud-opslag.js";
import { getAdapter } from "../src/cluster/adapters.js";
import { serversleutel, zetOpSlot } from "../src/cluster/opslagmaken.js";
import { S3Store, type StoreConfig } from "../src/cluster/stores.js";
import type { AdminConfig } from "../src/console/vault.js";
import { fakeS3 } from "./helpers/fake-s3.js";
import { fakeServers } from "./helpers/fake-servers.js";
import { telefoon } from "./helpers/telefoonkern.js";
import { waitFor } from "./helpers/cluster.js";

const extra: NonNullable<Parameters<typeof fakeServers>[1]> = { bucket: (b) => s3.buckets.set(b, { lock: false, versioning: false, retentionDays: 0, objects: new Map() }), adres: "127.0.0.1" };
const s3 = fakeS3(), upc = fakeServers("up-tok", extra), V = { token: "up-tok" }, nep = `http://127.0.0.1:${await s3.listening}`, API = process.env.EIGEN_UPCLOUD_API = `http://127.0.0.1:${await upc.listening}/upc`;
const opslot = await import("../src/console/opslot.js"), a = getAdapter("upcloud")!, mag = upc.mag;
beforeEach(() => { upc.diensten.clear(); s3.st.mag = mag; delete extra.kent; delete extra.ruim; });
after(async () => { delete process.env.EIGEN_UPCLOUD_API; await s3.close(); await upc.close(); });

/** Een back-up zoals die er eerder kwam: met een sleutel die alles mag, en zonder oude versies. */
let nr = 0;
async function oudeBackup(naam = `upcloud-oud-${++nr}`): Promise<StoreConfig> {
  const o = new UpCloudOpslag(V, 5), p = await o.zorgVoor(naam); await o.zorgVoorBucket(p.uuid, naam);
  return { name: naam, type: "s3", purpose: "backup", country: "DE", endpoint: nep, region: p.regio, bucket: naam, ...(await o.nieuweSleutel(p.uuid, "eigen-cloud")) };
}
const dienst = (naam: string) => [...upc.diensten.values()].find((d) => d.dienst.name === naam)!;
/** Welke sleutels er bij deze opslag zijn. */
const sleutels = (naam: string) => [...dienst(naam).gebruikers.values()].flatMap((g: any) => g.keys.map((k: any) => k.access_key_id)) as string[];
const kan = (c: StoreConfig, doe: (s: S3Store) => Promise<unknown>) => doe(new S3Store(c)).then(() => true, () => false);

test("je cloud kan alleen nog toevoegen: wat er staat is niet te wissen, en wat overschreven is staat er nog", async () => {
  const oud = await oudeBackup(), b = s3.buckets.get(oud.bucket!)!; await new S3Store(oud).put("db/een", Buffer.from("goed"));
  const n = await zetOpSlot(a, V, oud, { wachtMs: 5 }); assert.equal(n.store.alleenToevoegen, true); assert.equal(b.versioning, true);
  assert.ok(await kan(oud, (s) => s.put("db/twee", Buffer.from("x"))), "tot je cloud de nieuwe heeft, werkt de vorige gewoon"); assert.equal(sleutels(oud.name).length, 2);
  await n.klaar(); assert.deepEqual(sleutels(oud.name), [n.store.accessKey], "alleen de nieuwe is er nog"); assert.ok(!(await kan(oud, (s) => s.put("db/drie", Buffer.from("x")))));
  assert.ok(await kan(n.store, (s) => s.put("db/een", Buffer.from("onzin")))); assert.ok(await kan(n.store, (s) => s.list("db/")));
  assert.ok(!(await kan(n.store, (s) => s.delete("db/een")))); assert.equal(await new S3Store(n.store).wisVersies("db/een"), false);
  assert.deepEqual(b.objects.get("db/een")!.map((v) => v.body?.toString()), ["goed", "onzin"]);
  assert.ok(!mag(n.store.accessKey!, "s3:PutBucketVersioning", oud.bucket!) && !mag(n.store.accessKey!, "s3:GetObject", "andere-bucket"));
  // De eigenaar kan het met zijn sterke sleutel wel, voor even.
  const e = await a.storage!.maken!.eigenaar!(V, n.store.accessKey!, nep); assert.equal(await new S3Store({ ...n.store, ...e }).wisVersies("db/twee", new Set(["db/twee"])), true); await e.klaar!(); assert.deepEqual(sleutels(oud.name), [n.store.accessKey]);
});

test("kent de aanbieder minder rechten, dan werkt het met de drie die er altijd zijn", async () => {
  extra.kent = ["s3:ListBucket", "s3:GetObject", "s3:PutObject"]; const oud = await oudeBackup(), n = await zetOpSlot(a, V, oud, { wachtMs: 5 });
  assert.ok(await kan(n.store, (s) => s.put("db/een", Buffer.from("goed")))); assert.ok(!(await kan(n.store, (s) => s.delete("db/een")))); await n.klaar();
});

test("klopt er iets niet, dan blijft alles zoals het was", async () => {
  const oud = await oudeBackup(), was = sleutels(oud.name);
  s3.st.mag = () => true; await assert.rejects(zetOpSlot(a, V, oud, { wachtMs: 5 }), /kan toch iets wissen\. Er is niets veranderd/); assert.deepEqual(sleutels(oud.name), was);
  s3.st.mag = (k, x, b) => (was.includes(k) ? mag(k, x, b) : false); await assert.rejects(zetOpSlot(a, V, oud, { wachtMs: 5, maxMs: 20 }), /werkt nog niet/); assert.deepEqual(sleutels(oud.name), was);
  await assert.rejects(zetOpSlot(a, { token: "fout" }, oud, { wachtMs: 5 }), /weigert deze sleutel.*niets veranderd/s);
  await assert.rejects(zetOpSlot(a, V, { ...oud, endpoint: "https://elders.test" }, { wachtMs: 5 }), /staat niet in dit account/);
  assert.ok(await kan({ ...oud }, async (s) => { s3.st.mag = mag; await s.put("db/een", Buffer.from("x")); }));
});

test("een eigen account voor je servers ziet je servers en niet je opslag", async () => {
  await oudeBackup(); const s = a.servers!, w = { cluster: "proef", wachtMs: 5 };
  const n = await s.eigenAccount!(V, w); assert.ok(s.isEigenAccount!(n.velden) && !s.isEigenAccount!(V)); assert.equal(serversleutel(a, { upcloud: n.velden }), undefined); assert.equal(serversleutel(a, { upcloud: V }), V);
  assert.deepEqual(await s.create(n.velden).list("proef"), []); await assert.rejects(new UpCloudOpslag(n.velden, 1).zoek("x"), /403/); await assert.rejects(s.eigenAccount!(n.velden, w), /weigert deze sleutel/);
  // De volgende keer gaat het vorige weg, maar pas als je cloud het nieuwe gebruikt. Van een andere cloud blijft het af.
  const ander = await s.eigenAccount!(V, { ...w, cluster: "buren" }), m = await s.eigenAccount!(V, w); assert.equal(upc.accounts.size, 3); await m.klaar(); assert.deepEqual([...upc.accounts.keys()].sort(), [ander.velden.username, m.velden.username].sort());
  extra.ruim = true; await assert.rejects(s.eigenAccount!(V, w), /toch bij je opslag\. Er is niets veranderd/); assert.equal(upc.accounts.size, 2, "wat niet klopt gaat meteen weg"); upc.accounts.clear();
});

const kluis = (stores: StoreConfig[], done = true) => ({ cluster: "proef", stores, providers: { upcloud: { ...V, disk: "50" } }, dns: [], policy: {}, console: { done } }) as unknown as AdminConfig;
/** Beheer met een nagebootste cloud: die neemt over wat hij krijgt, of zwijgt. */
async function beheer(c: AdminConfig, cloud: (n: number, d: AdminConfig) => boolean) {
  let n = 0; opslot.vergeet(); await opslot.begin(c, "upcloud", V, { doorgeven: async (d) => cloud(++n, d), bewaar: (zet) => zet(c) }, 5); return opslot.stand()!;
}

test("Beheer: zegt je cloud niets, dan verandert er niets; zwijgt hij halverwege, dan blijven beide sleutels werken en komt het later goed", async () => {
  const oud = await oudeBackup(), c = kluis([oud]); assert.deepEqual(opslot.open(c).map((x) => [x.a.id, x.stores.length, x.servers]), [["upcloud", 1, true]]);
  const eerst = upc.calls.length; let r = await beheer(c, () => false); assert.match(r.fout!, /geen antwoord\. Er is niets veranderd/); assert.equal(upc.calls.length, eerst, "bij de aanbieder is niets gevraagd"); assert.deepEqual(c.stores, [oud]);

  // Je cloud nam het over, maar zijn antwoord kwam nooit aan.
  let cloud!: AdminConfig; r = await beheer(c, (n, d) => { if (n > 1) cloud = structuredClone(d); return n === 1; }); assert.match(r.fout!, /back-up werkt gewoon door/);
  assert.ok(await kan(cloud.stores[0], (s) => s.put("db/een", Buffer.from("x"))) && await kan(oud, (s) => s.put("db/twee", Buffer.from("x")))); assert.equal(c.console.vorigeSleutels![oud.name], oud.accessKey);
  // Beheer hoort later wat je cloud heeft. De vorige sleutel is dan nog niet weg, en dat weet Beheer.
  c.stores = cloud.stores; assert.equal(opslot.open(c)[0].stores.length, 1); r = await beheer(c, (_n, d) => { cloud = structuredClone(d); return true; }); assert.deepEqual([r.fout, r.klaar], [undefined, true]);
  assert.deepEqual(sleutels(oud.name), [c.stores[0].accessKey]); assert.deepEqual([c.stores, c.console.vorigeSleutels, opslot.open(c)], [cloud.stores, undefined, []]);
  assert.deepEqual([...upc.accounts.keys()], [c.providers.upcloud.username]); assert.deepEqual([c.providers.upcloud.token, c.providers.upcloud.disk], [undefined, "50"]);
});

test("Beheer: een sleutel die ook ergens anders voor is, gaat niet weg; en zonder cloud staat het klaar voor straks", async () => {
  const oud = await oudeBackup(), werk = { ...oud, name: "werk", purpose: "replica" as const, bucket: "werk" }; let c = kluis([oud, werk]);
  assert.match((await beheer(c, () => true)).fout!, /ook voor werk\. Geef die eerst een eigen sleutel/); assert.equal(sleutels(oud.name).length, 1);
  c = kluis([oud], false); let gevraagd = 0; assert.equal((await beheer(c, () => { gevraagd++; return true; })).klaar, true); assert.deepEqual([gevraagd, c.stores[0].alleenToevoegen], [0, true]); upc.accounts.clear();
});

test("in de app: een nieuwe back-up is meteen op slot, een oude zet je op slot met de sleutel van je servers, en die kan het daarna niet meer", async (t) => {
  extra.adres = "nep.upcloudobjects.com";
  const tel = await telefoon({ EIGEN_UPCLOUD_API: API, EIGEN_AANBIEDERS_URL: "http://127.0.0.1:1/", EIGEN_TEST_WACHT: "20" }, { "https://nep.upcloudobjects.com": nep, "https://nep2.upcloudobjects.com": nep }); t.after(() => { tel.stop(); extra.adres = "127.0.0.1"; });
  const doe = async (m: string, waar: string, body?: unknown) => { const r = await tel.doe(m, waar, body); assert.equal(r.status, 200, `${waar}: ${r.text}`); return r.json; };
  await doe("POST", "/api/setup/create", { domain: "slot.test", mailbox: "ik", appPassword: "mijn-cloud-wachtwoord", passphrase: "vier losse woorden hier" });
  await doe("POST", "/api/sterk/opslag", { id: "upcloud", plek: "europe-2", doel: "backup", velden: V }); const b = await waitFor("de opslag", async () => { const x = (await doe("GET", "/api/sterk")).bezig; return (x.klaar || x.fout) && x; }); assert.equal(b.fout, undefined);
  assert.equal(tel.kluis.c!.stores[0].alleenToevoegen, true); assert.deepEqual((await doe("GET", "/api/opslot")).open, []); assert.equal((await doe("GET", "/api/config")).opslot, false);

  extra.adres = "nep2.upcloudobjects.com"; const oud = await oudeBackup(); tel.kluis.c!.stores.push({ ...oud, endpoint: "https://nep2.upcloudobjects.com" }); tel.kluis.c!.providers.upcloud = { ...V };
  assert.equal((await doe("GET", "/api/config")).opslot, true); const [o] = (await doe("GET", "/api/opslot")).open; assert.deepEqual([o.aanbieder.id, o.aanbieder.servers, o.namen, o.servers], ["upcloud", true, [oud.name], true]);
  await doe("POST", "/api/opslot", {}).then(() => assert.fail("zonder aanbieder"), () => {}); await doe("POST", "/api/opslot", { id: "upcloud" });
  const r = await waitFor("op slot", async () => { const x = (await doe("GET", "/api/opslot")).bezig; return (x?.klaar || x?.fout) && x; }); assert.equal(r.fout, undefined);
  const c = tel.kluis.c!; assert.ok(c.stores.every((s) => s.alleenToevoegen)); assert.ok(!c.providers.upcloud.token && c.providers.upcloud.username); assert.deepEqual((await doe("GET", "/api/opslot")).open, []);
  assert.equal((await doe("GET", "/api/sterk")).aanbod.find((x: { id: string }) => x.id === "upcloud").servers, false, "voor opslag vul je nu je sterke sleutel in"); assert.equal((await tel.doe("POST", "/api/sterk/opslag", { id: "upcloud", plek: "europe-1", doel: "backup" })).status, 400);
  // Opruimen gaat voor beide back-ups, en wat er van een oefening bleef staan gaat mee.
  assert.equal((await doe("GET", "/api/opruimen")).namen.length, 2);
});

test("vanuit GitHub: je servers krijgen een eigen account, maar alleen als je cloud het aanneemt", async () => {
  process.env.EIGEN_CONSOLE_LOCAL = "1"; const { eigenOf, geefServersAccount } = await import("../src/console/kopie.js"); upc.accounts.clear();
  const oud = await oudeBackup(), c = { ...kluis([oud]), masterKey: "ab".repeat(32) } as AdminConfig, regels: string[] = [], gevraagd: any[] = [];
  const doe = (status: number, json: unknown = { ok: true }) => geefServersAccount({ c, masterKey: c.masterKey!, velden: V, log: (r) => regels.push(r), wachtMs: 5, vraag: async (b) => { gevraagd.push(b); if (!status) throw new Error("weg"); return { status, json } as never; } });
  await doe(403); assert.match(regels.pop()!, /oudere versie/); assert.deepEqual([c.providers.upcloud.token, upc.accounts.size], ["up-tok", 0], "geweigerd: er blijft niets achter");
  await doe(0); assert.match(regels.pop()!, /houden de sleutel die ze hadden/); assert.equal(upc.accounts.size, 1, "misschien heeft je cloud het toch: dan mag het niet weg");
  await doe(200); assert.match(regels.pop()!, /^✓/); const f = c.providers.upcloud; assert.deepEqual([[...upc.accounts.keys()], f.token, f.disk, gevraagd.at(-1).sleutel], [[f.username], undefined, "50", { id: "upcloud", velden: f }]);
  const n = gevraagd.length; await doe(200); assert.equal(gevraagd.length, n, "hij heeft er al een");
  assert.equal(await eigenOf(f, V), f); upc.accounts.clear(); assert.equal(await eigenOf(f, V), V, "werkt het niet meer, dan weer de sterke"); assert.equal(await eigenOf(undefined, V), V);
});
