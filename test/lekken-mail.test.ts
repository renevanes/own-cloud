/** Vlak voor een mail naar buiten gaat, kijkt je cloud of er iets in zit wat er beter niet in kan. Wat er dan gebeurt staat bij Regels. */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "lekken-"));
Object.assign(process.env, { DATA_DIR: path.join(tmp, "data"), MAIL_DOMAINS: "lek.test", MAIL_FROM: "rene@lek.test" });
const { buildApp } = await import("../src/server.js");
const { setPassword, createToken } = await import("../src/auth.js");
const { db } = await import("../src/db.js");
const { storeRawMessage } = await import("../src/mail/store.js");
const { submitRaw } = await import("../src/mail/submission.js");
const { setMailOut } = await import("../src/mail/slot.js");
const { zetBeleid } = await import("../src/beleid/index.js");
const { lekStand } = await import("../src/lekken/tellen.js");
const { grenzen } = await import("../src/lekken/inhoud.js");
let app: Awaited<ReturnType<typeof buildApp>>, rene = "", n = 0;
const BSN = "123456782", BUITEN = "anna@vriend.test", b64 = (s: string | Buffer) => Buffer.from(s).toString("base64");
const zip = (delen: Record<string, string>) => execFileSync("python3", ["-c", "import sys,json,zipfile,io\nb=io.BytesIO();z=zipfile.ZipFile(b,'w',zipfile.ZIP_DEFLATED)\nfor k,v in json.load(sys.stdin).items(): z.writestr(k,v)\nz.close();sys.stdout.buffer.write(b.getvalue())"], { input: JSON.stringify(delen) });
const call = (method: string, url: string, payload?: unknown, token = rene) => app.inject({ method: method as "GET", url, payload: payload as never, headers: { authorization: `Bearer ${token}` } });
const stuur = async (body: Record<string, unknown>) => { const r = await call("POST", "/api/mail/later", { to: [BUITEN], subject: "Hoi", text: "Tot morgen", sendAt: Date.now() + 3600e3, ...body }); return { code: r.statusCode, ...r.json() } as { code: number; error?: string; outboxId?: string; nakijken?: any[] }; };
/** Zoals de app: vraagt eerst, en stuurt mee wat al is nagekeken. */
const vraag = (body: Record<string, unknown>) => stuur({ nagekeken: [], ...body });
const kort = (r: { nakijken?: any[] }) => (r.nakijken ?? []).map((p) => [p.soort, p.doe, p.bestand, p.wat?.map((w: any) => `${w.soort}${w.aantal}`).join(" "), p.adres, p.bedoeld, p.aantal, p.adressen?.join(" ")].filter((x) => x !== undefined).join("|"));
const regel = (id: string, waarde: string | number | null) => zetBeleid("cloud", { [id]: waarde === null ? null : { stand: "verplicht", waarde } });
const mail = async (van: string, tekst: string, aan = "rene@lek.test") => (await storeRawMessage(Buffer.from(`Message-ID: <l${++n}@vriend.test>\r\nFrom: Ander <${van}>\r\nTo: ${aan}\r\nSubject: Bericht ${n}\r\n\r\n${tekst}`)))!;

