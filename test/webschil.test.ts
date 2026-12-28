/** De lijsten die vanzelf ontstaan: onderdelen van de webapp, wat offline bewaard wordt, en losse migraties. */
import { test, after } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import vm from "node:vm";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "webschil-"));
process.env.DATA_DIR = path.join(tmp, "data");
const { webSchil } = await import("../src/webschil.js");
const { laadMigraties } = await import("../src/migrations.js");
const { buildApp } = await import("../src/server.js");
const { db } = await import("../src/db.js"), { createToken, setPassword } = await import("../src/auth.js");
const app = await buildApp(); setPassword("webschil-wachtwoord");
after(async () => { await app.close(); db.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

const haal = async (url: string, headers = {}) => { const r = await app.inject({ url, headers }); assert.equal(r.statusCode, 200, url); return r; };

test("alles wat de webapp inlaadt, wordt ook offline bewaard en bestaat echt", async () => {
  const { schil: { bestanden, uitbreidingen } } = await webSchil("web"), later = Object.values(uitbreidingen).flat();
  assert.ok(["/", "/app.js", "/style.css", "/shared/begin.js", "/shared/deelscherm.css"].every((f) => bestanden.includes(f)));
  for (const url of [...bestanden, ...later]) {
    const { body } = await haal(url); if (!url.endsWith(".js")) continue;
    for (const m of body.matchAll(/(?:from|import)\s*\(?\s*"([./][^"]+)"/g)) {
      const doel = new URL(m[1], `http://x${url}`).pathname;
      if (!doel.startsWith("/pdf/")) assert.ok(bestanden.includes(doel) || later.includes(doel), `${url} gebruikt ${doel}`);
    }
  }
  const html = (await haal("/")).body; for (const [, f] of html.matchAll(/(?:href|src)="([^"#:]+\.(?:js|css))"/g)) assert.ok(f === "/huisstijl.css" || bestanden.includes(new URL(f, "http://x/").pathname), f);
});

test("de app is één bestand: alle code en opmaak zit erin, en een uitbreiding krijgt dezelfde delen", async () => {
  const { schil: { bestanden, uitbreidingen } } = await webSchil("web"), code = (await haal("/app.js")).body, html = (await haal("/")).body, los = fs.readFileSync("web/index.html", "utf8");
  assert.ok(bestanden.length < 60, `${bestanden.length} bestanden om te openen`);
  assert.ok(!/(?:from|import)\s*\(?\s*"(?:\.|\/(?:shared|features|schermen)\/)/.test(code));
  for (const f of fs.readdirSync("web/features").filter((x) => /^export const onderdeel\b/m.test(fs.readFileSync(`web/features/${x}`, "utf8")))) assert.match(code, new RegExp(`\\b${f.slice(0, -3)}:\\(\\)=>`), f);
  // Opmaak: alles staat er nog in (wat twee keer genoemd is één keer), in dezelfde volgorde, met de huisstijl op zijn eigen plek.
  const links = (h: string) => [...h.matchAll(/<link rel="stylesheet" href="([^"]+)">/g)].map((m) => m[1]), voor = links(los), na = links(html);
  assert.deepEqual(na, ["/style.css", "/huisstijl.css", "/bundel/opmaak2.css"]);
  const tel = async (rij: string[]) => { let n = 0; for (const f of rij) n += (await haal(new URL(f, "http://x/").pathname)).body.replace(/\/\*[\s\S]*?\*\//g, "").split("{").length - 1; return n; }, midden = voor.indexOf("/huisstijl.css");
  assert.equal((await haal("/style.css")).body.split("{").length - 1, fs.readFileSync("web/style.css", "utf8").replace(/\/\*[\s\S]*?\*\//g, "").split("{").length - 1 + await tel(["/shared/tokens.css", ...new Set(voor.slice(1, midden))]));
  // Alles wat een uitbreiding uit de app gebruikt komt uit app.js, anders heeft hij een eigen tweede met een eigen stand.
  for (const f of Object.values(uitbreidingen).flat().filter((x) => x.endsWith(".js"))) assert.doesNotMatch((await haal(f)).body, /(?:from|import)\s*\(?\s*"\/(?:shared|features|schermen)\//, f);
  assert.match((await haal("/bundel/shared/iconen.js")).body, /^export \{ .*shared_iconen\$icoon as icoon.* \} from "\/app\.js";$/m);
});

test("van een plek in app.js terug naar het losse bestand en de regel", async () => {
  const headers = { cookie: `session=${createToken()}` }, code = (await haal("/app.js")).body.split("\n"), zin = "Dit album is er niet meer.", regel = code.findIndex((r) => r.includes(zin)), waar = `${regel + 1}:${code[regel].indexOf(zin) + 1}`;
  const app_ = /<meta name="app" content="(\w+)">/.exec((await haal("/")).body)![1], bron = fs.readFileSync("web/schermen/tabs.js", "utf8").split("\n").findIndex((r) => r.includes(zin)) + 1;
  assert.deepEqual((await haal(`/api/probleem/plek?app=${app_}&waar=${waar},99999:1`, headers)).json(), { plekken: [`/schermen/tabs.js:${bron}`, null] });
  for (const [url, code] of [[`/api/probleem/plek?app=anders&waar=${waar}`, 404], [`/api/probleem/plek?app=${app_}&waar=x`, 400]] as const) assert.equal((await app.inject({ url, headers })).statusCode, code);
  assert.equal((await app.inject({ url: `/api/probleem/plek?app=${app_}&waar=${waar}` })).statusCode, 401);
});

test("de app in een andere taal maken houdt de rest van de cloud niet op", async () => {
  await webSchil("web", "en"); // de eerste keer laadt de woordenlijst en warmt Node op
  let laatst = performance.now(), langst = 0; const begin = laatst, kijk = () => { const nu = performance.now(); langst = Math.max(langst, nu - laatst); laatst = nu; }, klok = setInterval(kijk, 2);
  await webSchil("web", "en"); kijk(); clearInterval(klok);
  // Eén bestand tegelijk; alles achter elkaar was twee derde van de tijd.
  assert.ok(langst < (laatst - begin) / 3, `${Math.round(langst)} van ${Math.round(laatst - begin)} ms stond alles stil`);
});

test("de server zet de lijst boven sw.js, en browsers vragen steeds of er een nieuwe is", async () => {
  const r = await app.inject({ url: "/sw.js" }), { schil } = await webSchil("web");
  assert.match(String(r.headers["content-type"]), /^text\/javascript/); assert.equal(r.headers["cache-control"], "public, max-age=0");
  assert.ok(r.body.startsWith(`self.EIGEN_SCHIL = ${JSON.stringify(schil)};\n`));
  assert.ok(r.body.includes(["sw", "sw-voorraad", "sw-wachtrij", "sw-zoeken"].map((f) => fs.readFileSync(`web/${f}.js`, "utf8")).join("\n"))); assert.ok(r.body.endsWith(fs.readFileSync("web/sw-slot.js", "utf8")));
  assert.doesNotThrow(() => new vm.Script(r.body)); assert.match(r.body, /^const \{ .*\bopenVak\b.* \} = \(\(\) => \{$/m); // het slot uit web/shared, zonder export
});

test("de beginpagina zegt welke verzameling erbij hoort, in elke taal", async () => {
  const namen = new Set<string>();
  for (const taal of ["nl", "en"]) {
    const cookie = `taal=${taal}`, { schil } = await webSchil("web", taal), r = await app.inject({ url: "/", headers: { cookie } });
    assert.equal(r.headers["x-eigen-schil"], schil.naam); namen.add(schil.naam); assert.equal((await app.inject({ url: "/", headers: { cookie, "if-none-match": String(r.headers.etag) } })).statusCode, 304);
    // Hiermee ziet een toestel of zijn verzameling heel is; ook als je bent ingelogd.
    for (const erbij of ["", `; session=${createToken()}`]) { const som = crypto.createHash("sha256"); for (const f of schil.bestanden.slice(1)) som.update((await app.inject({ url: f, headers: { cookie: cookie + erbij } })).rawPayload); assert.equal(som.digest("hex"), schil.heel, taal); }
  }
  assert.equal(namen.size, 2);
});

test("wie is ingelogd krijgt de eerste vragen alvast in de pagina, een ander niet", async () => {
  const vooruit = (h: string) => [...h.matchAll(/<link rel="preload" href="(\/api\/[^"]+)" as="fetch" crossorigin>/g)].map((m) => m[1]);
  assert.deepEqual(vooruit((await haal("/", { cookie: `session=${createToken()}` })).body), ["/api/me", "/api/postvakken", "/api/omgevingen", "/api/stand"]);
  for (const headers of [{}, { cookie: "session=verlopen" }]) assert.deepEqual(vooruit((await haal("/", headers)).body), []);
});

test("een nieuw onderdeel verschijnt vanzelf, en elke wijziging geeft een nieuwe verzameling", async () => {
  const root = path.join(tmp, "web"); fs.cpSync("web", root, { recursive: true });
  const eerst = await webSchil(root); assert.equal((await webSchil(root)).schil.naam, eerst.schil.naam);
  fs.writeFileSync(path.join(root, "features/iets.js"), "export const onderdeel = { maak: () => ({ iets: 'splinternieuw' }) };\n");
  const erbij = await webSchil(root);
  assert.match(erbij.lijst, /export \{ onderdeel as iets \} from "\.\/iets\.js";/); assert.match(String(erbij.gemaakt.get("/app.js")), /splinternieuw/);
  fs.appendFileSync(path.join(root, "style.css"), "\n.splinternieuw { color: red }\n");
  const opgemaakt = await webSchil(root); assert.equal(new Set([eerst, erbij, opgemaakt].map((s) => s.schil.naam)).size, 3);
  // Lukt samenvoegen niet, dan gaat alles als losse bestanden en opent de app nog steeds.
  fs.writeFileSync(path.join(root, "features/iets.js"), 'import "./bestaat-niet.js";\nexport const onderdeel = {};\n');
  const fout = console.error; console.error = () => {}; const los = await webSchil(root).finally(() => { console.error = fout; });
  assert.ok(los.schil.bestanden.includes("/features/mail.js") && los.schil.bestanden.includes("/shared/mail.css")); assert.equal(los.app, "");
  assert.equal(String(los.gemaakt.get("/app.js")), fs.readFileSync("web/app.js", "utf8")); assert.match(los.begin, /href="shared\/mail\.css"/);
});

test("losse migraties: nummer uit de naam, en een fout of dubbel nummer valt meteen op", async () => {
  const map = path.join(tmp, "migraties"), zet = (naam: string, tekst = 'export default { name: "Proef", sql: "SELECT 1" };') => fs.writeFileSync(path.join(map, naam), tekst);
  assert.deepEqual(await laadMigraties(map), []);
  fs.mkdirSync(map); fs.writeFileSync(path.join(map, "package.json"), '{"type":"module"}'); zet("202612231400-b.js"); zet("202612231300-a.js"); fs.writeFileSync(path.join(map, "LEESMIJ.md"), "");
  assert.deepEqual((await laadMigraties(map)).map((m) => m.id), [202612231300, 202612231400]);
  zet("202612231300-c.js"); await assert.rejects(laadMigraties(map), /Twee migraties/); fs.rmSync(path.join(map, "202612231300-c.js"));
  zet("16-kort.js"); await assert.rejects(laadMigraties(map), /klopt niet/);
  await laadMigraties("src/migraties");
});
