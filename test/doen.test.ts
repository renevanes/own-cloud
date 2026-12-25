import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "eigen-doen-"));
process.env.DATA_DIR = path.join(tmp, "data");
process.env.MAIL_DOMAINS = "doen.test";
process.env.MAIL_FROM = "owner@doen.test";
const { buildApp } = await import("../src/server.js");
const { setPassword, createToken } = await import("../src/auth.js");
const { db, setSetting } = await import("../src/db.js");
let app: Awaited<ReturnType<typeof buildApp>>, owner: string, sanne: string;
const call = (method: string, url: string, payload?: unknown, token = owner) => app.inject({ method: method as any, url, payload: payload as any, headers: token ? { authorization: `Bearer ${token}` } : {} });
const gezond = (standen: Record<string, string>) => setSetting("health_last", JSON.stringify(standen));
const ids = async (token = owner) => (await call("GET", "/api/doen", undefined, token)).json().items.map((d: any) => d.id);

before(async () => {
  app = await buildApp(); setPassword("long-test-password"); owner = createToken();
  setSetting("soort_gebruik", "alleen"); // anders staat die keuze ook op de lijst
  await call("POST", "/api/users", { name: "Sanne", localpart: "sanne", password: "sanne-password", invite: false });
  sanne = (await app.inject({ method: "POST", url: "/api/login", payload: { user: "sanne", password: "sanne-password" } })).json().token;
});
after(async () => { await app.close(); db.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

test("wat moet er nog: cloud, beveiliging en overstappen in één lijst; het beheer alleen bij de eigenaar", async () => {
  assert.equal((await call("GET", "/api/doen", undefined, "")).statusCode, 401);
  gezond({ backup: "fail", disk: "warn", tls: "ok" });
  const van = await ids(); for (const id of ["cloud:fout", "cloud:letop", "veilig:tweestap", "over"]) assert.ok(van.includes(id), id);
  assert.ok(!van.includes("veilig:backup"), "een probleem met de cloud staat er maar één keer in");
  const haar = await ids(sanne); assert.ok(haar.includes("veilig:tweestap")); assert.ok(!haar.some((id: string) => id.startsWith("cloud:")));
});

test("iets van de lijst halen geldt voor jezelf, en wat opgelost was en terugkomt zie je weer", async () => {
  gezond({ backup: "fail", disk: "warn" });
  assert.equal((await call("PUT", "/api/doen/weg", { id: "cloud:fout" })).statusCode, 404, "een probleem kan er niet af");
  const na = (await call("PUT", "/api/doen/weg", { id: "cloud:letop" })).json(); assert.equal(na.eraf, 1); assert.ok(!(await ids()).includes("cloud:letop"));
  await call("PUT", "/api/doen/weg", { id: "veilig:tweestap" }); assert.ok((await ids(sanne)).includes("veilig:tweestap"));
  gezond({ backup: "ok", disk: "ok" }); await call("PUT", "/api/doen/weg", { id: "over" });
  gezond({ disk: "warn" }); assert.deepEqual((await ids()).filter((id: string) => !["veilig:apparaten", "cloud:gebruik"].includes(id)), ["cloud:letop"]);
  await call("PUT", "/api/doen/weg", {}); for (const id of ["veilig:tweestap", "over"]) assert.ok((await ids()).includes(id), id);
});

test("de webapp weet of er een abonnement is, en een gezinslid aan wie hij iets kan vragen", async () => {
  const mij = async (token: string) => (await call("GET", "/api/me", undefined, token)).json().user;
  assert.equal((await mij(owner)).klant, false); assert.equal((await mij(owner)).eigenaar, undefined);
  setSetting("dienst_report", JSON.stringify({ url: "https://dienst.test", orderId: "o1", token: "geheim" }));
  assert.equal((await mij(owner)).klant, true); const haar = await mij(sanne); assert.equal(haar.klant, false); assert.equal(haar.eigenaar.adres, "owner@doen.test");
  assert.ok(!JSON.stringify([await mij(owner), haar]).includes("geheim"));
});