before(async () => { app = await buildApp(); setPassword("long-test-password"); rene = createToken(); setMailOut(true); await mail(BUITEN, "Hallo"); });
after(async () => { await app.close(); db.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

test("een gewoon bericht gaat zonder vraag weg", async () => {
  const r = await vraag({}); assert.equal(r.code, 200, r.error); assert.ok(r.outboxId);
});

test("een burgerservicenummer in de tekst: eerst een vraag, en na Toch versturen gaat het weg", async () => {
  const text = `Mijn bsn is ${BSN}`, r = await vraag({ text });
  assert.equal(r.code, 409); assert.deepEqual(kort(r), ["gevoelig|vragen|bsn1"]);
  assert.ok(!JSON.stringify(r).includes(BSN), "het nummer zelf komt niet terug");
  const id = r.nakijken![0].id; assert.equal((await vraag({ text, nagekeken: [id] })).code, 200);
  // Komt er daarna iets bij, dan is dat nieuw.
  assert.equal((await vraag({ text: `${text} en mijn wachtwoord is Zomer2026`, nagekeken: [id] })).code, 409);
  assert.equal((await vraag({ subject: `bsn ${BSN}` })).code, 409, "ook in het onderwerp");
  assert.equal((await vraag({ text: "", html: `<p>bsn <b>${BSN}</b></p>` })).code, 409, "ook in de opmaak");
});

test("zonder nagekeken (een oude app, een koppeling) vraagt de cloud niets, maar tegenhouden geldt wel", async () => {
  const text = `Mijn bsn is ${BSN}`;
  assert.equal((await stuur({ text })).code, 200);
  regel("lek-gevoelig", "tegenhouden");
  const r = await stuur({ text }); assert.equal(r.code, 409); assert.match(r.error!, /houdt dit bericht tegen/);
  const twee = await vraag({ text }); assert.deepEqual(kort(twee), ["gevoelig|tegenhouden|bsn1"]);
  assert.equal((await vraag({ text, nagekeken: [twee.nakijken![0].id] })).code, 409, "nakijken helpt dan niet");
  assert.deepEqual(kort(await vraag({ text: `Het nummer is ${BSN}` })), ["gevoelig|vragen|bsn1"], "bij twijfel een vraag");
  assert.equal((await stuur({ text: `Het nummer is ${BSN}` })).code, 200);
  regel("lek-gevoelig", "niet"); assert.equal((await vraag({ text })).code, 200);
  regel("lek-gevoelig", null);
});

test("binnen je eigen cloud kijkt niemand mee", async () => {
  await call("POST", "/api/users", { name: "Sanne", localpart: "sanne", password: "sanne-password", invite: false });
  assert.equal((await vraag({ to: ["sanne@lek.test"], text: `bsn ${BSN}` })).code, 200);
  assert.equal((await vraag({ to: ["sanne@lek.test"], bcc: [BUITEN], text: `bsn ${BSN}` })).code, 409, "gaat er één naar buiten, dan wel");
});

test("in een antwoord telt niet mee wat de ander zelf schreef, tot er iemand bij komt", async () => {
  const id = await mail(BUITEN, `Mijn bsn is ${BSN}`), text = `Dank!\n\nOp maandag schreef Anna:\n> Mijn bsn is ${BSN}`;
  assert.equal((await vraag({ text, replyToId: id })).code, 200);
  assert.deepEqual(kort(await vraag({ text, replyToId: id, cc: ["karel@elders.test"] })), ["gevoelig|vragen|bsn1"]);
  assert.equal((await vraag({ text: `Mijne is ook bsn ${BSN}`, replyToId: id })).code, 409);
});

test("bijlagen worden gelezen: gevoelige en verborgen gegevens", async () => {
  const csv = { filename: "leden.csv", base64: b64(`Naam;BSN\nJan;${BSN}\nPiet;111222333\n`) };
  assert.deepEqual(kort(await vraag({ attachments: [csv] })), ["gevoelig|vragen|leden.csv|bsn2"]);
  const xlsx = { filename: "begroting.xlsx", base64: b64(zip({ "xl/workbook.xml": '<workbook><sheets><sheet name="Totaal" sheetId="1"/><sheet name="Salarissen" sheetId="2" state="hidden"/></sheets></workbook>', "xl/worksheets/sheet1.xml": '<worksheet><cols><col min="1" max="1" hidden="1"/></cols><sheetData><row r="1" hidden="1"><c><v>1</v></c></row></sheetData></worksheet>', "xl/comments1.xml": '<comments><commentList><comment ref="A1"><text><t>Niet delen</t></text></comment></commentList></comments>' })) };
  assert.deepEqual(kort(await vraag({ attachments: [xlsx] })), ["verborgen|vragen|begroting.xlsx|bladen1 rijen2 opmerkingen1"]);
  const docx = { filename: "brief.docx", base64: b64(zip({ "word/document.xml": '<w:document><w:p><w:del w:id="1" w:author="Jan"><w:r><w:delText>te duur</w:delText></w:r></w:del><w:ins w:id="2" w:author="Jan"><w:r><w:t>prima</w:t></w:r></w:ins></w:p></w:document>', "word/comments.xml": '<w:comments><w:comment w:id="0" w:author="Jan"/></w:comments>' })) };
  assert.deepEqual(kort(await vraag({ attachments: [docx] })), ["verborgen|vragen|brief.docx|opmerkingen1 wijzigingen2"]);
  const schoon = { filename: "schoon.docx", base64: b64(zip({ "word/document.xml": "<w:document><w:p><w:r><w:t>Gewoon</w:t></w:r></w:p></w:document>" })) };
  assert.equal((await vraag({ attachments: [schoon] })).code, 200);
  assert.deepEqual(kort(await vraag({ attachments: [{ filename: "Kopie paspoort.jpg", base64: b64("geen echte foto") }] })), ["gevoelig|vragen|Kopie paspoort.jpg|identiteit1"]);
  assert.equal((await vraag({ attachments: [{ filename: "kapot.docx", base64: b64("dit is geen zip") }] })).code, 200, "wat niet te lezen is, gaat gewoon door");
  regel("lek-verborgen", "tegenhouden"); assert.match((await stuur({ attachments: [docx] })).error!, /verborgen gegevens/); regel("lek-verborgen", null);
});

test("duurt het lezen te lang, dan gaat het bericht gewoon door", async () => {
  const oud = grenzen.bijlagen; grenzen.bijlagen = 0;
  try { assert.equal((await vraag({ attachments: [{ filename: "traag.csv", base64: b64(`bsn\n${BSN}\nx`) }] })).code, 200); } finally { grenzen.bijlagen = oud; }
});

test("veel zichtbare adressen: een vraag, behalve bij één bedrijf of in Bcc", async () => {
  const lijst = (k: number, d = (i: number) => `club${i}.test`) => Array.from({ length: k }, (_, i) => `lid${"abcdefghijklmnop"[i]}zz@${d(i)}`);
  regel("lek-nieuw", "niet");
  assert.deepEqual(kort(await vraag({ to: lijst(8), cc: ["x@een.test", "y@twee.test"] })), ["adressen|vragen|10"]);
  assert.equal((await vraag({ to: lijst(9) })).code, 200);
  assert.equal((await vraag({ to: [BUITEN], bcc: lijst(14) })).code, 200);
  assert.equal((await vraag({ to: lijst(14, () => "bedrijf.test") })).code, 200, "collega's kennen elkaar");
  assert.equal((await vraag({ to: lijst(14, () => "gmail.com") })).code, 409, "bij een maildienst niet");
  regel("lek-adressen-vanaf", 5); assert.equal((await vraag({ to: lijst(5) })).code, 409);
  const id = await mail("lidazz@club0.test", "Allen", lijst(8).join(", ")); assert.equal((await vraag({ to: lijst(8), replyToId: id })).code, 200, "in dit gesprek zag iedereen ze al");
  regel("lek-adressen", "tegenhouden"); assert.match((await stuur({ to: lijst(5) })).error!, /Bcc/);
  for (const r of ["lek-adressen", "lek-adressen-vanaf", "lek-nieuw"]) regel(r, null);
});

test("een nieuw of verkeerd adres", async () => {
  const a = { attachments: [{ filename: "foto.jpg", base64: b64("x") }] };
  assert.equal((await vraag({ to: ["nieuw@onbekend.test"] })).code, 200, "zonder bijlage geen vraag");
  assert.deepEqual(kort(await vraag({ to: ["nieuw@onbekend.test"], ...a })), ["nieuw|vragen|nieuw@onbekend.test"]);
  assert.deepEqual(kort(await vraag({ to: ["Jan <jan@gmial.com>"] })), ["tikfout|vragen|jan@gmial.com|jan@gmail.com"]);
  await call("POST", "/api/contacts", { name: "Bakker", email: "Jan@bakkerij-devries.test" });
  assert.deepEqual(kort(await vraag({ to: ["jan@bakkerij-devrie.test"] })), ["tikfout|vragen|jan@bakkerij-devrie.test|jan@bakkerij-devries.test"]);
  assert.equal((await vraag({ to: ["jan@bakkerij-devries.test"], ...a })).code, 200, "een contact is bekend");
  regel("lek-nieuw", "altijd"); assert.equal((await vraag({ to: ["nieuw@onbekend.test"] })).code, 409);
  regel("lek-nieuw", "niet"); assert.equal((await vraag({ to: ["jan@gmial.com"], ...a })).code, 200); regel("lek-nieuw", null);
});

test("vanuit een mailprogramma geldt alleen wat wordt tegengehouden", async () => {
  const raw = Buffer.from(`From: rene@lek.test\r\nTo: ${BUITEN}\r\nSubject: Via Outlook\r\n\r\nMijn bsn is ${BSN}`), weg = () => submitRaw(1, "rene@lek.test", [BUITEN], raw);
  await weg(); regel("lek-gevoelig", "tegenhouden");
  await assert.rejects(weg(), (e: any) => e.responseCode === 550 && /houdt dit bericht tegen/.test(e.message)); regel("lek-gevoelig", null);
});

test("de cloud telt hoe vaak het gebeurde, zonder te zeggen bij wie", () => {
  const s = lekStand(), m = Object.values(s.maanden)[0]!; assert.equal(s.gevoelig, "vragen");
  assert.ok(m.gevraagd! > 5 && m.toch! >= 1 && m.tegen! >= 4, JSON.stringify(m)); assert.ok(!JSON.stringify(s).includes("@"));
});
