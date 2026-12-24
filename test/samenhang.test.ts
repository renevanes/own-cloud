/** Onderdelen die elkaar nodig hebben: mail en Bestanden, delen op één plek, zoeken in contacten, Google Keep en Taken, en meenemen. */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import sharp from "sharp";
import yauzl from "yauzl";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "eigen-samenhang-"));
process.env.DATA_DIR = path.join(tmp, "data"); process.env.MAIL_DOMAINS = "huis.test"; process.env.MAIL_FROM = "rene@huis.test";
const { buildApp } = await import("../src/server.js");
const { setPassword, createToken } = await import("../src/auth.js");
const { db } = await import("../src/db.js");
const { storeRawMessage } = await import("../src/mail/store.js");
const { bijlageNaam } = await import("../src/mail/bijlagen.js");
const { setLinks } = await import("../src/bestanden/linkslot.js");
const { processTakeout, newProgress } = await import("../src/import/takeout.js");
const { ZipArchive } = await import("archiver");

let app: Awaited<ReturnType<typeof buildApp>>, ik: string, sanne: string, sanneId: number;
const call = (method: string, url: string, payload?: unknown, token = ik) => app.inject({ method: method as "GET", url, payload: payload as never, headers: { authorization: `Bearer ${token}` } });
const ok = (r: { statusCode: number; body: string; json: () => any }, code = 200) => { assert.equal(r.statusCode, code, r.body); return r.json(); };
const map = async (naam: string, token = ik) => ok(await call("POST", "/api/bestanden/map", { naam }, token)).id as number;
const items = async (query = "", token = ik) => ok(await call("GET", `/api/bestanden${query}`, undefined, token)).items as any[];

/** Een mail met bijlagen; geeft de bijlagen terug zoals het scherm ze krijgt. */
async function mail(delen: { naam: string; mime: string; inhoud: Buffer }[], userId = 1, token = ik) {
  const grens = "grens", raw = Buffer.from([`From: Jan <jan@elders.test>`, "To: rene@huis.test", "Subject: Stukken", `Message-ID: <${Math.random()}@elders.test>`, "Date: Tue, 05 May 2020 10:00:00 +0000", "MIME-Version: 1.0", `Content-Type: multipart/mixed; boundary=${grens}`, "",
    `--${grens}`, "Content-Type: text/plain", "", "Zie bijlage", ...delen.flatMap((d) => [`--${grens}`, `Content-Type: ${d.mime}`, `Content-Disposition: attachment; filename="${d.naam}"`, "Content-Transfer-Encoding: base64", "", d.inhoud.toString("base64")]), `--${grens}--`, ""].join("\r\n"));
  const id = await storeRawMessage(raw, { userId });
  return ok(await call("GET", `/api/mail/messages/${id}`, undefined, token)).attachments as { id: number; filename: string; soort: string | null; foto: boolean }[];
}

