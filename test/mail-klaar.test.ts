/** Mail klaarzetten om later te openen (src/mailklaar): de controle vooraf, MTA-STS en de verslagen. Er mag nooit iets naar buiten gaan. */
import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import zlib from "node:zlib";
import nodemailer from "nodemailer";
import { SMTPServer } from "smtp-server";
import { parsePolicy } from "mailauth/lib/mta-sts.js";
import { caddyfile } from "../src/cluster/cloudinit.js";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "eigen-mailklaar-")), key = path.join(tmp, "k.pem"), cert = path.join(tmp, "c.pem");
Object.assign(process.env, { DATA_DIR: path.join(tmp, "data"), MAIL_DOMAINS: "een.test", MAIL_FROM: "owner@een.test", HOSTNAME_FQDN: "mail.een.test", SMTP_PORT: "0", TLS_CERT_FILE: cert, TLS_KEY_FILE: key });
console.log = () => {}; // losse regels tussen de uitslagen door laten Node soms struikelen ("Unable to deserialize cloned data")
const { buildApp } = await import("../src/server.js");
const { setPassword, createToken } = await import("../src/auth.js");
const { db, setSetting, getSetting } = await import("../src/db.js");
const { net, expectedRecords, runChecks, generateDkim } = await import("../src/health.js");
const { kijker } = await import("../src/mailprogramma/kijk.js");
const { mailnamen, vergeet } = await import("../src/mailprogramma/namen.js");
const { weg } = await import("../src/mail/bestemming.js");
const { setSenderResolver } = await import("../src/mail/afzender.js");
const { deliverInbound } = await import("../src/mail/inbound.js");
const { startSmtpServer, ontvangst } = await import("../src/mail/smtp.js");
const { mailOutOpen } = await import("../src/mail/slot.js");
const { proef } = await import("../src/mailklaar/hier.js");
const beleid = await import("../src/mailklaar/beleid.js");
const { ruimVerslagen } = await import("../src/mailklaar/verslagen.js");
const { runtime } = await import("../src/cluster/runtime.js");
const { resetRateLimitsForTests } = await import("../src/security/rateLimit.js");

const IP = "198.51.100.7", DAG = 864e5;
let app: Awaited<ReturnType<typeof buildApp>>, owner: string, smtp: ReturnType<typeof startSmtpServer>, ander: SMTPServer, dns: Record<string, any> = {}, ontvangen = 0;
const call = (method: string, url: string, payload?: unknown, token = owner) => app.inject({ method: method as any, url, payload: payload as any, headers: { authorization: `Bearer ${token}` } });
const ok = (r: any, code = 200) => { assert.equal(r.statusCode, code, r.body); return r.json(); };
const niets = () => Object.assign(new Error("weg"), { code: "ENOTFOUND" });
const zoek = (soort: string) => async (n: string) => { const v = dns[`${soort} ${n}`]; if (!v) throw niets(); return v; };
const poort = (s: { server: { address(): unknown } }) => (s.server.address() as AddressInfo).port;
const stand = (d: any) => Object.fromEntries(d.uitslag.punten.map((p: any) => [p.id, p.stand]));
const punt = (d: any, id: string) => d.uitslag.punten.find((p: any) => p.id === id);
const pagina = (host: string) => app.inject({ url: "/.well-known/mta-sts.txt", headers: { host } });

