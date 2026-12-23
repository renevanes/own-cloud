/** De kluis: de server krijgt nooit iets leesbaars, geknoei valt op, en niemand anders kan erbij. */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "kluis-"));
Object.assign(process.env, { DATA_DIR: tmp, MAIL_DOMAINS: "huis.test", MAIL_FROM: "rene@huis.test", SESSION_SECRET: "geheim-voor-de-test" });
const { buildApp } = await import("../src/server.js");
const { setPassword, createToken } = await import("../src/auth.js");
const { db } = await import("../src/db.js");
const { runtime } = await import("../src/cluster/runtime.js");
const { purgeKluis } = await import("../src/kluis/routes.js");
const { deleteUserData, storageUsage } = await import("../src/users.js");
const G: any = await import(new URL("../web/kluis/geheim.js", import.meta.url).href);

const DAY = 864e5, WW = "paarse-olifant-fietst-42";
let app: Awaited<ReturnType<typeof buildApp>>, owner = "", lid = "", lidId = 0, k: any, open: any;
const call = (method: string, url: string, payload?: unknown, token = owner) => app.inject({ method: method as "GET", url, payload: payload as never, headers: { authorization: `Bearer ${token}`, ...(Buffer.isBuffer(payload) ? { "content-type": "application/octet-stream" } : {}) } });
const ok = (r: any, code = 200) => { assert.equal(r.statusCode, code, r.body); return r.json(); };
const zet = async (inhoud: object, id = crypto.randomUUID() as string, versie = 1, delen = 0, code = 200) => { ok(await call("PUT", `/api/kluis/items/${id}`, { kop: await open.kop(id, versie, inhoud), versie, delen }), code); return id; };
const bestand = async (data: Buffer, naam = "Paspoort.pdf") => {
  const id = crypto.randomUUID(), sleutel = G.bestandSleutel(), delen = G.aantalDelen(data.length), doos = await G.inhoud(sleutel, id, delen);
  await zet({ soort: "bestand", naam, grootte: data.length, sleutel }, id, 1, delen);
  for (let n = 0; n < delen; n++) ok(await call("PUT", `/api/kluis/items/${id}/delen/${n}`, Buffer.from(await doos.dicht(n, data.subarray(n * G.DEEL, (n + 1) * G.DEEL)))));
  return { id, doos, delen };
};
const bestanden = () => (fs.readdirSync(path.join(tmp, "files"), { recursive: true }) as string[]).map((f) => path.join(tmp, "files", f)).filter((f) => fs.statSync(f).isFile());

