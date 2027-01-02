/** Delen tussen twee clouds (src/verbonden): Rene hier, Anna in een tweede, echte Eigen Cloud in een eigen proces. */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { tweedeCloud, type Cloud } from "./helpers/tweede-cloud.js";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "verbonden-"));
Object.assign(process.env, { DATA_DIR: tmp, MAIL_DOMAINS: "rene.test", MAIL_FROM: "rene@rene.test", SESSION_SECRET: "geheim-van-rene" });
const { buildApp } = await import("../src/server.js"), { setPassword, createToken } = await import("../src/auth.js"), { db } = await import("../src/db.js"), { lokaalVoorTests } = await import("../src/veiligophalen.js");
const { werkMensBij, verbondenRonde } = await import("../src/verbonden/ronde.js"), { onderteken, klopt, zorgSleutel, openbareSleutel } = await import("../src/verbonden/sleutel.js"), { purgeTaken } = await import("../src/taken/store.js"), { zetBeleid } = await import("../src/beleid/index.js");
let app: Awaited<ReturnType<typeof buildApp>>, token = "", adres = "", anna: Cloud, ikBijAnna = "", annaBijMij = "";
const doe = async (method: string, url: string, body?: unknown, code = 200, t = token) => { const r = await fetch(adres + url, { method, headers: { authorization: `Bearer ${t}`, ...(body === undefined ? {} : { "content-type": "application/json" }) }, body: body === undefined ? undefined : JSON.stringify(body) }), s = await r.text(); assert.equal(r.status, code, `${method} ${url}: ${s}`); return s && JSON.parse(s); };
const bij = async () => { for (const id of db.prepare("SELECT id FROM verbonden_mensen").pluck().all() as string[]) await werkMensBij(id); };
/** Beide kanten een paar keer om en om: wat de een verstuurt, haalt de ander op. */
const samen = async () => { for (let i = 0; i < 2; i++) { await bij(); await anna.bij(); } };
const UUR = 36e5, morgen = Math.floor(Date.now() / UUR) * UUR + 24 * UUR, zoek = (van = morgen - 12 * UUR, tot = morgen + 40 * 24 * UUR) => `/api/events?from=${van}&to=${tot}`;
const titels = (l: { title: string }[]) => l.map((e) => e.title).sort();

