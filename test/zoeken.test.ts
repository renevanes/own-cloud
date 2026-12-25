import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "eigen-zoeken-"));
process.env.DATA_DIR = path.join(tmp, "data");
process.env.MAIL_DOMAINS = "zoek.test";
process.env.MAIL_FROM = "owner@zoek.test";
const { buildApp } = await import("../src/server.js");
const { setPassword, createToken } = await import("../src/auth.js");
const { db } = await import("../src/db.js");
const { storeRawMessage } = await import("../src/mail/store.js");
const { zoekbron } = await import("../src/zoeken.js");
let app: Awaited<ReturnType<typeof buildApp>>, owner: string, member: string, memberId: number;
const call = (method: string, url: string, payload?: unknown, token = owner) => app.inject({ method: method as any, url, payload: payload as any, headers: { authorization: `Bearer ${token}` } });
const ok = (r: any, code = 200) => { assert.equal(r.statusCode, code, r.body); return r.json(); };
const zoek = async (q: string, token = owner, extra = "") => ok(await call("GET", `/api/zoeken?q=${encodeURIComponent(q)}${extra}`, undefined, token)).groepen as any[];
/** { soort: [titels] } van alles wat gevonden is; de schermen en instellingen hebben hun eigen proef. */
const vind = async (q: string, token = owner) => Object.fromEntries((await zoek(q, token)).filter((g) => g.totaal && g.soort !== "instellingen").map((g) => { assert.ok(!g.fout); return [g.soort, g.items.map((i: any) => i.titel)]; }));
const mail = (userId: number, subject: string, text: string, folder: any = "inbox") => storeRawMessage(Buffer.from(`From: Anna <anna@buiten.test>\r\nTo: x@zoek.test\r\nSubject: ${subject}\r\nMessage-ID: <${Math.random()}@t>\r\nContent-Type: text/plain; charset=utf-8\r\n\r\n${text}`), { userId, folder });
const foto = (userId: number, filename: string) => Number(db.prepare("INSERT INTO photos (sha256, path, filename, mime, taken_at, added, size, user_id) VALUES (?,?,?,'image/jpeg',?,1,1,?)").run(`${filename}-${userId}`, `x/${filename}`, filename, Date.now(), userId).lastInsertRowid);
const deel = async (kind: string, resourceId: number) => { const { id } = ok(await call("POST", "/api/sharing", { kind, resourceId, member: "member", role: "read" })); return { id, neemAan: async () => ok(await call("POST", `/api/sharing/${id}/respond`, { accept: true }, member)) }; };

