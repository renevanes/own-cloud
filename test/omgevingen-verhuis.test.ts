/** Alles in één keer naar een andere omgeving, en weer terug (src/omgevingen/verhuis.ts). */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "verhuis-"));
Object.assign(process.env, { DATA_DIR: tmp, MAIL_DOMAINS: "huis.test", MAIL_FROM: "rene@huis.test", SESSION_SECRET: "geheim-voor-de-test" });
const { buildApp } = await import("../src/server.js");
const { setPassword, createToken } = await import("../src/auth.js");
const { db } = await import("../src/db.js");
const { plekVan } = await import("../src/omgevingen/index.js");

let app: Awaited<ReturnType<typeof buildApp>>, token = "", prive = 0, werk = 0, derde = 0;
const doe = async (method: string, url: string, payload?: unknown, code = 200) => { const r = await app.inject({ method: method as "GET", url, payload: payload as never, headers: { authorization: `Bearer ${token}` } }); assert.equal(r.statusCode, code, r.body); return r.json(); };
const tel = (o: number): Promise<Record<string, number>> => doe("GET", `/api/omgevingen/${o}/telling`), som = async (o: number) => Object.values(await tel(o)).reduce((a, b) => a + b, 0);
const foto = db.prepare("INSERT INTO photos (id, user_id, sha256, filename, mime, path, taken_at, size, added) VALUES (?,1,?,'a.jpg','image/jpeg','x',1,1,1)");
before(async () => { app = await buildApp(); setPassword("een-lang-wachtwoord"); token = createToken(); });
after(async () => { await app.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

test("alles gaat mee, ook veel foto's en de prullenbak; wat ergens anders hoorde blijft daar", async () => {
  await doe("POST", "/api/omgevingen/begin"); derde = (await doe("POST", "/api/omgevingen", { naam: "Club", soort: "samenwerking", kleur: "#2f6db3" })).id;
  const { lijst } = await doe("GET", "/api/omgevingen"); prive = lijst[0].id; werk = lijst.find((o: { naam: string }) => o.naam === "Werk").id;
  db.transaction(() => { for (let i = 1; i <= 2500; i++) foto.run(i, `h${i}`); })(); db.prepare("UPDATE photos SET deleted_at = 1 WHERE id = 2500").run();
  const map = (await doe("POST", "/api/bestanden/map", { naam: "Recepten" })).id, club = (await doe("POST", "/api/bestanden/map", { naam: "Club" })).id; await doe("POST", "/api/bestanden/map", { naam: "Erin", map }); await doe("POST", "/api/notities", { titel: "Idee" });
  await doe("PUT", `/api/omgevingen/${derde}/dingen`, { soort: "bestand", ids: [club] }); await doe("PUT", `/api/omgevingen/${derde}/dingen`, { soort: "foto", ids: [7] });
  const voor = await tel(prive); assert.deepEqual([voor.foto, voor.bestand, voor.notitie, voor.postvak, voor.agenda, voor.takenlijst, voor.adresboek], [2498, 1, 1, 1, 1, 1, 1]);
  await doe("POST", `/api/omgevingen/${prive}/verhuis`, { naar: prive }, 400); await doe("POST", "/api/omgevingen/999/verhuis", { naar: werk }, 404);
  const s = await doe("POST", `/api/omgevingen/${prive}/verhuis`, { naar: werk, later: true });
  assert.deepEqual(s.terug, { van: "Privé", naar: "Werk" }); assert.deepEqual(s.lijst.filter((o: { vast: boolean }) => o.vast).map((o: { id: number }) => o.id), [werk]);
  assert.equal(await som(prive), 0); assert.deepEqual(await tel(werk), voor); assert.equal(plekVan(1, "foto", 2500)!.id, werk); assert.equal(plekVan(1, "foto", 7)!.id, derde);
  assert.deepEqual((await doe("GET", `/api/bestanden?omgeving=${derde}`)).items.map((f: { naam: string }) => f.naam), ["Club"]);
  await doe("POST", "/api/notities", { titel: "Later" }); assert.equal((await tel(werk)).notitie, 2, "wat er later bij komt hoort er ook");
});

test("terugzetten: alles staat weer waar het stond, behalve wat je daarna zelf verplaatste", async () => {
  await doe("PUT", `/api/omgevingen/${derde}/dingen`, { soort: "foto", ids: [8] }); const s = await doe("POST", "/api/omgevingen/terug");
  assert.equal(s.terug, null); assert.equal(s.lijst[0].id, prive); assert.equal(s.lijst.filter((o: { vast: boolean }) => o.vast).length, 1);
  assert.equal((await tel(prive)).foto, 2497); assert.equal(plekVan(1, "foto", 8)!.id, derde); assert.equal((await tel(werk)).foto, 0); assert.equal(db.prepare("SELECT COUNT(*) FROM omgeving_plek WHERE soort LIKE 'terug:%'").pluck().get(), 0);
  await doe("POST", "/api/omgevingen/terug", undefined, 409);
});

test("zonder wat er later bij komt blijft de eerste omgeving de eerste", async () => {
  await doe("POST", `/api/omgevingen/${prive}/verhuis`, { naar: werk }); assert.equal((await doe("GET", "/api/omgevingen")).lijst[0].id, prive);
  await doe("POST", "/api/notities", { titel: "Nieuw" }); assert.equal((await tel(prive)).notitie, 1);
  await doe("DELETE", `/api/omgevingen/${werk}`, { naar: derde }); assert.equal((await doe("GET", "/api/omgevingen")).terug, null, "de omgeving is weg, dus terug kan niet meer");
});
