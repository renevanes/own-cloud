/** Oude versies van bestanden: bewaren bij vervangen, terugzetten, rechten, en vanzelf opruimen. */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "eigen-versies-"));
process.env.DATA_DIR = path.join(tmp, "data");
process.env.MAIL_DOMAINS = "versies.test";
process.env.MAIL_FROM = "owner@versies.test";
const { buildApp } = await import("../src/server.js");
const { setPassword, createToken } = await import("../src/auth.js");
const { db, setSetting } = await import("../src/db.js");
const { runtime } = await import("../src/cluster/runtime.js");
const { MAX_VERSIES, purgeVersies } = await import("../src/bestanden/versies.js");
const { addFile } = await import("../src/bestanden/store.js");
const { deleteUserData, storageUsage } = await import("../src/users.js");
let app: Awaited<ReturnType<typeof buildApp>>, owner: string, lid: string, lidId: number, dav: Record<string, string>;
const call = (method: string, url: string, payload?: unknown, token = owner, headers: Record<string, string> = {}) => app.inject({ method: method as any, url, payload: payload as any, headers: { authorization: `Bearer ${token}`, ...headers } });
const ok = (r: any, code = 200) => { assert.equal(r.statusCode, code, r.body); return r.headers["content-type"]?.includes("json") ? r.json() : r.body; };
const stuur = (url: string, naam: string, inhoud: string, token = owner) => call("POST", url, `--g\r\nContent-Disposition: form-data; name="file"; filename="${naam}"\r\n\r\n${inhoud}\r\n--g--\r\n`, token, { "content-type": "multipart/form-data; boundary=g" });
const nieuw = async (naam: string, inhoud: string, map?: number) => ok(await stuur(`/api/bestanden/upload${map ? `?map=${map}` : ""}`, naam, inhoud))[0].id as number;
const lijst = async (id: number, token = owner) => ok(await call("GET", `/api/bestanden/${id}/versies`, undefined, token)).items as { id: number; grootte: number }[];
const lees = async (id: number, v?: number, token = owner) => ok(await call("GET", `/api/bestanden/${id}${v ? `/versies/${v}` : ""}/inhoud/x`, undefined, token));
const blob = (tekst: string) => { const h = crypto.createHash("sha256").update(tekst).digest("hex"); return path.join(process.env.DATA_DIR!, "files", h.slice(0, 2), h); };
const inhouden = async (id: number) => Promise.all((await lijst(id)).map((v) => lees(id, v.id)));

