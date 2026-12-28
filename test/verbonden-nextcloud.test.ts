/** Mappen en bestanden delen met iemand met Nextcloud (src/verbonden/nextcloud.ts), tegen een nagebootste Nextcloud. */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { nepNextcloud } from "./helpers/nep-nextcloud.js";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "verbonden-nextcloud-"));
Object.assign(process.env, { DATA_DIR: tmp, MAIL_DOMAINS: "rene.test", MAIL_FROM: "rene@rene.test", SESSION_SECRET: "geheim-van-rene" });
const { buildApp } = await import("../src/server.js"), { setPassword, createToken } = await import("../src/auth.js"), { db } = await import("../src/db.js"), { lokaalVoorTests } = await import("../src/veiligophalen.js");
const { werkMensBij } = await import("../src/verbonden/ronde.js"), { leesAdres } = await import("../src/verbonden/nextcloud.js"), { resetRateLimitsForTests } = await import("../src/security/rateLimit.js").then((m) => ({ resetRateLimitsForTests: (m as { resetRateLimitsForTests?: () => void }).resetRateLimitsForTests ?? (() => {}) }));
type Nep = Awaited<ReturnType<typeof nepNextcloud>>;
let app: Awaited<ReturnType<typeof buildApp>>, token = "", adres = "", anna: Nep, ben: Nep;
const doe = async (method: string, url: string, body?: unknown, code = 200): Promise<any> => { const r = await fetch(adres + url, { method, headers: { authorization: `Bearer ${token}`, ...(body === undefined ? {} : { "content-type": "application/json" }) }, body: body === undefined ? undefined : JSON.stringify(body) }), t = await r.text(); assert.equal(r.status, code, `${method} ${url}: ${t.slice(0, 300)}`); try { return t ? JSON.parse(t) : null; } catch { return t; } };
const bij = async () => { for (const id of db.prepare("SELECT id FROM verbonden_mensen").pluck().all() as string[]) await werkMensBij(id); };
const wacht = async <T>(f: () => Promise<T | false | undefined>, wat: string): Promise<T> => { for (let i = 0; i < 200; i++) { const r = await f(); if (r) return r; await new Promise((x) => setTimeout(x, 50)); } throw new Error(`te lang gewacht op ${wat}`); };
const zetHier = async (naam: string, inhoud: string, map?: number) => { const f = new FormData(); f.append("lastModified", "1700000000000"); f.append("file", new Blob([inhoud]), naam); const r = await fetch(`${adres}/api/bestanden/upload${map ? `?map=${map}` : ""}`, { method: "POST", headers: { authorization: `Bearer ${token}` }, body: f }); return (await r.json() as any)[0].id as number; };
const mapHier = async (naam: string, map: number | null = null) => (await doe("POST", "/api/bestanden/map", { naam, map })).id as number;
const mens = async (naam: string) => (await doe("GET", "/api/verbonden")).mensen.find((m: { naam: string }) => m.naam.startsWith(naam));
const deel = async (id: number, wie: any, role = "read") => { const s = (await doe("POST", "/api/sharing", { kind: "file", resourceId: id, member: wie.lid, role })).id as string; await bij(); return s; };
const uitnodigingen = async () => (await doe("GET", "/api/sharing")).filter((u: { status: string; id: string }) => u.status === "invited" && u.id.startsWith("cloud:"));
const ja = async (accept = true) => { for (const u of await uitnodigingen()) await doe("POST", `/api/sharing/${u.id}/respond`, { accept }); await bij(); };
const bronnen = async () => (await doe("GET", "/api/elders")).bronnen as { id: string; naam: string; fout: string | null; lezen: boolean; schrijven?: boolean }[];
const bron = (naam: string) => wacht(async () => (await bronnen()).find((b) => b.naam === naam && !b.lezen), `de map ${naam}`);
const lijst = async (id: string, inMap?: string) => (await doe("GET", `/api/elders/${id}${inMap ? `?in=${encodeURIComponent(inMap)}` : ""}`)).items as { naam: string; ding: string; isMap: boolean; adres: string }[];
const namen = async (id: string, inMap?: string) => (await lijst(id, inMap)).map((x) => x.naam);
const stand = (id: string) => db.prepare("SELECT status FROM resource_shares WHERE id = ?").pluck().get(id);

