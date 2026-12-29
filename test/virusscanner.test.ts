import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "eigen-virus-"));
process.env.DATA_DIR = path.join(tmp, "data");
process.env.MAIL_DOMAINS = "family.test";
process.env.MAIL_FROM = "owner@family.test";
// Hetzelfde nagebootste programma onder twee namen: de scanner en het ophalen van de lijst.
for (const naam of ["clamd", "freshclam"]) { fs.copyFileSync("test/helpers/nep-clamd.mjs", path.join(tmp, `${naam}.mjs`)); fs.chmodSync(path.join(tmp, `${naam}.mjs`), 0o755); }
const { buildApp } = await import("../src/server.js");
const { setPassword, createToken } = await import("../src/auth.js");
const { db } = await import("../src/db.js");
const { runtime } = await import("../src/cluster/runtime.js");
const { deliverInbound, withEnvelope } = await import("../src/mail/inbound.js");
const { licht, proef, stukkenVan, inZip } = await import("../src/virus/licht.js");
const clam = await import("../src/virus/clamav.js");
const { alles, drainVirus, teDoen, virusRonde } = await import("../src/virus/ronde.js");
const { ruimVondsten } = await import("../src/virus/routes.js");
const { ensureLocal } = await import("../src/blobs.js");
const { addFile, uploadDir } = await import("../src/bestanden/store.js");

/** Een zip zonder inpakken, met alleen wat de lichte controle leest. */
function zip(bestanden: Record<string, string>, dicht = false): Buffer {
  const delen: Buffer[] = [], lijst: Buffer[] = []; let at = 0;
  for (const [naam, inhoud] of Object.entries(bestanden)) {
    const n = Buffer.from(naam), d = Buffer.from(inhoud), kop = Buffer.alloc(30), c = Buffer.alloc(46);
    kop.writeUInt32LE(0x04034b50, 0); kop.writeUInt16LE(dicht ? 1 : 0, 6); kop.writeUInt32LE(d.length, 18); kop.writeUInt32LE(d.length, 22); kop.writeUInt16LE(n.length, 26);
    c.writeUInt32LE(0x02014b50, 0); c.writeUInt16LE(dicht ? 1 : 0, 8); c.writeUInt32LE(d.length, 20); c.writeUInt32LE(d.length, 24); c.writeUInt16LE(n.length, 28); c.writeUInt32LE(at, 42);
    delen.push(kop, n, d); lijst.push(c, n); at += 30 + n.length + d.length;
  }
  const l = Buffer.concat(lijst), e = Buffer.alloc(22); e.writeUInt32LE(0x06054b50, 0); e.writeUInt16LE(Object.keys(bestanden).length, 10); e.writeUInt32LE(l.length, 12); e.writeUInt32LE(at, 16);
  return Buffer.concat([...delen, l, e]);
}
const programma = () => { const b = Buffer.alloc(400); b.write("MZ"); b.writeUInt32LE(128, 0x3c); b.write("PE\0\0", 128, "latin1"); return b; };
const ole = (woord: string) => Buffer.concat([Buffer.from("d0cf11e0a1b11ae1", "hex"), Buffer.alloc(600), Buffer.from(woord, "utf16le"), Buffer.alloc(100)]);
// De proefhandtekening van eicar.org, in stukken: anders slaat een virusscanner op je computer aan op deze test.
const EICAR = Buffer.from(["X5O!P%@AP[4\\PZX54(P^)7CC)7}$", "EICAR-STANDARD-", "ANTIVIRUS-TEST-FILE!$H+H*"].join(""));
const soort = (b: Buffer, naam: string) => licht(stukkenVan(b), naam);

