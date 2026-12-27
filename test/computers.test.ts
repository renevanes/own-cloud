/** Het programma op je computer: koppelen, lezen wat er veranderde en iets terugsturen (src/computers). Het programma zelf staat in computer/. */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "eigen-computers-"));
process.env.DATA_DIR = path.join(tmp, "data"); process.env.MAIL_DOMAINS = "pc.test"; process.env.MAIL_FROM = "owner@pc.test";
const { buildApp } = await import("../src/server.js");
const { setPassword, createToken } = await import("../src/auth.js");
const { db } = await import("../src/db.js");
const { VAKKEN } = await import("../src/computers/boom.js");
let app: Awaited<ReturnType<typeof buildApp>>, base: string, eigenaar: string, lid: string;
const sha = (s: string | Buffer) => crypto.createHash("sha256").update(s).digest("hex");
const web = async (method: string, url: string, token: string, body?: unknown) => { const r = await fetch(base + url, { method, headers: { authorization: `Bearer ${token}`, ...(body ? { "content-type": "application/json" } : {}) }, body: body ? JSON.stringify(body) : undefined }); return { status: r.status, j: await r.json() as any }; };
const goed = async (...a: Parameters<typeof web>) => { const r = await web(...a); assert.equal(r.status, 200, JSON.stringify(r.j)); return r.j; };

interface Kop { naam?: string; password?: string; geheim?: string }
async function koppel(token: string, { naam = "Laptop", password = "long-test-password", geheim = crypto.randomBytes(32).toString("base64url") }: Kop = {}) {
  const r = await goed("POST", "/api/security/computers", token, { naam, systeem: "linux", poort: 21747, uitdaging: crypto.createHash("sha256").update(geheim).digest("base64url"), staat: "s".repeat(20), password });
  const u = new URL(r.url); assert.equal(u.origin, "http://127.0.0.1:21747"); assert.equal(u.searchParams.get("staat"), "s".repeat(20));
  return { code: u.searchParams.get("code")!, geheim };
}
const wissel = async (b: { code: string; geheim: string }) => { const r = await fetch(`${base}/dav/computer/koppel`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(b) }); return { status: r.status, j: await r.json() as any }; };
/** Een programma op een computer: vraagt en stuurt. */
const pc = (sleutel: string) => async (method: string, pad: string, body?: unknown) => {
  const rauw = typeof body === "string" || Buffer.isBuffer(body);
  const r = await fetch(`${base}/dav/computer/${pad}`, { method, headers: { authorization: `Bearer ${sleutel}`, ...(body !== undefined ? { "content-type": rauw ? "application/octet-stream" : "application/json" } : {}) }, body: body === undefined ? undefined : rauw ? body as string : JSON.stringify(body) });
  const tekst = await r.text(); return { status: r.status, tekst, j: (r.headers.get("content-type")?.includes("json") && tekst ? JSON.parse(tekst) : null) as any };
};
type Pc = ReturnType<typeof pc>;
const boom = async (p: Pc, map = 0, vingers: string[] = []) => { const r = await p("POST", "boom", { map, vingers }); assert.equal(r.status, 200, r.tekst); return { ...r.j, rijen: Object.values(r.j.vakken).flatMap((v: any) => v.rijen) as any[][], vingers: Array.from({ length: VAKKEN }, (_, i) => r.j.vakken[i]?.vinger ?? vingers[i]) }; };
const nieuw = (p: Pc, map: number, naam: string, inhoud: string, x: Record<string, string> = {}) => p("PUT", `nieuw?${new URLSearchParams({ map: String(map), naam, sha: sha(inhoud), datum: "1700000000000", ...x })}`, inhoud);
const maak = async (token = eigenaar, k: Kop = {}) => { const r = await wissel(await koppel(token, k)); assert.equal(r.status, 200, r.j?.error); return { id: r.j.id as string, vraag: pc(r.j.sleutel) }; };

