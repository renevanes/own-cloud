/** Sneltoetsen: welke letter waarheen gaat (in elke taal), en de keuze om de losse letters uit te zetten. */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "sneltoetsen-"));
Object.assign(process.env, { DATA_DIR: path.join(tmp, "data") });
const { buildApp } = await import("../src/server.js");
const { setPassword, createToken } = await import("../src/auth.js");
const { db } = await import("../src/db.js");
const { deleteUserData } = await import("../src/users.js");
let app: Awaited<ReturnType<typeof buildApp>>, rene = "";
const call = (method: string, url: string, payload?: unknown, token = rene) => app.inject({ method: method as "GET", url, payload: payload as never, headers: token ? { authorization: `Bearer ${token}` } : {} });

before(async () => { app = await buildApp(); setPassword("long-test-password"); rene = createToken(); });
after(async () => { await app.close(); db.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

test("na de g heeft elk scherm in elke taal een eigen letter, en dat scherm bestaat", () => {
  const bron = fs.readFileSync("web/features/sneltoetsen.js", "utf8"), blok = /const NAAR = \{([\s\S]*?)\n\};/.exec(bron)![1], html = fs.readFileSync("web/index.html", "utf8");
  const plekken = [...blok.matchAll(/(?:"([^"]+)"|(\w+)): "([^"]+)"/g)].map((m) => ({ id: m[1] ?? m[2], tekst: m[3] })); assert.ok(plekken.length > 12);
  const zelfde = JSON.parse(fs.readFileSync("taal/en/web/features/sneltoetsen.js.json", "utf8")) as Record<string, string>;
  for (const [taal, vertaal] of [["nl", (t: string) => t], ["en", (t: string) => zelfde[t]]] as [string, (t: string) => string | undefined][]) {
    const letters = plekken.map(({ tekst }) => { const t = vertaal(tekst); assert.match(t ?? "", /^[a-z] \S/, `${tekst} in ${taal}: eerst de letter, dan een spatie en de naam`); return t![0]; });
    assert.deepEqual(letters.filter((l, i) => letters.indexOf(l) !== i), [], `een letter staat er in ${taal} twee keer`);
  }
  for (const { id } of plekken) assert.ok(id.startsWith("deel/") || html.includes(`id="tab-${id}"`), `${id} is geen scherm`);
});

test("losse letters uitzetten geldt voor jou, en gaat weg met je account", async () => {
  const mij = async (token = rene) => (await call("GET", "/api/me", undefined, token)).json().user;
  assert.equal((await call("PUT", "/api/settings/sneltoetsen", { letters: "nee" })).statusCode, 200); assert.deepEqual((await mij()).sneltoetsen, { letters: "nee" });
  assert.equal((await call("PUT", "/api/settings/sneltoetsen", { letters: "soms" })).statusCode, 400); assert.equal((await call("PUT", "/api/settings/sneltoetsen", { letters: "nee" }, "")).statusCode, 401);
  await call("POST", "/api/users", { name: "Sanne", localpart: "sanne", password: "sanne-password", invite: false });
  const sanne = (await app.inject({ method: "POST", url: "/api/login", payload: { user: "sanne", password: "sanne-password" } })).json().token, { id, sneltoetsen } = await mij(sanne); assert.equal(sneltoetsen, undefined);
  await call("PUT", "/api/settings/sneltoetsen", { letters: "nee" }, sanne); await deleteUserData(id);
  assert.equal(db.prepare("SELECT count(*) n FROM settings WHERE key = ?").pluck().get(`sneltoetsen:${id}`), 0);
});
