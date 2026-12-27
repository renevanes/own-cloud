/** Eén fout, één trage ontvanger of één herstart mag de rest niet raken; en wat je zelf kiest aan bewaartijden en grenzen telt. */
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { Transform } from "node:stream";
import type { AddressInfo } from "node:net";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "robuust-"));
process.env.DATA_DIR = tmp;
const { default: Fastify } = await import("fastify");
const { proxyTo } = await import("../src/cluster/proxy.js");
const { door } = await import("../src/stroom.js");
const { grens } = await import("../src/grens.js");
const { alleenVerbinding, installAfronden, nogBezig, rondAf } = await import("../src/afronden.js");
const { buildApp } = await import("../src/server.js");
const { db } = await import("../src/db.js");
const { cloudGeldt, geldt, zetBeleid } = await import("../src/beleid/index.js");
const { zwaarRonde } = await import("../src/druk.js");
const { magNu } = await import("../src/druktijd.js");
const { countMailOut } = await import("../src/mail/slot.js");
const { ruimOp } = await import("../src/meldingen/rondes.js");
const { setPassword, createToken } = await import("../src/auth.js");
const app = await buildApp(); await app.ready();
after(async () => { await app.close(); db.close(); fs.rmSync(tmp, { recursive: true, force: true }); });
const wacht = (ms: number) => new Promise((r) => setTimeout(r, ms));
const poort = (s: { address(): AddressInfo | string | null }) => (s.address() as AddressInfo).port;

test("doorsturen wacht op een trage ontvanger in plaats van alles in het geheugen te zetten", async () => {
  const MB = 1024 ** 2, totaal = 200 * MB; let gestuurd = 0;
  const leider = http.createServer((_q, r) => {
    r.writeHead(200, { "content-length": totaal });
    const stuk = Buffer.alloc(MB), ga = () => { while (gestuurd < totaal) { gestuurd += MB; if (!r.write(stuk)) return void r.once("drain", ga); } r.end(); };
    r.on("error", () => {}); ga();
  });
  await new Promise<void>((r) => leider.listen(0, "127.0.0.1", r));
  const volger = Fastify(); volger.get("/groot", async (q, a) => { await proxyTo(`http://127.0.0.1:${poort(leider)}`, undefined, q, a); });
  await volger.listen({ port: 0, host: "127.0.0.1" });
  const s = net.connect(poort(volger.server), "127.0.0.1"); s.on("error", () => {});
  s.write("GET /groot HTTP/1.1\r\nHost: x\r\n\r\n"); s.pause();
  await wacht(700); const toen = gestuurd;
  assert.ok(toen < totaal / 2, `er ging al ${toen / MB} MB door terwijl niemand las`);
  let binnen = 0; s.on("data", (b) => { binnen += b.length; }); s.resume();
  while (binnen < totaal) await wacht(20);
  // Hangt de ontvanger op, dan stopt ook de leider.
  gestuurd = 0; const t = net.connect(poort(volger.server), "127.0.0.1"); t.on("error", () => {});
  t.write("GET /groot HTTP/1.1\r\nHost: x\r\n\r\n"); await wacht(200); t.destroy(); await wacht(300); const na = gestuurd; await wacht(200); assert.equal(gestuurd, na); assert.ok(na < totaal);
  s.destroy(); await volger.close(); leider.closeAllConnections(); leider.close();
});

test("een bestand dat net weg is geeft een fout bij wie leest, niet bij de hele cloud", async () => {
  const doorgeef = () => new Transform({ transform(b, _e, cb) { cb(null, b); } });
  await assert.rejects(async () => { for await (const _ of door(fs.createReadStream(path.join(tmp, "bestaat-niet")), doorgeef())); }, { code: "ENOENT" });
  door(fs.createReadStream(path.join(tmp, "bestaat-niet")), doorgeef()); await wacht(50); // niemand leest: ook dan geen fout buiten deze test
  fs.writeFileSync(path.join(tmp, "groot"), Buffer.alloc(3e6)); const bron = fs.createReadStream(path.join(tmp, "groot")), uit = door(bron, doorgeef());
  uit.destroy(); await wacht(50); assert.ok(bron.destroyed, "het bestand gaat dicht als de lezer ophoudt");
});

test("een aanbieder die niets meer zegt houdt een taak niet vast", async () => {
  const stil = http.createServer(() => {}); await new Promise<void>((r) => stil.listen(0, "127.0.0.1", r));
  const begin = Date.now(); await assert.rejects(fetch(`http://127.0.0.1:${poort(stil)}/`, { signal: grens(200) }), { name: "TimeoutError" }); assert.ok(Date.now() - begin < 2000);
  stil.closeAllConnections(); stil.close();
});

test("wat bezig is telt mee tot het klaar is", async () => {
  const a = Fastify(); installAfronden(a); let los = () => {}; a.get("/", () => new Promise((r) => { los = () => r({ ok: true }); }));
  await a.listen({ port: 0, host: "127.0.0.1" }); const was = nogBezig(), vraag = fetch(`http://127.0.0.1:${poort(a.server)}/`); await wacht(100);
  assert.equal(nogBezig(), was + 1); los(); assert.equal((await vraag).status, 200); await wacht(30); assert.equal(nogBezig(), was);
  await assert.rejects(rondAf(Promise.reject(new Error("mis")))); assert.equal(nogBezig(), was); await a.close();
});

