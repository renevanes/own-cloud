/** Tekst in documenten en bijlagen: gelezen op de achtergrond, te vinden voor wie het bestand mag zien, en weg als het bestand weg is. */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "documenten-"));
Object.assign(process.env, { DATA_DIR: path.join(tmp, "data"), MAIL_DOMAINS: "huis.test", MAIL_FROM: "rene@huis.test" });
const { buildApp } = await import("../src/server.js");
const { setPassword, createToken } = await import("../src/auth.js");
const { db } = await import("../src/db.js");
const { storeRawMessage } = await import("../src/mail/store.js");
const { documentTekst, drainDocumenten } = await import("../src/documenttekst.js");
const { SOORTEN, verzamel } = await import("../src/assistent/gegevens.js");
let app: Awaited<ReturnType<typeof buildApp>>, owner = "", lid = "", lidId = 0;
const call = (method: string, url: string, payload?: unknown, token = owner) => app.inject({ method: method as "GET", url, payload: payload as never, headers: { authorization: `Bearer ${token}` } });
const ok = (r: any, code = 200) => { assert.equal(r.statusCode, code, r.body); return r.json(); };
const vind = async (q: string, soort: string, token = owner) => ok(await call("GET", `/api/zoeken?q=${encodeURIComponent(q)}&soort=${soort}`, undefined, token)).groepen[0].items as any[];
const vraag = async (q: string, me = 1, soorten = [...SOORTEN]) => (await verzamel(me, q, { tz: "Europe/Amsterdam", ruimte: 3600, soorten })).tekst;
const upload = async (naam: string, inhoud: Buffer) => {
  const kop = `--b\r\nContent-Disposition: form-data; name="file"; filename="${naam}"\r\nContent-Type: application/octet-stream\r\n\r\n`;
  return ok(await app.inject({ method: "POST", url: "/api/bestanden/upload", headers: { authorization: `Bearer ${owner}`, "content-type": "multipart/form-data; boundary=b" }, payload: Buffer.concat([Buffer.from(kop), inhoud, Buffer.from("\r\n--b--\r\n")]) }));
};
/** Een kleine zip met de meegegeven bestanden (Python is er altijd, ook in de CI). */
const zip = (naam: string, delen: Record<string, string>) => {
  const f = path.join(tmp, naam);
  execFileSync("python3", ["-c", "import sys,json,zipfile\nz=zipfile.ZipFile(sys.argv[1],'w',zipfile.ZIP_DEFLATED)\nfor k,v in json.load(sys.stdin).items(): z.writestr(k,v)\nz.close()", f], { input: JSON.stringify(delen) });
  return f;
};
/** Een pdf met één regel tekst. */
const pdf = (tekst: string) => {
  const inhoud = `BT /F1 12 Tf 50 700 Td (${tekst}) Tj ET`, delen = ["<</Type/Catalog/Pages 2 0 R>>", "<</Type/Pages/Kids[3 0 R]/Count 1>>", "<</Type/Page/Parent 2 0 R/MediaBox[0 0 612 792]/Contents 4 0 R/Resources<</Font<</F1 5 0 R>>>>>>", `<</Length ${inhoud.length}>>stream\n${inhoud}\nendstream`, "<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>"];
  let uit = "%PDF-1.4\n"; const plek = delen.map((d, i) => { const at = uit.length; uit += `${i + 1} 0 obj${d}endobj\n`; return at; }), xref = uit.length;
  return Buffer.from(`${uit}xref\n0 6\n0000000000 65535 f \n${plek.map((p) => `${String(p).padStart(10, "0")} 00000 n \n`).join("")}trailer<</Size 6/Root 1 0 R>>\nstartxref\n${xref}\n%%EOF`);
};
const lees = async () => { for (let i = 0; i < 5 && await drainDocumenten(); i++); };