before(async () => {
  app = await buildApp(); setPassword("lang-testwachtwoord"); ik = createToken();
  sanneId = ok(await call("POST", "/api/users", { name: "Sanne", localpart: "sanne", password: "sanne-wachtwoord", invite: false })).user.id;
  sanne = ok(await call("POST", "/api/login", { user: "sanne", password: "sanne-wachtwoord" })).token;
});
after(async () => { await app.close(); db.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

test("een bijlage bekijken en bewaren in Bestanden, alleen uit je eigen mail en waar je mag schrijven", async () => {
  const [pdf, html] = await mail([{ naam: "factuur.pdf", mime: "application/pdf", inhoud: Buffer.from("%PDF-1.4 factuur") }, { naam: "pagina.html", mime: "text/html", inhoud: Buffer.from("<script>1</script>") }]);
  assert.equal(pdf.foto, false); assert.ok(pdf.soort); assert.equal(html.soort, null);
  const zien = await call("GET", `/api/mail/attachments/${pdf.id}/bekijk/factuur.pdf`); assert.equal(zien.statusCode, 200); assert.equal(zien.headers["content-type"], "application/pdf");
  assert.match(String((await call("GET", `/api/mail/attachments/${html.id}/bekijk/pagina.html`)).headers["content-disposition"]), /^attachment/, "een webpagina wordt nooit getoond");
  const doel = await map("Facturen"), bewaar = (body: unknown, token = ik, id = pdf.id) => call("POST", `/api/mail/attachments/${id}/bewaar`, body, token);
  assert.deepEqual(ok(await bewaar({ naar: "bestanden", map: doel })), { id: (await items(`?map=${doel}`))[0].id, naam: "factuur.pdf", dubbel: false });
  assert.equal(ok(await bewaar({ naar: "bestanden", map: doel })).dubbel, true); assert.equal((await items(`?map=${doel}`)).length, 1);
  ok(await bewaar({ naar: "bestanden", map: doel }, sanne), 404); ok(await call("GET", `/api/mail/attachments/${pdf.id}/bekijk/x`, undefined, sanne), 404);
  ok(await bewaar({ naar: "fotos" }), 400); ok(await bewaar({ naar: "bestanden", map: 99999 }), 404); ok(await bewaar({ naar: "elders" }), 400);

  // In een gedeelde map: met alleen kijken niet, met samen wijzigen wel, en dan is het van de eigenaar van die map.
  const [bij] = await mail([{ naam: "rapport.pdf", mime: "application/pdf", inhoud: Buffer.from("%PDF-1.4 rapport") }], sanneId, sanne);
  ok(await call("POST", "/api/sharing", { kind: "file", resourceId: doel, member: "sanne", role: "read" }));
  const deling = ok(await call("GET", "/api/sharing", undefined, sanne))[0]; ok(await call("POST", `/api/sharing/${deling.id}/respond`, { accept: true }, sanne));
  ok(await bewaar({ naar: "bestanden", map: doel }, sanne, bij.id), 403);
  db.prepare("UPDATE resource_shares SET role='write' WHERE id=?").run(deling.id); ok(await bewaar({ naar: "bestanden", map: doel }, sanne, bij.id));
  assert.equal(db.prepare("SELECT user_id FROM files WHERE name='rapport.pdf'").pluck().get(), 1);
});

test("een foto uit de mail komt bij je foto's, op de dag van het bericht", async () => {
  const [foto] = await mail([{ naam: "strand.jpg", mime: "image/jpeg", inhoud: await sharp({ create: { width: 40, height: 30, channels: 3, background: "#c80" } }).jpeg().toBuffer() }]);
  assert.equal(foto.foto, true);
  const r = ok(await call("POST", `/api/mail/attachments/${foto.id}/bewaar`, { naar: "fotos" })); assert.equal(r.dubbel, false);
  const p = db.prepare("SELECT filename, taken_at, user_id FROM photos WHERE id=?").get(r.id) as any; assert.deepEqual([p.filename, new Date(p.taken_at).toISOString().slice(0, 10), p.user_id], ["strand.jpg", "2020-05-05", 1]);
  assert.equal(ok(await call("POST", `/api/mail/attachments/${foto.id}/bewaar`, { naar: "fotos" })).dubbel, true);
});

test("een afzender kan met de naam van een bijlage niets raars doen", () => {
  assert.equal(bijlageNaam("../../etc/passwd"), "passwd"); assert.equal(bijlageNaam("C:\\map\\brief.docx"), "brief.docx"); assert.equal(bijlageNaam(null), "bijlage"); assert.equal(bijlageNaam(".."), "bijlage");
  assert.equal(bijlageNaam("factuur\u202Efdp.exe"), "factuurfdp.exe"); const lang = bijlageNaam("é".repeat(300) + ".pdf"); assert.ok(Buffer.byteLength(lang) <= 200 && lang.endsWith(".pdf"));
});

test("alle links op één plek, en intrekken werkt meteen", async () => {
  setLinks(true);
  const doel = await map("Vakantie"), album = ok(await call("POST", "/api/albums", { name: "Zomer" })).id;
  ok(await call("POST", `/api/bestanden/${doel}/links`, { dagen: 3, wachtwoord: "geheim-1" })); ok(await call("POST", `/api/albums/${album}/links`, {})); ok(await call("POST", `/api/bestanden/${doel}/ontvangen`, {})); ok(await call("POST", "/api/boeken", { titel: "Bellen met Rene" }));
  const lijst = async (token = ik) => ok(await call("GET", "/api/sharing/links", undefined, token));
  const r = await lijst(); assert.equal(r.aan, true);
  assert.deepEqual(r.links.map((l: any) => [l.soort, l.naam, l.slot]), [["bestand", "Vakantie", true], ["album", "Zomer", false], ["ontvangen", "Vakantie", false], ["boeken", "Bellen met Rene", false]]);
  assert.ok(!JSON.stringify(r).includes("hash")); assert.deepEqual((await lijst(sanne)).links, []);
  for (const l of r.links) ok(await (l.soort === "boeken" ? call("PATCH", l.weg, { aan: false }) : call("DELETE", l.weg)));
  assert.deepEqual((await lijst()).links, []);
});

test("contacten vind je op alles wat op de kaart staat, en een verwijderd contact komt compleet terug", async () => {
  const { id } = ok(await call("POST", "/api/contacts", { name: "Piet Kraan", details: { emails: [{ waarde: "piet@x.test", soort: "home" }, { waarde: "p.kraan@loodgieters.test", soort: "work" }], phones: [{ waarde: "06 1111 2222", soort: "cell" }, { waarde: "010-765 43 21", soort: "work" }],
    adressen: [{ straat: "Kerkstraat 12", postcode: "2801 AB", plaats: "Gouda", soort: "work" }], bedrijf: "Bakkerij de Korenbloem", notitie: "sleutel ligt bij de buren", verjaardag: "", groepen: ["Klussen"] } }));
  const vind = async (q: string) => ok(await call("GET", `/api/zoeken?q=${encodeURIComponent(q)}`)).groepen.find((g: any) => g.soort === "contacten").items;
  for (const q of ["bakkerij", "0107654321", "010-7654321", "kerkstraat gouda", "p.kraan", "klussen", "buren"]) assert.deepEqual((await vind(q)).map((c: any) => c.titel), ["Piet Kraan"], q);
  assert.equal((await vind("gouda"))[0].tekst, "Kerkstraat 12 2801 AB Gouda"); assert.equal((await vind("piet"))[0].tekst, undefined); assert.deepEqual(await vind("rotterdam"), []);
  const weg = await app.inject({ method: "DELETE", url: `/api/contacts/${id}`, headers: { authorization: `Bearer ${ik}`, "if-match": `"contact-${id}-1"` } }); const { kaart } = ok(weg);
  assert.deepEqual(await vind("gouda"), []); ok(await call("POST", "/api/contacts/terugzetten", { kaart })); assert.equal((await vind("gouda")).length, 1); ok(await call("POST", "/api/contacts/terugzetten", { kaart: "onzin" }), 400);
});

test("Google-export: notities uit Keep en taken uit Tasks, en nog een keer importeren verdubbelt niets", async () => {
  const zip = new ZipArchive(), voeg = (name: string, x: unknown) => zip.append(Buffer.from(typeof x === "string" ? x : JSON.stringify(x)), { name: `Takeout/${name}` }), t0 = 1_600_000_000_000_000;
  voeg("Keep/Boodschappen.json", { title: "Boodschappen", isPinned: true, isTrashed: false, listContent: [{ text: "Melk", isChecked: false }, { text: "Brood", isChecked: true }], labels: [{ name: "Thuis" }], createdTimestampUsec: t0, userEditedTimestampUsec: t0 + 5_000_000 });
  voeg("Keep/Idee.json", { title: "", textContent: "Schuur verven", isTrashed: false, createdTimestampUsec: t0 + 1_000_000 }); voeg("Keep/Weg.json", { title: "Weg", textContent: "x", isTrashed: true, createdTimestampUsec: 1 });
  voeg("Keep/Idee.html", "<p>x"); voeg("Keep/plaatje.jpg", "x"); voeg("Keep/stuk.json", "{"); voeg("Location History/Records.json", "x".repeat(3 * 1024 ** 2));
  voeg("Tasks/Tasks.json", { kind: "tasks#taskLists", items: [
    { kind: "tasks#tasks", title: "Mijn taken", items: [{ title: "Band plakken", status: "needsAction", due: "2027-01-05T00:00:00.000Z", notes: "achterwiel", created: "2026-01-01T10:00:00.000Z", updated: "2026-01-02T10:00:00.000Z" }, { title: "", status: "needsAction" }] },
    { kind: "tasks#tasks", title: "Tuin", items: [{ title: "Heg knippen", status: "completed", completed: "2026-03-01T10:00:00.000Z", created: "2026-02-01T10:00:00.000Z" }, { title: "Zaaien", scheduled_time: [{ current: true, start: "2027-03-01T00:00:00Z" }], created: "2026-02-01T10:00:00.000Z" }] }] });
  const file = path.join(tmp, "takeout.zip"); await new Promise<void>((r) => { zip.pipe(fs.createWriteStream(file)).on("close", () => r()); void zip.finalize(); });
  const doe = async () => { const p = newProgress(); await processTakeout([{ path: file, name: "takeout.zip" }], tmp, p, () => {}, sanneId); return p; };
  const p = await doe(); assert.deepEqual([p.notes, p.tasks], [{ added: 2, skipped: 0, failed: 1 }, { added: 3, skipped: 0, failed: 0 }]); assert.ok(p.log.some((l) => l.includes("niet overgenomen: 1")));
  const n = db.prepare("SELECT title, body, pinned, created FROM user_notes WHERE user_id=? ORDER BY created").all(sanneId) as any[];
  assert.deepEqual(n, [{ title: "Boodschappen", body: "☐ Melk\n☑ Brood\n\n#Thuis", pinned: 1, created: t0 / 1000 }, { title: "", body: "Schuur verven", pinned: 0, created: t0 / 1000 + 1000 }]);
  const t = db.prepare("SELECT t.title, t.note, t.due, t.done_at IS NOT NULL AS af, l.name AS lijst FROM tasks t LEFT JOIN task_lists l ON l.id=t.list_id WHERE t.user_id=? ORDER BY t.id").all(sanneId);
  assert.deepEqual(t, [{ title: "Band plakken", note: "achterwiel", due: "2027-01-05", af: 0, lijst: null }, { title: "Heg knippen", note: "", due: null, af: 1, lijst: "Tuin" }, { title: "Zaaien", note: "", due: "2027-03-01", af: 0, lijst: "Tuin" }]);
  const weer = await doe(); assert.deepEqual([weer.notes, weer.tasks], [{ added: 0, skipped: 2, failed: 1 }, { added: 0, skipped: 3, failed: 0 }]); assert.equal(db.prepare("SELECT COUNT(*) FROM task_lists WHERE user_id=?").pluck().get(sanneId), 1);
});

test("alles meenemen: ook oude versies, personen, boekingspagina's en geblokkeerde afzenders", async () => {
  const f = db.prepare("SELECT id, path, sha256 FROM files WHERE name='factuur.pdf'").get() as any;
  db.prepare("INSERT INTO file_versions (file_id,user_id,size,sha256,path,updated,vervangen) VALUES (?,1,3,?,?,1,?)").run(f.id, f.sha256, f.path, Date.now());
  db.prepare("INSERT INTO mail_afzender (user_id,adres,geblokkeerd) VALUES (1,'spam@x.test',1)").run(); db.prepare("INSERT INTO face_people (user_id,name,created) VALUES (1,'Oma',1)").run();
  const r = await call("GET", "/api/export/download"); assert.equal(r.statusCode, 200);
  const namen: string[] = []; let meta: any;
  await new Promise<void>((klaar, mis) => yauzl.fromBuffer(r.rawPayload, { lazyEntries: true }, (e, z) => { if (e) return mis(e); z.on("entry", (en) => { namen.push(en.fileName); if (en.fileName !== "metadata.json") return z.readEntry();
    z.openReadStream(en, async (_e, s) => { const c: Buffer[] = []; for await (const b of s!) c.push(b as Buffer); meta = JSON.parse(Buffer.concat(c).toString()); z.readEntry(); }); }); z.on("end", () => klaar()); z.on("error", mis); z.readEntry(); }));
  assert.ok(namen.some((n) => /^bestanden-oude-versies\/\d+-factuur\.pdf$/.test(n)), namen.join());
  assert.deepEqual([meta.people[0].name, meta.senders[0].adres, meta.bookingPages[0].titel, meta.fileVersions.length], ["Oma", "spam@x.test", "Bellen met Rene", 1]);
  assert.ok(!/token|password_hash/.test(JSON.stringify([meta.bookingPages, meta.bookings])));
});