before(async () => {
  lokaalVoorTests(true); app = await buildApp(); setPassword("een-lang-wachtwoord"); token = createToken();
  await app.listen({ port: 0, host: "127.0.0.1" }); adres = `http://127.0.0.1:${(app.server.address() as { port: number }).port}`; anna = await tweedeCloud("Anna");
});
after(async () => { lokaalVoorTests(false); await anna?.stop(); await app.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

test("kennismaken: pas na een link van de een en een ja van de ander, en de link werkt één keer", async () => {
  assert.equal((await (await fetch(`${adres}/.well-known/ocm`)).json()).enabled, false, "zonder eigen keuze is er niets te vinden");
  const { url } = await doe("POST", "/api/verbonden/link"); assert.ok(url.startsWith(`${adres}/d/samen/`));
  const pagina = await (await fetch(url)).text(); assert.match(pagina, /Rene wil agenda(&#39;|')s, takenlijsten, mappen en albums met je delen/); assert.doesNotMatch(pagina, /<script/);
  await doe("POST", "/api/verbonden/bekijk", { link: url }, 400); // van je eigen cloud
  assert.deepEqual(await anna.doe("POST", "/api/verbonden/bekijk", { link: url }), { host: adres.slice(7), naam: "Rene", email: "rene@rene.test" });
  assert.deepEqual((await doe("GET", "/api/verbonden")).mensen, [], "kijken verandert niets");
  for (const link of ["onzin", `${adres}/d/samen/kort`, `${adres}/d/ander/${"a".repeat(43)}`, `${adres}/d/samen/${"a".repeat(43)}`]) await anna.doe("POST", "/api/verbonden", { link }, 400);
  annaBijMij = ""; const r = await anna.doe("POST", "/api/verbonden", { link: url }); assert.equal(r.naam, "Rene"); ikBijAnna = r.id;
  const [m] = (await doe("GET", "/api/verbonden")).mensen; assert.deepEqual([m.naam, m.host, m.email, m.deelt, m.krijgt], ["Anna", anna.host, "anna@anna.test", [], []]); annaBijMij = m.id;
  await anna.doe("POST", "/api/verbonden", { link: url }, 400); assert.equal((await fetch(url)).status, 404); assert.equal((await doe("GET", "/api/verbonden")).links.length, 0);
  assert.match((await doe("GET", "/api/meldingen")).items[0].titel, /^Anna \(127\.0\.0\.1:\d+\) heeft kennisgemaakt$/);
  // De schaduw is geen gebruiker en geen gast, en kan niet inloggen.
  assert.deepEqual((await doe("GET", "/api/users")).users.map((u: { name: string }) => u.name), ["Rene"]); assert.deepEqual((await doe("GET", "/api/gasten")).gasten, []);
  const { gasten, clouds } = await doe("GET", "/api/toegang"); assert.deepEqual([gasten.length, clouds.map((c: { naam: string; van: string }) => [c.naam, c.van])], [0, [["Anna", "Rene"]]]);
  await doe("POST", "/api/login", { user: `${m.id}@${anna.host}`, password: "" }, 401); await doe("POST", "/api/login", { user: `${m.id}@${anna.host}`, password: "x" }, 401);
});

test("een agenda om te bekijken: niets zonder ja, daarna een kopie die vanzelf meegaat, en intrekken werkt meteen", async () => {
  const agenda = (await doe("POST", "/api/calendars", { name: "Voetbal", color: "#a73528" })).id, prive = (await doe("GET", "/api/calendars"))[0].id;
  const een = (await doe("POST", "/api/events", { calendar_id: agenda, title: "Training", start: morgen, end: morgen + UUR, description: "Neem\nwater mee", reminder_min: 30 })).id;
  await doe("POST", "/api/events", { calendar_id: agenda, title: "Elke week", start: morgen + 2 * UUR, end: morgen + 3 * UUR, rrule: "FREQ=WEEKLY;COUNT=4", tz: "Europe/Amsterdam" }); await doe("POST", "/api/events", { calendar_id: prive, title: "Tandarts", start: morgen, end: morgen + UUR });
  const [persoon] = await doe("GET", "/api/sharing/people"); assert.deepEqual([persoon.name, persoon.cloud], ["Anna", anna.host]);
  const { id } = await doe("POST", "/api/sharing", { kind: "calendar", resourceId: agenda, member: persoon.address, role: "read" }); await samen();
  assert.deepEqual(titels(await anna.doe("GET", zoek())), [], "zonder ja staat er niets");
  const [u] = await anna.doe("GET", "/api/sharing"); assert.deepEqual([u.name, u.kind, u.status, u.owner], ["Voetbal", "calendar", "invited", `Rene (${adres.slice(7)})`]);
  assert.equal((await doe("GET", "/api/sharing"))[0].status, "invited");
  await anna.doe("POST", `/api/sharing/${u.id}/respond`, { accept: true }); await anna.doe("POST", `/api/sharing/${u.id}/respond`, { accept: true }, 404); await samen();
  assert.equal((await doe("GET", "/api/sharing"))[0].status, "accepted");
  const bijAnna = (await anna.doe("GET", "/api/calendars")).find((c: { name: string }) => c.name === "Voetbal"); assert.deepEqual([bijAnna.role, bijAnna.color, bijAnna.ownerName], ["read", "#a73528", `Rene (${adres.slice(7)})`]);
  assert.deepEqual(titels(await anna.doe("GET", zoek())), ["Elke week", "Elke week", "Elke week", "Elke week", "Training"]);
  const daar = (await anna.doe("GET", zoek())).find((e: { title: string }) => e.title === "Training"); assert.deepEqual([daar.start, daar.description, daar.reminder_min], [morgen, "Neem\nwater mee", 30]);
  await anna.doe("PATCH", `/api/events/${daar.id}`, { title: "Stiekem" }, 404);
  // Hier wijzigen, weghalen, en een andere naam.
  await doe("PATCH", `/api/events/${een}`, { title: "Training verzet", start: morgen + UUR, end: morgen + 2 * UUR }); await doe("PATCH", `/api/calendars/${agenda}`, { name: "Voetbal E3" });
  const reeks = (await doe("GET", zoek())).filter((e: { title: string }) => e.title === "Elke week"); await doe("DELETE", `/api/events/${reeks[1].id}?occurrence=${reeks[1].occurrence_start}`); await samen();
  assert.deepEqual(titels(await anna.doe("GET", zoek())), ["Elke week", "Elke week", "Elke week", "Training verzet"]); assert.ok((await anna.doe("GET", "/api/calendars")).some((c: { name: string }) => c.name === "Voetbal E3"));
  await doe("DELETE", `/api/events/${een}`); await samen(); assert.deepEqual(titels(await anna.doe("GET", zoek())), ["Elke week", "Elke week", "Elke week"]);
  // Intrekken: de andere cloud krijgt meteen niets meer, ook als hij de afspraken nog eens vraagt.
  const extern = (await anna.sql("SELECT extern FROM verbonden_delingen"))[0].extern; assert.equal(extern, id);
  await doe("DELETE", `/api/sharing/${id}`); assert.equal((await getekend("lijst", { deling: id })).status, 404); await samen();
  assert.deepEqual(titels(await anna.doe("GET", zoek())), []); assert.deepEqual((await anna.doe("GET", "/api/sharing")), []); assert.equal((await anna.sql("SELECT COUNT(*) AS n FROM verbonden_dingen"))[0].n, 0);
});

/** Een verzoek zoals Anna's cloud het ondertekent, om na te doen wat een ander zou proberen. */
async function getekend(wat: string, body: object, o: { pad?: string; knoei?: (kop: Record<string, string>, inhoud: string) => string } = {}) {
  const pad = o.pad ?? `/ocm/met/${annaBijMij}/${wat}`, inhoud = JSON.stringify(body), [r] = await anna.sql("SELECT value FROM settings WHERE key = 'verbonden_sleutel'");
  // Anna's eigen sleutel ligt op slot met haar geheim; hier tekenen we daarom met een eigen sleutel die we bij Anna invullen.
  void r; const oud = db.prepare("SELECT sleutel FROM verbonden_mensen WHERE id = ?").pluck().get(annaBijMij) as string; db.prepare("UPDATE verbonden_mensen SET sleutel = ? WHERE id = ?").run(openbareSleutel(), annaBijMij);
  try { const kop = onderteken(anna.host, "POST", adres + pad, inhoud), stuur = o.knoei?.(kop, inhoud) ?? inhoud; return await fetch(adres + pad, { method: "POST", headers: { "content-type": "application/json", ...kop }, body: stuur }); }
  finally { db.prepare("UPDATE verbonden_mensen SET sleutel = ? WHERE id = ?").run(oud, annaBijMij); }
}

test("samen wijzigen: beide kanten, tegelijk wint de laatste, en weg is weg", async () => {
  const agenda = (await doe("POST", "/api/calendars", { name: "Samen", color: "#2f6db3" })).id, persoon = (await doe("GET", "/api/sharing/people"))[0].address;
  const a = (await doe("POST", "/api/events", { calendar_id: agenda, title: "Eten", start: morgen, end: morgen + UUR })).id; await doe("POST", "/api/sharing", { kind: "calendar", resourceId: agenda, member: persoon, role: "write" }); await samen();
  await anna.doe("POST", `/api/sharing/${(await anna.doe("GET", "/api/sharing"))[0].id}/respond`, { accept: true }); await samen();
  const plek = (await anna.doe("GET", "/api/calendars")).find((c: { name: string }) => c.name === "Samen").id, eten = (await anna.doe("GET", zoek()))[0];
  const film = (await anna.doe("POST", "/api/events", { calendar_id: plek, title: "Film", start: morgen + 5 * UUR, end: morgen + 7 * UUR, location: "Tuschinski" })).id; await anna.doe("PATCH", `/api/events/${eten.id}`, { title: "Eten bij Anna" }); await samen();
  const hier = await doe("GET", `${zoek()}&q=`); assert.deepEqual(titels(hier.filter((e: { calendar_id: number }) => e.calendar_id === agenda)), ["Eten bij Anna", "Film"]); assert.equal(hier.find((e: { title: string }) => e.title === "Film").location, "Tuschinski");
  // Nog eens bijwerken verandert niets: geen dubbele afspraken, en de korte vraag is genoeg.
  await samen(); await samen(); assert.equal((await doe("GET", zoek())).filter((e: { calendar_id: number }) => e.calendar_id === agenda).length, 2); assert.ok((await anna.sql("SELECT merk FROM verbonden_delingen WHERE stand = 'ja'"))[0].merk);
  // Allebei tegelijk: eerst Rene, dan Anna.
  await doe("PATCH", `/api/events/${a}`, { title: "Eten om zes uur" }); await new Promise((r) => setTimeout(r, 15)); await anna.doe("PATCH", `/api/events/${eten.id}`, { title: "Eten om zeven uur" }); await samen();
  assert.equal((await doe("GET", `/api/events/${a}`)).title, "Eten om zeven uur"); assert.equal((await anna.doe("GET", `/api/events/${eten.id}`)).title, "Eten om zeven uur");
  await anna.doe("PATCH", `/api/events/${eten.id}`, { title: "Anna eerst" }); await new Promise((r) => setTimeout(r, 15)); await doe("PATCH", `/api/events/${a}`, { title: "Rene laatst" }); await samen();
  assert.equal((await anna.doe("GET", `/api/events/${eten.id}`)).title, "Rene laatst");
  await anna.doe("DELETE", `/api/events/${film}`); await samen(); assert.deepEqual(titels((await doe("GET", zoek())).filter((e: { calendar_id: number }) => e.calendar_id === agenda)), ["Rene laatst"]);
  // Een afspraak met gasten wijzigt alleen de cloud waar hij staat.
  db.prepare("INSERT INTO event_guests (event_id, user_id, address) VALUES (?, 1, 'gast@buiten.test')").run(a); await anna.doe("DELETE", `/api/events/${eten.id}`); await samen(); await samen();
  assert.equal((await doe("GET", `/api/events/${a}`)).title, "Rene laatst"); assert.deepEqual(titels(await anna.doe("GET", zoek())), ["Rene laatst"]);
  // Alleen nog bekijken: Anna kan er niets meer in wijzigen, en hoeft niet opnieuw ja te zeggen.
  await doe("POST", "/api/sharing", { kind: "calendar", resourceId: agenda, member: persoon, role: "read" }); await samen(); await samen();
  assert.equal((await anna.doe("GET", "/api/calendars")).find((c: { name: string }) => c.name === "Samen").role, "read"); assert.equal((await doe("GET", "/api/sharing"))[0].status, "accepted");
  // Anna stopt er zelf mee.
  await anna.doe("DELETE", `/api/sharing/${(await anna.doe("GET", "/api/calendars")).find((c: { name: string }) => c.name === "Samen").shareId}`); await samen();
  assert.equal((await doe("GET", "/api/sharing"))[0].status, "declined"); assert.deepEqual(titels(await anna.doe("GET", zoek())), []); assert.equal((await doe("GET", `/api/events/${a}`)).title, "Rene laatst");
});

test("een takenlijst: afvinken en toevoegen vanaf beide kanten, en weggooien gaat naar de prullenbak", async () => {
  const lijst = (await doe("POST", "/api/taken/lijsten", { naam: "Verhuizen" })).id, persoon = (await doe("GET", "/api/sharing/people"))[0].address, t1 = (await doe("POST", "/api/taken", { titel: "Dozen", lijst, notitie: "Twintig" })).id; await doe("POST", "/api/taken", { titel: "Niet in de lijst" });
  await doe("POST", "/api/sharing", { kind: "tasklist", resourceId: lijst, member: persoon, role: "write" }); await samen(); await anna.doe("POST", `/api/sharing/${(await anna.doe("GET", "/api/sharing"))[0].id}/respond`, { accept: true }); await samen();
  const daar = (await anna.doe("GET", "/api/taken/lijsten")).lijsten?.find((l: { naam: string }) => l.naam === "Verhuizen") ?? (await anna.doe("GET", "/api/taken/lijsten")).find((l: { naam: string }) => l.naam === "Verhuizen");
  const taken = async (c: { doe: typeof anna.doe }, l: number, klaar = "") => (await c.doe("GET", `/api/taken?lijst=${l}${klaar}`)).items.map((t: { titel: string }) => t.titel).sort();
  assert.deepEqual(await taken(anna, daar.id), ["Dozen"]); const [d] = (await anna.doe("GET", `/api/taken?lijst=${daar.id}`)).items;
  await anna.doe("POST", "/api/taken", { titel: "Busje huren", lijst: daar.id, datum: "2027-03-01" }); await anna.doe("POST", `/api/taken/${d.id}/klaar`, { klaar: true }); await samen(); await samen();
  assert.deepEqual([await taken({ doe }, lijst), await taken({ doe }, lijst, "&klaar=1")], [["Busje huren"], ["Dozen"]]); const [busje] = (await doe("GET", `/api/taken?lijst=${lijst}`)).items; assert.equal(busje.datum, "2027-03-01");
  await doe("PATCH", `/api/taken/${busje.id}`, { titel: "Busje huren bij Kees" }); await doe("POST", `/api/taken/${t1}/klaar`, { klaar: false }); await samen(); assert.deepEqual(await taken(anna, daar.id), ["Busje huren bij Kees", "Dozen"]);
  await anna.doe("DELETE", `/api/taken/${d.id}`); await samen(); assert.deepEqual(await taken({ doe }, lijst), ["Busje huren bij Kees"]); assert.ok(db.prepare("SELECT deleted_at FROM tasks WHERE id = ?").pluck().get(t1), "bij Rene in de prullenbak"); purgeTaken();
  await doe("DELETE", `/api/taken/lijsten/${lijst}`); await samen(); assert.equal((await anna.sql("SELECT COUNT(*) AS n FROM verbonden_delingen"))[0].n, 0, "de lijst is weg, dus het delen ook");
});

test("wie we niet kennen komt er niet in, en een kennis alleen bij wat er met hem gedeeld is", async () => {
  const agenda = (await doe("GET", "/api/calendars"))[0].id, persoon = (await doe("GET", "/api/sharing/people"))[0].address, { id } = await doe("POST", "/api/sharing", { kind: "calendar", resourceId: agenda, member: persoon, role: "read" });
  const kaal = (pad: string, body: object, kop = {}) => fetch(adres + pad, { method: "POST", headers: { "content-type": "application/json", ...kop }, body: JSON.stringify(body) });
  assert.equal((await kaal(`/ocm/met/${annaBijMij}/lijst`, { deling: id })).status, 401); assert.equal((await kaal(`/ocm/met/${crypto.randomUUID()}/lijst`, { deling: id })).status, 404); assert.equal((await kaal("/ocm/shares", { shareWith: "x@y", name: "Spam" })).status, 404);
  for (const pad of ["uitnodiging", "invite-accepted", "shares", "notifications"]) assert.equal((await fetch(`${adres}/ocm/${pad}`, { method: "POST" })).status, 400, `${pad} zonder inhoud`);
  assert.equal((await getekend("lijst", { deling: id })).status, 409, "nog niet aangenomen"); await samen(); await anna.doe("POST", `/api/sharing/${(await anna.doe("GET", "/api/sharing"))[0].id}/respond`, { accept: true }); await samen();
  assert.equal((await getekend("lijst", { deling: id })).status, 200); assert.equal((await getekend("wijzig", { deling: id, dingen: [] })).status, 403); assert.equal((await getekend("lijst", { deling: crypto.randomUUID() })).status, 404); assert.equal((await getekend("stukken", { deling: id, sleutels: [1] })).status, 400);
  assert.deepEqual((await (await getekend("stukken", { deling: id, sleutels: ["bestaat-niet", "taak-1"] })).json()).dingen, [{ sleutel: "bestaat-niet", weg: true }, { sleutel: "taak-1", weg: true }]);
  // Geknoei onderweg: andere inhoud, een ander adres, een andere handtekening.
  for (const knoei of [(_k: unknown, i: string) => i.replace("lijst", "anders").replace("{", '{"x":1,'), (k: Record<string, string>, i: string) => { k.Signature = k.Signature.replace(/:(.)/, (_m, c) => `:${c === "A" ? "B" : "A"}`); return i; }, (k: Record<string, string>, i: string) => { k["Signature-Input"] = k["Signature-Input"].replace(/created=\d+/, "created=1"); return i; }])
    assert.equal((await getekend("lijst", { deling: id }, { knoei })).status, 401);
  // Een ander in deze cloud kan niets met de kennis van Rene.
  await doe("POST", "/api/users", { name: "Tim", localpart: "tim", password: "tim-wachtwoord-1" }); const tim = (await doe("POST", "/api/login", { user: "tim", password: "tim-wachtwoord-1" })).token, eigen = (await doe("GET", "/api/calendars", undefined, 200, tim))[0].id;
  await doe("POST", "/api/sharing", { kind: "calendar", resourceId: eigen, member: persoon, role: "read" }, 403, tim); assert.deepEqual((await doe("GET", "/api/verbonden", undefined, 200, tim)).mensen, []); await doe("DELETE", `/api/verbonden/${annaBijMij}`, undefined, 404, tim); assert.ok(!(await doe("GET", "/api/sharing/people", undefined, 200, tim)).some((p: { cloud?: string }) => p.cloud));
  // Meer dan twintig onbeantwoorde uitnodigingen gaat niet.
  const nodig = (n: number) => getekend("", { shareWith: `${annaBijMij}@x`, sender: `${ikBijAnna}@y`, providerId: `spam-${n}`, name: `Lijst\u202e ${n}`, shareType: "user", resourceType: "tasklist", protocol: { "eigen-cloud": { permissions: ["read"] } } }, { pad: "/ocm/shares" });
  for (let n = 0; n < 20; n++) assert.equal((await nodig(n)).status, 201); assert.equal((await nodig(21)).status, 429); assert.equal((await doe("GET", "/api/sharing")).filter((s: { status: string }) => s.status === "invited").length, 20); assert.ok(!(await doe("GET", "/api/sharing")).some((s: { name: string }) => s.name.includes("\u202e")));
  assert.equal((await getekend("", { shareWith: `${annaBijMij}@x`, sender: `${ikBijAnna}@y`, providerId: "map", name: "Map", shareType: "user", resourceType: "folder", protocol: { webdav: {} } }, { pad: "/ocm/shares" })).status, 501);
  db.prepare("DELETE FROM verbonden_delingen").run();
});

test("de beheerder zet het uit: meteen dicht, de kopie verdwijnt, en weer aan komt alles terug", async () => {
  const agenda = (await anna.doe("POST", "/api/calendars", { name: "Van Anna" })).id, persoon = (await anna.doe("GET", "/api/sharing/people"))[0].address; await anna.doe("POST", "/api/events", { calendar_id: agenda, title: "Feest", start: morgen, end: morgen + UUR }); await anna.doe("POST", "/api/sharing", { kind: "calendar", resourceId: agenda, member: persoon, role: "write" }); await samen();
  await doe("POST", `/api/sharing/${(await doe("GET", "/api/sharing")).find((s: { status: string }) => s.status === "invited").id}/respond`, { accept: true }); await samen(); assert.ok(titels(await doe("GET", zoek())).includes("Feest"));
  const deling = (await doe("GET", "/api/sharing")).find((s: { beheer: boolean }) => s.beheer).id; await doe("PUT", "/api/beleid", { id: "delen-clouds", stand: "verplicht", waarde: false }); const r = await getekend("lijst", { deling }); assert.deepEqual([r.status, (await r.json()).uit], [403, true]);
  verbondenRonde(); assert.ok(!titels(await doe("GET", zoek())).includes("Feest")); assert.deepEqual((await doe("GET", "/api/sharing/people")).filter((p: { cloud?: string }) => p.cloud), []); await doe("POST", "/api/verbonden/link", undefined, 403);
  await anna.bij(); assert.equal((await anna.doe("GET", "/api/verbonden")).mensen[0].fout, "Daar staat delen met andere clouds uit");
  await doe("PUT", "/api/beleid", { id: "delen-clouds", stand: "vrij" }); await samen(); assert.ok(titels(await doe("GET", zoek())).includes("Feest")); assert.equal((await anna.doe("GET", "/api/verbonden")).mensen[0].fout, null);
});

test("uitzetten werkt ook meteen als er net iets met die cloud loopt", async () => {
  const ziet = () => db.prepare("SELECT COUNT(*) FROM resource_shares WHERE owner_id = (SELECT schaduw FROM verbonden_mensen WHERE id = ?) AND status = 'accepted'").pluck().get(annaBijMij) as number;
  assert.ok(ziet()); const loopt = werkMensBij(annaBijMij); zetBeleid("cloud", { "delen-clouds": { stand: "verplicht", waarde: false } }); verbondenRonde(); assert.equal(ziet(), 0);
  await loopt; verbondenRonde(); assert.equal(ziet(), 0, "wat er nog liep zet het niet terug"); zetBeleid("cloud", { "delen-clouds": null }); await samen(); assert.ok(ziet());
});

test("de verbinding verbreken: hier meteen klaar, en de ander ziet dat het gestopt is", async () => {
  const mijn = (await doe("GET", "/api/calendars"))[0].id; await doe("DELETE", `/api/verbonden/${annaBijMij}`); assert.deepEqual((await doe("GET", "/api/verbonden")).mensen, []); assert.ok(!titels(await doe("GET", zoek())).includes("Feest"));
  for (const t of ["verbonden_mensen", "verbonden_delingen", "verbonden_dingen", "verbonden_uit", "gasten"]) assert.equal(db.prepare(`SELECT COUNT(*) FROM ${t}`).pluck().get(), 0, t);
  assert.equal(db.prepare("SELECT COUNT(*) FROM resource_shares").pluck().get(), 0); assert.ok((await doe("GET", "/api/calendars")).some((c: { id: number }) => c.id === mijn));
  await anna.bij(); const [m] = (await anna.doe("GET", "/api/verbonden")).mensen; assert.deepEqual([m.gestopt, m.deelt, m.krijgt], [true, [], []]); assert.ok((await anna.doe("GET", zoek())).some((e: { title: string }) => e.title === "Feest"), "wat van Anna zelf is blijft");
  await anna.doe("DELETE", `/api/verbonden/${m.id}`); const regels = (await doe("GET", "/api/logboek?groep=mensen&aantal=50")).regels.map((r: { soort: string }) => r.soort); assert.ok(regels.includes("cloud-bij") && regels.includes("cloud-weg"));
});

test("de handtekening: alleen met de goede sleutel, op tijd, en over het hele verzoek", () => {
  zorgSleutel(); const x = openbareSleutel()!, url = "https://cloud.anna.test/ocm/shares", inhoud = '{"a":1}', nu = Date.now(), k = Object.fromEntries(Object.entries(onderteken("cloud.rene.test", "POST", url, inhoud, nu)).map(([n, w]) => [n.toLowerCase(), w]));
  const goed = { methode: "POST", adressen: [url], inhoud: Buffer.from(inhoud), koppen: k, sleutel: x }; assert.equal(klopt(goed, nu), true); assert.equal(klopt({ ...goed, adressen: ["https://oud.test/ocm/shares", url] }, nu), true);
  for (const [wat, anders] of Object.entries({ methode: { methode: "PUT" }, adres: { adressen: ["https://cloud.ander.test/ocm/shares"] }, inhoud: { inhoud: Buffer.from('{"a":2}') }, sleutel: { sleutel: "A".repeat(43) }, zonder: { koppen: {} }, "niet alles getekend": { koppen: { ...k, "signature-input": k["signature-input"].replace(' "content-digest"', "") } } })) assert.equal(klopt({ ...goed, ...anders }, nu), false, wat);
  assert.equal(klopt(goed, nu + 6 * 60_000), false); assert.equal(klopt(goed, nu - 6 * 60_000), false);
});
