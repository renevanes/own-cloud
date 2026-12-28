/** Veel items tegelijk in de kluis (wachtwoorden binnenhalen), en de back-up van René Tools die al in je cloud staat. */
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "kluis-veel-"));
Object.assign(process.env, { DATA_DIR: tmp, MAIL_DOMAINS: "huis.test", MAIL_FROM: "sanne@huis.test", SESSION_SECRET: "geheim-voor-de-test" });
const { buildApp } = await import("../src/server.js");
const { setPassword, createToken } = await import("../src/auth.js");
const G: any = await import(new URL("../web/kluis/geheim.js", import.meta.url).href), { lees } = await import(new URL("../web/kluis/wachtwoord/binnen/lees.js", import.meta.url).href) as any;

let app: Awaited<ReturnType<typeof buildApp>>, ik = "", lid = "", open: any;
const call = (method: string, url: string, payload?: unknown, token = ik) => app.inject({ method: method as "GET", url, payload: payload as never, headers: { authorization: `Bearer ${token}`, ...(Buffer.isBuffer(payload) ? { "content-type": "application/octet-stream", "x-sha256": crypto.createHash("sha256").update(payload).digest("hex") } : {}) } });
const ok = (r: any, code = 200) => { assert.equal(r.statusCode, code, r.body); return r.json(); };
const item = async (inhoud: object, id = crypto.randomUUID() as string, versie = 1) => ({ id, kop: await open.kop(id, versie, inhoud), versie, delen: 0 });

before(async () => {
  app = await buildApp(); setPassword("een-lang-wachtwoord"); ik = createToken();
  ok(await call("POST", "/api/users", { name: "Lid", localpart: "lid", password: "lid-wachtwoord-1", invite: false })); lid = ok(await call("POST", "/api/login", { user: "lid", password: "lid-wachtwoord-1" })).token;
  const k = await G.maakKluis("paarse-olifant-fietst-42"); ok(await call("POST", "/api/kluis", k.verzoek)); open = await G.openKluis(k.verzoek.id, k.hoofd);
});
after(async () => { await app.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

test("veel logins in één keer; wat elders is gewijzigd komt terug als 409 en houdt de rest niet tegen", async () => {
  const l = await Promise.all(Array.from({ length: 150 }, (_, n) => item({ soort: "login", naam: `Site ${n}`, gewijzigd: 1 }))), r = ok(await call("PUT", "/api/kluis/items", { items: l })).items;
  assert.equal(r.length, 150); assert.ok(r.every((x: any) => x.klaar && !x.fout));
  const er = ok(await call("GET", "/api/kluis/items")).items; assert.equal(er.length, 150); const een = er.find((i: any) => i.id === l[7]!.id); assert.equal((await open.lees(een.id, een.versie, een.kop)).naam, "Site 7");
  // Nog eens hetzelfde sturen mag: valt de verbinding weg, dan weet de app niet of het gelukt is.
  assert.ok(ok(await call("PUT", "/api/kluis/items", { items: l.slice(0, 3) })).items.every((x: any) => !x.fout));
  const goed = await item({ soort: "login", naam: "Nieuw", gewijzigd: 2 }, l[0]!.id, 2), oud = await item({ soort: "login", naam: "Te laat", gewijzigd: 2 }, l[1]!.id, 5), twee = ok(await call("PUT", "/api/kluis/items", { items: [oud, goed] })).items;
  assert.deepEqual(twee.map((x: any) => x.fout ?? 0), [409, 0]); assert.equal(twee[1].versie, 2);
});
test("een ander kan er niet bij, en te veel tegelijk mag niet", async () => {
  const er = ok(await call("GET", "/api/kluis/items")).items, i = await item({ soort: "login", naam: "Van een ander", gewijzigd: 1 }, er[0].id, er[0].versie + 1);
  const k = await G.maakKluis("groene-giraf-zwemt-17"); ok(await call("POST", "/api/kluis", k.verzoek, lid)); assert.equal(ok(await call("PUT", "/api/kluis/items", { items: [i] }, lid)).items[0].fout, 409);
  ok(await call("POST", "/api/kluis/items/weg", { ids: [er[0].id] }, lid)); assert.equal(ok(await call("GET", "/api/kluis/items")).items.find((x: any) => x.id === er[0].id).weg, null);
  assert.equal((await call("PUT", "/api/kluis/items", { items: Array(201).fill(i) })).statusCode, 400); assert.equal((await call("PUT", "/api/kluis/items", { items: [] })).statusCode, 400);
});
test("veel tegelijk naar de prullenbak, en terug te halen", async () => {
  const er = ok(await call("GET", "/api/kluis/items")).items, ids = er.slice(0, 40).map((i: any) => i.id); ok(await call("POST", "/api/kluis/items/weg", { ids }));
  const na = ok(await call("GET", "/api/kluis/items")).items; assert.equal(na.filter((i: any) => i.weg).length, 40); ok(await call("POST", `/api/kluis/items/${ids[0]}/terugzetten`)); assert.equal(ok(await call("GET", "/api/kluis/items")).items.filter((i: any) => i.weg).length, 39);
});
test("de back-up van René Tools in je cloud: alleen complete, de nieuwste eerst, en alleen van jezelf", async () => {
  assert.deepEqual(ok(await call("GET", "/api/kluis/tools")), { backups: [] });
  const data = fs.readFileSync("test/helpers/wachtwoorden/tools.rtb"), zet = async (naam: string, gewijzigd: number, inhoud = data) => { const id = crypto.randomUUID(); ok(await call("PUT", `/api/appbackups/items/${id}`, { pad: `Telefoon/Versleuteld/${naam}`, grootte: inhoud.length, gewijzigd })); ok(await call("PUT", `/api/appbackups/items/${id}/delen/0`, inhoud)); return id; };
  await zet("backup-2026-12-01_0330.rtb", 1000); const id = await zet("backup-2026-12-20_0330.rtb", 3000); await zet("backup-2026-12-24_0330_deels.rtb", 4000); await zet("geheim.rtb", 5000); await zet("backup-2026-12-25_0330.rtb", 6000, Buffer.from("geen echte back-up"));
  const { backups } = ok(await call("GET", "/api/kluis/tools")); assert.deepEqual(backups.map((b: any) => b.naam), ["backup-2026-12-20_0330.rtb", "backup-2026-12-01_0330.rtb"]); assert.equal(backups[0].id, id);
  const deel = await call("GET", `/api/kluis/tools/${id}/0`), b = new Uint8Array(deel.rawPayload), r = await lees({ naam: "x", grootte: backups[0].grootte, stuk: async (van: number, tot: number) => b.slice(van, tot) }, { wachtwoord: "geheime zin met é" }); assert.equal(r.items.length, 2);
  assert.deepEqual(ok(await call("GET", "/api/kluis/tools", undefined, lid)), { backups: [] }); assert.equal((await call("GET", `/api/kluis/tools/${id}/0`, undefined, lid)).statusCode, 404); assert.equal((await call("GET", `/api/kluis/tools/${id}/1`)).statusCode, 404);
});