before(async () => {
  app = await buildApp(); setPassword("long-test-password"); owner = createToken();
  memberId = ok(await call("POST", "/api/users", { name: "Member", localpart: "member", password: "member-password", invite: false })).user.id;
  member = ok(await call("POST", "/api/login", { user: "member", password: "member-password" })).token;
});
after(async () => { await app.close(); db.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

test("één zoekwoord vindt mail, agenda, contact, foto en bestand; zonder accenten en hoofdletters, en alle woorden moeten kloppen", async () => {
  const dag = Date.now() + 864e5;
  await mail(1, "Café Zomerlust", "tot dan"); await mail(1, "Zomerlust oud", "weg", "trash"); await mail(1, "Zomerlust spam", "weg", "spam");
  ok(await call("POST", "/api/events", { title: "Eten bij ZOMERLUST", location: "Café aan zee", start: dag, end: dag + 36e5 }));
  ok(await call("POST", "/api/contacts", { name: "Zomerlust café", email: "info@zomerlust.test", phone: "06-1234 5678" }));
  ok(await call("POST", "/api/bestanden/map", { naam: "Zomerlust Café" }));
  const id = foto(1, "IMG_1.jpg"); ok(await call("PUT", `/api/photos/${id}/tags`, { tags: ["zomerlust", "café"] }));
  assert.deepEqual(await vind("cafe zomerlust"), { contacten: ["Zomerlust café"], mail: ["Café Zomerlust"], agenda: ["Eten bij ZOMERLUST"], bestanden: ["Zomerlust Café"], fotos: ["IMG_1.jpg"] });
  assert.deepEqual(await vind("zomerlust bestaatniet"), {});
  assert.deepEqual(await vind("0612345678"), { contacten: ["Zomerlust café"] });
});

test("vreemde tekens geven geen fout en zijn geen jokerteken", async () => {
  for (const q of ["", "a", "%", "\"", "\" OR 1", "a\"b*", "NEAR(", "zomer%", "_____", "'; --", "-", "🙂🙂", "\u0000\u0000x"]) for (const g of await zoek(q)) assert.ok(!g.fout, `${q}: ${g.soort}`);
  assert.deepEqual(await vind("zomer%lust"), {});
  ok(await call("GET", "/api/zoeken?q=zomer&soort=geheim"), 400);
  ok(await call("GET", `/api/zoeken?q=${"a".repeat(201)}`), 400);
  assert.equal((await app.inject({ url: "/api/zoeken?q=zomerlust" })).statusCode, 401);
});

test("een ander vindt niets van jou, en gedeeld pas na aannemen en tot je stopt met delen", async () => {
  assert.deepEqual(await vind("zomerlust", member), {});
  const agenda = ok(await call("POST", "/api/calendars", { name: "Gezin" })).id, start = Date.now() + 864e5;
  ok(await call("POST", "/api/events", { title: "Kwartet samen", calendar_id: agenda, start, end: start + 36e5 }));
  ok(await call("POST", "/api/events", { title: "Kwartet geheim", start, end: start + 36e5 }));
  const album = ok(await call("POST", "/api/albums", { name: "Kwartet" })).id, samen = foto(1, "kwartet-samen.jpg"); foto(1, "kwartet-geheim.jpg");
  ok(await call("POST", `/api/albums/${album}/photos`, { photo_ids: [samen] }));
  const boven = ok(await call("POST", "/api/bestanden/map", { naam: "Privémap" })).id, map = ok(await call("POST", "/api/bestanden/map", { naam: "Muziek", map: boven })).id;
  const diep = ok(await call("POST", "/api/bestanden/map", { naam: "Kwartet samen", map })).id, weg = ok(await call("POST", "/api/bestanden/map", { naam: "Kwartet weggegooid", map })).id;
  ok(await call("POST", "/api/bestanden/map", { naam: "Kwartet geheim", map: boven })); ok(await call("DELETE", `/api/bestanden/${weg}`));

  const delen = [await deel("calendar", agenda), await deel("album", album), await deel("file", map)];
  assert.deepEqual(await vind("kwartet", member), {}, "een uitnodiging alleen is niet genoeg");
  for (const d of delen) await d.neemAan();
  assert.deepEqual(await vind("kwartet", member), { agenda: ["Kwartet samen"], bestanden: ["Kwartet samen"], albums: ["Kwartet"], fotos: ["kwartet-samen.jpg"] });
  assert.deepEqual(await vind("geheim", member), {});
  const file = (await zoek("kwartet", member, "&soort=bestanden"))[0].items[0];
  assert.deepEqual([file.id, file.map, file.sub], [diep, map, "in Muziek · van Rene".replace("Rene", file.sub.split("van ")[1])]);
  assert.ok(!JSON.stringify(file).includes("Privémap"), "wat boven de gedeelde map zit blijft onbekend");
  const root = (await zoek("muziek", member, "&soort=bestanden"))[0].items[0]; assert.deepEqual([root.id, root.map, root.los], [map, null, true]);
  assert.deepEqual(await vind("Privémap", member), {});
  // Wat gevonden wordt, kan ook echt geopend worden.
  ok(await call("GET", `/api/bestanden/${file.id}`, undefined, member)); ok(await call("GET", `/api/photos/${samen}`, undefined, member));
  for (const d of delen) ok(await call("DELETE", `/api/sharing/${d.id}`));
  assert.deepEqual(await vind("kwartet", member), {});
});

test("namen van personen en albums van een ander lekken niet via een gedeelde foto", async () => {
  const p = foto(1, "strand.jpg"), album = ok(await call("POST", "/api/albums", { name: "Vrij" })).id, prive = ok(await call("POST", "/api/albums", { name: "Verrassing" })).id;
  for (const a of [album, prive]) ok(await call("POST", `/api/albums/${a}/photos`, { photo_ids: [p] }));
  const pe = Number(db.prepare("INSERT INTO face_people (user_id, name, created) VALUES (1,'Annemiek',1)").run().lastInsertRowid);
  db.prepare("INSERT INTO faces (photo_id,user_id,x,y,w,h,score,embedding,person_id,created) VALUES (?,1,0,0,1,1,1,'',?,1)").run(p, pe);
  await (await deel("album", album)).neemAan();
  assert.deepEqual([await vind("annemiek"), await vind("verrassing"), await vind("vrij", member)], [{ fotos: ["strand.jpg"] }, { albums: ["Verrassing"], fotos: ["strand.jpg"] }, { albums: ["Vrij"], fotos: ["strand.jpg"] }]);
  assert.deepEqual([await vind("annemiek", member), await vind("verrassing", member)], [{}, {}]);
  ok(await call("DELETE", `/api/photos/${p}`)); assert.deepEqual([await vind("strand"), await vind("strand", member)], [{}, {}], "prullenbak telt niet mee");
});

test("instellingen: bovenaan als de naam klopt, met de weg erheen, en voor een ander alleen wat die zelf kan", async () => {
  const groepen = await zoek("stille uren"), [r] = groepen[0].items; assert.equal(groepen[0].soort, "instellingen");
  assert.deepEqual([r.titel, r.naar], ["Stille uren", "#instellingen/meldingen"]); assert.match(r.sub, /Meldingen/); assert.ok(r.plek.length);
  const en = ok(await app.inject({ url: "/api/zoeken?q=quiet%20hours", headers: { authorization: `Bearer ${owner}`, "accept-language": "en" } })).groepen[0]; assert.equal(en.items[0].titel, "Quiet hours");
  const van = async (t: string) => (await zoek("server", t, "&soort=instellingen"))[0].totaal as number; // het totaal: een bladzijde houdt bij 60 op
  assert.ok(await van(owner) > await van(member));
});

test("agenda: eerst wat komt, een herhaling met de eerstvolgende keer, daarna wat is geweest; bladeren telt door", async () => {
  const u = 36e5, d = 864e5, nu = Date.now(), ev = (title: string, start: number, rrule?: string) => call("POST", "/api/events", { title, start, end: start + u, rrule }).then((r) => ok(r));
  await ev("Fluitles oud", nu - 30 * d); await ev("Fluitles ver", nu + 20 * d); await ev("Fluitles wekelijks", nu - 70 * d - 2 * u, "FREQ=WEEKLY"); await ev("Fluitles gisteren", nu - d);
  const g = (await zoek("fluitles", owner, "&soort=agenda"))[0];
  assert.deepEqual(g.items.map((i: any) => i.titel), ["Fluitles wekelijks", "Fluitles ver", "Fluitles gisteren", "Fluitles oud"]);
  assert.ok(g.items[0].datum > nu && g.items[0].datum < nu + 8 * d);
  const blad = (await zoek("fluitles", owner, "&soort=agenda&aantal=2&vanaf=2"))[0]; assert.equal(blad.totaal, 4); assert.deepEqual(blad.items.map((i: any) => i.titel), ["Fluitles gisteren", "Fluitles oud"]);
});

test("een nieuw onderdeel kan zich aanmelden, en een bron die hapert houdt de rest niet tegen", async () => {
  zoekbron({ soort: "proef", titel: "Proef", icoon: "tekst", zoek: (me, woorden) => ({ totaal: 1, items: [{ id: 1, titel: `${me} ${woorden.join("+")}`, naar: "#proef/1" }] }) });
  assert.deepEqual(await vind("Één twee", member), { proef: [`${memberId} een+twee`] });
  zoekbron({ soort: "proef", titel: "Proef", icoon: "tekst", zoek: () => { throw new Error("stuk"); } });
  const g = await zoek("zomerlust"); assert.ok(g.find((x) => x.soort === "proef").fout); assert.ok(g.find((x) => x.soort === "mail").totaal);
});