before(async () => {
  app = await buildApp(); setPassword("een-lang-wachtwoord"); owner = createToken();
  lidId = ok(await call("POST", "/api/users", { name: "Lid", localpart: "lid", password: "lid-wachtwoord-1", invite: false })).user.id;
  lid = ok(await call("POST", "/api/login", { user: "lid", password: "lid-wachtwoord-1" })).token;
});
after(async () => { await app.close(); db.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

test("Word, Excel, PowerPoint, OpenDocument, pdf en gewone tekst", async () => {
  const w = (s: string) => `<w:document><w:body>${s}</w:body></w:document>`;
  assert.equal(await documentTekst(zip("a.docx", { "word/document.xml": w("<w:p><w:r><w:t>Hu</w:t></w:r><w:r><w:t>ur &amp; borg</w:t></w:r></w:p><w:p><w:t>Tweede</w:t></w:p>"), "word/styles.xml": "<x>opmaak</x>" }), "a.docx"), "Huur & borg\nTweede");
  assert.equal(await documentTekst(zip("b.xlsx", { "xl/sharedStrings.xml": "<sst><si><t>Omzet</t></si></sst>", "xl/worksheets/sheet1.xml": '<row><c t="s"><v>0</v></c><c><v>1250</v></c></row>' }), "b.xlsx"), "Omzet\n1250");
  assert.equal(await documentTekst(zip("c.pptx", { "ppt/slides/slide2.xml": "<a:p><a:t>Twee</a:t></a:p>", "ppt/slides/slide1.xml": "<a:p><a:t>Een</a:t></a:p>" }), "c.pptx"), "Een\nTwee");
  assert.equal(await documentTekst(zip("d.odt", { "content.xml": "<text:p>Beste Anna</text:p>" }), "d.odt"), "Beste Anna");
  const f = path.join(tmp, "e.pdf"); fs.writeFileSync(f, pdf("Polisnummer 778812"));
  assert.equal(await documentTekst(f, "e.pdf"), "Polisnummer 778812");
  const t = path.join(tmp, "f.txt"); fs.writeFileSync(t, Buffer.from("caf\xe9 om de hoek", "latin1")); assert.equal(await documentTekst(t, "f.txt"), "café om de hoek");
  const h = path.join(tmp, "g.html"); fs.writeFileSync(h, '<style>p{}</style><!-- weg --><p>Hallo &lt;b&gt;</p><script>var x = "<p>"; </script ><p>daar</p><script>nooit dicht');
  assert.equal(await documentTekst(h, "g.html"), "Hallo <b>\ndaar");
  assert.equal(await documentTekst(t, "f.exe"), "");
  // Een bestand dat uitgepakt enorm is, blijft binnen de grens.
  assert.equal((await documentTekst(zip("bom.docx", { "word/document.xml": "a".repeat(40_000_000) }), "bom.docx")).length, 100_000);
});

test("wat in een bestand of bijlage staat is te vinden, ook door de assistent, maar niet door een ander", async () => {
  await upload("polis.pdf", pdf("Polisnummer 778812 eigen risico 385 euro")); await upload("kapot.docx", Buffer.from("geen zip"));
  const bericht = await storeRawMessage(Buffer.from(["From: Anna <anna@x.test>", "To: rene@huis.test", "Subject: Het rooster", "Message-ID: <r@x.test>", "MIME-Version: 1.0", 'Content-Type: multipart/mixed; boundary="g"', "", "--g", "Content-Type: text/plain", "", "Zie de bijlage.", "--g", 'Content-Type: text/plain; name="rooster.txt"', 'Content-Disposition: attachment; filename="rooster.txt"', "", "Maandag zwemles in het Aquadrome", "--g--", ""].join("\r\n")));
  await lees(); assert.equal(await drainDocumenten(), 0, "ook een kapot bestand komt niet steeds terug");
  assert.deepEqual((await vind("polisnummer", "bestanden")).map((x) => x.titel), ["polis.pdf"]);
  const [m] = await vind("aquadrome", "mail"); assert.equal(m.titel, "Het rooster"); assert.match(m.tekst, /rooster\.txt: Maandag zwemles/);
  assert.match(await vraag("Wat is het eigen risico van mijn polis?"), /polis\.pdf.*385 euro/); assert.match(await vraag("wanneer is het zwemles"), /bijlage rooster\.txt: Maandag zwemles in het Aquadrome/);
  assert.doesNotMatch(await vraag("Wat is het eigen risico van mijn polis?", 1, ["agenda"]), /385/, "de schakelaars gelden ook voor de inhoud");
  for (const [q, s] of [["polisnummer", "bestanden"], ["aquadrome", "mail"]]) assert.deepEqual(await vind(q, s, lid), []);
  assert.doesNotMatch(await vraag("polisnummer en zwemles", lidId), /778812|Aquadrome/);
  db.prepare("DELETE FROM messages WHERE id = ?").run(bericht); assert.equal(db.prepare("SELECT COUNT(*) FROM bijlage_tekst").pluck().get(), 0, "bericht weg, tekst weg");
});

test("de assistent wijst de weg in de app en kent je foto's", async () => {
  const weg = await vraag("Waar zet ik meldingen uit?", 1, []); assert.match(weg, /Waar je dit in de app vindt[\s\S]*ga naar .*Meldingen/);
  assert.doesNotMatch(await vraag("Wat eten we morgen?"), /in de app vindt/);
  assert.match((await verzamel(1, "Where do I turn off notifications?", { tz: "Europe/Amsterdam", ruimte: 3600, soorten: [], taal: "en" })).tekst, /Where to find this in the app\]\n- Notifications: go to Settings, then Notifications/);
  const nu = Date.now(), foto = Number(db.prepare("INSERT INTO photos (sha256, path, filename, mime, taken_at, added, size, user_id, description) VALUES ('x','x','IMG_7.jpg','image/jpeg',?,1,1,1,'Strand Zandvoort')").run(nu).lastInsertRowid);
  db.prepare("INSERT INTO photo_tags (photo_id, tag) VALUES (?,'vlieger')").run(foto);
  assert.match(await vraag("Heb ik foto's van Zandvoort?"), /Foto's[\s\S]*foto Strand Zandvoort, gemaakt .*vlieger/);
  assert.match(await vraag("welke foto's heb ik vandaag gemaakt"), /Strand Zandvoort/);
  assert.doesNotMatch(await vraag("Heb ik foto's van Zandvoort?", lidId), /vlieger|Strand/); assert.doesNotMatch(await vraag("Heb ik foto's van Zandvoort?", 1, ["mail"]), /Strand/);
});

test("een oude keuze blijft gelden: stond alles aan dan staat foto's ook aan, anders niet", async () => {
  const zet = (soorten: string[]) => db.prepare("INSERT INTO settings (key,value) VALUES ('assistent_mijn:1',?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(JSON.stringify({ soorten, over: "", lengte: "normaal" }));
  const nu = async () => ok(await call("GET", "/api/assistent")).mijn.soorten as string[];
  zet(["agenda", "taken", "mail", "notities", "contacten", "bestanden"]); assert.ok((await nu()).includes("fotos"));
  zet(["agenda", "mail"]); assert.deepEqual(await nu(), ["agenda", "mail"]);
  const zonder = SOORTEN.filter((s) => s !== "fotos"); ok(await call("PUT", "/api/assistent/mijn", { soorten: zonder })); assert.deepEqual(await nu(), zonder);
});
