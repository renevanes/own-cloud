/** De ondertekening van het bedrijf: waar hij komt, wie hem heeft, en dat een plaatje in een bericht geen bijlage is (src/ondertekening, src/mail/beelden.ts). */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import sharp from "sharp";
import { simpleParser } from "mailparser";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "eigen-ondertekening-"));
Object.assign(process.env, { DATA_DIR: path.join(tmp, "data"), MAIL_DOMAINS: "bakker.test", MAIL_FROM: "baas@bakker.test" });
const { buildApp } = await import("../src/server.js");
const { setPassword, createToken } = await import("../src/auth.js");
const { db, setSetting } = await import("../src/db.js");
const { config } = await import("../src/config.js");
const { storeRawMessage } = await import("../src/mail/store.js");
const { alsHtml, alsTekst, inHtml, inTekst, webadres } = await import("../src/ondertekening/opmaak.js");
let app: Awaited<ReturnType<typeof buildApp>>, baas = "", anna = "", annaId = 0;
const call = (method: string, url: string, payload?: unknown, t = baas) => app.inject({ method: method as any, url, payload: payload as any, headers: { authorization: `Bearer ${t}` } });
const ok = (r: any, code = 200) => { assert.equal(r.statusCode, code, r.body); return r.json(); };
const B = { naam: "Bakkerij <Jansen>", adres: "Dorpsstraat 1, 1234 AB Dorp", telefoon: "012 3456789", site: "bakker.test", regel: "", voet: "KvK 1", logo: "links" as const }, WEG = { ...B, wie: "voor" };
/** Verstuur aan de baas en geef het bericht zoals het de deur uitging. */
async function stuur(body: object, t = anna) {
  const r = ok(await call("POST", "/api/mail/send", { to: ["baas@bakker.test"], subject: "Hoi", text: "Dag baas", ...body }, t));
  for (let i = 0; i < 100 && db.prepare("SELECT status FROM mail_outbox WHERE id=?").pluck().get(r.outboxId) !== "sent"; i++) await new Promise((k) => setTimeout(k, 20));
  const rij = db.prepare("SELECT raw_path, mail FROM mail_outbox WHERE id=?").get(r.outboxId) as { raw_path: string; mail: string };
  return { m: await simpleParser(fs.readFileSync(path.join(config.dataDir, rij.raw_path)), { skipImageLinks: true }), mail: JSON.parse(rij.mail), sent: db.prepare("SELECT sent_id FROM mail_outbox WHERE id=?").pluck().get(r.outboxId) as number };
}