before(async () => {
  app = await buildApp(); setPassword("een-lang-wachtwoord"); owner = createToken();
  lidId = ok(await call("POST", "/api/users", { name: "Lid", localpart: "lid", password: "lid-wachtwoord-1", invite: false })).user.id;
  lid = ok(await call("POST", "/api/login", { user: "lid", password: "lid-wachtwoord-1" })).token;
  assert.deepEqual(ok(await call("GET", "/api/kluis")), { bestaat: false });
  k = await G.maakKluis(WW);
  ok(await call("POST", "/api/kluis", k.verzoek)); ok(await call("POST", "/api/kluis", k.verzoek)); // opnieuw sturen mag
  ok(await call("POST", "/api/kluis", (await G.maakKluis(WW)).verzoek), 409);
  open = await G.openKluis(k.verzoek.id, k.hoofd);
});
after(async () => { await app.close(); db.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

test("openen kan met het wachtwoord en met de herstelcode, en met niets anders", async () => {
  const slot = ok(await call("GET", "/api/kluis"));
  assert.deepEqual(await G.hoofdsleutel(slot, { wachtwoord: WW }), k.hoofd);
  assert.deepEqual(await G.hoofdsleutel(slot, { code: k.code.toLowerCase().replaceAll("-", " ") }), k.hoofd);
  await assert.rejects(G.hoofdsleutel(slot, { wachtwoord: WW + "x" }), /klopt niet/);
  await assert.rejects(G.hoofdsleutel(slot, { code: "0".repeat(32) }), /klopt niet/);
  // Een overgenomen server die het raden makkelijker wil maken, krijgt niets te rekenen.
  await assert.rejects(G.hoofdsleutel({ ...slot, sleutels: { ...slot.sleutels, rondes: 1000 } }, { wachtwoord: WW }), /kloppen niet/);
  assert.ok(G.teZwak("kort") && G.teZwak("12345678901234") && G.teZwak("aaaaaaaaaaaaaaaa")); assert.equal(G.teZwak(G.maakWachtwoord()), null);
});

test("nergens op de server staat iets leesbaars: niet in de database, niet op schijf, niet in de export", async () => {
  const id = await zet({ soort: "notitie", naam: "Pincode-bankpas", tekst: "GEHEIM-4711" }), { id: f } = await bestand(Buffer.from("BURGERSERVICENUMMER ".repeat(5000)), "Paspoort-kopie.pdf");
  const zip = await call("GET", "/api/export/download"); assert.equal(zip.statusCode, 200);
  const meta = path.join(tmp, "export.zip"); fs.writeFileSync(meta, zip.rawPayload);
  const { execFileSync } = await import("node:child_process"), uit = execFileSync("unzip", ["-p", meta], { maxBuffer: 1 << 28 }); fs.rmSync(meta);
  db.pragma("wal_checkpoint(TRUNCATE)");
  const alles = Buffer.concat([uit, ...(fs.readdirSync(tmp, { recursive: true }) as string[]).map((x) => path.join(tmp, x)).filter((x) => fs.statSync(x).isFile()).map((x) => fs.readFileSync(x))]);
  assert.ok(alles.includes(id) && alles.includes(f), "de zoekproef kijkt op de goede plek");
  for (const woord of ["Pincode-bankpas", "GEHEIM-4711", "BURGERSERVICENUMMER", "Paspoort-kopie", WW, k.code, k.code.replaceAll("-", ""), G.b64(k.hoofd), k.verzoek.bewijs]) assert.ok(!alles.includes(woord), `leesbaar: ${woord}`);
  assert.ok(uit.includes(`"vaultItems":[{"id"`));
});

test("een bestand van meer delen komt heel terug, en elk geknoei valt op", async () => {
  const data = crypto.randomBytes(G.DEEL * 2 + 12345), { id, doos, delen } = await bestand(data);
  assert.equal(delen, 3);
  const deel = async (n: number) => new Uint8Array((await call("GET", `/api/kluis/items/${id}/delen/${n}`)).rawPayload);
  const uit = []; for (let n = 0; n < delen; n++) uit.push(Buffer.from(await doos.open(n, await deel(n))));
  assert.ok(Buffer.concat(uit).equals(data));
  await assert.rejects(doos.open(0, await deel(1)), "verwisselde delen"); // andere plek
  const item = ok(await call("GET", "/api/kluis/items")).items.find((i: any) => i.id === id), kop = await open.lees(id, 1, item.kop);
  await assert.rejects((await G.inhoud(kop.sleutel, id, 2)).open(1, await deel(1)), "afgekapt bestand"); // doen alsof deel 2 het laatste is
  await assert.rejects((await G.inhoud(kop.sleutel, crypto.randomUUID(), 3)).open(0, await deel(0)), "bij een ander item");
  const stuk = await deel(0); stuk[100] ^= 1; await assert.rejects(doos.open(0, stuk));
  await assert.rejects(open.lees(id, 2, item.kop), "oude kop als nieuwe versie"); await assert.rejects(open.lees(crypto.randomUUID(), 1, item.kop), "kop van een ander item");
  // Klaar is klaar: de inhoud verandert daarna niet meer; hetzelfde deel nog eens sturen mag.
  ok(await call("PUT", `/api/kluis/items/${id}/delen/0`, Buffer.from(await deel(0)))); ok(await call("PUT", `/api/kluis/items/${id}/delen/0`, crypto.randomBytes(50)), 409);
  ok(await call("PUT", `/api/kluis/items/${id}/delen/3`, crypto.randomBytes(50)), 400);
  assert.equal((await call("PUT", `/api/kluis/items/${id}/delen/0`, crypto.randomBytes(G.DEEL + 17))).statusCode, 413);
});

test("een half bestand is niet te zien en wordt na een dag opgeruimd", async () => {
  const id = await zet({ soort: "bestand", naam: "half" }, undefined, 1, 2), voor = bestanden().length;
  ok(await call("PUT", `/api/kluis/items/${id}/delen/0`, crypto.randomBytes(5000))); assert.equal(bestanden().length, voor + 1);
  assert.ok(!ok(await call("GET", "/api/kluis/items")).items.some((i: any) => i.id === id));
  purgeKluis(Date.now() + DAY / 2); assert.ok(db.prepare("SELECT 1 FROM kluis_items WHERE id = ?").get(id));
  purgeKluis(Date.now() + DAY + 1000); assert.ok(!db.prepare("SELECT 1 FROM kluis_items WHERE id = ?").get(id)); assert.equal(bestanden().length, voor);
});

test("een nieuwere versie wordt nooit overschreven, en de prullenbak bewaart 30 dagen", async () => {
  const id = await zet({ soort: "notitie", naam: "a" }), kop = await open.kop(id, 2, { soort: "notitie", naam: "b" });
  ok(await call("PUT", `/api/kluis/items/${id}`, { kop, versie: 2, delen: 0 })); ok(await call("PUT", `/api/kluis/items/${id}`, { kop, versie: 2, delen: 0 }));
  await zet({ naam: "ouder" }, id, 2, 0, 409); await zet({ naam: "sprong" }, id, 4, 0, 409);
  assert.equal(ok(await call("DELETE", `/api/kluis/items/${id}`)).prullenbak, true); await zet({ naam: "c" }, id, 3, 0, 409);
  ok(await call("POST", `/api/kluis/items/${id}/terugzetten`, {})); assert.equal((await open.lees(id, 2, ok(await call("GET", "/api/kluis/items")).items.find((i: any) => i.id === id).kop)).naam, "b");
  ok(await call("DELETE", `/api/kluis/items/${id}`)); purgeKluis(Date.now() + 29 * DAY); assert.ok(db.prepare("SELECT 1 FROM kluis_items WHERE id = ?").get(id));
  purgeKluis(Date.now() + 31 * DAY); assert.ok(!db.prepare("SELECT 1 FROM kluis_items WHERE id = ?").get(id));
});

test("het slot vervangen kan alleen met een open kluis; ingelogd zijn is niet genoeg", async () => {
  let slot = ok(await call("GET", "/api/kluis"));
  const ander = await G.nieuwWachtwoord(slot, k.hoofd, "een heel ander wachtwoord");
  ok(await call("PUT", "/api/kluis/sleutels", { ...ander, bewijs: G.b64(crypto.randomBytes(32)) }), 403);
  ok(await call("PUT", "/api/kluis/sleutels", { ...ander, sleutels: { ...ander.sleutels, hint: "leesbaar" } }), 400);
  ok(await call("PUT", "/api/kluis/sleutels", ander)); ok(await call("PUT", "/api/kluis/sleutels", ander));
  ok(await call("PUT", "/api/kluis/sleutels", await G.nieuwWachtwoord(slot, k.hoofd, "weer een ander wachtwoord")), 409);
  slot = ok(await call("GET", "/api/kluis"));
  await assert.rejects(G.hoofdsleutel(slot, { wachtwoord: WW })); assert.deepEqual(await G.hoofdsleutel(slot, { wachtwoord: "een heel ander wachtwoord" }), k.hoofd);
  assert.deepEqual(await G.hoofdsleutel(slot, { code: k.code }), k.hoofd);
  const c = await G.nieuweCode(slot, k.hoofd); ok(await call("PUT", "/api/kluis/sleutels", c.verzoek)); slot = ok(await call("GET", "/api/kluis"));
  await assert.rejects(G.hoofdsleutel(slot, { code: k.code })); assert.deepEqual(await G.hoofdsleutel(slot, { code: c.code }), k.hoofd);
});

test("een ander ziet en wijzigt niets, en zonder inloggen kom je nergens", async () => {
  const { id } = await bestand(Buffer.from("van mij"));
  ok(await call("POST", "/api/kluis", (await G.maakKluis(WW)).verzoek, lid)); assert.deepEqual(ok(await call("GET", "/api/kluis/items", undefined, lid)).items, []);
  for (const [m, u, b, c] of [["GET", `/delen/0`, undefined, 404], ["PUT", `/delen/0`, Buffer.alloc(20), 404], ["DELETE", "", undefined, 404], ["POST", "/terugzetten", {}, 404], ["PUT", "", { kop: "a".repeat(60), versie: 2, delen: 1 }, 409]] as [string, string, unknown, number][])
    ok(await call(m, `/api/kluis/items/${id}${u}`, b, lid), c);
  for (const u of ["/api/kluis", "/api/kluis/items", `/api/kluis/items/${id}/delen/0`]) assert.equal((await app.inject({ url: u })).statusCode, 401);
  ok(await call("PUT", "/api/kluis/items/geen-nummer", { kop: "a".repeat(60), versie: 1, delen: 0 }), 400);
  ok(await call("PUT", `/api/kluis/items/${crypto.randomUUID()}`, { kop: '{"naam":"leesbaar"}'.padEnd(60), versie: 1, delen: 0 }), 400);
});

test("ruimte telt mee; oude servers houden schrijven tegen; de pagina heeft een strenge regel", async () => {
  const voor = storageUsage().get(1)!.files; await bestand(crypto.randomBytes(100_000)); assert.ok(storageUsage().get(1)!.files >= voor + 100_000);
  const was = runtime.featureMissing; (runtime as any).featureMissing = (f: string) => f === "kluis-v1";
  try { await zet({ naam: "x" }, undefined, 1, 0, 503); ok(await call("GET", "/api/kluis")); } finally { (runtime as any).featureMissing = was; }
  const p = await app.inject({ url: "/kluis/" }); assert.equal(p.statusCode, 200);
  assert.match(String(p.headers["content-security-policy"]), /default-src 'none'.*frame-ancestors 'none'/); assert.equal(p.headers["x-frame-options"], "DENY");
  const java = fs.readFileSync("android/app/src/main/java/nl/eigencloud/app/Assets.java", "utf8").replace(/"\s*\+\s*"/g, ""), regel = /KLUIS_CSP = "([^"]+)"/;
  assert.equal(String(p.headers["content-security-policy"]), `${regel.exec(java)![1]}; frame-ancestors 'none'`);
});

test("verwijderen vraagt het wachtwoord van de cloud, en een verwijderde gebruiker laat niets achter", async () => {
  ok(await call("POST", "/api/kluis/verwijderen", { wachtwoord: "fout" }), 400); assert.ok(ok(await call("GET", "/api/kluis")).bestaat);
  ok(await call("POST", "/api/kluis/verwijderen", { wachtwoord: "een-lang-wachtwoord" })); assert.deepEqual(ok(await call("GET", "/api/kluis")), { bestaat: false });
  assert.equal(bestanden().length, 0);
  assert.equal(db.prepare("SELECT COUNT(*) FROM api_operations WHERE url LIKE '/api/kluis%'").pluck().get(), 0);
  deleteUserData(lidId); for (const t of ["kluizen", "kluis_items", "kluis_delen"]) assert.equal(db.prepare(`SELECT COUNT(*) FROM ${t}`).pluck().get(), 0);
});
