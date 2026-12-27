import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
// Taken per lijst bij elkaar en los wat geen datum heeft, notities op volgorde en met hun lijstje, en de keuzes die je daarvoor maakt.
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "taken-weergave-"));
process.env.DATA_DIR = path.join(tmp, "data");
const { buildApp } = await import("../src/server.js");
const { setPassword, createToken } = await import("../src/auth.js");
const { db } = await import("../src/db.js");
let app: Awaited<ReturnType<typeof buildApp>>, ik: string;
const call = (method: string, url: string, payload?: unknown) => app.inject({ method: method as any, url, payload: payload as any, headers: { authorization: `Bearer ${ik}` } });
const ok = (r: any) => { assert.equal(r.statusCode, 200, r.body); return r.json(); };
const titels = async (vraag: string) => ok(await call("GET", `/api/taken?${vraag}`)).items.map((t: any) => t.titel);
before(async () => { app = await buildApp(); setPassword("long-test-password"); ik = createToken(); });
after(async () => { await app.close(); db.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

test("per lijst: Mijn taken voorop, dan op naam van de lijst, en in de lijst op datum", async () => {
  const lijst = async (naam: string) => ok(await call("POST", "/api/taken/lijsten", { naam })).id, werk = await lijst("werk"), huis = await lijst("Huis");
  for (const [titel, l, datum] of [["w2", werk, null], ["w1", werk, "2030-01-02"], ["h1", huis, "2030-05-01"], ["m2", null, null], ["m1", null, "2030-03-01"]] as const) ok(await call("POST", "/api/taken", { titel, lijst: l, datum }));
  assert.deepEqual(await titels("sorteer=lijst"), ["m1", "m2", "h1", "w1", "w2"]); assert.deepEqual(await titels("sorteer=lijst&aantal=2&vanaf=2"), ["h1", "w1"]);
  assert.deepEqual(await titels(""), ["w1", "m1", "h1", "w2", "m2"]); assert.deepEqual(await titels("sorteer=datum"), ["w1", "m1", "h1", "w2", "m2"]);
  assert.deepEqual(await titels("zonder=1"), ["w2", "m2"]); assert.deepEqual(await titels(`zonder=1&lijst=${werk}`), ["w2"]);
  assert.equal((await call("GET", "/api/taken?sorteer=iets")).statusCode, 400);
});
test("notities: op titel of op wanneer je ze maakte, met wat er op een kaartje past", async () => {
  const maak = async (titel: string, tekst = "") => ok(await call("POST", "/api/notities", { titel, tekst })).id, lees = async (vraag = "") => ok(await call("GET", `/api/notities?${vraag}`)).items, namen = async (vraag = "") => (await lees(vraag)).map((n: any) => n.titel);
  const lijst = await maak("boodschappen", "Zaterdag:\n☑ Melk\n☐ Brood\n☐ Kaas"), auto = await maak("Auto", "x".repeat(5000)); await maak("", "Zonder titel"); const c = await maak("cadeaus"), later = Date.now();
  db.prepare("UPDATE user_notes SET created = ? + id, updated = ? - id WHERE 1").run(later, later); ok(await call("PATCH", `/api/notities/${c}`, { vast: true }));
  assert.deepEqual(await namen(), ["cadeaus", "boodschappen", "Auto", ""]); assert.deepEqual(await namen("sorteer=gemaakt"), ["cadeaus", "", "Auto", "boodschappen"]); assert.deepEqual(await namen("sorteer=titel"), ["cadeaus", "Auto", "boodschappen", ""]);
  const alle = await lees(), van = (id: number) => alle.find((n: any) => n.id === id);
  assert.equal(van(lijst).kaart, "Zaterdag:\n☑ Melk\n☐ Brood\n☐ Kaas"); assert.deepEqual(van(lijst).lijstje, { klaar: 1, totaal: 3 }); assert.equal(van(auto).kaart.length, 400); assert.equal(van(auto).lijstje, undefined); assert.equal(van(auto).gemaakt, later + auto);
  assert.equal((await call("GET", "/api/notities?sorteer=iets")).statusCode, 400);
});
test("de keuzes van Hoe Notities werkt", async () => {
  assert.deepEqual(ok(await call("PUT", "/api/settings/notitiegedrag", { sorteer: "titel" })).notitiegedrag, { weergave: "laatst", sorteer: "titel", begin: "ja" }); assert.equal((await call("PUT", "/api/settings/notitiegedrag", { weergave: "week" })).statusCode, 400);
});
test("de keuzes van Hoe Taken werkt", async () => {
  assert.deepEqual(ok(await call("PUT", "/api/settings/takengedrag", { regels: "compact" })).takengedrag, { weergave: "laatst", begin: "alles", regels: "compact", notitie: "nee" });
  assert.deepEqual(ok(await call("GET", "/api/me")).user.takengedrag, { regels: "compact" }); assert.equal((await call("PUT", "/api/settings/takengedrag", { begin: "morgen" })).statusCode, 400);
});