before(async () => {
  lokaalVoorTests(true); app = await buildApp(); setPassword("een-lang-wachtwoord"); token = createToken(); await app.listen({ port: 0, host: "127.0.0.1" }); adres = `http://127.0.0.1:${(app.server.address() as { port: number }).port}`;
  db.prepare("INSERT INTO settings (key, value) VALUES ('owner_name', 'René') ON CONFLICT(key) DO UPDATE SET value = excluded.value").run();
  anna = await nepNextcloud(); ben = await nepNextcloud({ wie: "ben@school.test", naam: "Ben", map: "/nextcloud", nieuw: true });
});
after(async () => { lokaalVoorTests(false); anna?.dicht(); ben?.dicht(); await app.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

test("adressen van Nextcloud lezen", () => {
  for (const [s, extern, host, pad] of [["anna@cloud.school.nl", "anna", "cloud.school.nl", ""], [" anna@https://Cloud.School.nl/ ", "anna", "cloud.school.nl", ""], ["ben@school.nl@cloud.school.nl/nextcloud/index.php", "ben@school.nl", "cloud.school.nl", "/nextcloud"], ["https://nextcloud.com/sharing#anna@cloud.school.nl:8443", "anna", "cloud.school.nl:8443", ""]] as const) assert.deepEqual(leesAdres(s), { extern, host, pad }, s);
  for (const s of ["", "anna", "anna@", "@school.nl", "a/b@school.nl", "https://cloud.school.nl", "anna@school.nl/../x y", "anna@cloud.school.nl/?a=1", 5, null]) assert.equal(leesAdres(s), null, String(s));
});

test("iemand met Nextcloud toevoegen geeft een eigen adres, en gaat alleen met een echte Nextcloud", async () => {
  for (const [a, tekst] of [["anna", /ziet eruit als een mailadres/], [`x@${new URL(adres).host}`, /je eigen cloud/], [`x@127.0.0.1:9`, /niet te bereiken/]] as const) assert.match((await doe("POST", "/api/verbonden/nextcloud", { adres: a }, 400)).error, tekst);
  anna.staat.aan = false; assert.match((await doe("POST", "/api/verbonden/nextcloud", { adres: anna.adres }, 400)).error, /staat delen met andere clouds niet toe/); anna.staat.aan = true;
  // Een adres vol strepen houdt de cloud niet op.
  const strepen = `${"/".repeat(100_000)}x`, begin = Date.now(); anna.staat.eind = strepen; await doe("POST", "/api/verbonden/nextcloud", { adres: anna.adres }, 400); anna.staat.eind = ""; assert.ok(Date.now() - begin < 1500, `${Date.now() - begin} ms`);
  assert.deepEqual((await doe("GET", "/api/verbonden")).mensen, []);
  assert.equal((await doe("POST", "/api/verbonden/nextcloud", { adres: anna.adres })).naam, "anna"); assert.equal((await doe("POST", "/api/verbonden/nextcloud", { adres: ben.adres })).naam, "ben");
  assert.match((await doe("POST", "/api/verbonden/nextcloud", { adres: anna.adres.toUpperCase() }, 409)).error, /staat al/);
  const [a, b] = [await mens("anna"), await mens("ben")]; for (const m of [a, b]) assert.match(m.nextcloud, /^rene-[a-z2-9]{16}@127\.0\.0\.1:\d+$/); assert.notEqual(a.nextcloud, b.nextcloud);
  // Alleen mappen en bestanden.
  const mensen = await doe("GET", "/api/sharing/people"); assert.deepEqual(mensen.map((p: { soorten: string[] }) => p.soorten), [["file"], ["file"]]);
  const agenda = (await doe("GET", "/api/calendars"))[0].id; assert.match((await doe("POST", "/api/sharing", { kind: "calendar", resourceId: agenda, member: a.lid, role: "read" }, 403)).error, /alleen mappen en bestanden/);
});

test("een map naar Nextcloud: pas te openen na ja, daarna met de rechten die je gaf, en intrekken werkt meteen", async () => {
  const a = await mens("anna"), map = await mapHier("Vakantie"), dag = await mapHier("Dag 1", map); await zetHier("Brief.txt", "Beste Anna", map); await zetHier("Geheim.txt", "niet voor Anna");
  const id = await deel(map, a), i = anna.staat.in[0]; assert.deepEqual([anna.staat.in.length, i.naam, i.van, i.owner, stand(id)], [1, "Vakantie", "René", a.nextcloud, "invited"]);
  assert.ok(await mens("Anna de Vries"), "de naam komt van Nextcloud"); assert.ok(i.sleutel.length <= 64);
  assert.equal(await anna.antwoord(i, true), 201); assert.equal(stand(id), "accepted");
  const wil = '<?xml version="1.0"?><d:propfind xmlns:d="DAV:" xmlns:oc="http://owncloud.org/ns" xmlns:o="http://open-collaboration-services.org/ns" xmlns:m="http://open-cloud-mesh.org/ns"><d:prop><d:getetag/><d:resourcetype/><oc:permissions/><o:share-permissions/><m:share-permissions/></d:prop></d:propfind>';
  const top = async (diep = "0") => { const r = await anna.open(i, "PROPFIND", "", { depth: diep }, wil); assert.equal(r.status, 207); return r.text(); }, versie = (t: string) => /<D:getetag>([^<]+)</.exec(t)?.[1];
  const t = await top("1"); assert.match(t, /<D:href>\/ocm\/dav\/<\/D:href>/); assert.match(t, /Brief\.txt/); assert.match(t, /<o:permissions xmlns:o="http:\/\/owncloud\.org\/ns">G<\/o:permissions>/); assert.match(t, /\[&quot;read&quot;\]/); assert.doesNotMatch(t, /Geheim/);
  assert.equal(await (await anna.open(i, "GET", "Brief.txt")).text(), "Beste Anna"); assert.equal((await anna.open(i, "PUT", "x.txt", {}, "x")).status, 403); assert.equal((await anna.open(i, "GET", "..%2FGeheim.txt")).status, 400);
  // Nextcloud ziet aan de versie van de map dat er dieper iets veranderde.
  const was = versie(await top()); await zetHier("Route.txt", "links", dag); assert.notEqual(versie(await top()), was);
  // Meer mogen geeft geen tweede uitnodiging en vraagt niet opnieuw om een ja.
  await deel(map, a, "write"); assert.deepEqual([anna.staat.in.length, stand(id)], [1, "accepted"]); assert.match(await top("1"), />GDNVCK<\/o:permissions>/);
  assert.equal((await anna.open(i, "PUT", "Van%20Anna.txt", {}, "hoi")).status, 201); assert.equal((await anna.open(i, "MKCOL", "Nieuw")).status, 201); assert.equal((await anna.open(i, "DELETE", "Brief.txt")).status, 204);
  assert.deepEqual((await doe("GET", `/api/bestanden?map=${map}`)).items.map((x: { naam: string }) => x.naam).sort(), ["Dag 1", "Nieuw", "Van Anna.txt"]);
  await doe("DELETE", `/api/sharing/${id}`); assert.equal((await anna.open(i, "GET", "Van%20Anna.txt")).status, 404, "ook voordat Nextcloud het hoort"); await bij(); assert.deepEqual(anna.staat.in, []);
});

test("een los bestand naar Nextcloud is daar zelf het begin, en een zoekgeraakt ja telt bij het eerste gebruik", async () => {
  const b = await mens("ben"), nr = await zetHier("Verslag.txt", "eerste versie"), id = await deel(nr, b, "write"), i = ben.staat.in[0]; assert.equal(i.aan, ben.adres);
  const buiten = await fetch(`${adres}/ocm/dav/`, { method: "PROPFIND", headers: { depth: "0" } }); assert.equal(buiten.status, 401);
  await ben.antwoord(i, true, true); assert.equal(stand(id), "invited"); assert.equal(await (await ben.open(i, "GET")).text(), "eerste versie"); assert.equal(stand(id), "accepted");
  // Andere rechten vlak na dat ja, nog voordat er een ronde liep: het ja blijft staan.
  for (const rol of ["read", "write"]) { await deel(nr, b, rol); assert.deepEqual([ben.staat.in.length, stand(id)], [1, "accepted"], rol); }
  assert.equal((await ben.open(i, "PUT", "", {}, "tweede versie")).status, 204); assert.equal(await doe("GET", `/api/bestanden/${nr}/inhoud/x`), "tweede versie");
  // Nee, of er later mee stoppen.
  assert.equal(await ben.antwoord(i, false), 201); assert.equal(stand(id), "declined"); assert.equal((await ben.open(i, "GET")).status, 403);
});

test("een map uit Nextcloud: eerst een uitnodiging, na ja gewoon bij Bestanden, en weg als het delen stopt", async () => {
  const a = await mens("Anna"), top = anna.map("Recepten"), sub = anna.map("Taart", top); anna.zet("Appeltaart.txt", "8 appels", sub); anna.zet("Soep.txt", "tomaten", top);
  const { u, status } = await anna.deel(top, a.nextcloud); assert.equal(status, 201); assert.deepEqual(await bronnen(), []);
  const [v] = await uitnodigingen(); assert.deepEqual([v.name, v.kind, v.role], ["Recepten", "file", "read"]); assert.match(v.owner, /^Anna de Vries \(127/); assert.ok(!anna.staat.vragen.some((x) => x.startsWith("PROPFIND")), "zonder ja kijken we daar niet");
  await ja(); assert.deepEqual(anna.staat.berichten.at(-1), { soort: "SHARE_ACCEPTED", id: u.id }); const b = await bron("Recepten"); assert.deepEqual([b.fout, b.schrijven], [null, undefined]);
  const l = await lijst(b.id); assert.deepEqual(l.map((x) => x.naam), ["Taart", "Soep.txt"]); assert.equal(await doe("GET", l[1].adres), "tomaten"); assert.deepEqual(await namen(b.id, l[0].ding), ["Appeltaart.txt"]);
  anna.zet("Kersentaart.txt", "kersen", sub); await bij(); await wacht(async () => (await namen(b.id, l[0].ding)).length === 2, "het nieuwe recept");
  // Mag je er ineens samen in werken, dan merken we dat zelf.
  await doe("POST", `/api/elders/${b.id}/map`, { naam: "Brood" }, 403); u.schrijven = true; await bij(); assert.equal((await bron("Recepten")).schrijven, true); await doe("POST", `/api/elders/${b.id}/map`, { naam: "Brood" }); await wacht(async () => (await namen(b.id)).includes("Brood"), "de nieuwe map");
  assert.equal(await anna.stop(u, a.nextcloud), 201); assert.deepEqual(await bronnen(), []); assert.deepEqual((await mens("Anna")).krijgt, []); assert.equal(db.prepare("SELECT COUNT(*) FROM koppelingen").pluck().get(), 0);
});

test("een los bestand uit een Nextcloud in een map, en zelf stoppen", async () => {
  const b = await mens("Ben"), f = ben.zet("Rooster.txt", "maandag vrij"), { u, status } = await ben.deel(f, b.nextcloud, true); assert.equal(status, 201); await ja();
  const r = await bron("Rooster.txt"), [x] = await lijst(r.id); assert.deepEqual([x.naam, x.isMap, r.schrijven], ["Rooster.txt", false, true]); assert.equal(await doe("GET", x.adres), "maandag vrij");
  const [d] = (await mens("Ben")).krijgt; await doe("DELETE", `/api/sharing/${d.id}`); await bij(); assert.deepEqual(await bronnen(), []); assert.deepEqual(ben.staat.berichten.at(-1), { soort: "SHARE_DECLINED", id: u.id });
  // Weg zonder dat we het hoorden: dat staat er dan bij.
  const g = await ben.deel(ben.map("Foto's van school"), b.nextcloud); await ja(); await bron("Foto's van school"); g.u.weg = true; await bij(); assert.equal((await mens("Ben")).krijgt[0].fout, "Dit wordt daar niet meer gedeeld"); assert.match((await bronnen())[0].fout!, /niet meer met je gedeeld/);
  await ben.stop(g.u, b.nextcloud); assert.deepEqual((await mens("Ben")).krijgt, []);
});

test("een vreemde komt er niet tussen, en kan niets achterlaten", async () => {
  const a = await mens("Anna"), b = await mens("Ben"), top = anna.map("Spam"), kan = async (naar: string, anders: Record<string, unknown> = {}) => (await anna.deel(top, naar, false, anders)).status, host = new URL(adres).host;
  assert.equal(await kan(`rene@${host}`), 404); assert.equal(await kan(`rene-aaaaaaaaaaaaaaaa@${host}`), 404);
  assert.equal(await kan(b.nextcloud), 403, "het adres van Ben werkt alleen voor Ben"); assert.match((await mens("Ben")).fout, /^Er kwam iets binnen van anna@/);
  assert.equal(await kan(a.nextcloud, { sender: `piet@${anna.host}` }), 403); assert.equal(await kan(a.nextcloud, { sender: "anna@boef.example" }), 403); assert.equal(await kan(a.nextcloud, { owner: "anna@boef.example" }), 501);
  assert.equal(await kan(a.nextcloud, { resourceType: "calendar" }), 501); assert.equal(await kan(a.nextcloud, { protocol: { name: "webdav" } }), 400);
  assert.equal(await kan(a.nextcloud, { protocol: { name: "webdav", webdav: { uri: "https://boef.example/dav/", sharedSecret: "een-lang-geheim" } } }), 400);
  const begin = Date.now(); assert.equal(await kan(a.nextcloud, { protocol: { name: "webdav", webdav: { uri: `/${"a/".repeat(10)}${"/".repeat(60_000)}x`, sharedSecret: "een-lang-geheim" } } }), 400); assert.ok(Date.now() - begin < 1000, `${Date.now() - begin} ms`);
  assert.deepEqual(await uitnodigingen(), []);
  // Een bericht zonder de goede sleutel doet niets.
  const map = await mapHier("Samen"), id = await deel(map, a), i = anna.staat.in.at(-1)!, meld = async (body: object) => (await fetch(`${adres}/ocm/notifications`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) })).status;
  for (const notification of [{}, { sharedSecret: "x".repeat(64) }, { sharedSecret: i.sleutel.slice(0, 63) + (i.sleutel.endsWith("A") ? "B" : "A") }, { sharedSecret: "é".repeat(20) }]) assert.equal(await meld({ notificationType: "SHARE_ACCEPTED", resourceType: "file", providerId: id, notification }), 404); assert.equal(stand(id), "invited");
  const { u } = await anna.deel(anna.map("Echt"), a.nextcloud); assert.equal(await meld({ notificationType: "SHARE_UNSHARED", resourceType: "file", providerId: u.id, notification: { sharedSecret: "nee-dit-niet-123" } }), 404); assert.equal((await uitnodigingen()).length, 1);
  // Het nummer van de kennis is geen weg naar binnen, en meer dan twintig uitnodigingen blijven niet liggen.
  assert.equal(await kan(`${a.id}@${host}`), 404); for (let n = 0; n < 19; n++) assert.equal(await kan(a.nextcloud), 201); assert.equal(await kan(a.nextcloud), 429); assert.equal((await uitnodigingen()).length, 20);
  await ja(false); assert.deepEqual((await mens("Anna")).krijgt, []); await anna.antwoord(i, true); assert.equal((await anna.open(i, "PROPFIND", "", { depth: "0" })).status, 207);
});

test("de eigenaar kan alleen Nextcloud uitzetten; verbreken meldt alles af", async () => {
  const a = await mens("Anna"), i = anna.staat.in.at(-1)!, top = anna.map("Muziek"); anna.zet("Lied.txt", "la la", top); const { u } = await anna.deel(top, a.nextcloud); await ja(); await bron("Muziek");
  const regel = (waarde: boolean) => doe("PUT", "/api/beleid", { id: "delen-nextcloud", stand: "verplicht", waarde });
  await regel(false); assert.equal((await anna.open(i, "PROPFIND", "", { depth: "0" })).status, 403); assert.equal((await anna.deel(top, a.nextcloud)).status, 403); assert.deepEqual(await bronnen(), []);
  await doe("POST", "/api/verbonden/nextcloud", { adres: "x@cloud.school.nl" }, 403); const o = await doe("GET", "/api/verbonden"); assert.deepEqual([o.aan, o.nextcloud], [true, false]);
  await regel(true); assert.equal((await anna.open(i, "PROPFIND", "", { depth: "0" })).status, 207); assert.equal((await bronnen()).length, 1);
  await doe("DELETE", `/api/verbonden/${a.id}`); assert.equal((await anna.open(i, "PROPFIND", "", { depth: "0" })).status, 404); assert.deepEqual(await bronnen(), []);
  await wacht(async () => anna.staat.berichten.some((b) => b.soort === "SHARE_UNSHARED" && b.id === i.id) && anna.staat.berichten.some((b) => b.soort === "SHARE_DECLINED" && b.id === u.id), "het afmelden");
  assert.equal((await anna.deel(top, a.nextcloud)).status, 404); assert.equal(db.prepare("SELECT COUNT(*) FROM verbonden_ocm").pluck().get(), 1);
});