before(async () => {
  app = await buildApp(); setPassword("long-test-password"); owner = createToken();
  lidId = ok(await call("POST", "/api/users", { name: "Lid", localpart: "lid", password: "lid-wachtwoord-1", invite: false })).user.id;
  lid = ok(await call("POST", "/api/login", { user: "lid", password: "lid-wachtwoord-1" })).token;
  const c = ok(await call("POST", "/api/security/credentials", { label: "Laptop", scopes: ["bestanden"], password: "long-test-password" }));
  dav = { authorization: `Basic ${Buffer.from(`owner@versies.test:${c.password ?? c.secret}`).toString("base64")}` };
});
after(async () => { await app.close(); db.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

test("nieuwe inhoud: de vorige blijft bewaard, en terugzetten verliest niets", async () => {
  const id = await nieuw("plan.txt", "een");
  assert.deepEqual(await lijst(id), []);
  assert.equal(ok(await stuur(`/api/bestanden/${id}/versies`, "ander.txt", "twee")).naam, "plan.txt", "de naam blijft");
  assert.equal(await lees(id), "twee"); assert.deepEqual(await inhouden(id), ["een"]);
  assert.equal(ok(await stuur(`/api/bestanden/${id}/versies`, "x.txt", "twee")).dubbel, true); assert.equal((await lijst(id)).length, 1, "dezelfde inhoud is geen nieuwe versie");
  ok(await stuur(`/api/bestanden/${id}/versies`, "x.pdf", "drie"), 400);
  // Een oude versie is op dezelfde manier afgeschermd als een bestand.
  const [v] = await lijst(id), r = await call("GET", `/api/bestanden/${id}/versies/${v.id}/inhoud/x?download=1`);
  assert.match(String(r.headers["content-disposition"]), /plan\.txt/); assert.match(String(r.headers["content-security-policy"]), /sandbox/);
  ok(await call("POST", `/api/bestanden/${id}/versies/${v.id}/terugzetten`, {}));
  assert.equal(await lees(id), "een"); assert.deepEqual(await inhouden(id), ["twee"]);
  const ander = await nieuw("ander.txt", "los"); ok(await call("GET", `/api/bestanden/${ander}/versies/${(await lijst(id))[0].id}/inhoud/x`), 404);
  ok(await call("DELETE", `/api/bestanden/${id}/versies`)); assert.deepEqual(await lijst(id), []); assert.ok(!fs.existsSync(blob("twee"))); assert.equal(await lees(id), "een");
});

test("vanaf de computer: bewaren over een bestand heen geeft een oude versie, een leeg begin niet", async () => {
  const zet = async (naam: string, inhoud: string) => assert.ok([201, 204].includes((await app.inject({ method: "PUT", url: `/dav/files/${naam}`, payload: inhoud, headers: { ...dav, "content-type": "application/octet-stream" } })).statusCode));
  await zet("brief.txt", ""); await zet("brief.txt", "a"); await zet("brief.txt", "b");
  const id = db.prepare("SELECT id FROM files WHERE name='brief.txt'").pluck().get() as number;
  assert.deepEqual(await inhouden(id), ["a"]);
  // Sommige programma's schuiven een nieuw bestand over het oude.
  await zet("brief.tmp", "c"); assert.equal((await app.inject({ method: "MOVE" as any, url: "/dav/files/brief.tmp", headers: { ...dav, destination: "/dav/files/brief.txt" } })).statusCode, 204);
  assert.equal(await lees(id), "c"); assert.deepEqual(await inhouden(id), ["b", "a"]);
});

test("in een gedeelde map: wie mag wijzigen ziet en herstelt oude versies, wie kijkt niet", async () => {
  const map = ok(await call("POST", "/api/bestanden/map", { naam: "Samen" })).id, id = await nieuw("s.txt", "oud", map); ok(await stuur(`/api/bestanden/${id}/versies`, "s.txt", "nieuw"));
  ok(await call("GET", `/api/bestanden/${id}/versies`, undefined, lid), 404);
  const deel = async (role: string) => { const s = ok(await call("POST", "/api/sharing", { kind: "file", resourceId: map, member: "lid", role })).id; ok(await call("POST", `/api/sharing/${s}/respond`, { accept: true }, lid)); };
  await deel("read"); const [v] = await lijst(id);
  for (const [m, u] of [["GET", ""], ["GET", `/${v.id}/inhoud/x`], ["POST", `/${v.id}/terugzetten`], ["DELETE", ""]]) ok(await call(m, `/api/bestanden/${id}/versies${u}`, m === "POST" ? {} : undefined, lid), 403);
  ok(await stuur(`/api/bestanden/${id}/versies`, "s.txt", "stiekem", lid), 403);
  await deel("write"); assert.equal(await lees(id, v.id, lid), "oud");
  ok(await call("POST", `/api/bestanden/${id}/versies/${v.id}/terugzetten`, {}, lid)); assert.equal(await lees(id), "oud");
  ok(await call("DELETE", `/api/bestanden/${id}/versies`, undefined, lid), 403);
  assert.equal(db.prepare("SELECT COUNT(*) FROM file_versions WHERE user_id = ?").pluck().get(lidId), 0, "telt bij de eigenaar");
});

test("opruimen: na dertig dagen, boven het maximum, bij krapte, en met het bestand mee", async () => {
  const id = await nieuw("veel.txt", "v0"); for (let i = 1; i <= MAX_VERSIES + 2; i++) ok(await stuur(`/api/bestanden/${id}/versies`, "x.txt", `v${i}`));
  assert.equal((await lijst(id)).length, MAX_VERSIES); assert.ok(!fs.existsSync(blob("v0")) && !fs.existsSync(blob("v1")) && fs.existsSync(blob("v2")));
  purgeVersies(Date.now() + 29 * 864e5); assert.equal((await lijst(id)).length, MAX_VERSIES);
  purgeVersies(Date.now() + 31 * 864e5); assert.equal((await lijst(id)).length, 0); assert.ok(!fs.existsSync(blob("v2")));

  const a = await nieuw("groot.txt", "a".repeat(1000)); ok(await stuur(`/api/bestanden/${a}/versies`, "x.txt", "b".repeat(1000)));
  const telt = () => storageUsage().get(1)!.total; const met = telt();
  setSetting("storage_limit:1", String(met)); purgeVersies(); assert.equal((await lijst(a)).length, 0, "krap: oude versies maken plaats"); assert.ok(telt() <= met - 1000); setSetting("storage_limit:1", "0");

  ok(await stuur(`/api/bestanden/${a}/versies`, "x.txt", "laatste"));
  const o = ok(await call("GET", "/api/opslag")).opruimen.find((x: any) => x.id === "bestandsversies"); assert.deepEqual([o.bytes, o.aantal], [1000, 1]);
  ok(await call("POST", "/api/opslag/opruimen", { wat: "bestandsversies" })); assert.equal((await lijst(a)).length, 0); assert.equal(await lees(a), "laatste");

  ok(await stuur(`/api/bestanden/${a}/versies`, "x.txt", "weg ermee")); ok(await call("DELETE", `/api/bestanden/${a}`)); assert.ok(fs.existsSync(blob("laatste")));
  ok(await call("DELETE", `/api/bestanden/${a}`)); assert.ok(!fs.existsSync(blob("laatste"))); assert.equal(db.prepare("SELECT COUNT(*) FROM file_versions WHERE file_id = ?").pluck().get(a), 0);
});

test("een oudere server erbij: vervangen werkt zoals voorheen; en een vertrokken gebruiker laat niets achter", async () => {
  const id = await nieuw("oud.txt", "eerst"), mist = runtime.featureMissing; runtime.featureMissing = (n) => n === "versies-v1";
  try {
    ok(await stuur(`/api/bestanden/${id}/versies`, "x.txt", "nee"), 503);
    const f = path.join(tmp, "los"); fs.writeFileSync(f, "daarna"); addFile(f, { owner: 1, parent: null, name: "oud.txt", size: 6, sha256: path.basename(blob("daarna")) }, true);
  } finally { runtime.featureMissing = mist; }
  assert.equal(await lees(id), "daarna"); assert.deepEqual(await lijst(id), []); assert.ok(!fs.existsSync(blob("eerst")));
  const van = ok(await stuur("/api/bestanden/upload", "m.txt", "lid een", lid))[0].id; ok(await stuur(`/api/bestanden/${van}/versies`, "m.txt", "lid twee", lid));
  deleteUserData(lidId); assert.ok(!fs.existsSync(blob("lid een"))); assert.equal(db.prepare("SELECT COUNT(*) FROM file_versions WHERE user_id = ?").pluck().get(lidId), 0);
});
