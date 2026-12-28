/** Uitbreidingen: aanbieder, eigenaar en ieder voor zich kiezen wat er aan staat (src/gebruik). */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "eigen-uitbreidingen-"));
process.env.DATA_DIR = path.join(tmp, "data"); process.env.MAIL_DOMAINS = "uit.test"; process.env.MAIL_FROM = "owner@uit.test";
const { buildApp } = await import("../src/server.js");
const { setPassword, createToken } = await import("../src/auth.js");
const { db, setSetting } = await import("../src/db.js");
const { registreerOnderdeel, requireOnderdeel, onderdeelAan } = await import("../src/gebruik/index.js");
const { zetBeleid } = await import("../src/beleid/index.js");
const { webSchil } = await import("../src/webschil.js");
let app: Awaited<ReturnType<typeof buildApp>>, owner: string, sanne: string, sanneId: number;
const call = (method: string, url: string, payload?: unknown, token = owner) => app.inject({ method: method as any, url, payload: payload as any, headers: { authorization: `Bearer ${token}` } });
const ok = (r: any, code = 200) => { assert.equal(r.statusCode, code, r.body); return r.json(); };
const zet = async (id: string, body: unknown, token = owner, code = 200) => ok(await call("PUT", `/api/uitbreidingen/${id}`, body, token), code);
/** Alleen de onderdelen van deze proef: [id, aan, anderen]. */
const lijst = async (token = owner) => ok(await call("GET", "/api/uitbreidingen", undefined, token)).pakketten.flatMap((p: any) => p.delen).filter((o: any) => o.id.startsWith("test-")).map((o: any) => [o.id, o.aan, o.anderen]);

registreerOnderdeel({ id: "test-gewoon", naam: "Gewoon", uitleg: "", voor: [], pakket: "documenten", icoon: "bestand", scherm: true });
registreerOnderdeel({ id: "test-proef", naam: "Proef", uitleg: "", voor: [], pakket: "luisteren", label: "proef" });
registreerOnderdeel({ id: "test-prive", naam: "Privé", uitleg: "", voor: [], pakket: "persoonlijk", label: "prive" });

