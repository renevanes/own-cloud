/** Losse dingen naar een andere omgeving: zoeken, verplaatsen, kopiëren, terugzetten en voorstellen (src/omgevingen/kiezen.ts, breng.ts, gesprek.ts, ideeen.ts). */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "omgeving-los-"));
Object.assign(process.env, { DATA_DIR: tmp, MAIL_DOMAINS: "huis.test", MAIL_FROM: "rene@huis.test", SESSION_SECRET: "geheim-voor-de-test" });
const { buildApp } = await import("../src/server.js");
const { setPassword, createToken } = await import("../src/auth.js");
const { db } = await import("../src/db.js");
const { deliverInbound, withEnvelope } = await import("../src/mail/inbound.js");
const { runtime } = await import("../src/cluster/runtime.js");
const { ruimVerplaatst } = await import("../src/omgevingen/breng.js");
const { automatischRonde } = await import("../src/automatisch/uitvoeren.js");

let app: Awaited<ReturnType<typeof buildApp>>, rene = "", sanne = "", sanneId = 0, prive = 0, werk = 0, club = 0;
const doe = async (method: string, url: string, payload?: unknown, code = 200, token = rene) => { const r = await app.inject({ method: method as "GET", url, payload: payload as never, headers: { authorization: `Bearer ${token}` } }); assert.equal(r.statusCode, code, `${method} ${url}: ${r.body}`); return r.body ? r.json() : null; };
const breng = async (naar: number, soort: string, ids: (number | string)[], extra = {}) => (await doe("POST", `/api/omgevingen/${naar}/breng`, { keuze: [{ soort, ids }], ...extra })).verplaatst as { id: string; aantal: Record<string, number>; over: { reden: string; aantal: number }[] };
const terug = async (id: string) => (await doe("POST", `/api/omgevingen/verplaatst/${id}/terug`)).verplaatst;
const lijst = async (o: number, soort: string, q = "") => (await doe("GET", `/api/omgevingen/${o}/los?soort=${soort}${q && `&${q}`}`)).items as { id: number | string; titel: string; sub?: string; vast?: boolean; in?: string }[];
const titels = async (o: number, soort: string, q = "") => (await lijst(o, soort, q)).map((x) => x.titel);
let n = 0;
const mail = async (onderwerp: string, van: string, o: { aan?: string; op?: string } = {}) => (await deliverInbound(withEnvelope(Buffer.from([`Message-ID: <l${++n}@x.test>`, ...(o.op ? [`In-Reply-To: <${o.op}>`, `References: <${o.op}>`] : []), `Date: ${new Date(Date.now() - 36e5 + n * 1000).toUTCString()}`, `From: ${van}`, `To: ${o.aan ?? "rene@huis.test"}`, `Subject: ${onderwerp}`, "", "Dag"].join("\r\n")), [o.aan ?? "rene@huis.test"])), db.prepare("SELECT MAX(id) FROM messages").pluck().get() as number);
const inbox = async (q: string) => (await doe("GET", `/api/mail/messages?folder=inbox&${q}`)).map((m: { subject: string }) => m.subject) as string[];
const ongelezen = async (q: string) => (await doe("GET", `/api/mail/folders?${q}`)).folders.find((f: { folder: string }) => f.folder === "inbox").unread as number;

