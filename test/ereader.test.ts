import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "eigen-ereader-"));
process.env.DATA_DIR = path.join(tmp, "data"); process.env.MAIL_DOMAINS = "boek.test"; process.env.MAIL_FROM = "owner@boek.test";
const { buildApp } = await import("../src/server.js");
const { setPassword, createToken } = await import("../src/auth.js");
const { db } = await import("../src/db.js");
const { getUser } = await import("../src/users.js");
let app: Awaited<ReturnType<typeof buildApp>>, token: string, ander: string;
const call = (method: string, url: string, payload?: unknown, t = token, headers = {}) => app.inject({ method: method as any, url, payload: payload as any, headers: { authorization: `Bearer ${t}`, ...headers } });
const ok = (r: any, code = 200) => { assert.equal(r.statusCode, code, r.body); return r.json(); };
const upload = async (naam: string, inhoud: string, t = token) => { const g = "grens"; return ok(await call("POST", "/api/bestanden/upload", `--${g}\r\nContent-Disposition: form-data; name="bestand"; filename="${naam}"\r\nContent-Type: application/epub+zip\r\n\r\n${inhoud}\r\n--${g}--\r\n`, t, { "content-type": `multipart/form-data; boundary=${g}` }))[0].id as number; };

before(async () => {
  app = await buildApp(); setPassword("long-test-password"); token = createToken();
  ander = createToken(getUser(ok(await call("POST", "/api/users", { name: "Sanne", localpart: "sanne", password: "sanne-password", invite: false })).user.id)!);
});
after(async () => { await app.close(); db.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

test("je boeken komen uit Bestanden, en je plek hoort bij het boek en niet bij de naam", async () => {
  ok(await call("GET", "/api/ereader"), 404); ok(await call("PUT", "/api/gebruik", { onderdelen: { ereader: true } }));
  const id = await upload("Een_mooi_boek.epub", "inhoud een"), tekst = await upload("brief.txt", "geen boek"); await upload("Van Sanne.epub", "inhoud twee", ander);
  let l = ok(await call("GET", "/api/ereader")).boeken; assert.deepEqual(l.map((b: any) => [b.id, b.titel, b.bekend, b.kaft]), [[id, "Een mooi boek", false, ""]]);
  const kaft = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(50)]).toString("base64");
  ok(await call("PUT", `/api/ereader/${id}`, { titel: "Een mooi boek", maker: "Iemand", kaft: Buffer.from("<svg onload=x>").toString("base64") }), 400);
  const b = ok(await call("PUT", `/api/ereader/${id}`, { titel: "Het Boek", maker: "Iemand", kaft })); const plaatje = await call("GET", b.kaft); assert.deepEqual([plaatje.statusCode, plaatje.headers["content-type"]], [200, "image/jpeg"]);
  const nu = Date.now(); ok(await call("PUT", `/api/ereader/${id}/plek`, { hoofdstuk: 3, teken: 1200, deel: 0.4, op: nu }));
  assert.equal(ok(await call("PUT", `/api/ereader/${id}/plek`, { hoofdstuk: 1, teken: 5, deel: 0.1, op: nu - 1000 })).hoofdstuk, 3, "een oudere plek van een ander toestel zet je niet terug");
  ok(await call("PATCH", `/api/bestanden/${id}`, { naam: "Anders.epub" })); l = ok(await call("GET", "/api/ereader")).boeken; assert.deepEqual([l[0].titel, l[0].deel, l[0].teken], ["Het Boek", 0.4, 1200]);
  ok(await call("GET", `/api/ereader/${tekst}`), 404);
  // Weggooien en terugzetten: je plek is er nog.
  ok(await call("DELETE", `/api/bestanden/${id}`)); assert.equal(ok(await call("GET", "/api/ereader")).boeken.length, 0); ok(await call("POST", `/api/bestanden/${id}/terugzetten`)); assert.equal(ok(await call("GET", `/api/ereader/${id}`)).hoofdstuk, 3);
});

test("bladwijzers en markeringen, en van een ander blijf je af", async () => {
  const { id } = ok(await call("GET", "/api/ereader")).boeken[0];
  ok(await call("POST", `/api/ereader/${id}/merken`, { hoofdstuk: 2, van: 9, tot: 3 }), 400); ok(await call("POST", `/api/ereader/${id}/merken`, { hoofdstuk: 2, van: 10, tot: 20, tekst: "mooie zin", notitie: "onthouden" }));
  const { merken } = ok(await call("POST", `/api/ereader/${id}/merken`, { hoofdstuk: 0, van: 5, tot: 5 })); assert.deepEqual(merken.map((m: any) => [m.hoofdstuk, m.tekst]), [[0, ""], [2, "mooie zin"]]);
  const m = merken[1].id; assert.equal(ok(await call("PATCH", `/api/ereader/merken/${m}`, { notitie: "anders" })).merken[1].notitie, "anders");
  for (const [methode, url, x] of [["GET", `/api/ereader/${id}`], ["GET", `/api/ereader/${id}/kaft`], ["PUT", `/api/ereader/${id}/plek`, { hoofdstuk: 0, teken: 0, deel: 0 }], ["PATCH", `/api/ereader/merken/${m}`, { notitie: "" }], ["DELETE", `/api/ereader/merken/${m}`]] as const) ok(await call(methode, url, x, ander), 404);
  assert.equal(ok(await call("DELETE", `/api/ereader/merken/${m}`)).merken.length, 1); assert.deepEqual(ok(await call("GET", "/api/ereader", undefined, ander)).boeken.map((b: any) => b.titel), ["Van Sanne"]);
});
