/** Foto's uit een export van Apple (privacy.apple.com): datums, dezelfde namen, albums, favorieten, verborgen, weggegooid en gedeelde albums. */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "icloud-"));
Object.assign(process.env, { DATA_DIR: path.join(tmp, "data"), MAIL_DOMAINS: "huis.test", MAIL_FROM: "rene@huis.test" });
const { buildApp } = await import("../src/server.js");
const { db } = await import("../src/db.js");
const { newProgress, processTakeout } = await import("../src/import/takeout.js");
const { appleDatum, ICloudGegevens } = await import("../src/import/icloud.js");
const { filmDatum } = await import("../src/photos/filmdatum.js");
const { ZipArchive } = await import("archiver");
const sharp = (await import("sharp")).default;

let app: Awaited<ReturnType<typeof buildApp>>, kleur = 0;
before(async () => { app = await buildApp(); });
after(async () => { await app.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

type Inhoud = [naam: string, inhoud: string | Buffer, datum?: string][];
async function zip(naam: string, inhoud: Inhoud) {
  const z = new ZipArchive(), file = path.join(tmp, `${++kleur}.zip`);
  for (const [name, x, datum] of inhoud) z.append(Buffer.from(x as string), { name, date: new Date(datum ?? "2026-12-01T12:00:00Z") });
  await new Promise<void>((r) => { z.pipe(fs.createWriteStream(file)).on("close", () => r()); void z.finalize(); });
  return { path: file, name: naam };
}
async function doe(...zips: [string, Inhoud][]) { const p = newProgress(); await processTakeout(await Promise.all(zips.map(([n, i]) => zip(n, i))), tmp, p, () => {}); assert.deepEqual(p.mislukt, []); return p; }
/** Een foto die nergens op lijkt; `op` = de datum van de camera, in de tijd van deze computer. */
const foto = (op?: string) => { const s = sharp({ create: { width: 40, height: 30, channels: 3, background: { r: ++kleur * 7 % 256, g: kleur * 31 % 256, b: 90 } } }).jpeg(); return (op ? s.withExif({ IFD2: { DateTimeOriginal: op } } as never) : s).toBuffer(); };
/** Een film met alleen de datum erin. */
const film = (ms: number, versie = 0) => {
  const blok = (naam: string, ...delen: Buffer[]) => { const b = Buffer.concat(delen), k = Buffer.alloc(8); k.writeUInt32BE(b.length + 8); k.write(naam, 4, "latin1"); return Buffer.concat([k, b]); }, h = Buffer.alloc(versie ? 28 : 20), s = ms ? ms / 1000 + 2_082_844_800 : 0;
  h[0] = versie; if (versie) h.writeBigUInt64BE(BigInt(s), 4); else h.writeUInt32BE(s, 4);
  return Buffer.concat([blok("ftyp", Buffer.from("qt  ")), blok("mdat", Buffer.alloc(2000 + ++kleur)), blok("moov", blok("mvhd", h))]);
};
const KOP = "imgName,fileChecksum,favorite,hidden,deleted,originalCreationDate,viewCount,importDate";
const lijst = (...rijen: [naam: string, op: string, vlag?: string][]) => [KOP, ...rijen.map(([n, op, v = ""]) => `${n},AfQj57ORF2JIumUCjO+PawZ9nqPg,${["fav", "hid", "del"].map((x) => (v.includes(x) ? "yes" : "no")).join(",")},"${op}",12,"Saturday May 17,2025 12:40 PM GMT"`)].join("\n");
const rij = (naam: string) => db.prepare("SELECT id, taken_at AS op, is_favorite AS fav FROM photos WHERE filename=? ORDER BY taken_at").all(naam) as { id: number; op: number; fav: number }[];
const album = (naam: string) => db.prepare("SELECT p.filename FROM albums a JOIN album_photos ap ON ap.album_id=a.id JOIN photos p ON p.id=ap.photo_id WHERE a.name=? ORDER BY p.filename, p.taken_at").pluck().all(naam);

test("de datums van Apple, en de datum in een film", async () => {
  assert.equal(appleDatum("Wednesday October 19,2022 9:10 PM GMT"), Date.UTC(2022, 9, 19, 21, 10)); assert.equal(appleDatum("Saturday December 12,2020 12:05 AM GMT"), Date.UTC(2020, 11, 12, 0, 5));
  assert.equal(appleDatum("Friday January 8,2021 12:16\u202fPM GMT"), Date.UTC(2021, 0, 8, 12, 16)); assert.equal(appleDatum("Tuesday July 4,1967 3:00 PM GMT"), Date.UTC(1967, 6, 4, 15));
  for (const t of ["", "onbekend", "Monday January 1,2001 12:00 AM GMT", "Friday January 1,2100 1:00 AM GMT"]) assert.equal(appleDatum(t), undefined, t);
  const f = path.join(tmp, "x.mov"), op = Date.UTC(2021, 5, 1, 8, 30, 12);
  for (const v of [0, 1]) { fs.writeFileSync(f, film(op, v)); assert.equal(await filmDatum(f), op); }
  fs.writeFileSync(f, film(0)); assert.equal(await filmDatum(f), undefined); fs.writeFileSync(f, "geen film"); assert.equal(await filmDatum(f), undefined);
});

test("een export in twee delen: datums, vlaggen, albums, dezelfde naam en gedeelde albums", async () => {
  const A = "iCloud Photos Part 1 of 2/", B = "iCloud Photos Part 2 of 2/", eerste = await foto(), filmpje = film(Date.UTC(2023, 3, 2, 10, 15, 40));
  const een: Inhoud = [
    [`${A}Photos/IMG_0001.JPG`, eerste], [`${A}Photos/IMG_0002.JPG`, await foto("2020:05:04 10:11:12")], [`${A}Photos/IMG_0002.MOV`, film(0)],
    [`${A}Photos/IMG_0003.PNG`, await foto()], [`${A}Photos/IMG_0004.JPG`, await foto()], [`${A}Photos/IMG_0005.JPG`, await foto()], [`${A}Photos/IMG_0002.AAE`, "<plist/>"],
    [`${A}Photos/Photo Details.csv`, lijst(["IMG_0001.JPG", "Wednesday October 19,2022 9:10 PM GMT", "fav"], ["IMG_0002.JPG", "Monday May 4,2020 10:11 AM GMT"], ["IMG_0003.PNG", "Friday March 5,2021 1:02 PM GMT", "hid"])],
    // Bij veel foto's komt er een tweede lijst.
    [`${A}Photos/Photo Details-1.csv`, lijst(["IMG_0004.JPG", "Friday March 5,2021 1:02 PM GMT", "del"], ["IMG_0005.JPG", "Saturday March 6,2021 1:02 PM GMT"])],
    [`${A}Albums/Zomer, thuis.csv`, "imgName\nIMG_0001.JPG\nIMG_0007.MOV\nIMG_0006.JPG\nIMG_9999.JPG\n"], [`${A}Memories/Op stap.csv`, "imageName\nIMG_0001.JPG\n"],
  ];
  const twee: Inhoud = [
    // Dezelfde naam als in deel 1, maar een andere film; en twee keer dezelfde naam in één map.
    [`${B}Photos/IMG_0007.MOV`, filmpje], [`${B}Photos/IMG_0006.JPG`, await foto("2019:01:01 09:00:05")], [`${B}Photos/IMG_0006-1.JPG`, await foto("2022:10:20 12:30:33")], [`${B}Photos/IMG_0001.JPG`, await foto()],
    [`${B}Photos/Photo Details.csv`, lijst(["IMG_0007.MOV", "Sunday April 2,2023 10:15 AM GMT"], ["IMG_0006.JPG", "Tuesday January 1,2019 9:00 AM GMT"], ["IMG_0006.JPG", "Thursday October 20,2022 12:30 PM GMT", "fav"], ["IMG_0001.JPG", "Tuesday February 3,2015 7:00 AM GMT"])],
    [`${B}Shared Albums/Familie/AlbumInfo.json`, JSON.stringify({ albumName: "Familie: samen", photos: [{ name: "WhatsApp Image 2021-01-08 at 02.16.00.jpeg", dateCreated: "Friday January 8,2021 1:16 AM GMT" }] })],
    [`${B}Shared Albums/Familie/WhatsApp Image 2021-01-08 at .jpeg`, await foto()],
  ];
  const p = await doe(["iCloud Photos Part 1 of 2.zip", een], ["iCloud Photos Part 2 of 2.zip", twee]), log = p.log.join("\n");
  assert.deepEqual([p.photos.added, p.photos.duplicates, p.photos.failed], [10, 0, 0], log);
  // Dezelfde naam in twee delen: elk deel heeft zijn eigen lijst.
  assert.deepEqual(rij("IMG_0001.JPG").map((r) => [r.op, r.fav]), [[Date.UTC(2015, 1, 3, 7), 0], [Date.UTC(2022, 9, 19, 21, 10), 1]]);
  // De seconden komen uit de foto; de film van een Live Photo krijgt de datum van de foto.
  assert.equal(rij("IMG_0002.JPG")[0].op, Date.UTC(2020, 4, 4, 10, 11, 12)); assert.equal(rij("IMG_0002.MOV")[0].op, Date.UTC(2020, 4, 4, 10, 11)); assert.equal(rij("IMG_0007.MOV")[0].op, Date.UTC(2023, 3, 2, 10, 15, 40));
  assert.deepEqual([...rij("IMG_0006.JPG"), ...rij("IMG_0006-1.JPG")].map((r) => [r.op, r.fav]), [[Date.UTC(2019, 0, 1, 9, 0, 5), 0], [Date.UTC(2022, 9, 20, 12, 30, 33), 1]]);
  assert.equal(rij("IMG_0004.JPG").length, 0); assert.match(log, /^1 foto's die je bij Apple had weggegooid/m);
  assert.equal(db.prepare("SELECT tag FROM photo_tags WHERE photo_id=?").pluck().get(rij("IMG_0003.PNG")[0].id), "verborgen"); assert.match(log, /1 foto's had je bij Apple verborgen/);
  // Van een naam die vaker voorkomt hoort de foto bij het album die er qua datum bij past.
  assert.deepEqual(album("Zomer, thuis"), ["IMG_0001.JPG", "IMG_0006-1.JPG", "IMG_0007.MOV"]); assert.match(log, /Bij 2 foto's in albums/); assert.match(log, /^1 foto's uit je albums zaten niet/m);
  assert.deepEqual(album("Familie: samen"), ["WhatsApp Image 2021-01-08 at .jpeg"]); assert.equal(rij("WhatsApp Image 2021-01-08 at .jpeg")[0].op, Date.UTC(2021, 0, 8, 1, 16));
  assert.deepEqual(album("Op stap"), []); assert.match(log, /herinneringen van Apple/); assert.doesNotMatch(log, /Niet meegenomen/);
  // Nog een keer: niets dubbel, en een datum die je zelf koos blijft staan.
  const n = (await doe(["iCloud Photos Part 1 of 2.zip", een], ["iCloud Photos Part 2 of 2.zip", twee])).photos; assert.deepEqual([n.added, n.duplicates], [0, 10]); assert.equal(album("Zomer, thuis").length, 3);
});

test("zonder zekerheid staat het in het verslag, en foto's van iets anders gaan niet mee", async () => {
  const p = await doe(["iCloud-foto's deel 1 van 1.zip", [["Foto's/IMG_8.JPG", await foto()], ["Foto's/IMG_8-1.JPG", await foto(), "2018-06-07T10:00:00Z"], ["Foto's/los.jpg", await foto(), "2017-01-02T10:00:00Z"],
    ["Foto's/Photo Details.csv", lijst(["IMG_8.JPG", "Tuesday March 1,2016 8:00 AM GMT"], ["IMG_8.JPG", "Thursday June 7,2018 9:00 AM GMT"])]]],
    ["iCloud Drive.zip", [["iCloud Drive/Scans/bon.jpg", await foto()], ["iCloud Drive/lijst.csv", "naam\nx.jpg\n"]]], ["vakantie.zip", [["strand.jpg", await foto()]]]);
  assert.equal(p.photos.added, 3); assert.equal(rij("IMG_8.JPG")[0].op, Date.UTC(2016, 2, 1, 8)); assert.equal(rij("IMG_8-1.JPG")[0].op, Date.UTC(2018, 5, 7, 9)); assert.equal(new Date(rij("los.jpg")[0].op).getUTCFullYear(), 2017);
  assert.ok(p.log.some((l) => l.startsWith("Bij 1 foto's was niet zeker welke datum"))); assert.ok(p.log.some((l) => l.includes("2 × .jpg")));
  assert.equal(rij("strand.jpg").length, 0);
});

test("een lijst die niet van Apple komt houdt de cloud niet op", () => {
  const begin = performance.now(), g = new ICloudGegevens<number>();
  assert.equal(appleDatum("a".repeat(3_000_000)), undefined);
  g.voeg(1, "Photos/Photo Details.csv", `imgName,originalCreationDate\n${"a.jpg,\n".repeat(400_000)}`);
  assert.ok(performance.now() - begin < 10_000, "dit hoort hooguit een paar seconden te duren");
});