test("stoppen rondt af wat bezig is, en een vergeten fout stopt het programma niet", async () => {
  const script = path.join(tmp, "proef.mts"), src = path.resolve("src/afronden.ts");
  fs.writeFileSync(script, `import Fastify from ${JSON.stringify(path.resolve("node_modules/fastify/fastify.js"))};
import { installAfronden, stopNetjes, vangFouten } from ${JSON.stringify(src)};
vangFouten(); process.on("SIGTERM", () => void stopNetjes());
const a = Fastify(); installAfronden(a);
a.get("/traag", async () => { await new Promise((r) => setTimeout(r, 600)); return { klaar: true }; });
a.get("/mis", async () => { void Promise.reject(new Error("vergeten")); setTimeout(() => { throw Object.assign(new Error("weg"), { code: "ECONNRESET" }); }, 1); return { ok: true }; });
await a.listen({ port: 0, host: "127.0.0.1" }); console.log("poort " + a.server.address().port);`);
  const p = spawn(process.execPath, ["--import", "./scripts/ts.mjs", script], { stdio: ["ignore", "pipe", "pipe"] }); let uit = "";
  p.stdout.on("data", (b) => { uit += b; }); p.stderr.on("data", (b) => { uit += b; });
  const einde = new Promise<number | null>((r) => p.on("exit", r));
  while (!/poort \d+/.test(uit)) { assert.equal(p.exitCode, null, uit); await wacht(20); }
  const url = `http://127.0.0.1:${/poort (\d+)/.exec(uit)![1]}`;
  assert.equal((await fetch(`${url}/mis`)).status, 200); await wacht(100); assert.match(uit, /vergeten-fout: Error: vergeten/); assert.match(uit, /verbinding-weg/);
  const traag = fetch(`${url}/traag`); await wacht(150); p.kill("SIGTERM"); await wacht(100);
  await assert.rejects(fetch(`${url}/mis`), "nieuwe bezoekers komen er niet meer in");
  assert.deepEqual(await (await traag).json(), { klaar: true }); assert.equal(await einde, 0);
  assert.equal(alleenVerbinding(new TypeError("x")), false);
});

test("bewaartijden: zelf kiezen, en nooit korter dan eerst", async () => {
  setPassword("long-test-password"); const token = createToken(), dag = 864e5, nu = Date.now();
  const call = (method: "GET" | "PUT", url: string, payload?: object) => app.inject({ method, url, payload, headers: { authorization: `Bearer ${token}` } });
  const zet = db.prepare("INSERT INTO meldingen (user_id, soort, titel, lijst, telefoon, computer, sleutel, gemaakt) VALUES (1,'cloud.samenvatting','x',1,0,0,?,?)"), over = () => db.prepare("SELECT sleutel FROM meldingen ORDER BY sleutel").pluck().all();
  zet.run("a", nu - 40 * dag); zet.run("b", nu - 100 * dag); zet.run("c", nu);
  assert.equal((await call("PUT", "/api/beleid/mij", { id: "meldingen-bewaren", waarde: 60 })).statusCode, 200);
  ruimOp(nu); assert.deepEqual(over(), ["a", "c"]);
  assert.equal((await call("PUT", "/api/beleid/mij", { id: "meldingen-bewaren", waarde: null })).statusCode, 200);
  ruimOp(nu); assert.deepEqual(over(), ["c"]);
  assert.equal((await call("PUT", "/api/beleid/mij", { id: "oude-versies", waarde: 7 })).statusCode, 400, "korter dan de standaard kan niet");
  // Wat voor de hele cloud geldt, staat niet bij iemand zelf en kan niet per groep.
  assert.equal((await call("PUT", "/api/beleid/mij", { id: "mail-per-uur", waarde: 10 })).statusCode, 400);
  assert.ok(!(await call("GET", "/api/beleid/mij")).json().instellingen.some((i: { alleenCloud: boolean }) => i.alleenCloud));
  assert.equal((await call("PUT", "/api/beleid", { id: "mail-per-uur", stand: "voor", waarde: 500 })).statusCode, 400, "hoger dan de vaste grens kan niet");
  assert.equal((await call("PUT", "/api/beleid", { id: "mail-per-uur", stand: "verplicht", waarde: 10 })).statusCode, 200);
  countMailOut(1, 10, nu); assert.throws(() => countMailOut(1, 1, nu), /maximale aantal/); assert.equal((await call("GET", "/api/settings")).json().mailOut?.perHour ?? 10, 10);
  zetBeleid("dienst", { "mail-per-uur": { stand: "verplicht", waarde: 25 } }); assert.equal(cloudGeldt("mail-per-uur"), 25); zetBeleid("dienst", { "mail-per-uur": null });
  assert.equal(geldt("link-duur", 1).waarde, 7);
});

test("zwaar werk alleen 's nachts: wat niet kan wachten gaat door", async () => {
  const middag = Date.UTC(2026, 5, 1, 12), nacht = Date.UTC(2026, 5, 1, 1);
  assert.equal(magNu("gezichten", middag), true);
  zetBeleid("cloud", { "zwaar-werk": { stand: "verplicht", waarde: "nacht" } });
  assert.equal(magNu("gezichten", middag), false); assert.equal(magNu("gezichten", nacht), true); assert.equal(magNu("mailkopie", middag), true);
  const echt = Date.now; Date.now = () => middag; let liep = 0;
  try { await zwaarRonde("gezichten", async () => { liep++; }); assert.equal(liep, 0); } finally { Date.now = echt; }
  zetBeleid("cloud", { "zwaar-werk": null }); await zwaarRonde("gezichten", async () => { liep++; }); assert.equal(liep, 1);
});