let app: Awaited<ReturnType<typeof buildApp>>, owner: string, n = 0;
const call = (method: string, url: string, payload?: unknown, token = owner) => app.inject({ method: method as any, url, payload: payload as any, headers: { authorization: `Bearer ${token}` } });
const ok = (r: any) => { assert.equal(r.statusCode, 200, r.body); return r.json(); };
const mail = (bijlagen: [string, Buffer][], van: string) => Buffer.from([`From: ${van}`, "To: owner@family.test", `Subject: post ${++n}`, `Message-ID: <virus-${n}@x.test>`, `Date: ${new Date().toUTCString()}`, "MIME-Version: 1.0", "Content-Type: multipart/mixed; boundary=grens", "",
  "--grens", "Content-Type: text/plain; charset=utf-8", "", "Zie de bijlage.", ...bijlagen.flatMap(([naam, b]) => ["--grens", "Content-Type: application/octet-stream", "Content-Transfer-Encoding: base64", `Content-Disposition: attachment; filename*=UTF-8''${encodeURIComponent(naam)}`, "", b.toString("base64").replace(/.{76}/g, "$&\r\n")]), "--grens--", ""].join("\r\n"));
const lever = async (bijlagen: [string, Buffer][], van = "vreemd@nergens.test") => (await deliverInbound(withEnvelope(mail(bijlagen, van), ["owner@family.test"]), { ip: "203.0.113.10", helo: "mail.example", sender: van, recipients: ["owner@family.test"] }))[0];
const bericht = async (id: number) => ok(await call("GET", `/api/mail/messages/${id}`));
const map = (id: number) => db.prepare("SELECT folder FROM messages WHERE id=?").pluck().get(id);
const zet = (naam: string, inhoud: Buffer, buiten = false) => {
  const f = path.join(uploadDir(), "0"); fs.writeFileSync(f, inhoud);
  return addFile(f, { owner: 1, parent: null, name: naam, size: inhoud.length, sha256: crypto.createHash("sha256").update(inhoud).digest("hex"), buiten }).file;
};
/** Doen alsof ClamAV er is, op een server die er groot genoeg voor is. */
function groteServer(aan = true) { Object.assign(clam.bron, { clamd: aan ? path.join(tmp, "clamd.mjs") : "/bestaat/niet", freshclam: path.join(tmp, "freshclam.mjs"), geheugen: () => ({ vrij: 3000, totaal: 3900 }) }); }
const ronde = async () => { await virusRonde(); await clam.werkLijstBij(); await drainVirus(); await virusRonde(); };