before(async () => {
  app = await buildApp(); setPassword("een-lang-wachtwoord"); rene = createToken();
  await doe("POST", "/api/omgevingen/begin"); club = (await doe("POST", "/api/omgevingen", { naam: "Club", soort: "samenwerking", kleur: "#2f6db3" })).id;
  const alle = (await doe("GET", "/api/omgevingen")).lijst as { id: number; naam: string }[]; prive = alle[0].id; werk = alle.find((o) => o.naam === "Werk")!.id;
  sanneId = (await doe("POST", "/api/users", { name: "Sanne", localpart: "sanne", password: "Sanne-wachtwoord", invite: false })).user.id; sanne = (await doe("POST", "/api/login", { user: "sanne", password: "Sanne-wachtwoord" })).token;
});
after(async () => { await app.close(); db.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

test("een mailgesprek hoort in een andere omgeving, ook wat er later bij komt, en blijft in zijn postvak", async () => {
  await mail("Etentje", "Oma <oma@thuis.test>"); const id = await mail("Offerte dak", "Piet <piet@acme.test>"); await mail("Re: Offerte dak", "Piet <piet@acme.test>", { op: `l${n}@x.test` });
  assert.deepEqual([await inbox(`omgeving=${prive}`), await inbox(`omgeving=${werk}`)], [["Re: Offerte dak", "Offerte dak", "Etentje"], []]);
  const uit = await breng(werk, "bericht", [id]); assert.deepEqual([uit.aantal, uit.over], [{ bericht: 1 }, []]);
  assert.deepEqual([await inbox(`omgeving=${prive}`), await inbox(`omgeving=${werk}`)], [["Etentje"], ["Re: Offerte dak", "Offerte dak"]]);
  assert.deepEqual([await ongelezen(`omgeving=${prive}`), await ongelezen(`omgeving=${werk}`), await ongelezen("postvak=alle")], [1, 2, 3]);
  assert.equal((await inbox("")).length, 3, "in het postvak zelf, zonder omgeving, staat alles nog"); assert.equal((await inbox(`postvak=1&omgeving=${werk}`)).length, 2, "één postvak binnen een omgeving"); assert.equal((await inbox(`postvak=alle&omgeving=${werk}`)).length, 2);
  const m = await doe("GET", `/api/mail/messages/${id}`); assert.equal(m.omgeving, werk); assert.equal((await doe("GET", "/api/mail/messages?folder=inbox")).find((x: { id: number }) => x.id === id).omgeving, werk);
  await mail("Re: Offerte dak", "Piet <piet@acme.test>", { op: `l${n}@x.test` }); assert.equal((await inbox(`omgeving=${werk}`)).length, 3, "een nieuw antwoord gaat mee");
  assert.equal((await doe("GET", `/api/zoeken?q=offerte&omgeving=${prive}`)).groepen.find((g: { soort: string }) => g.soort === "mail")?.totaal ?? 0, 0);
  // Verhuist het postvak naar Werk, dan hoort alles daar; het gesprek houdt zijn eigen plek.
  await doe("PUT", `/api/omgevingen/${club}/dingen`, { soort: "postvak", ids: [1] }); assert.deepEqual([await inbox(`omgeving=${club}`), (await inbox(`omgeving=${werk}`)).length], [["Etentje"], 3]); await doe("PUT", `/api/omgevingen/${prive}/dingen`, { soort: "postvak", ids: [1] });
  assert.deepEqual(await terug(uit.id), { terug: 1, blijft: 0 }); assert.equal((await inbox(`omgeving=${prive}`)).length, 4); assert.equal(db.prepare("SELECT COUNT(*) FROM omgeving_plek WHERE soort = 'gesprek'").pluck().get(), 0);
  await doe("POST", `/api/omgevingen/verplaatst/${uit.id}/terug`, undefined, 409); await doe("POST", `/api/omgevingen/${werk}/breng`, { keuze: [{ soort: "bericht", ids: [id] }], kopie: true }, 400);
});

test("alles van een bedrijf tegelijk: zoeken op @bedrijf, op tijd, met een uitzondering", async () => {
  const q = encodeURIComponent("@acme.test"), telling = await doe("GET", `/api/omgevingen/${prive}/los/telling?q=${q}`); assert.deepEqual([telling.bericht, telling.afspraak, telling.foto], [1, 0, 0]);
  const los = await mail("Factuur", "Els <els@acme.test>"); await mail("Reclame", "x@anders.test"); assert.deepEqual((await titels(prive, "bericht", `q=${q}`)).length, 2); assert.deepEqual(await titels(prive, "bericht", "q=reclame"), ["Reclame"]);
  assert.deepEqual(await titels(prive, "bericht", `tot=${Date.now() - 864e5}`), []);
  const uit = (await doe("POST", `/api/omgevingen/${werk}/breng`, { van: prive, filter: { q: "@acme.test" }, keuze: [{ soort: "bericht", alles: true, niet: [los] }], voortaan: "@acme.test" })).verplaatst; assert.deepEqual(uit.aantal, { bericht: 1 });
  assert.ok((await inbox(`omgeving=${prive}`)).includes("Factuur")); await doe("POST", `/api/omgevingen/${werk}/breng`, { keuze: [{ soort: "bericht", alles: true }] }, 400);
  // Voortaan: nieuwe mail van dat bedrijf gaat vanzelf naar Werk, andere niet. Nog eens kiezen maakt geen tweede regel.
  await mail("Nieuwe klus", "Els <els@acme.test>"); await mail("Hoi", "oma@thuis.test"); await automatischRonde(); assert.ok((await inbox(`omgeving=${werk}`)).includes("Nieuwe klus")); assert.ok((await inbox(`omgeving=${prive}`)).includes("Hoi"));
  // Zet je zo'n gesprek daarna zelf terug, dan laat de regel het daar, ook als er een antwoord op komt.
  const klus = db.prepare("SELECT id, message_id FROM messages WHERE subject = 'Nieuwe klus'").get() as { id: number; message_id: string }; await breng(prive, "bericht", [klus.id]); await mail("Re: Nieuwe klus", "Els <els@acme.test>", { op: klus.message_id.replace(/[<>]/g, "") }); await automatischRonde(); assert.ok((await inbox(`omgeving=${prive}`)).includes("Re: Nieuwe klus"));
  await doe("POST", `/api/omgevingen/${club}/breng`, { keuze: [{ soort: "bericht", ids: [los] }], voortaan: "@ACME.test" }); const { regels } = await doe("GET", "/api/automatisch"); assert.equal(regels.length, 1); assert.deepEqual(regels[0].dan, [{ soort: "omgeving", omgeving: club }]);
  await doe("POST", "/api/automatisch", { naam: "x", als: { soort: "taak", naam: "x" }, dan: [{ soort: "omgeving", omgeving: werk }] }, 400); await doe("POST", "/api/automatisch", { naam: "x", als: { soort: "mail", voorwaarden: [{ field: "from", pattern: "x" }] }, dan: [{ soort: "omgeving", omgeving: 999 }] }, 400);
});

test("ook in een gedeeld postvak zet een regel mail op de goede plek, alleen voor jezelf", async () => {
  const info = (await doe("POST", "/api/postvakken", { name: "Info", localpart: "info", members: [1, sanneId] })).id;
  await mail("Vraag aan info", "Els <els@acme.test>", { aan: "info@huis.test" }); await automatischRonde();
  assert.deepEqual(await inbox(`postvak=${info}&omgeving=${club}`), ["Vraag aan info"]); assert.equal(db.prepare("SELECT COUNT(*) FROM omgeving_plek WHERE user_id = ?").pluck().get(sanneId), 0);
  const [r] = (await doe("GET", "/api/automatisch")).regels; await doe("DELETE", `/api/automatisch/${r.id}`);
});

test("afspraken: een reeks gaat als geheel, een kopie heeft geen gasten, en terug kan zolang je er niets aan deed", async () => {
  const agenda = (await doe("GET", "/api/calendars"))[0].id, zet = db.prepare("INSERT INTO events (calendar_id, user_id, uid, title, start, end, rrule, updated) VALUES (?,1,?,?,?,?,?,1)"), nu = Date.now();
  const e = Number(zet.run(agenda, "reeks", "Overleg Acme", nu, nu + 36e5, "FREQ=WEEKLY").lastInsertRowid), keer = Number(zet.run(agenda, `reeks#${nu + 7 * 864e5}`, "Overleg Acme later", nu, nu + 36e5, null).lastInsertRowid);
  assert.deepEqual(await titels(prive, "afspraak"), ["Overleg Acme"]); db.prepare("INSERT INTO event_guests (event_id, user_id, address) VALUES (?, 1, 'piet@acme.test')").run(e); assert.deepEqual(await titels(prive, "afspraak", "q=%40acme.test"), ["Overleg Acme"]);
  const uit = await breng(werk, "afspraak", [keer]); assert.deepEqual(uit.aantal, { afspraak: 1 }); assert.deepEqual([await titels(prive, "afspraak"), await titels(werk, "afspraak")], [[], ["Overleg Acme"]]);
  const waar = () => db.prepare("SELECT DISTINCT calendar_id FROM events WHERE uid LIKE 'reeks%'").pluck().all(); assert.equal(waar().length, 1); assert.notDeepEqual(waar(), [agenda]);
  assert.deepEqual(await terug(uit.id), { terug: 1, blijft: 0 }); assert.deepEqual(waar(), [agenda]);
  const kopie = await breng(werk, "afspraak", [e], { kopie: true }); assert.deepEqual([await titels(prive, "afspraak"), await titels(werk, "afspraak")], [["Overleg Acme"], ["Overleg Acme"]]);
  assert.equal(db.prepare("SELECT COUNT(*) FROM events WHERE title LIKE 'Overleg%'").pluck().get(), 4); assert.equal(db.prepare("SELECT COUNT(*) FROM event_guests").pluck().get(), 1);
  assert.deepEqual(await terug(kopie.id), { terug: 1, blijft: 0 }); assert.equal(db.prepare("SELECT COUNT(*) FROM events WHERE title LIKE 'Overleg%'").pluck().get(), 2);
  const k2 = await breng(werk, "afspraak", [e], { kopie: true }); db.prepare("UPDATE events SET title = 'Zelf gewijzigd', updated = updated + 5 WHERE calendar_id <> ? AND uid NOT LIKE '%#%'").run(agenda); assert.deepEqual(await terug(k2.id), { terug: 0, blijft: 1 }); assert.deepEqual(await titels(werk, "afspraak"), ["Zelf gewijzigd"]);
});

test("taken en contacten komen in een lijst en adresboek van die omgeving, of waar je zelf kiest", async () => {
  const t = (await doe("POST", "/api/taken", { titel: "Offerte maken" })).id, c = (await doe("POST", "/api/contacts", { name: "Piet Acme", email: "piet@acme.test" })).id;
  const ut = await breng(werk, "taak", [t]), uc = await breng(werk, "contact", [c]); assert.deepEqual([await titels(werk, "taak"), await titels(werk, "contact"), await titels(prive, "taak"), await titels(prive, "contact")], [["Offerte maken"], ["Piet Acme"], [], []]);
  assert.deepEqual(await titels(werk, "contact", "q=%40acme.test"), ["Piet Acme"]);
  const ander = (await doe("POST", "/api/taken/lijsten", { naam: "Clubklus" })).id; await doe("PUT", `/api/omgevingen/${club}/dingen`, { soort: "takenlijst", ids: [ander] });
  await doe("POST", `/api/omgevingen/${werk}/breng`, { keuze: [{ soort: "taak", ids: [t] }], plek: { taak: ander } }, 400); // die lijst hoort bij Club
  await breng(club, "taak", [t], { plek: { taak: ander } }); assert.equal(db.prepare("SELECT list_id FROM tasks WHERE id = ?").pluck().get(t), ander); assert.deepEqual(await terug(ut.id), { terug: 0, blijft: 1 }, "intussen zelf ergens anders neergezet");
  assert.deepEqual(await terug(uc.id), { terug: 1, blijft: 0 }); const kopie = await breng(werk, "contact", [c], { kopie: true }); const [nieuw] = await lijst(werk, "contact"); assert.notEqual(nieuw.id, c); assert.deepEqual(await titels(prive, "contact"), ["Piet Acme"]);
  assert.match(db.prepare("SELECT vcard FROM contacts WHERE id = ?").pluck().get(nieuw.id) as string, new RegExp(`UID:${nieuw.id}[^]*piet@acme.test`)); assert.deepEqual(await terug(kopie.id), { terug: 1, blijft: 0 }); assert.deepEqual(await titels(werk, "contact"), []);
  const kt = await breng(werk, "taak", [t], { kopie: true }); assert.deepEqual(await titels(werk, "taak"), ["Offerte maken"]); await terug(kt.id); assert.deepEqual(await titels(werk, "taak"), []);
});

test("bestanden: uit een map halen, in een map zetten, een map met alles erin, en precies terug", async () => {
  const map = async (naam: string, ouder?: number) => (await doe("POST", "/api/bestanden/map", { naam, map: ouder })).id as number, waar = (id: number) => db.prepare("SELECT parent_id FROM files WHERE id = ?").pluck().get(id);
  const klant = await map("Klant"), jaar = await map("2026", klant), bon = await map("Bonnen", jaar), doel = await map("Dossier"); await doe("PUT", `/api/omgevingen/${werk}/dingen`, { soort: "bestand", ids: [doel] });
  assert.deepEqual(await titels(prive, "bestand"), ["Klant"]); assert.deepEqual((await lijst(prive, "bestand", "q=bonnen")).map((f) => [f.titel, f.in]), [["Bonnen", "Klant / 2026"]]);
  const a = await breng(werk, "bestand", [jaar]); assert.equal(waar(jaar), null); assert.deepEqual(await titels(werk, "bestand"), ["2026", "Dossier"]); assert.equal(waar(bon), jaar);
  assert.deepEqual(await terug(a.id), { terug: 1, blijft: 0 }); assert.equal(waar(jaar), klant); assert.deepEqual(await titels(werk, "bestand"), ["Dossier"]);
  const b = await breng(werk, "bestand", [klant, bon], { plek: { bestand: doel } }); assert.deepEqual(b.aantal, { bestand: 1 }, "Bonnen zit in Klant en gaat al mee"); assert.deepEqual([waar(klant), waar(bon)], [doel, jaar]); assert.deepEqual(await titels(prive, "bestand"), []);
  await terug(b.id); assert.equal(waar(klant), null); assert.deepEqual(await titels(prive, "bestand"), ["Klant"]);
  const k = await breng(werk, "bestand", [klant], { kopie: true }); assert.deepEqual(await titels(werk, "bestand"), ["Dossier", "Klant (2)"]); assert.equal(db.prepare("SELECT COUNT(*) FROM files WHERE name = 'Bonnen' AND deleted_at IS NULL").pluck().get(), 2); assert.deepEqual(await terug(k.id), { terug: 1, blijft: 0 }); assert.deepEqual(await titels(werk, "bestand"), ["Dossier"]);
  await doe("POST", `/api/omgevingen/${werk}/breng`, { keuze: [{ soort: "bestand", ids: [jaar] }], plek: { bestand: klant } }, 400);
  const fout = await breng(werk, "bestand", [doel, 9999], { plek: { bestand: doel } }); assert.equal(fout.id, null); assert.equal(fout.over.reduce((s, x) => s + x.aantal, 0), 2);
});

test("notities, foto's en albums", async () => {
  const noot = (await doe("POST", "/api/notities", { titel: "Idee" })).id, foto = (id: number) => db.prepare("INSERT INTO photos (id, user_id, filename, mime, size, sha256, path, taken_at, added) VALUES (?,1,?,'image/jpeg',1,?,?,?,1)").run(id, `${id}.jpg`, `s${id}`, `p${id}`, id * 1000); for (let i = 1; i <= 600; i++) foto(i);
  const album = (await doe("POST", "/api/albums", { name: "Bouw" })).id; await doe("POST", `/api/albums/${album}/photos`, { photo_ids: [1, 2] });
  const uit = (await doe("POST", `/api/omgevingen/${werk}/breng`, { van: prive, keuze: [{ soort: "notitie", ids: [noot] }, { soort: "album", ids: [album] }] })).verplaatst; assert.deepEqual(uit.aantal, { notitie: 1, album: 1 }); assert.deepEqual([await titels(werk, "notitie"), await titels(werk, "album"), await titels(werk, "foto")], [["Idee"], ["Bouw"], ["2.jpg", "1.jpg"]]);
  await terug(uit.id); assert.deepEqual([await titels(werk, "notitie"), await titels(werk, "album"), await titels(werk, "foto")], [[], [], []]);
  const veel = (await doe("POST", `/api/omgevingen/${werk}/breng`, { van: prive, keuze: [{ soort: "foto", alles: true, niet: [5] }] })).verplaatst; assert.deepEqual(veel.aantal, { foto: 599 }); assert.deepEqual(await titels(prive, "foto"), ["5.jpg"]);
  const [laatste] = await doe("GET", "/api/omgevingen/verplaatst"); assert.deepEqual([laatste.id, laatste.van, laatste.naar, laatste.aantal, laatste.naam], [veel.id, "Privé", "Werk", { foto: 599 }, ""]);
  await breng(club, "foto", [10]); assert.deepEqual(await terug(veel.id), { terug: 598, blijft: 1 }); assert.deepEqual(await titels(club, "foto"), ["10.jpg"]);
  const k = await breng(werk, "notitie", [noot], { kopie: true }); assert.equal((await titels(prive, "notitie")).length, 1); await terug(k.id); assert.deepEqual(await titels(werk, "notitie"), []);
});

test("wat een ander alleen laat bekijken gaat niet mee, en andermans dingen zijn niet te raken", async () => {
  const agenda = (await doe("POST", "/api/calendars", { name: "Van Sanne", color: "#10b981" }, 200, sanne)).id, nu = Date.now(), e = Number(db.prepare("INSERT INTO events (calendar_id, user_id, uid, title, start, end, updated) VALUES (?,?,'s1','Van Sanne',?,?,1)").run(agenda, sanneId, nu, nu + 1).lastInsertRowid);
  assert.equal((await doe("GET", "/api/omgevingen")).dingen.agenda.some((a: { gedeeld?: boolean }) => a.gedeeld), false);
  const niets = await breng(werk, "afspraak", [e]); assert.deepEqual([niets.id, niets.over], [null, [{ reden: "Dit is er niet meer", aantal: 1 }]]);
  db.prepare("INSERT INTO resource_shares (id, kind, resource_id, owner_id, member_id, role, status, created) VALUES ('d1', 'calendar', ?, ?, 1, 'read', 'accepted', 1)").run(agenda, sanneId); assert.equal((await lijst(prive, "afspraak", "q=sanne"))[0].vast, true); assert.equal((await doe("GET", "/api/omgevingen")).dingen.agenda.find((a: { id: number }) => a.id === agenda).gedeeld, true);
  assert.deepEqual((await breng(werk, "afspraak", [e])).over, [{ reden: "Dit mag je alleen bekijken", aantal: 1 }]); assert.deepEqual((await breng(werk, "afspraak", [e], { kopie: true })).aantal, { afspraak: 1 }, "een kopie mag wel"); assert.equal(db.prepare("SELECT calendar_id FROM events WHERE id = ?").pluck().get(e), agenda);
  const brief = await mail("Voor Sanne", "x@y.test", { aan: "sanne@huis.test" }); assert.equal((await breng(werk, "bericht", [brief])).id, null);
  const foto = Number(db.prepare("INSERT INTO photos (user_id, filename, mime, size, sha256, path, taken_at, added) VALUES (?,'s.jpg','image/jpeg',1,'z','z',1,1)").run(sanneId).lastInsertRowid), noot = (await doe("POST", "/api/notities", { titel: "Geheim" }, 200, sanne)).id, c = (await doe("POST", "/api/contacts", { name: "Sannes vriend" }, 200, sanne)).id, t = (await doe("POST", "/api/taken", { titel: "Sannes taak" }, 200, sanne)).id, f = (await doe("POST", "/api/bestanden/map", { naam: "Sannes map" }, 200, sanne)).id;
  for (const kopie of [false, true]) for (const [soort, id] of [["notitie", noot], ["contact", c], ["taak", t], ["bestand", f]] as const) assert.equal((await breng(werk, soort, [id], { kopie })).id, null, `${soort} ${kopie}`);
  assert.equal((await breng(werk, "foto", [foto])).id, null); const v = (await doe("GET", "/api/omgevingen/verplaatst"))[0].id; await doe("POST", `/api/omgevingen/verplaatst/${v}/terug`, undefined, 409, sanne); await doe("GET", `/api/omgevingen/${prive}/los?soort=foto`, undefined, 404, sanne);
});

test("voorstellen: mail van wie je in Werk kent, tot je het niet meer wilt zien", async () => {
  await doe("PUT", "/api/gebruik", { soort: "zelfstandige" }); await doe("POST", "/api/klanten", { naam: "Bouw BV", adressen: ["@bouw.test"] }); await mail("Bestek", "jan@bouw.test"); await mail("Tekening", "kees@bouw.test");
  const uit = await doe("GET", "/api/omgevingen/ideeen"), idee = uit.find((i: { zoek: string }) => i.zoek === "@bouw.test"); assert.deepEqual(idee, { zoek: "@bouw.test", naam: "Bouw BV", van: prive, naar: werk, aantal: 2 });
  await doe("POST", "/api/omgevingen/ideeen/niet", { zoek: idee.zoek, naar: werk }); assert.ok(!(await doe("GET", "/api/omgevingen/ideeen")).some((i: { zoek: string }) => i.zoek === "@bouw.test"));
});

test("een hele omgeving verhuizen of weghalen neemt losse gesprekken mee, en opruimen haalt alleen weg wat oud is", async () => {
  const id = await mail("Losse vraag", "a@b.test"); await breng(werk, "bericht", [id]); assert.ok((await doe("GET", `/api/omgevingen/${werk}/telling`)).gesprek >= 1);
  await doe("POST", `/api/omgevingen/${werk}/verhuis`, { naar: club }); assert.ok((await inbox(`omgeving=${club}`)).includes("Losse vraag")); await doe("POST", "/api/omgevingen/terug"); assert.ok((await inbox(`omgeving=${werk}`)).includes("Losse vraag"));
  // Hoeveel er ongelezen is, telt per omgeving.
  const vak = (await doe("GET", "/api/postvakken")).own; assert.ok(vak.per[werk] >= 1); assert.equal(vak.per[prive] + vak.per[werk] + (vak.per[club] ?? 0), vak.unread);
  const over = (await doe("GET", "/api/omgevingen/verplaatst")).length; assert.ok(over > 0); await ruimVerplaatst(); assert.equal((await doe("GET", "/api/omgevingen/verplaatst")).length, over);
  db.prepare("DELETE FROM messages WHERE id = ?").run(id); await ruimVerplaatst(Date.now() + 40 * 864e5); assert.deepEqual(await doe("GET", "/api/omgevingen/verplaatst"), []); assert.equal(db.prepare("SELECT COUNT(*) FROM omgeving_verhuis_stap").pluck().get(), 0); assert.ok(!(await inbox(`omgeving=${werk}`)).includes("Losse vraag"));
  await doe("DELETE", `/api/omgevingen/${club}`, { naar: prive }); assert.equal(db.prepare("SELECT COUNT(*) FROM omgeving_plek WHERE omgeving_id = ?").pluck().get(club), 0);
});

test("zolang een server nog bijgewerkt wordt verplaatsen we niets", async () => {
  const was = runtime.featureMissing; runtime.featureMissing = (f) => f === "omgevingen-los-v1";
  try { await doe("POST", `/api/omgevingen/${werk}/breng`, { keuze: [{ soort: "foto", ids: [20] }] }, 503); await doe("GET", `/api/omgevingen/${prive}/los?soort=foto`); } finally { runtime.featureMissing = was; }
});

test("opruimen gaat in stukjes, en alleen gesprekken zonder mail gaan weg", async () => {
  const plek = db.prepare("INSERT INTO omgeving_plek (user_id, soort, ding, omgeving_id) VALUES (1, 'gesprek', ?, ?)"), bericht = db.prepare("INSERT INTO messages (message_id, thread_key, date, user_id) VALUES (?, ?, 1, 1)");
  db.exec("DELETE FROM omgeving_plek WHERE soort = 'gesprek'");
  db.transaction(() => { for (let i = 0; i < 900; i++) { plek.run(`1:<stuk:${i}@x.test>`, werk); if (i % 3) bericht.run(`stuk${i}`, `<stuk:${i}@x.test>`); } })();
  const tel = () => db.prepare("SELECT COUNT(*) FROM omgeving_plek WHERE soort = 'gesprek'").pluck().get();
  const klaar = ruimVerplaatst(); assert.ok((tel() as number) > 600, "nog niet alles in één keer"); await klaar;
  assert.equal(tel(), 600); assert.equal(db.prepare("SELECT COUNT(*) FROM omgeving_plek p WHERE soort = 'gesprek' AND NOT EXISTS (SELECT 1 FROM messages WHERE thread_key = substr(p.ding, 3))").pluck().get(), 0);
});