before(async () => {
  app = await buildApp(); setPassword("long-test-password"); eigenaar = createToken(); base = await app.listen({ port: 0, host: "127.0.0.1" });
  await goed("POST", "/api/users", eigenaar, { name: "Lid", localpart: "lid", password: "lid-password", invite: false });
  lid = (await goed("POST", "/api/login", eigenaar, { user: "lid", password: "lid-password" })).token;
});
after(async () => { await app.close(); db.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

test("koppelen kan alleen met je wachtwoord, en alleen het programma dat begon krijgt de sleutel", async () => {
  const aanvraag = { naam: "x", systeem: "linux", poort: 21747, uitdaging: "u".repeat(43), staat: "s".repeat(20), password: "fout" };
  assert.equal((await web("POST", "/api/security/computers", eigenaar, aanvraag)).status, 400);
  assert.equal((await web("POST", "/api/security/computers", "geen", aanvraag)).status, 401);
  for (const anders of [{ poort: 80 }, { uitdaging: "kort" }, { staat: "../x" }, { systeem: "vms" }]) assert.equal((await web("POST", "/api/security/computers", eigenaar, { ...aanvraag, ...anders })).status, 400);
  const k = await koppel(eigenaar, { naam: "Laptop\u202e van Rene" });
  assert.equal((await wissel({ code: k.code, geheim: "van een ander" })).status, 400); assert.equal((await wissel(k)).status, 400, "een code werkt één keer, ook na een foute poging");
  const w = await wissel(await koppel(eigenaar, { naam: "Laptop\u202e van Rene" })); assert.equal(w.status, 200); assert.equal(w.j.naam, "Laptop  van Rene"); assert.equal(w.j.wie, "owner@pc.test");
  const p = pc(w.j.sleutel); assert.equal((await p("POST", "stand", { fase: "bezig", bestanden: 3, bezig: 1, mislukt: 0, mappen: ["Werk"], versie: "1" })).status, 200);
  const lijst = (await goed("GET", "/api/security/computers", eigenaar)).computers; assert.equal(lijst.length, 1); assert.deepEqual([lijst[0].fase, lijst[0].bestanden, lijst[0].mappen], ["bezig", 3, ["Werk"]]);
  assert.deepEqual((await goed("GET", "/api/security/computers", lid)).computers, []);
  // De sleutel kan nergens anders bij, en een ander wachtwoord kan hier niet bij.
  assert.equal((await web("GET", "/api/me", w.j.sleutel)).status, 401); assert.equal((await pc(eigenaar)("GET", "mappen")).status, 401); assert.equal((await pc(`${w.j.sleutel.slice(0, -1)}${w.j.sleutel.endsWith("A") ? "B" : "A"}`)("GET", "mappen")).status, 401);
  assert.equal((await web("DELETE", `/api/security/computers/${lijst[0].id}`, lid)).status, 404);
  await goed("DELETE", `/api/security/computers/${lijst[0].id}`, eigenaar); assert.equal((await p("GET", "mappen")).status, 401);
  assert.equal(db.prepare("SELECT COUNT(*) FROM app_credentials").pluck().get(), 0);
});

test("een gekoppelde computer staat ook bij Toestellen, voor jezelf en voor de eigenaar, en is daar af te sluiten", async () => {
  const eigen = await maak(lid, { naam: "Werkplek", password: "lid-password" }), staat = async (url: string) => (await goed("GET", url, url.endsWith("toestellen") ? lid : eigenaar)).programmas.map((p: any) => [p.naam, p.wat]);
  const id = db.prepare("SELECT id FROM users WHERE name = 'Lid'").pluck().get() as number; assert.equal((await eigen.vraag("GET", "mappen")).status, 200);
  assert.deepEqual(await staat("/api/toestellen"), [["Computer Werkplek", ["bestanden"]]]);
  // Thuis kiest ieder zelf of de eigenaar erbij mag; een account dat uit staat beheert hij altijd.
  assert.equal((await web("POST", "/api/toestellen/dicht", eigenaar, { persoon: id })).status, 403); assert.equal((await eigen.vraag("GET", "mappen")).status, 200);
  const [p] = (await goed("GET", "/api/toestellen", lid)).programmas; await goed("POST", "/api/toestellen/dicht", lid, { programma: p.id });
  assert.equal((await eigen.vraag("GET", "mappen")).status, 401); assert.deepEqual(await staat("/api/toestellen"), []); assert.deepEqual((await goed("GET", "/api/security/computers", lid)).computers, []);
});

test("alleen wat veranderde komt over, en een vingerafdruk klopt met wat er staat", async () => {
  const { vraag } = await maak(), map = (await vraag("POST", "map", { map: 0, naam: "Werk" })).j.rij; assert.equal(map[3], 1);
  assert.deepEqual((await vraag("POST", "map", { map: 0, naam: "Werk" })).j.rij, map, "bestaat de map al, dan is het die");
  for (let i = 0; i < 300; i++) assert.equal((await nieuw(vraag, map[0], `b${i}.txt`, `inhoud ${i}`)).status, 200);
  const alles = await boom(vraag); assert.equal(alles.aantal, 301); assert.equal(alles.rijen.length, 301); assert.equal(alles.schrijven, true); assert.ok(alles.laatste >= 301);
  // Precies wat het programma zelf uitrekent (computer/cloud/boom.go).
  for (const [i, v] of Object.entries(alles.vakken) as [string, any][]) assert.equal(v.vinger, crypto.createHash("sha256").update(v.rijen.map((r: any[]) => `${r.join("\t")}\n`).join("")).digest("base64url").slice(0, 16), i);
  assert.equal(Object.keys((await vraag("POST", "boom", { map: 0, vingers: alles.vingers })).j.vakken).length, 0);
  const een = alles.rijen.find((r) => r[2] === "b7.txt")!;
  assert.equal((await vraag("POST", "verplaats", { id: een[0], map: 0, naam: "zeven.txt" })).status, 200);
  const later = await boom(vraag, 0, alles.vingers); assert.equal(Object.keys(later.vakken).length, 1); assert.deepEqual(later.rijen.find((r) => r[0] === een[0])!.slice(1, 3), [0, "zeven.txt"]);
  const binnen = await boom(vraag, map[0]); assert.equal(binnen.aantal, 299); assert.ok(binnen.rijen.every((r) => r[1] === map[0])); assert.equal(binnen.naam, "Werk");
  // Uit de prullenbak en hulpbestanden tellen niet mee.
  db.prepare("INSERT INTO files (user_id, parent_id, name, size, sha256, path, created, updated) VALUES (1, ?, 'Thumbs.db', 1, ?, 'x', 1, 1)").run(map[0], sha("x"));
  assert.equal((await vraag("POST", "weg", { id: binnen.rijen[0][0], was: binnen.rijen[0][5] })).status, 200); assert.equal((await boom(vraag, map[0])).aantal, 298);
});

test("er wordt nooit iets overschreven of weggegooid wat de computer niet kende", async () => {
  const { vraag } = await maak(), r = (await nieuw(vraag, 0, "brief.txt", "een")).j.rij, id = r[0]; assert.equal(r[6], 1700000000000);
  assert.deepEqual((await nieuw(vraag, 0, "brief.txt", "een")).j.rij, r, "nog een keer hetzelfde sturen mag");
  const botst = await nieuw(vraag, 0, "brief.txt", "anders"); assert.equal(botst.status, 409); assert.deepEqual(botst.j.rij, r);
  const zet = (inhoud: string, was: string, echt = inhoud) => vraag("PUT", `inhoud/${id}?${new URLSearchParams({ sha: sha(echt), was: sha(was), datum: "1700000001000" })}`, inhoud);
  assert.equal((await zet("twee", "een")).status, 200); assert.equal((await zet("twee", "een")).status, 200, "het antwoord kwam niet aan"); assert.equal((await zet("drie", "een")).status, 409);
  assert.equal((await zet("half", "twee", "heel")).status, 422, "een half bestand komt niet in de cloud");
  assert.equal(db.prepare("SELECT COUNT(*) FROM file_versions WHERE file_id = ?").pluck().get(id), 1, "de vorige versie blijft bewaard");
  assert.equal((await vraag("GET", `inhoud/${id}?sha=${sha("een")}`)).status, 409); assert.equal((await vraag("GET", `inhoud/${id}?sha=${sha("twee")}`)).tekst, "twee");
  assert.equal((await vraag("POST", "weg", { id, was: sha("een") })).status, 409); assert.equal((await vraag("POST", "weg", { id, was: sha("twee") })).status, 200); assert.equal((await vraag("POST", "weg", { id, was: sha("twee") })).status, 200);
  assert.ok(db.prepare("SELECT deleted_at FROM files WHERE id = ?").pluck().get(id), "in de prullenbak");
  // Een map gaat alleen weg als er niets in zit wat de computer niet zag.
  const map = (await vraag("POST", "map", { map: 0, naam: "Oud" })).j.rij[0], a = (await nieuw(vraag, map, "a", "a")).j.rij, kenmerk = (rijen: any[][]) => crypto.createHash("sha256").update(rijen.map((x) => `${x[0]}\t${x[5]}\n`).join("")).digest("base64url").slice(0, 16);
  const b = (await nieuw(vraag, map, "b", "b")).j.rij;
  assert.equal((await vraag("POST", "weg", { id: map, was: kenmerk([a]) })).status, 409); assert.equal((await vraag("POST", "weg", { id: map, was: kenmerk([a, b]) })).status, 200);
  for (const naam of ["../x", "a/b", "", "a\\b"]) assert.equal((await nieuw(vraag, 0, naam, "x")).status, 400, naam);
});

test("een groot bestand gaat in stukken, en gaat verder waar het was", async () => {
  const { vraag } = await maak(), ander = await maak(lid, { password: "lid-password" }), inhoud = crypto.randomBytes(300_000);
  const id = (await vraag("POST", "stuk", { map: 0, grootte: inhoud.length })).j.id;
  assert.deepEqual((await vraag("PUT", `stuk/${id}?vanaf=0`, inhoud.subarray(0, 100_000))).j, { tot: 100_000 });
  const mis = await vraag("PUT", `stuk/${id}?vanaf=50000`, inhoud.subarray(50_000)); assert.equal(mis.status, 409); assert.equal(mis.j.tot, 100_000);
  assert.equal((await ander.vraag("GET", `stuk/${id}`)).status, 404); assert.deepEqual((await vraag("GET", `stuk/${id}`)).j, { tot: 100_000 });
  const q = (s = inhoud) => `nieuw?${new URLSearchParams({ map: "0", naam: "film.bin", sha: sha(s), datum: "1", stuk: id })}`;
  assert.equal((await vraag("PUT", q())).status, 409, "nog niet alles is er");
  assert.deepEqual((await vraag("PUT", `stuk/${id}?vanaf=100000`, inhoud.subarray(100_000))).j, { tot: inhoud.length });
  const r = await vraag("PUT", q()); assert.equal(r.status, 200, r.tekst); assert.equal(r.j.rij[5], sha(inhoud)); assert.equal((await vraag("GET", `stuk/${id}`)).status, 404);
  assert.equal(db.prepare("SELECT COUNT(*) FROM _resource_reservations").pluck().get(), 0);
  const half = await fetch(`${base}/dav/computer/inhoud/${r.j.rij[0]}?sha=${sha(inhoud)}`, { headers: { authorization: "Bearer niets", range: "bytes=1-2" } }); assert.equal(half.status, 401);
});

test("een gedeelde map doet mee met de rechten van de app", async () => {
  const { vraag } = await maak(), p = (await maak(lid, { password: "lid-password" })).vraag, map = (await vraag("POST", "map", { map: 0, naam: "Samen" })).j.rij[0]; await nieuw(vraag, map, "x.txt", "x");
  assert.equal((await p("POST", "boom", { map, vingers: [] })).status, 404);
  const deel = await goed("POST", "/api/sharing", eigenaar, { kind: "file", resourceId: map, member: "lid", role: "read" }); await goed("POST", `/api/sharing/${deel.id}/respond`, lid, { accept: true });
  const keuze = (await p("GET", "mappen")).j; assert.deepEqual(keuze.mappen, []); assert.deepEqual(keuze.gedeeld.map((g: any) => [g.id, g.naam, g.schrijven]), [[map, "Samen", false]]);
  const b = await boom(p, map); assert.equal(b.aantal, 1); assert.equal(b.schrijven, false);
  assert.equal((await nieuw(p, map, "y.txt", "y")).status, 403); assert.equal((await p("POST", "weg", { id: b.rijen[0][0], was: b.rijen[0][5] })).status, 403); assert.equal((await p("GET", `inhoud/${b.rijen[0][0]}?sha=${b.rijen[0][5]}`)).tekst, "x");
  await goed("DELETE", `/api/sharing/${deel.id}`, eigenaar); assert.equal((await p("POST", "boom", { map, vingers: [] })).status, 404);
});

test("een nieuw wachtwoord of overal uitloggen maakt ook de computer los", async () => {
  const { vraag } = await maak(); assert.equal((await vraag("GET", "mappen")).status, 200);
  eigenaar = (await goed("POST", "/api/security/sessions/revoke-others", eigenaar, {})).token;
  assert.equal((await vraag("GET", "mappen")).status, 401); assert.deepEqual((await goed("GET", "/api/security/computers", eigenaar)).computers, []);
});

test("het programma ophalen: de cloud wijst naar het goede bestand, ook als de lijst even niet te halen is", async () => {
  const { bron } = await import("../src/computers/programma.js"), was = bron.adres; let antwoord: [number, string] = [404, ""];
  const s = http.createServer((_req, res) => { res.statusCode = antwoord[0]; res.end(antwoord[1]); }); await new Promise<void>((r) => s.listen(0, "127.0.0.1", r));
  const haal = (soort: string, token = eigenaar) => fetch(`${base}/api/security/computers/programma?soort=${soort}`, { headers: { authorization: `Bearer ${token}` }, redirect: "manual" });
  try {
    bron.adres = `http://127.0.0.1:${(s.address() as { port: number }).port}/`;
    assert.equal((await haal("mac")).status, 503); assert.equal((await haal("mac", "geen")).status, 401); assert.equal((await haal("vms")).status, 400);
    antwoord = [200, JSON.stringify({ versie: "1.2", installeren: { mac: "Eigen-Cloud-1.2.dmg", windows: "../../kwaad.exe" } })];
    const r = await haal("mac"); assert.equal(r.status, 302); assert.equal(r.headers.get("location"), `${bron.adres}Eigen-Cloud-1.2.dmg`); assert.equal((await haal("windows")).status, 503, "een vreemde naam gaat niet door");
    antwoord = [500, ""]; assert.equal((await haal("mac")).status, 302);
  } finally { bron.adres = was; s.close(); }
});