before(async () => {
  app = await buildApp(); setPassword("long-test-password"); owner = createToken();
});
after(async () => { await app.close(); db.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

test("alles begint uit; de eigenaar zet het voor zichzelf aan", async () => {
  assert.deepEqual(await lijst(), [["test-gewoon", false, false], ["test-proef", false, false], ["test-prive", false, false]]);
  const r = await zet("test-gewoon", { aan: true });
  assert.ok(r.onderdelen.includes("test-gewoon")); assert.deepEqual(r.uitbreidingen.find((u: any) => u.id === "test-gewoon"), { id: "test-gewoon", naam: "Gewoon", icoon: "bestand" });
  const me = ok(await call("GET", "/api/me")).user; assert.ok(me.uitbreidbaar && me.onderdelen.includes("test-gewoon"));
  assert.ok(!ok(await call("GET", "/api/gebruik")).delen.some((o: any) => o.id.startsWith("test-")), "een uitbreiding staat niet ook bij Soort gebruik");
});

test("een ander ziet alleen wat de eigenaar aanbiedt, en kiest zelf", async () => {
  sanneId = ok(await call("POST", "/api/users", { name: "Sanne", localpart: "sanne", password: "sanne-password" })).user.id;
  sanne = ok(await call("POST", "/api/login", { user: "sanne", password: "sanne-password" })).token ?? createToken(sanneId);
  await zet("test-prive", { aan: true });
  assert.deepEqual(await lijst(sanne), [["test-gewoon", true, undefined]], "privé is alleen voor de eigenaar");
  await zet("test-gewoon", { aan: false }, sanne);
  assert.deepEqual([onderdeelAan("test-gewoon"), onderdeelAan("test-gewoon", 1), onderdeelAan("test-gewoon", sanneId)], [true, true, false]);
  await zet("test-gewoon", { anderen: false }, sanne, 403); await zet("test-prive", { aan: true }, sanne, 404); ok(await call("PUT", "/api/uitbreidingen", { proef: true }, sanne), 403);
  await zet("test-gewoon", { aan: true }, sanne);
});

test("voor jou uit is niet voor een ander uit, en andersom", async () => {
  await zet("test-gewoon", { aan: false });
  assert.deepEqual([onderdeelAan("test-gewoon", 1), onderdeelAan("test-gewoon", sanneId)], [false, true]);
  await zet("test-gewoon", { anderen: false }); assert.equal(onderdeelAan("test-gewoon"), false);
  await zet("test-gewoon", { anderen: true }); assert.deepEqual([onderdeelAan("test-gewoon", 1), onderdeelAan("test-gewoon", sanneId)], [false, true]);
  await zet("test-gewoon", { aan: true, anderen: false }); assert.deepEqual([onderdeelAan("test-gewoon", 1), onderdeelAan("test-gewoon", sanneId)], [true, false]);
  await zet("test-prive", { anderen: true }); assert.equal(onderdeelAan("test-prive", sanneId), true);
  await zet("test-gewoon", { anderen: true });
});

test("routes kijken naar de persoon, en wat vastgezet is kun je niet wijzigen", async () => {
  const poort = async (id: string, user: number) => { let code = 200; await requireOnderdeel(id)({ userId: user, user: user } as any, { code: (c: number) => { code = c; return { send: () => {} }; } } as any); return code; };
  await zet("test-gewoon", { aan: false }, sanne);
  assert.deepEqual([await poort("test-gewoon", 1), await poort("test-gewoon", sanneId)], [200, 404]);
  zetBeleid("cloud", { "deel-test-gewoon": { stand: "verplicht", waarde: true } });
  assert.equal(onderdeelAan("test-gewoon", sanneId), true); await zet("test-gewoon", { aan: false }, sanne, 403);
  zetBeleid("cloud", { "deel-test-gewoon": null });
});

test("bij een klant van een aanbieder is er geen privé, en proef pas na een eigen keuze", async () => {
  ok(await call("PUT", "/api/uitbreidingen/test-proef", { aan: true }));
  setSetting("dienst_report", '{"status":"actief"}');
  assert.deepEqual((await lijst()).map((x: any) => x[0]), ["test-gewoon"]); assert.equal(onderdeelAan("test-prive", 1), false); assert.equal(onderdeelAan("test-proef", 1), false);
  ok(await call("PUT", "/api/uitbreidingen", { proef: true })); assert.deepEqual((await lijst()).map((x: any) => x[0]), ["test-gewoon", "test-proef"]); assert.equal(onderdeelAan("test-proef", 1), true);
  setSetting("onderdelen_dienst", '{"test-gewoon":false}'); assert.deepEqual((await lijst()).map((x: any) => x[0]), ["test-proef"]);
  setSetting("onderdelen_dienst", ""); setSetting("dienst_report", "");
});

test("de bestanden van een uitbreiding staan apart en niet in wat iedereen laadt", async () => {
  const root = path.join(tmp, "web"); fs.cpSync("web", root, { recursive: true });
  const eerst = (await webSchil(root)).schil; fs.mkdirSync(path.join(root, "uitbreidingen/iets"), { recursive: true });
  fs.writeFileSync(path.join(root, "uitbreidingen/iets.js"), "export const onderdeel = {};\n"); fs.writeFileSync(path.join(root, "uitbreidingen/iets/deel.js"), "");
  const { schil } = await webSchil(root);
  assert.deepEqual(schil.uitbreidingen.iets, ["/uitbreidingen/iets.js", "/uitbreidingen/iets/deel.js"]); assert.ok(!schil.bestanden.some((f) => f.startsWith("/uitbreidingen/"))); assert.notEqual(schil.naam, eerst.naam);
});
