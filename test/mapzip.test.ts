/** Een hele map downloaden als zip: alles erin, niets van een ander, en via een link alleen wat gedeeld is. */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "mapzip-"));
Object.assign(process.env, { DATA_DIR: path.join(tmp, "data"), MAIL_DOMAINS: "huis.test", MAIL_FROM: "rene@huis.test", SESSION_SECRET: "geheim-voor-de-test" });
const { buildApp } = await import("../src/server.js");
const { setPassword, createToken } = await import("../src/auth.js");
const { db } = await import("../src/db.js");
const { setLinks } = await import("../src/bestanden/linksaan.js");

let app: Awaited<ReturnType<typeof buildApp>>, adres = "", owner = "", sanne = "", map = 0, diep = 0;
const call = (method: string, url: string, payload?: unknown, token = owner, headers = {}) => app.inject({ method: method as "GET", url, payload: payload as never, headers: { authorization: `Bearer ${token}`, ...headers } });
const ok = (r: any, code = 200) => { assert.equal(r.statusCode, code, r.body); return r.json(); };
const nieuw = async (naam: string, in_?: number) => ok(await call("POST", "/api/bestanden/map", { naam, ...(in_ ? { map: in_ } : {}) })).id as number;
const zet = async (naam: string, inhoud: string, in_: number) => { const b = "grens123"; return ok(await call("POST", `/api/bestanden/upload?map=${in_}`, `--${b}\r\nContent-Disposition: form-data; name="file"; filename="${naam}"\r\n\r\n${inhoud}\r\n--${b}--\r\n`, owner, { "content-type": `multipart/form-data; boundary=${b}` }))[0].id as number; };
/** Over een echte verbinding, want de zip wordt gemaakt terwijl hij verstuurd wordt. Geeft per pad de inhoud. */
async function pak(url: string, token?: string) {
  const r = await fetch(adres + url, { headers: token ? { authorization: `Bearer ${token}` } : {} }); if (r.status !== 200) return { status: r.status, uit: {} as Record<string, string>, naam: "" };
  const file = path.join(tmp, "x.zip"); fs.writeFileSync(file, Buffer.from(await r.arrayBuffer()));
  const uit = JSON.parse(execFileSync("python3", ["-I", "-c", "import sys,json,zipfile;z=zipfile.ZipFile(sys.argv[1]);assert z.testzip() is None;print(json.dumps({n:z.read(n).decode() for n in z.namelist()}))", file], { encoding: "utf8" })) as Record<string, string>;
  return { status: 200, uit, naam: decodeURIComponent(r.headers.get("content-disposition") ?? "") };
}

before(async () => {
  app = await buildApp(); adres = await app.listen({ port: 0, host: "127.0.0.1" }); setPassword("een-lang-wachtwoord"); owner = createToken();
  ok(await call("POST", "/api/users", { name: "Sanne", localpart: "sanne", password: "sanne-wachtwoord-1", invite: false })); sanne = ok(await call("POST", "/api/login", { user: "sanne", password: "sanne-wachtwoord-1" })).token;
  map = await nieuw("Vakantie é"); diep = await nieuw("Dag 1", map); await nieuw("Leeg", map);
  await zet("route.txt", "zuid", map); await zet("één.txt", "strand", diep); const weg = await zet("weg.txt", "weg", map); ok(await call("DELETE", `/api/bestanden/${weg}`));
});
after(async () => { await app.close(); db.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

test("de hele map, met mappen erin en zonder wat in de prullenbak ligt", async () => {
  const r = await pak(`/api/bestanden/${map}/zip`, owner);
  assert.deepEqual(r.uit, { "Dag 1/": "", "Dag 1/één.txt": "strand", "Leeg/": "", "route.txt": "zuid" }); assert.match(r.naam, /Vakantie é\.zip$/);
  assert.equal((await pak(`/api/bestanden/${map}/zip`, sanne)).status, 404); assert.equal((await pak(`/api/bestanden/${map}/zip`)).status, 401);
  assert.equal((await pak(`/api/bestanden/${await nieuw("Niets")}/zip`, owner)).status, 404, "een lege map");
});

test("met een deellink: alleen wat gedeeld is, en pas na het wachtwoord", async () => {
  setLinks(true);
  const link = async (id: number, body = {}) => new URL(ok(await call("POST", `/api/bestanden/${id}/links`, body)).url).pathname;
  const open = await link(diep); assert.deepEqual((await pak(`${open}/zip`)).uit, { "één.txt": "strand" }); assert.match((await app.inject(open)).body, /Alles downloaden/);
  assert.equal((await pak(`${open}/${map}/zip`)).status, 404, "nooit de map erboven");
  assert.deepEqual((await pak(`${await link(map)}/${diep}/zip`)).uit, { "één.txt": "strand" });
  const slot = await app.inject(`${await link(map, { wachtwoord: "geheim123" })}/zip`); assert.equal(slot.statusCode, 303);
});

test("ontbreekt er een bestand, dan mislukt de download zichtbaar", async () => {
  const m = await nieuw("Stuk"), id = await zet("a.txt", "inhoud die straks weg is", m); fs.rmSync(path.join(process.env.DATA_DIR!, db.prepare("SELECT path FROM files WHERE id=?").pluck().get(id) as string));
  await assert.rejects(pak(`/api/bestanden/${m}/zip`, owner));
  assert.equal((await pak(`/api/bestanden/${map}/zip`, owner)).status, 200, "daarna werkt het gewoon weer");
});