before(async () => {
  app = await buildApp(); setPassword("long-test-password"); baas = createToken();
  annaId = ok(await call("POST", "/api/users", { name: "Anna", localpart: "anna", password: "anna-password" })).user.id; anna = ok(await call("POST", "/api/login", { user: "anna", password: "anna-password" })).token;
});
after(async () => { await app.close(); db.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

test("hij komt boven het bericht waar je op antwoordt, of aan het eind als je eronder of ertussen schrijft", () => {
  const cit = "Op 1 mei schreef Jan:\n> Kom je?\n> \n> Jan";
  assert.equal(inTekst(`Ja!\n\n${cit}`, "[X]"), `Ja!\n\n[X]\n\n${cit}`); assert.equal(inTekst(`\n\n${cit}`, "[X]"), `[X]\n\n${cit}`); assert.equal(inTekst("Dag\n", "[X]"), "Dag\n\n[X]");
  assert.equal(inTekst(`${cit}\n\nJa, tot dan`, "[X]"), `${cit}\n\nJa, tot dan\n\n[X]`);
  const door = "---------- Forwarded message ----------\nFrom: Jan\n\nHoi"; assert.equal(inTekst(`Zie onder\n\n${door}`, "[X]"), `Zie onder\n\n[X]\n\n${door}`);
  assert.equal(inTekst("a\n--------------------\nb", "[X]"), "a\n--------------------\nb\n\n[X]", "een streep is geen doorgestuurd bericht");
  assert.equal(inHtml("<b>Ja!</b><br><br>Op 1 mei schreef Jan:<br>&gt; Kom je?<br>&gt; Jan", "[X]"), "<b>Ja!</b><br><br>[X]<br><br>Op 1 mei schreef Jan:<br>&gt; Kom je?<br>&gt; Jan");
  assert.equal(inHtml("<div>Ja</div><div>On May 1, Jan wrote:</div><div>&gt; Hi</div>", "[X]"), "<div>Ja</div><div><br><br>[X]<br><br>On May 1, Jan wrote:</div><div>&gt; Hi</div>");
  for (const vreemd of ["<div ".repeat(200_000), "-".repeat(400_000), "> ".repeat(200_000), "<br>".repeat(100_000)]) { const t = Date.now(); inHtml(vreemd, "[X]"); inTekst(vreemd, "[X]"); assert.ok(Date.now() - t < 2000, vreemd.slice(0, 5)); }
});

test("wat iemand invult is tekst, en alleen een gewoon webadres wordt een link", () => {
  const html = alsHtml({ ...B, site: "javascript:alert(1)", voet: "a\n<script>" }, { naam: "Anna \"x\"", functie: "<i>", telefoon: "", groet: "Groet," }, "#0c6b4e", null);
  assert.ok(!/<script|<i>|<a |href/.test(html), html); assert.ok(html.includes("Bakkerij &lt;Jansen&gt;")); assert.equal(webadres("javascript:alert(1)"), null); assert.equal(webadres("bakker.test/x"), "https://bakker.test/x");
  assert.equal(alsTekst(B, { naam: "Anna", functie: "Verkoop", telefoon: "06", groet: "Groet," }), "-- \nGroet,\n\nAnna\nVerkoop\nBakkerij <Jansen>\n\nDorpsstraat 1, 1234 AB Dorp\n06 · 012 3456789\nbakker.test\n\nKvK 1");
});

test("de eigenaar maakt hem; wat al bekend is staat er alvast", async () => {
  ok(await call("GET", "/api/ondertekening", undefined, anna), 403); ok(await call("PUT", "/api/ondertekening", WEG, anna), 403); assert.equal(ok(await call("GET", "/api/mail/prefs", undefined, anna)).bedrijf, null);
  ok(await call("PUT", "/api/huisstijl", { naam: "Bakkerij Jansen", kleur: "#1f5fbf" })); const eerst = ok(await call("GET", "/api/ondertekening")); assert.deepEqual([eerst.gemaakt, eerst.gegevens.naam, eerst.wie, eerst.logo], [false, "Bakkerij Jansen", "voor", false]);
  assert.match(ok(await call("POST", "/api/ondertekening/voorbeeld", B)).html, /Bakkerij &lt;Jansen&gt;/); assert.equal(ok(await call("GET", "/api/ondertekening")).gemaakt, false, "een voorbeeld bewaart niets");
  ok(await call("PUT", "/api/ondertekening", { ...WEG, naam: " " }), 400); ok(await call("PUT", "/api/ondertekening", { ...WEG, wie: "x" }), 400);
  assert.equal((await stuur({ ondertekening: true })).m.text?.trim(), "Dag baas", "er is nog geen ondertekening");
  assert.equal(ok(await call("PUT", "/api/ondertekening", WEG)).gemaakt, true); assert.ok(ok(await call("GET", "/api/logboek")).regels.some((r: any) => r.soort === "regel" && r.detail === "ondertekening"));
});

test("ieder vult zijn eigen regels in, en kiest per bericht zolang het niet vaststaat", async () => {
  ok(await call("PUT", "/api/mail/prefs", { bedrijf: { functie: "Verkoop <b>", telefoon: "06 1", groet: "Groeten," } }, anna));
  const p = ok(await call("GET", "/api/mail/prefs", undefined, anna)).bedrijf; assert.deepEqual([p.aan, p.vast, p.eigen], [true, false, { naam: "Anna", functie: "Verkoop <b>", telefoon: "06 1", groet: "Groeten," }]);
  assert.equal(ok(await call("GET", "/api/mail/prefs")).bedrijf.eigen.functie, "", "van een ander merk je niets");
  const { m, mail } = await stuur({ ondertekening: true }); assert.match(m.text!, /^Dag baas\n\n-- \nGroeten,\n\nAnna\nVerkoop <b>\nBakkerij <Jansen>/); assert.match(String(m.html), /Verkoop &lt;b&gt;/); assert.equal(mail.voor, undefined, "na het versturen staat de tekst er niet dubbel"); assert.equal(m.attachments.length, 0);
  assert.equal((await stuur({ ondertekening: false })).m.text?.trim(), "Dag baas"); assert.equal((await stuur({})).m.html, false, "een ander programma krijgt niets wat het niet vroeg");
  ok(await call("PUT", "/api/mail/prefs", { bedrijf: { aan: false } }, anna)); assert.equal(ok(await call("GET", "/api/mail/prefs", undefined, anna)).bedrijf.aan, false);
});

test("verplicht: onder alles wat je schrijft, en niet uit te zetten", async () => {
  ok(await call("PUT", "/api/ondertekening", { ...WEG, wie: "vast" })); assert.deepEqual([ok(await call("GET", "/api/mail/prefs", undefined, anna)).bedrijf].map((b) => [b.aan, b.vast]), [[true, true]]);
  ok(await call("PUT", "/api/mail/prefs", { bedrijf: { aan: false } }, anna), 403); ok(await call("PUT", "/api/mail/prefs", { bedrijf: { functie: "Inkoop" } }, anna));
  for (const wil of [{}, { ondertekening: false }]) assert.match((await stuur({ ...wil, html: "Dag <b>baas</b>" })).m.html as string, /Dag <b>baas<\/b><br><br><div[^>]*>.*Inkoop/s);
});

test("met logo: het staat in het bericht en niet bij de bijlagen", async () => {
  const png = await sharp({ create: { width: 600, height: 300, channels: 3, background: "#c80" } }).png().toBuffer();
  assert.equal((await app.inject({ method: "PUT", url: "/api/huisstijl/logo", payload: png, headers: { authorization: `Bearer ${baas}`, "content-type": "application/octet-stream" } })).statusCode, 200);
  const { m, sent } = await stuur({ attachments: [{ filename: "lijst.txt", base64: Buffer.from("melk").toString("base64") }] });
  const logo = m.attachments.find((a) => a.contentType === "image/png")!; assert.ok(logo.cid && logo.related); assert.ok(String(m.html).includes(`cid:${logo.cid}`)); const maat = await sharp(logo.content).metadata(); assert.ok(maat.width! <= 192 && maat.format === "png");
  for (const [id, t] of [[sent, anna], [db.prepare("SELECT id FROM messages WHERE user_id=1 AND folder='inbox' ORDER BY id DESC").pluck().get(), baas]] as const) {
    const b = ok(await call("GET", `/api/mail/messages/${id}`, undefined, t)); assert.deepEqual(b.attachments.map((a: any) => a.filename), ["lijst.txt"]); assert.match(b.body_html, /src="data:image\/png;base64,/); assert.ok(!b.body_html.includes("cid:"));
  }
  assert.equal(ok(await call("GET", "/api/mail/messages?folder=sent&limit=1", undefined, anna))[0].attachment_count, 1); assert.equal((await stuur({})).m.attachments.length, 1); assert.equal(ok(await call("GET", "/api/mail/messages?folder=sent&limit=1", undefined, anna))[0].attachment_count, 0);
  ok(await call("PUT", "/api/ondertekening", { ...WEG, wie: "vast", logo: "geen" })); assert.equal((await stuur({})).m.attachments.length, 0);
});

test("terughalen geeft je eigen tekst terug, zonder ondertekening en zonder logo", async () => {
  ok(await call("PUT", "/api/ondertekening", WEG));
  const r = ok(await call("POST", "/api/mail/later", { to: ["baas@bakker.test"], subject: "Straks", text: "Even *wachten*", ondertekening: true, sendAt: Date.now() + 36e5, attachments: [{ filename: "a.txt", base64: "YQ==" }] }, anna));
  const [rij] = ok(await call("GET", "/api/mail/outbox", undefined, anna)); assert.equal(rij.id, r.outboxId); assert.equal(rij.mail.voor, undefined);
  const { mail } = ok(await call("POST", `/api/mail/outbox/${r.outboxId}/concept`, {}, anna)); assert.deepEqual([mail.text, mail.html, mail.ondertekening, mail.attachments.map((a: any) => a.filename)], ["Even *wachten*", undefined, true, ["a.txt"]]);
});

test("een plaatje van buiten: op zijn plek in de tekst; een klein telt niet als bijlage, een groter staat er ook bij", async () => {
  const mail = (cid: string, mime: string, inhoud: Buffer, html: string) => storeRawMessage(Buffer.from(["From: x@ver.test", "To: baas@bakker.test", `Subject: ${cid}`, `Message-ID: <${cid}@ver.test>`, "MIME-Version: 1.0", "Content-Type: multipart/related; boundary=g", "", "--g", "Content-Type: text/html", "", html, "--g", `Content-Type: ${mime}`, "Content-Transfer-Encoding: base64", `Content-ID: <${cid}>`, "Content-Disposition: inline; filename=p", "", inhoud.toString("base64").replace(/.{76}/g, "$&\r\n"), "--g--", ""].join("\r\n")));
  const zie = async (id: number | null) => { const b = ok(await call("GET", `/api/mail/messages/${id}`)); return [b.attachments.length, /data:image/.test(b.body_html)]; }, img = (c: string) => `<p>Hoi</p><img src="cid:${c}">`;
  assert.deepEqual(await zie(await mail("klein", "image/png", Buffer.alloc(900, 1), img("klein"))), [0, true]); assert.deepEqual(await zie(await mail("schermafdruk", "image/png", Buffer.alloc(200_000, 1), img("schermafdruk"))), [1, true]); assert.deepEqual(await zie(await mail("groot", "image/png", Buffer.alloc(1_100_000, 1), img("groot"))), [1, false]);
  assert.deepEqual(await zie(await mail("teken", "image/svg+xml", Buffer.from("<svg/>"), img("teken"))), [1, false]); assert.deepEqual(await zie(await mail("los", "image/png", Buffer.alloc(900, 2), "<p>Hoi</p>")), [1, false]);
  const begin = Date.now(), veel = await mail("veel", "image/png", Buffer.alloc(300_000, 3), img("veel").repeat(20_000)); assert.deepEqual(await zie(veel), [1, false], "een klein bericht wordt geen reus"); assert.ok(Date.now() - begin < 5000);
  assert.deepEqual(await zie(await mail("foto1", "image/png", Buffer.alloc(900, 4), img("foto1") + img("foto1"))), [0, true]);
  const met = ok(await call("GET", "/api/mail/messages?folder=inbox&limit=50&q=" + encodeURIComponent("van:x@ver.test heeft:bijlage"))).map((m: any) => m.subject).sort(); assert.deepEqual(met, ["groot", "los", "schermafdruk", "teken", "veel"]);
});

test("niet meer gebruiken: ieders eigen handtekening is terug, en wie weggaat laat niets achter", async () => {
  assert.equal(ok(await call("DELETE", "/api/ondertekening")).gemaakt, false); assert.equal(ok(await call("GET", "/api/mail/prefs", undefined, anna)).bedrijf, null); assert.equal((await stuur({ ondertekening: true })).m.text?.trim(), "Dag baas");
  setSetting("huisstijl", ""); ok(await call("DELETE", `/api/users/${annaId}`, { confirm: "anna" })); assert.equal(db.prepare("SELECT COUNT(*) FROM settings WHERE key=?").pluck().get(`ondertekening:${annaId}`), 0);
});
