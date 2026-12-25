/** Klaarzetten: wat er komt, wat er al staat blijft, en alleen voor de eigenaar. */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "sets-"));
Object.assign(process.env, { DATA_DIR: tmp, MAIL_DOMAINS: "zaak.test", MAIL_FROM: "rene@zaak.test", SESSION_SECRET: "geheim-voor-de-test" });
const { buildApp } = await import("../src/server.js");
const { setPassword, createToken } = await import("../src/auth.js");
const { db } = await import("../src/db.js");
const { SETS } = await import("../src/sets/index.js");
let app: Awaited<ReturnType<typeof buildApp>>, owner = "";
const call = (method: string, url: string, payload?: unknown, token = owner) => app.inject({ method: method as "GET", url, payload: payload as never, headers: { authorization: `Bearer ${token}` } });
const ok = (r: any, code = 200) => { assert.equal(r.statusCode, code, r.body); return r.json(); };
const alles = async (id: string) => ok(await call("GET", "/api/sets")).sets.find((s: any) => s.id === id).delen;
before(async () => { app = await buildApp(); setPassword("een-lang-wachtwoord"); owner = createToken(); });
after(async () => { await app.close(); db.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

test("elke set komt er helemaal en een tweede keer verandert niets", async () => {
  for (const s of SETS) {
    const delen = (await alles(s.id)).map((d: any) => d.id);
    assert.ok(ok(await call("POST", `/api/sets/${s.id}`, { delen })).gemaakt > 0, s.id);
    assert.ok((await alles(s.id)).every((d: any) => d.dingen.every((x: any) => x.er)), s.id);
    assert.equal(ok(await call("POST", `/api/sets/${s.id}`, { delen })).gemaakt, 0, s.id);
  }
  // De andere schermen kennen ze gewoon.
  assert.ok(ok(await call("GET", "/api/ruimtes")).ruimtes.some((r: any) => r.naam === "Vergaderruimte" && r.plekken === 8));
  const lijst = ok(await call("GET", "/api/taken/lijsten")).find((l: any) => l.naam === "Elke maand"), t = ok(await call("GET", `/api/taken?lijst=${lijst.id}`)).items;
  assert.equal(t.length, 3); assert.equal(ok(await call("POST", `/api/taken/${t[0].id}/klaar`, { klaar: true })).herhaal, "maand");
  const p = ok(await call("GET", "/api/boeken")).paginas; assert.deepEqual(p.map((x: any) => [x.titel, x.aan]), [["Afspraak in de salon", false], ["Kennismaken", false]], "van buiten kan er nog niemand bij");
  assert.ok(ok(await call("GET", "/api/calendars")).some((c: any) => c.name === "Rooster"));
});

test("alleen wat je kiest, wat er al staat blijft, en alleen voor de eigenaar", async () => {
  db.exec("DELETE FROM ruimtes; DELETE FROM files;"); ok(await call("POST", "/api/bestanden/map", { naam: "Kantoor", map: null }));
  const map = db.prepare("SELECT id FROM files").pluck().get();
  assert.equal(ok(await call("POST", "/api/sets/kantoor", { delen: ["mappen"] })).gemaakt, 4); assert.equal(db.prepare("SELECT COUNT(*) FROM files WHERE parent_id = ?").pluck().get(map), 4);
  assert.equal(db.prepare("SELECT COUNT(*) FROM ruimtes").pluck().get(), 0);
  ok(await call("POST", "/api/sets/kantoor", { delen: [] }), 400); ok(await call("POST", "/api/sets/kasteel", { delen: ["mappen"] }), 404);
  ok(await call("POST", "/api/users", { name: "Sanne", localpart: "sanne", password: "sanne-password" })); const sanne = ok(await call("POST", "/api/login", { user: "sanne", password: "sanne-password" })).token;
  ok(await call("GET", "/api/sets", undefined, sanne), 403); ok(await call("POST", "/api/sets/kantoor", { delen: ["mappen"] }, sanne), 403);
});