before(async () => { groteServer(false); app = await buildApp(); setPassword("long-test-password"); owner = createToken(); });
after(async () => { runtime.enabled = false; await clam.stop(); await app.close(); db.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

test("de lichte controle ziet wat een bestand echt is", () => {
  assert.equal(soort(programma(), "factuur.pdf"), "nep"); // een programma met een andere naam
  assert.equal(soort(Buffer.from("iets"), "factuur.pdf.exe"), "nep");
  assert.equal(soort(Buffer.from("iets"), "factuur\u202efdp.exe"), "nep");
  assert.equal(soort(programma(), "installeren.exe"), "programma");
  assert.equal(soort(Buffer.from("iets"), "start.js"), "programma");
  assert.equal(soort(EICAR, "proef.txt"), "virus");
  assert.equal(soort(zip({ "[Content_Types].xml": "", "word/vbaProject.bin": "x" }), "brief.docm"), "macro");
  assert.equal(soort(ole("_VBA_PROJECT"), "oud.xls"), "macro");
  assert.equal(soort(ole("EncryptedPackage"), "geheim.docx"), "wachtwoord");
  assert.equal(soort(zip({ "geheim.txt": "x" }, true), "a.zip"), "wachtwoord");
  assert.equal(soort(zip({ "map/setup.exe": "x" }), "a.zip"), "zip");
  assert.equal(soort(zip({ "factuur.pdf.exe": "x" }), "a.zip"), "nep");
  assert.equal(soort(Buffer.from("<html><form action=x><input type=password>"), "inloggen.html"), "webpagina");
});

test("gewone bestanden geven geen waarschuwing", () => {
  for (const [naam, b] of [["foto.jpg", Buffer.from("ffd8ffe000104a46", "hex")], ["brief.docx", zip({ "[Content_Types].xml": "", "word/document.xml": "x" })], ["foto's.zip", zip({ "a.jpg": "x", "b.jpg": "y" })],
    ["verslag v1.2.pdf", Buffer.from("%PDF-1.7 ...")], ["MZ is een code.txt", Buffer.from("MZ ".repeat(200))], ["leeg.txt", Buffer.alloc(0)], ["oud.doc", ole("WordDocument")], ["bevestiging winkel.com", Buffer.alloc(70_000, 65)],
    ["uitleg.html", Buffer.from("<html><p>Hallo")], ["notulen.odt", zip({ mimetype: "application/vnd.oasis.opendocument.text", "content.xml": "x", "Basic/script-lc.xml": "x" })]] as [string, Buffer][]) assert.equal(soort(b, naam), null, naam);
  // Wat je zelf in je cloud zet mag een programma zijn.
  assert.equal(proef(stukkenVan(programma())), null);
  // Een zip met heel veel namen: de lijst begint vóór het stuk dat we lezen, en de laatste namen zien we nog.
  const groot = zip(Object.fromEntries(Array.from({ length: 9000 }, (_, i) => [`map/een-lang-bestand-met-nummer-${i}${i === 8999 ? ".exe" : ".txt"}`, "x"])));
  assert.ok(inZip(stukkenVan(groot))!.namen.length <= 5000);
});

test("een bijlage die zich voordoet als een document gaat op slot, en de mail naar Spam", async () => {
  const id = await lever([["factuur.pdf", programma()], ["foto.jpg", Buffer.from("ffd8ffe0", "hex")]]); await virusRonde();
  const m = await bericht(id); assert.equal(map(id), "spam");
  assert.deepEqual(m.attachments.map((a: any) => a.virus?.slot ?? null), [true, null]);
  assert.match(m.attachments[0].virus.zin, /doet zich voor als een document/);
  assert.match(m.spam.uitleg.join(), /doet zich voor als een document/);
  // Nergens langs te komen: openen, bekijken, bewaren, en de hele mail ophalen.
  for (const [methode, pad, body] of [["GET", `/api/mail/attachments/${m.attachments[0].id}`], ["GET", `/api/mail/attachments/${m.attachments[0].id}/bekijk/factuur.pdf`], ["POST", `/api/mail/attachments/${m.attachments[0].id}/bewaar`, { naar: "bestanden", map: null }], ["GET", `/api/mail/messages/${id}/raw`]] as const) {
    const r = await call(methode, pad, body); assert.equal(r.statusCode, 423, pad); assert.match(r.json().error, /Het staat op slot/);
  }
  assert.equal((await call("GET", `/api/mail/attachments/${m.attachments[1].id}`)).statusCode, 200);
  // De cloud zelf mag erbij: een back-up is altijd compleet.
  assert.ok(await ensureLocal(db.prepare("SELECT path FROM attachments WHERE id=?").pluck().get(m.attachments[0].id) as string, { stil: true }));

  const s = ok(await call("GET", "/api/virusscanner")), v = s.vondsten[0];
  assert.deepEqual([s.clamav, s.kanNiet, v.soort, v.naam, v.mail, v.vrij], [false, "ontbreekt", "nep", "factuur.pdf", id, null]);
  const melding = db.prepare("SELECT soort, telefoon, computer, lijst FROM meldingen WHERE soort='veilig.virus'").all() as any[];
  assert.deepEqual(melding, [{ soort: "veilig.virus", telefoon: 0, computer: 0, lijst: 1 }]); // alleen in de lijst, niets op de telefoon
  ok(await call("POST", `/api/virusscanner/${v.id}/vrij`, { vrij: true }));
  assert.equal((await call("GET", `/api/mail/attachments/${m.attachments[0].id}`)).statusCode, 200);
  assert.equal(db.prepare("SELECT COUNT(*) FROM cloud_log WHERE soort='slot-eraf'").pluck().get(), 1);
  ok(await call("POST", `/api/virusscanner/${v.id}/vrij`, { vrij: false }));
  assert.equal((await call("GET", `/api/mail/attachments/${m.attachments[0].id}`)).statusCode, 423);
});

test("een waarschuwing houdt niets tegen, en komt mee naar Bestanden", async () => {
  const id = await lever([["offerte.zip", zip({ "offerte.pdf": "x" }, true)]]), a = (await bericht(id)).attachments[0];
  assert.equal(map(id), "inbox"); assert.equal(a.virus.slot, false); assert.match(a.virus.zin, /wachtwoord/);
  const f = ok(await call("POST", `/api/mail/attachments/${a.id}/bewaar`, { naar: "bestanden", map: null }));
  const lijst = ok(await call("GET", "/api/bestanden")).items.find((x: any) => x.id === f.id);
  assert.equal(lijst.virus.slot, false);
  // Eigen uploads: een programma mag, de proefhandtekening niet.
  assert.equal(ok(await call("GET", "/api/bestanden")).items.find((x: any) => x.id === zet("mijn.exe", programma()).id)?.virus, undefined);
});

test("in Bestanden: niet te openen, en een map downloaden gaat door met een briefje", async () => {
  const f = zet("besmet.txt", EICAR); zet("gewoon.txt", Buffer.from("hallo"));
  assert.equal((await call("GET", `/api/bestanden/${f.id}/inhoud/besmet.txt`)).statusCode, 423);
  const m = ok(await call("POST", "/api/bestanden/map", { naam: "Map", map: null }));
  ok(await call("PATCH", `/api/bestanden/${f.id}`, { map: m.id }));
  const z = await call("GET", `/api/bestanden/${m.id}/zip`); assert.equal(z.statusCode, 200);
  assert.deepEqual(inZip(stukkenVan(z.rawPayload))!.namen.filter((x) => !x.endsWith("/")), ["besmet.txt.op-slot.txt"]);
  assert.ok(!z.rawPayload.includes(EICAR));
});

test("ClamAV kijkt na wat binnenkomt, en stopt als hij niet meer nodig is", async () => {
  groteServer();
  const schoon = await lever([["schoon.pdf", Buffer.from("%PDF niets aan de hand")]]), fout = await lever([["verslag.pdf", Buffer.from("%PDF hier zit een nepvirus in")]]);
  const kennis = "kennis@nergens.test"; ok(await call("POST", "/api/contacts", { name: "Kennis", email: kennis }));
  const vanKennis = await lever([["ook.pdf", Buffer.from("%PDF nog een nepvirus")]], kennis);
  await lever([["film.mp4", Buffer.alloc(100, 1)]]); // beeld en geluid slaan we over
  assert.equal(map(fout), "inbox"); assert.equal(db.prepare("SELECT COUNT(*) FROM virus_wacht").pluck().get(), 3); assert.ok(teDoen());
  await ronde();
  assert.equal(db.prepare("SELECT COUNT(*) FROM virus_wacht").pluck().get(), 0);
  assert.deepEqual([map(schoon), map(fout), map(vanKennis)], ["inbox", "spam", "inbox"]);
  assert.equal((await bericht(schoon)).attachments[0].virus, undefined);
  assert.equal((await bericht(vanKennis)).attachments[0].virus.slot, true);
  assert.deepEqual((await bericht(fout)).spam.uitleg, ["Een bijlage staat op slot"]);
  const s = ok(await call("GET", "/api/virusscanner"));
  assert.deepEqual([s.clamav, s.draait, s.kanNiet, s.vondsten.find((v: any) => v.naam === "verslag.pdf").virus], [true, true, null, "Win.Test.Nep-1"]);
  // Hetzelfde bestand nog eens: dat weten we al voordat ClamAV kijkt.
  assert.equal(map(await lever([["andere-naam.pdf", Buffer.from("%PDF hier zit een nepvirus in")]])), "spam");

  // Eén bestand waar de scanner over struikelt houdt de rest niet op en raakt na drie keer uit de rij.
  await lever([["raar.pdf", Buffer.from("stukbestand")]]);
  for (let i = 0; i < 3; i++) { await drainVirus(); db.prepare("UPDATE virus_wacht SET na=0").run(); }
  assert.equal(db.prepare("SELECT COUNT(*) FROM virus_wacht").pluck().get(), 0);

  // Heeft de assistent het geheugen nodig, dan geeft een scanner die niets doet het terug, en start hij later vanzelf weer.
  assert.deepEqual([clam.draait(), await clam.maakRuimte(), clam.draait(), await clam.maakRuimte()], [true, true, false, false]);
  await lever([["later.pdf", Buffer.from("%PDF later")]]); await drainVirus(); assert.equal(clam.draait(), true);

  ok(await call("PUT", "/api/virusscanner", { hoe: "licht" })); await virusRonde(Date.now() + 120_000);
  assert.equal(clam.draait(), false); assert.equal(fs.existsSync(clam.bron.map()), false);
  ok(await call("PUT", "/api/virusscanner", { hoe: "vanzelf" }));
});

test("de lijst met virussen ophalen gaat hooguit om de zes uur", async () => {
  await virusRonde(Date.now() + 240_000); const nu = Date.now() + 300_000, tel = () => fs.readFileSync(path.join(clam.bron.map(), "nep.log"), "utf8").split("lijst").length - 1;
  await clam.werkLijstBij(nu); const eerst = tel();
  await clam.werkLijstBij(nu + 3600e3); assert.equal(tel(), eerst);
  await clam.werkLijstBij(nu + 7 * 3600e3); assert.equal(tel(), eerst + 1);
});

test("alles een keer nakijken vindt ook wat er al stond", async () => {
  ok(await call("PUT", "/api/virusscanner", { hoe: "uit" }));
  const id = await lever([["rekening.pdf", programma().fill(7, 300)]]), f = zet("eigen.txt", Buffer.from("een eigen bestand met een nepvirus"));
  assert.equal((await bericht(id)).attachments[0].virus, undefined); // uit is uit
  assert.equal((await call("POST", "/api/virusscanner/alles", {})).statusCode, 409);
  ok(await call("PUT", "/api/virusscanner", { hoe: "vanzelf" })); ok(await call("POST", "/api/virusscanner/alles", {}));
  for (let i = 0; i < 20 && (!alles()!.klaar || teDoen()); i++) await ronde();
  assert.ok(alles()!.klaar); assert.equal((await bericht(id)).attachments[0].virus.slot, true);
  assert.equal((await call("GET", `/api/bestanden/${f.id}/inhoud/eigen.txt`)).statusCode, 423);
});

test("een kleine server of geen lijst: de lichte controle blijft, en er gaat niets stuk", async () => {
  Object.assign(clam.bron, { geheugen: () => ({ vrij: 900, totaal: 1960 }) });
  assert.equal(clam.kanNiet(), "geheugen"); const id = await lever([["bon.pdf", programma().fill(3, 300)]]); assert.equal((await bericht(id)).attachments[0].virus.slot, true);
  // Groot genoeg, maar nu vol: het blijft in de rij en gaat later verder.
  await clam.stop(); groteServer(); Object.assign(clam.bron, { geheugen: () => ({ vrij: 300, totaal: 3900 }) });
  db.prepare("DELETE FROM virus_wacht").run(); await lever([["later.pdf", Buffer.from("%PDF later")]]); await ronde();
  assert.equal(db.prepare("SELECT COUNT(*) FROM virus_wacht").pluck().get(), 1); assert.match(ok(await call("GET", "/api/virusscanner")).wacht, /geheugen/);
  groteServer(); await drainVirus(); assert.equal(db.prepare("SELECT COUNT(*) FROM virus_wacht").pluck().get(), 0);
});

test("alleen de eigenaar komt bij de virusscanner, en oude vondsten gaan weg", async () => {
  const lid = ok(await call("POST", "/api/users", { name: "Lid", localpart: "lid", password: "lid-wachtwoord-1", invite: false }));
  assert.equal((await call("GET", "/api/virusscanner", undefined, ok(await call("POST", "/api/login", { user: "lid", password: "lid-wachtwoord-1" })).token)).statusCode, 403);
  const sha = "a".repeat(64); db.prepare("INSERT INTO virus_vondst (sha, soort, at) VALUES (?,?,1)").run(sha, "virus"); db.prepare("UPDATE virus_vondst SET at=1").run();
  ruimVondsten(); assert.equal(db.prepare("SELECT 1 FROM virus_vondst WHERE sha=?").get(sha), undefined);
  assert.ok((db.prepare("SELECT COUNT(*) FROM virus_vondst").pluck().get() as number) > 3); // wat er nog staat, blijft op slot
});
