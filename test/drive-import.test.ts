import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "drive-"));
Object.assign(process.env, { DATA_DIR: path.join(tmp, "data"), MAIL_DOMAINS: "huis.test", MAIL_FROM: "rene@huis.test" });
const { buildApp } = await import("../src/server.js");
const { db } = await import("../src/db.js");
const { newProgress, processTakeout } = await import("../src/import/takeout.js");
const { netteNaam } = await import("../src/import/bestanden.js");
const { heeftFoto } = await import("../src/contacten/foto.js");
const { ZipArchive } = await import("archiver");
const sharp = (await import("sharp")).default;

let app: Awaited<ReturnType<typeof buildApp>>, nr = 0;
before(async () => { app = await buildApp(); });
after(async () => { await app.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

type Inhoud = [naam: string, inhoud: string | Buffer, datum?: string][];
async function zip(inhoud: Inhoud) {
  const z = new ZipArchive(), file = path.join(tmp, `takeout-${++nr}.zip`);
  for (const [name, x, datum] of inhoud) z.append(Buffer.from(x as string), { name, date: new Date(datum ?? "2024-03-01T12:00:00Z") });
  await new Promise<void>((r) => { z.pipe(fs.createWriteStream(file)).on("close", () => r()); void z.finalize(); });
  return { path: file, name: path.basename(file) };
}
async function doe(...zips: Inhoud[]) { return doeIn(undefined, ...zips); }
async function doeIn(map: string | undefined, ...zips: Inhoud[]) { const p = { ...newProgress(), map }; await processTakeout(await Promise.all(zips.map(zip)), tmp, p, () => {}); return p; }
/** Alle bestanden als "map/map/naam" met hun inhoud. */
function alles() {
  const rijen = db.prepare("WITH RECURSIVE t(id, pad) AS (SELECT id, name FROM files WHERE parent_id IS NULL AND deleted_at IS NULL UNION ALL SELECT f.id, t.pad || '/' || f.name FROM files f JOIN t ON f.parent_id=t.id WHERE f.deleted_at IS NULL) SELECT t.pad, f.path, f.updated FROM t JOIN files f ON f.id=t.id WHERE f.is_folder=0 ORDER BY t.pad").all() as { pad: string; path: string; updated: number }[];
  return new Map(rijen.map((r) => [r.pad, { inhoud: fs.readFileSync(path.join(process.env.DATA_DIR!, r.path), "utf8"), updated: r.updated }]));
}
const info = (title: string, op: string) => JSON.stringify({ title, permissions: [{ role: "owner" }], content_last_modified: op });

test("Google Drive komt met zijn mappen in Bestanden, en niets daaruit raakt in mail, agenda of foto's", async () => {
  const p = await doe([
    ["Takeout/Drive/Huis/Hypotheek.pdf", "pdf"], ["Takeout/Drive/Huis/Hypotheek-info.json", info("Hypotheek", "2021-05-06T07:08:09Z")], ["Takeout/Drive/brief.docx", "docx"],
    ["Takeout/Drive/Oud/post.mbox", "From a@b Mon Jan 01 00:00:00 2024\nSubject: x\n\nx\n"], ["Takeout/Drive/Oud/afspraken.ics", "BEGIN:VCALENDAR\r\nEND:VCALENDAR\r\n"], ["Takeout/Drive/Oud/LEESMIJ", "zonder achtervoegsel"],
    ["Takeout/Drive/Google Photos/strand.jpg", "geen foto"], ["Takeout/Drive/Keep/eigen.json", "{}"], ["Takeout/Drive/mijn-info.json", '{"title":"van mijzelf"}'], ["Takeout/Drive/Prullenbak/weg.txt", "weg"],
    ["Takeout/YouTube en YouTube Music/video's/feest.mp4", "film"], ["Takeout/archive_browser.html", "<p>"],
  ], [["Takeout/Drive/Huis/tuin.txt", "tweede zip"]]);
  assert.deepEqual(p.files, { added: 10, updated: 0, skipped: 0, failed: 0 }); assert.deepEqual(p.mislukt, []);
  assert.deepEqual([p.mail.done, p.calendar.calendars, p.photos.done, p.notes], [0, 0, 0, undefined]);
  const er = alles();
  assert.deepEqual([...er.keys()], ["Google Drive/Google Photos/strand.jpg", "Google Drive/Huis/Hypotheek.pdf", "Google Drive/Huis/tuin.txt", "Google Drive/Keep/eigen.json", "Google Drive/Oud/LEESMIJ", "Google Drive/Oud/afspraken.ics", "Google Drive/Oud/post.mbox", "Google Drive/brief.docx", "Google Drive/mijn-info.json", "Google overig/YouTube en YouTube Music/video's/feest.mp4"]);
  assert.equal(er.get("Google Drive/Huis/Hypotheek.pdf")!.updated, Date.parse("2021-05-06T07:08:09Z"));
  assert.ok(p.log.some((l) => l.includes("1 bestanden uit de prullenbak van Google Drive")));
});

test("opnieuw importeren: niets dubbel, nieuwer uit Google komt ervoor in de plaats, eigen werk blijft staan", async () => {
  const weer = await doe([["Takeout/Drive/brief.docx", "docx"], ["Takeout/Drive/Huis/tuin.txt", "tweede zip"]]);
  assert.deepEqual(weer.files, { added: 0, updated: 0, skipped: 2, failed: 0 });
  for (const [versie, datum] of [["docx 2", "2025-01-01T12:00:00Z"], ["docx 3", "2025-02-01T12:00:00Z"]]) assert.equal((await doe([["Takeout/Drive/brief.docx", versie, datum]])).files!.updated, 1);
  assert.equal(alles().get("Google Drive/brief.docx")!.inhoud, "docx 3"); assert.equal(db.prepare("SELECT COUNT(*) FROM file_versions").pluck().get(), 2);
  assert.equal((await doe([["Takeout/Drive/brief.docx", "ouder", "2024-06-01T12:00:00Z"]])).files!.skipped, 1);
  db.prepare("UPDATE files SET updated=created+1000 WHERE name='brief.docx'").run();
  const zelf = await doe([["Takeout/Drive/brief.docx", "docx 4", "2026-01-01T12:00:00Z"]]);
  assert.equal(zelf.files!.skipped, 1); assert.ok(zelf.log.some((l) => l.includes("zelf veranderd"))); assert.equal(alles().get("Google Drive/brief.docx")!.inhoud, "docx 3");
});

test("twee bestanden met dezelfde naam, en rare of lange namen", async () => {
  const twee: Inhoud = [["Takeout/Drive/Dubbel/lijst.txt", "een"], ["Takeout/Drive/Dubbel/lijst.txt", "twee"]];
  assert.equal((await doe(twee)).files!.added, 2); assert.equal((await doe(twee)).files!.skipped, 2);
  assert.deepEqual([...alles()].filter(([n]) => n.includes("Dubbel")).map(([n, x]) => [n, x.inhoud]), [["Google Drive/Dubbel/lijst (2).txt", "twee"], ["Google Drive/Dubbel/lijst.txt", "een"]]);
  assert.equal(netteNaam("a\u0001b.txt"), "a_b.txt"); assert.equal(netteNaam(".."), "_");
  const lang = netteNaam("é".repeat(300) + ".pdf"); assert.ok(Buffer.byteLength(lang) <= 200 && lang.endsWith(".pdf"));
});

test("foto's bij contacten en plaatjes bij notities gaan mee", async () => {
  const beeld = await sharp({ create: { width: 500, height: 400, channels: 3, background: "#3f6f4a" } }).jpeg().toBuffer();
  const p = await doe([
    ["Takeout/Contacten/Alle contacten/Jan Jansen.jpg", beeld], ["Takeout/Contacten/Alle contacten/Onbekend.jpg", beeld],
    ["Takeout/Contacten/Alle contacten/Alle contacten.vcf", "BEGIN:VCARD\r\nVERSION:3.0\r\nFN:Jan Jansen\r\nTEL:0612345678\r\nEND:VCARD\r\n"],
    ["Takeout/Keep/Bon.json", JSON.stringify({ title: "Bon", textContent: "bewaren", attachments: [{ filePath: "bon.jpg", mimetype: "image/jpeg" }], createdTimestampUsec: 1_600_000_000_000_000 })], ["Takeout/Keep/bon.jpg", beeld],
  ]);
  assert.deepEqual([p.contacts?.added, p.notes?.added, p.files?.added], [1, 1, 2]);
  assert.ok(heeftFoto(db.prepare("SELECT vcard FROM contacts WHERE name='Jan Jansen'").pluck().get() as string));
  assert.match(db.prepare("SELECT body FROM user_notes WHERE title='Bon'").pluck().get() as string, /map Google Keep: bon\.jpg/);
  const er = [...alles().keys()]; assert.ok(er.includes("Google Keep/bon.jpg") && er.includes("Google overig/Contacten/Alle contacten/Onbekend.jpg"));
});

test("een tweede Google-account krijgt een eigen map en raakt het eerste niet", async () => {
  const eerst = alles().get("Google Drive/Huis/tuin.txt")!.inhoud;
  const p = await doeIn("Drive werk", [["Takeout/Drive/Huis/tuin.txt", "van het werk", "2026-06-01T12:00:00Z"], ["Takeout/Keep/bon.jpg", "ander plaatje", "2026-06-01T12:00:00Z"]]);
  assert.equal(p.files!.added, 2); const er = alles();
  assert.deepEqual([er.get("Google Drive/Huis/tuin.txt")!.inhoud, er.get("Drive werk/Huis/tuin.txt")!.inhoud, er.get("Drive werk/Google Keep/bon.jpg")!.inhoud], [eerst, "van het werk", "ander plaatje"]);
});