before(async () => {
  execFileSync("openssl", ["req", "-x509", "-newkey", "ec", "-pkeyopt", "ec_paramgen_curve:P-256", "-nodes", "-keyout", key, "-out", cert, "-days", "60", "-subj", "/CN=een.test", "-addext", "subjectAltName=DNS:mail.een.test,DNS:mx.google.test"], { stdio: "ignore" });
  app = await buildApp(); setPassword("long-test-password"); owner = createToken();
  net.resolver = { resolveMx: zoek("MX"), resolveTxt: zoek("TXT"), resolve4: zoek("A"), reverse: zoek("PTR") } as never;
  kijker.haal = async (naam, _ip, pad) => { const r = await app.inject({ url: pad, headers: { host: naam } }); return { status: r.statusCode, tekst: r.body }; };
  smtp = startSmtpServer(); ander = new SMTPServer({ authOptional: true, disabledCommands: ["AUTH"], key: fs.readFileSync(key), cert: fs.readFileSync(cert), onMailFrom(_a, _s, cb) { ontvangen++; cb(); } });
  await new Promise<void>((r) => ander.listen(0, "127.0.0.1", () => r()));
  proef.ca = fs.readFileSync(cert, "utf8"); proef.poort = () => poort(smtp as never);
  weg.mx = async () => [{ exchange: "mx.google.test", priority: 5 }]; weg.bestemmingen = async () => ["127.0.0.1"];
  weg.naarAdres = (host, adres) => ({ host: adres, port: poort(ander as never), tls: { rejectUnauthorized: false, servername: host } });
});
beforeEach(() => { resetRateLimitsForTests(); vergeet(); dns = { "A mail.een.test": [IP], [`PTR ${IP}`]: ["mail.een.test"] }; });
after(async () => { await Promise.all([smtp, ander].map((s) => new Promise<void>((r) => s.close(() => r())))); await app.close(); db.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

test("klaarzetten: elk punt is goed of ligt klaar, en er gaat geen mail naar buiten", async () => {
  let d = ok(await call("GET", "/api/mailklaar")); assert.equal(d.open, false); assert.equal(d.uitslag, null); assert.equal(d.beleid, null);
  assert.equal((await pagina("mta-sts.een.test")).statusCode, 404, "zonder jouw ja is er geen beleid");
  d = ok(await call("POST", "/api/mailklaar/nakijken")); assert.equal(punt(d, "sleutel").fix, "klaarzetten"); assert.equal(stand(d).beleid, "mis"); assert.equal(getSetting("dkim_private"), undefined, "nakijken verandert niets");
  d = ok(await call("POST", "/api/mailklaar/klaarzetten"));
  assert.deepEqual(stand(d), { slot: "goed", afzender: "goed", sleutel: "goed", proef: "goed", certificaat: "goed", weg: "goed", ptr: "goed", beleid: "klaar", dns: "klaar" });
  assert.deepEqual([d.open, mailOutOpen(), ontvangen], [false, false, 0], "nog steeds dicht, en de andere mailserver kreeg geen bericht");
  assert.equal(db.prepare("SELECT COUNT(*) FROM mail_outbox").pluck().get(), 0);
  assert.deepEqual(punt(d, "dns").regels.map((r: any) => [r.id, r.nu]), [["mx", "leeg"], ["spf", "leeg"], ["dkim", "leeg"], ["dmarc", "leeg"], ["sts-web", "leeg"], ["sts", "leeg"], ["tlsrpt", "leeg"]]);
  // Een sleutel die alvast klaarligt, maakt de gezondheid niet rood.
  assert.deepEqual((await runChecks(null)).filter((c) => c.group === "Mail" && ["fail", "warn"].includes(c.status)), []);
  const key1 = getSetting("dkim_private"); ok(await call("POST", "/api/mailklaar/klaarzetten")); assert.equal(getSetting("dkim_private"), key1, "nog een keer maakt geen nieuwe sleutel");
});

test("het beleid staat op de pagina die ervoor is, en alleen daar", async () => {
  const r = await pagina("mta-sts.een.test"); assert.equal(r.statusCode, 200); assert.match(String(r.headers["content-type"]), /^text\/plain/);
  const p = parsePolicy(r.body, { strict: true }); assert.deepEqual([p.version, p.mode, p.mx, p.maxAge], ["STSv1", "testing", ["mail.een.test"], 604800], "een andere mailserver leest het zo");
  assert.match(r.body, /mode: testing\r\nmx: mail\.een\.test\r\n/);
  for (const h of ["cloud.een.test", "mta-sts.vreemd.test", "een.test"]) assert.equal((await pagina(h)).statusCode, 404, h);
  assert.ok(mailnamen().includes("mta-sts.een.test")); const mag = async (n: string) => (await app.inject({ url: `/mailprogramma/mag?domain=${n}` })).statusCode;
  assert.equal(await mag("mta-sts.een.test"), 404, "wijst nog nergens heen: geen certificaat"); dns["A mta-sts.een.test"] = [IP]; vergeet(); assert.equal(await mag("mta-sts.een.test"), 200);
  assert.match(caddyfile({ domain: "een.test", dns: [] } as never, [], mailnamen())!, /mta-sts\.een\.test \{[\s\S]*\/\.well-known\/mta-sts\.txt/);
  assert.match(beleid.stsRegels("een.test").find((x) => x.id === "sts")!.waarde, /^v=STSv1; id=[a-z0-9]{1,32}$/);
});

const inDns = () => {
  for (const r of beleid.stsRegels("een.test")) if (r.type === "TXT") dns[`TXT ${r.naam}`] = [[r.waarde.slice(0, 20), r.waarde.slice(20)]];
  dns["A mta-sts.een.test"] = [IP]; dns["MX een.test"] = [{ exchange: "mail.een.test", priority: 10 }]; vergeet();
};
test("streng kan pas als alles klopt, en een domein dat nog niet klopt blijft op proef", async () => {
  assert.match(ok(await call("PUT", "/api/mailklaar/beleid", { kies: "streng" }), 409).error, /^Streng kan nog niet/); assert.equal(beleid.modus("een.test"), "testing");
  db.prepare("INSERT INTO domeinen (domein, code, gemaakt, bewezen) VALUES ('twee.test','x',1,1)").run();
  const oud = beleid.beleidId("een.test"); inDns();
  let d = ok(await call("PUT", "/api/mailklaar/beleid", { kies: "streng" }));
  assert.deepEqual(d.beleid.domeinen, [{ domein: "een.test", modus: "enforce" }, { domein: "twee.test", modus: "testing" }]); assert.notEqual(beleid.beleidId("een.test"), oud, "anderen zien dat er iets nieuws is");
  assert.match((await pagina("mta-sts.een.test")).body, /mode: enforce/); assert.match((await pagina("mta-sts.twee.test")).body, /mode: testing/);
  assert.equal(punt(d, "dns").regels.find((r: any) => r.id === "sts").nu, "anders"); assert.equal((await runChecks(null)).find((c) => c.id === "mail.sts")!.status, "warn", "de regel in de DNS is nu verouderd");
  inDns(); assert.equal((await runChecks(null)).find((c) => c.id === "mail.sts")!.status, "ok");
  // Even geen antwoord van de DNS is geen reden om terug te gaan; mail die ergens anders binnenkomt wel.
  const mx = dns["MX een.test"]; delete dns["MX een.test"]; Object.defineProperty(dns, "MX een.test", { configurable: true, get() { throw Object.assign(new Error("traag"), { code: "ETIMEOUT" }); } });
  ok(await call("POST", "/api/mailklaar/nakijken")); assert.equal(beleid.modus("een.test"), "enforce");
  Object.defineProperty(dns, "MX een.test", { configurable: true, value: [...mx, { exchange: "mx.elders.test", priority: 20 }] });
  d = ok(await call("POST", "/api/mailklaar/nakijken")); assert.equal(beleid.modus("een.test"), "testing"); assert.match(punt(d, "dns").detail, /mx\.elders\.test/);
});

test("uitzetten gaat netjes: eerst zeggen dat het niet meer geldt, dan pas weg", async () => {
  inDns(); ok(await call("PUT", "/api/mailklaar/beleid", { kies: "streng" })); ok(await call("PUT", "/api/mailklaar/beleid", { kies: "weg" }));
  assert.match((await pagina("mta-sts.een.test")).body, /mode: none\r\nmax_age: 86400/); const bij = (sub: string) => expectedRecords({ ips4: [IP], ips6: [] }).find((r) => r.sub === sub);
  assert.equal(bij("_mta-sts")!.values.length, 1); assert.deepEqual(bij("_smtp._tls")!.values, []);
  const k = beleid.keuze()!; assert.ok(k.tot! - Date.now() > 14 * DAG && k.tot! - Date.now() < 16 * DAG);
  setSetting("mail_sts", JSON.stringify({ ...k, tot: Date.now() - 1 })); assert.equal((await pagina("mta-sts.een.test")).statusCode, 404); assert.ok(!mailnamen().includes("mta-sts.een.test"));
  for (const sub of ["_mta-sts", "_smtp._tls", "mta-sts"]) assert.deepEqual(bij(sub)!.values, [], `${sub} gaat vanzelf uit de DNS`);
  setSetting("mail_sts", ""); assert.equal(bij("_mta-sts"), undefined, "nooit aangezet: dan blijven we eraf");
  setSetting("gmail_mode", "naast"); beleid.kiesSts("proef"); assert.equal(beleid.modus("een.test"), "none", "naast Gmail komt de mail nog bij Google binnen"); setSetting("gmail_mode", "uit");
});

test("alleen de eigenaar, en pas als elke server het kent", async () => {
  ok(await call("POST", "/api/users", { name: "Sanne", localpart: "sanne", password: "Sanne-password" })); const sanne = ok(await call("POST", "/api/login", { user: "sanne", password: "Sanne-password" })).token;
  for (const [m, u, b] of [["GET", ""], ["POST", "/nakijken"], ["POST", "/klaarzetten"], ["PUT", "/beleid", { kies: "proef" }]] as const) { ok(await call(m, `/api/mailklaar${u}`, b, sanne), 403); assert.equal((await app.inject({ method: m, url: `/api/mailklaar${u}`, payload: b as any })).statusCode, 401); }
  const mist = runtime.featureMissing; runtime.featureMissing = (n) => n === beleid.STS_FEATURE; ok(await call("POST", "/api/mailklaar/klaarzetten"), 409); runtime.featureMissing = mist;
  ok(await call("POST", "/api/users", { name: "Tls", localpart: "tls-rapporten", password: "lang-genoeg" }), 400);
});

test("wat er mis kan zijn staat er in gewone woorden", async () => {
  const oud = { bestemmingen: weg.bestemmingen, mx: weg.mx };
  weg.bestemmingen = async () => { throw Object.assign(new Error("connect ECONNREFUSED"), { code: "ECONNREFUSED" }); };
  dns = { "A mail.een.test": [IP], "TXT een.test": [["v=spf1 include:elders.test -all"]] };
  let d = ok(await call("POST", "/api/mailklaar/nakijken"));
  assert.match(punt(d, "weg").detail, /poort 25/); assert.equal(stand(d).ptr, "mis"); assert.equal(stand(d).dns, "letop"); assert.equal(punt(d, "dns").regels.find((r: any) => r.id === "spf").er, "v=spf1 include:elders.test -all");
  Object.assign(weg, oud); proef.ca = undefined; d = ok(await call("POST", "/api/mailklaar/nakijken")); assert.equal(stand(d).certificaat, "mis"); assert.match(punt(d, "weg").detail, /certificaat/); proef.ca = fs.readFileSync(cert, "utf8");
  // Met een vaste maildienst telt je eigen IP-adres niet.
  setSetting("mail_out", "off"); setSetting("mail_relay", `smtp://u:geheim@localhost:${poort(ander as never)}`); d = ok(await call("POST", "/api/mailklaar/nakijken")); assert.equal(punt(d, "ptr"), undefined); assert.equal(stand(d).weg, "mis"); assert.doesNotMatch(JSON.stringify(d), /geheim/); setSetting("mail_relay", "");
});

// ───────── Verslagen ─────────

const { privateKey, publicKey } = crypto.generateKeyPairSync("rsa", { modulusLength: 2048 });
const vanGoogle: Record<string, string[][]> = {
  "TXT s._domainkey.google.test": [[`v=DKIM1; k=rsa; p=${publicKey.export({ type: "spki", format: "der" }).toString("base64")}`]], "TXT _dmarc.google.test": [["v=DMARC1; p=reject"]], "TXT google.test": [["v=spf1 ip4:203.0.113.9 -all"]],
};
const rapport = (o: object = {}) => { const eind = new Date(Date.now() - 3600_000), begin = new Date(eind.getTime() - DAG); return { "organization-name": "Google Inc.", "date-range": { "start-datetime": begin.toISOString(), "end-datetime": eind.toISOString() }, "contact-info": "x@google.test", "report-id": crypto.randomUUID(),
  policies: [{ policy: { "policy-type": "sts", "policy-domain": "een.test" }, summary: { "total-successful-session-count": 40, "total-failure-session-count": 2 }, "failure-details": [{ "result-type": "certificate-expired", "receiving-mx-hostname": "mail.een.test", "failed-session-count": 2 }] }, { policy: { "policy-type": "sts", "policy-domain": "vreemd.test" }, summary: { "total-successful-session-count": 9 } }], ...o }; };
async function stuur(r: object | Buffer, o: { teken?: boolean; aan?: string[]; ip?: string } = {}) {
  const t = nodemailer.createTransport({ streamTransport: true, buffer: true, newline: "windows" });
  const m = await t.sendMail({ from: "noreply@google.test", to: "tls-rapporten@een.test", subject: "Report Domain: een.test", text: "zie bijlage", attachments: [{ filename: "r.json.gz", contentType: "application/tlsrpt+gzip", content: Buffer.isBuffer(r) ? r : zlib.gzipSync(JSON.stringify(r)) }],
    dkim: o.teken === false ? undefined : { domainName: "google.test", keySelector: "s", privateKey: privateKey.export({ type: "pkcs8", format: "pem" }).toString() } });
  return deliverInbound(Buffer.concat([Buffer.from(`X-Eigen-Envelope-To: ${(o.aan ?? ["tls-rapporten@een.test"]).join(", ")}\r\n`), m.message as Buffer]), { ip: o.ip ?? "203.0.113.9", helo: "mx.google.test", sender: "noreply@google.test" });
}
const aantal = () => db.prepare("SELECT COUNT(*) FROM mail_verslagen").pluck().get() as number, inMail = () => db.prepare("SELECT COUNT(*) FROM messages").pluck().get() as number;

test("een echt verslag wordt gelezen en komt niet in je mail", async () => {
  setSenderResolver(async (n, s) => { const v = vanGoogle[`${s} ${n}`]; if (!v) throw niets(); return v; });
  const r = rapport(), mail = inMail(); assert.deepEqual(await stuur(r), []); assert.equal(inMail(), mail); assert.equal(aantal(), 1, "alleen over ons eigen domein");
  await stuur(r); assert.equal(aantal(), 1, "twee keer gestuurd telt één keer");
  const v = ok(await call("GET", "/api/mailklaar")).verslagen; assert.deepEqual([v.goed, v.mis, v.van, v.fouten], [40, 2, ["google.test"], [{ soort: "certificate-expired", server: "mail.een.test", keer: 2 }]]);
  inDns(); assert.equal((await runChecks(null)).find((c) => c.id === "mail.sts")!.status, "warn", "de gezondheid laat het zien");
  assert.equal((await stuur(rapport(), { aan: ["tls-rapporten@een.test", "owner@een.test"] })).length, 1, "wie ook een kopie krijgt, krijgt die gewoon");
  setSetting("sender_check", "off"); assert.deepEqual(await stuur(rapport()), []); setSetting("sender_check", "");
});

test("wat niet echt of niet te lezen is, blijft gewone mail en telt niet mee", async () => {
  const n = aantal(); assert.equal((await stuur(rapport(), { teken: false })).length, 1, "niet ondertekend"); assert.equal(aantal(), n);
  assert.equal((await stuur(Buffer.from("geen gzip"))).length, 1); assert.equal((await stuur(zlib.gzipSync(Buffer.alloc(8e6, 32)))).length, 1, "een bom gaat niet open"); assert.equal(aantal(), n);
  await stuur(rapport({ "date-range": { "start-datetime": "2001-01-01T00:00:00Z", "end-datetime": "2001-01-02T00:00:00Z" } })); await stuur(rapport({ policies: "raar" })); assert.equal(aantal(), n);
  await stuur(rapport({ policies: [{ policy: { "policy-domain": "een.test" }, summary: { "total-successful-session-count": -5, "total-failure-session-count": "9" }, "failure-details": [{ "result-type": "<script>", "receiving-mx-hostname": "<b>", "failed-session-count": 1e99 }] }] }));
  assert.deepEqual(db.prepare("SELECT goed, mis, fouten FROM mail_verslagen ORDER BY rowid DESC LIMIT 1").get(), { goed: 0, mis: 0, fouten: '[{"soort":"anders","server":"","keer":1000000000}]' });
  setSetting("mail_sts", ""); assert.equal((await stuur(rapport())).length, 1, "staat het uit, dan is het gewoon een adres van jou");
  ruimVerslagen(Date.now() + 89 * DAG); assert.ok(aantal() > 0); ruimVerslagen(Date.now() + 91 * DAG); assert.equal(aantal(), 0);
});

test("komt het certificaat pas na het opstarten, dan versleutelt de mailserver vanaf dat moment", async () => {
  const c = fs.readFileSync(cert); fs.renameSync(cert, `${cert}.weg`); ontvangst.certificaat = 30; const s = startSmtpServer(); await new Promise((r) => setTimeout(r, 100));
  const kan = () => nodemailer.createTransport({ host: "127.0.0.1", port: poort(s as never), requireTLS: true, tls: { ca: c.toString(), servername: "mail.een.test" } }).verify().then(() => true, () => false);
  assert.equal(await kan(), false); fs.renameSync(`${cert}.weg`, cert); await new Promise((r) => setTimeout(r, 200)); assert.equal(await kan(), true);
  ontvangst.certificaat = 60_000; await new Promise<void>((r) => s.close(() => r()));
});

test("een cloud die zijn DNS zelf beheert zet de regels er zelf in", () => {
  generateDkim(); beleid.kiesSts("proef"); const r = expectedRecords({ ips4: [IP], ips6: ["2001:db8::1"] }), bij = (sub: string, type: string) => r.filter((x) => x.sub === sub && x.type === type);
  assert.deepEqual([bij("mta-sts", "A")[0].values, bij("mta-sts", "AAAA")[0].values], [[IP], ["2001:db8::1"]]); assert.match(bij("_mta-sts", "TXT")[0].values[0], /^"v=STSv1; id=\w+"$/); assert.equal(bij("_smtp._tls", "TXT")[0].values[0], '"v=TLSRPTv1; rua=mailto:tls-rapporten@een.test"');
});
