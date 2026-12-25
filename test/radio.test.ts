import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import type { AddressInfo } from "node:net";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "eigen-radio-"));
process.env.DATA_DIR = path.join(tmp, "data"); process.env.MAIL_DOMAINS = "radio.test"; process.env.MAIL_FROM = "owner@radio.test";
const { buildApp } = await import("../src/server.js");
const { setPassword, createToken } = await import("../src/auth.js");
const { db } = await import("../src/db.js");
const { lokaalVoorTests } = await import("../src/veiligophalen.js");
const { netjes, servers, titelUit } = await import("../src/luisteren/radio.js");
let app: Awaited<ReturnType<typeof buildApp>>, token: string, site: http.Server, basis: string, gevraagd: string[] = [];
const call = (method: string, url: string, payload?: unknown) => app.inject({ method: method as any, url, payload: payload as any, headers: { authorization: `Bearer ${token}` } });
const ok = (r: any, code = 200) => { assert.equal(r.statusCode, code, r.body); return r.json(); };
const blok = (t: string) => { const b = Buffer.from(t), n = Math.ceil(b.length / 16); return Buffer.concat([Buffer.from([n]), b, Buffer.alloc(n * 16 - b.length)]); };

before(async () => {
  app = await buildApp(); setPassword("long-test-password"); token = createToken(); lokaalVoorTests(true);
  site = http.createServer((req, res) => {
    gevraagd.push(req.url!);
    if (req.url === "/icy") { assert.equal(req.headers["icy-metadata"], "1"); res.writeHead(200, { "content-type": "audio/mpeg", "icy-metaint": "1000" }); const t = setInterval(() => res.write(Buffer.concat([Buffer.alloc(1000, 1), blok("")])), 5); setTimeout(() => { clearInterval(t); res.write(Buffer.concat([Buffer.alloc(1000, 1), blok("StreamTitle='Doe Maar - Pa';StreamUrl='';")])); }, 8); res.on("close", () => clearInterval(t)); return; }
    if (req.url === "/zonder") return res.writeHead(200, { "content-type": "audio/mpeg" }).end("x");
    if (req.url!.startsWith("/stuk")) return res.writeHead(500).end();
    res.end(JSON.stringify([{ name: "Radio Een", url_resolved: "https://s.example/1", countrycode: "NL", tags: "news,talk,x,y" }]));
  });
  await new Promise<void>((r) => site.listen(0, "127.0.0.1", r)); basis = `http://127.0.0.1:${(site.address() as AddressInfo).port}`; servers.lijst = [`${basis}/stuk`, basis];
  ok(await call("PUT", "/api/uitbreidingen/radio", { aan: true }));
});
after(async () => { site.closeAllConnections(); site.close(); await app.close(); db.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

test("alleen zenders die een toestel kan spelen, elk één keer", () => {
  const z = (name: string, url: string, meer = {}) => ({ name, url_resolved: url, ...meer });
  assert.deepEqual(netjes([z("NPO Radio 1", "https://a.example/1"), z("NPO Radio 1 (HD)", "https://b.example/1"), z("Oud", "http://c.example/"), z("Lijst", "https://d.example/x.m3u8"), z("Hls", "https://e.example/", { hls: 1 }), z("", "https://f.example/"), z("NPO Radio 2", "https://g.example/", { favicon: "http://g.example/i.png", tags: "pop, ,rock" })]).map((x) => [x.naam, x.beeld, x.soort]), [["NPO Radio 1", "", ""], ["NPO Radio 2", "https://g.example/i.png", "pop, rock"]]);
});
test("de titel uit de stroom", () => {
  assert.equal(titelUit(Buffer.from("StreamTitle='Rob de Nijs - 't Is mooi';StreamUrl='x';\0\0")), "Rob de Nijs - 't Is mooi"); assert.equal(titelUit(Buffer.from("StreamTitle='Beyonc\xe9';", "latin1")), "Beyoncé"); assert.equal(titelUit(Buffer.from("StreamTitle=' - ';")), ""); assert.equal(titelUit(Buffer.from("zomaar")), "");
});
test("zoeken, favorieten, volgorde en wat er nu speelt", async () => {
  const [z] = ok(await call("GET", "/api/radio/zoeken?land=NL")).items; assert.deepEqual([z.naam, z.soort], ["Radio Een", "news, talk, x"]); assert.match(gevraagd.at(-1)!, /countrycode=NL/);
  const n = gevraagd.length; ok(await call("GET", "/api/radio/zoeken?land=NL")); assert.equal(gevraagd.length, n, "zelfde vraag: niet opnieuw ophalen"); ok(await call("GET", "/api/radio/zoeken?land=nl%26x"), 400);
  const a = ok(await call("POST", "/api/radio", { ...z, favoriet: true })), b = ok(await call("POST", "/api/radio", { naam: "Mijn stroom", url: `${basis}/icy`, favoriet: true })), c = ok(await call("POST", "/api/radio", { naam: "Even", url: `${basis}/zonder`, luister: true }));
  assert.equal(ok(await call("POST", "/api/radio", { naam: "Anders", url: z.url, luister: true })).id, a.id); let r = ok(await call("PUT", "/api/radio/volgorde", { ids: [b.id, a.id, c.id] }));
  assert.deepEqual([r.favorieten.map((x: any) => x.id), r.laatst.map((x: any) => x.id).sort()], [[b.id, a.id], [a.id, c.id].sort()]);
  assert.equal(ok(await call("GET", `/api/radio/${b.id}/nu`)).titel, "Doe Maar - Pa"); assert.equal(ok(await call("GET", `/api/radio/${c.id}/nu`)).titel, "");
  ok(await call("POST", "/api/radio", { naam: "Thuis", url: "https://192.168.1.1/" }), 400); ok(await call("POST", "/api/radio", { ...z, favoriet: false })); r = ok(await call("GET", "/api/radio")); assert.deepEqual([r.favorieten.length, r.laatst.length], [1, 2]);
});
test("de zender via je cloud: alleen geluid, en alleen je eigen zenders", async () => {
  const zet = async (pad: string) => ok(await call("POST", "/api/radio", { naam: pad, url: `${basis}${pad}`, luister: true })).id, r = await call("GET", `/api/radio/${await zet("/zonder")}/stroom`);
  assert.deepEqual([r.statusCode, r.headers["content-type"], r.headers["cache-control"], r.body], [200, "audio/mpeg", "no-store", "x"]);
  ok(await call("GET", `/api/radio/${await zet("/geen-geluid")}/stroom`), 502); ok(await call("GET", `/api/radio/${await zet("/stuk")}/stroom`), 502); ok(await call("GET", "/api/radio/99999/stroom"), 404);
});
