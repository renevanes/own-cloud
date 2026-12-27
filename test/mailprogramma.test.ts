/** Mailprogramma's die zichzelf instellen (src/mailprogramma): van een adres tot ingelogd, met nagebootste programma's. */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import type { AddressInfo, Server } from "node:net";
import os from "node:os";
import path from "node:path";
import { caddyfile } from "../src/cluster/cloudinit.js";
import { outlook, outlookVraag, thunderbird, type Vraag } from "./helpers/mailprogramma.js";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "eigen-mailprogramma-"));
process.env.DATA_DIR = path.join(tmp, "data"); process.env.MAIL_DOMAINS = "een.test"; process.env.MAIL_FROM = "owner@een.test";
const { buildApp } = await import("../src/server.js");
const { setPassword, createToken } = await import("../src/auth.js");
const { db, setSetting, getSetting } = await import("../src/db.js");
const { net, gmailMode } = await import("../src/health.js");
const { config } = await import("../src/config.js");
const { kijker, opnieuw } = await import("../src/mailprogramma/kijk.js");
const { vergeet } = await import("../src/mailprogramma/namen.js");
const { zetMailnamen } = await import("../src/mailprogramma/dns.js");
const { startImapServer } = await import("../src/mail/imap/server.js");
const { startSubmissionServer } = await import("../src/mail/submission.js");
const { ImapFlow } = await import("imapflow");
const nodemailer = (await import("nodemailer")).default;

let app: Awaited<ReturnType<typeof buildApp>>, owner: string, imap: Server, submit: ReturnType<typeof startSubmissionServer>, imapPoort = 0, smtpPoort = 0;
/** Naam → servers. Wat er niet in staat, bestaat niet. */
let dns: Record<string, string[]> = {};
const HIER = ["192.0.2.1", "192.0.2.2"], cert = path.join(tmp, "cert.pem");
const call = (method: string, url: string, payload?: unknown, token = owner) => app.inject({ method: method as any, url, payload: payload as any, headers: { authorization: `Bearer ${token}` } });
const ok = (r: any, code = 200) => { assert.equal(r.statusCode, code, r.body); return r.json(); };
/** Zoals een programma van buiten binnenkomt: alleen namen die hierheen wijzen, en de webserver laat alleen deze paden door. */
const vraag: Vraag = async (method, url, lichaam) => {
  const u = new URL(url);
  if (!dns[u.hostname]) return { status: 0, type: "", tekst: "" };
  const r = await app.inject({ method, url: u.pathname + u.search, headers: { host: u.hostname, ...(lichaam ? { "content-type": "text/xml; charset=utf-8" } : {}) }, payload: lichaam });
  return { status: r.statusCode, type: String(r.headers["content-type"]), tekst: r.body };
};
const extraDomein = (domein: string) => db.prepare("INSERT INTO domeinen (domein, code, gemaakt, bewezen) VALUES (?,?,?,?)").run(domein, "x", 1, 1);

before(async () => {
  fs.writeFileSync(cert, "x"); process.env.TLS_CERT_FILE = cert;
  app = await buildApp(); setPassword("long-test-password"); owner = createToken();
  net.resolver = { resolve4: async (n: string) => { if (!dns[n]) throw Object.assign(new Error("weg"), { code: "ENOTFOUND" }); return dns[n]; }, resolveTxt: async () => [], resolveMx: async () => [], reverse: async () => [] } as never;
  dns = { [config.hostname]: HIER, "autoconfig.een.test": HIER, "autodiscover.een.test": HIER };
  imap = startImapServer({ port: 0, host: "127.0.0.1", insecureForTests: true })!; await new Promise((r) => imap.once("listening", r)); imapPoort = (imap.address() as AddressInfo).port;
  submit = startSubmissionServer({ port: 0, host: "127.0.0.1", insecureForTests: true })!; await new Promise((r) => setTimeout(r, 100)); smtpPoort = ((submit as any).server.address() as AddressInfo).port;
});
after(async () => { imap.close(); submit?.close(); await app.close(); db.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

test("Thunderbird en Outlook vinden de servers met alleen een adres, en kunnen er meteen mee inloggen", async () => {
  const { password } = ok(await call("POST", "/api/security/credentials", { password: "long-test-password", label: "Outlook", scopes: ["mail"] }));
  for (const zoek of [thunderbird, outlook]) {
    const g = (await zoek(vraag, "owner@een.test"))!;
    assert.deepEqual([g.imap, g.smtp], [{ host: config.hostname, poort: 993, naam: "owner@een.test" }, { host: config.hostname, poort: 465, naam: "owner@een.test" }], g.waar);
    const c = new ImapFlow({ host: "127.0.0.1", port: imapPoort, secure: false, doSTARTTLS: false, auth: { user: g.imap.naam, pass: password }, logger: false, disableAutoIdle: true } as any);
    await c.connect(); await c.logout();
    assert.equal(await nodemailer.createTransport({ host: "127.0.0.1", port: smtpPoort, secure: false, ignoreTLS: true, auth: { user: g.smtp.naam, pass: password } }).verify(), true);
  }
});

test("elk adres krijgt hetzelfde antwoord, ook als het niet bestaat; een vreemd domein krijgt niets", async () => {
  const een = await thunderbird(vraag, "owner@een.test"), geen = await thunderbird(vraag, "bestaat-niet@een.test");
  assert.equal(een!.imap.host, geen!.imap.host); assert.equal((await outlook(vraag, "bestaat-niet@een.test"))!.imap.poort, 993);
  const tekst = async (q: string, host = "autoconfig.een.test") => (await app.inject({ url: `/mail/config-v1.1.xml${q}`, headers: { host } }));
  assert.equal((await tekst("?emailaddress=owner@een.test")).body, (await tekst("?emailaddress=bestaat-niet@een.test")).body);
  assert.equal((await tekst("?emailaddress=x@vreemd.test", "autoconfig.vreemd.test")).statusCode, 404);
  assert.equal((await tekst("", "autoconfig.een.test")).statusCode, 200, "zonder adres telt de naam waaronder gevraagd wordt");
  dns["autodiscover.vreemd.test"] = HIER; assert.equal(await outlook(vraag, "x@vreemd.test"), null); delete dns["autodiscover.vreemd.test"];
});

test("elke schrijfwijze die programma's gebruiken werkt; een kapotte vraag of een vraag om Exchange krijgt een foutcode", async () => {
  for (const pad of ["/mail/config-v1.1.xml", "/.well-known/autoconfig/mail/config-v1.1.xml", "/.well-known/client-autoconfig.xml"]) assert.match((await vraag("GET", `https://autoconfig.een.test${pad}`)).tekst, /<clientConfig version="1\.1">/, pad);
  for (const pad of ["/autodiscover/autodiscover.xml", "/Autodiscover/Autodiscover.xml", "/AutoDiscover/AutoDiscover.xml", "/Autodiscover/autodiscover.xml"]) assert.match((await vraag("POST", `https://autodiscover.een.test${pad}`, outlookVraag("owner@een.test"))).tekst, /<Type>IMAP<\/Type>/, pad);
  const code = async (lichaam?: string) => /<ErrorCode>(\d+)/.exec((await vraag(lichaam ? "POST" : "GET", "https://autodiscover.een.test/autodiscover/autodiscover.xml", lichaam)).tekst)?.[1];
  assert.equal(await code(), "600"); assert.equal(await code("<Autodiscover><niets/></Autodiscover>"), "600"); assert.equal(await code(outlookVraag("<script>@een.test")), "600");
  assert.equal(await code(outlookVraag("owner@een.test", "http://schemas.microsoft.com/exchange/autodiscover/mobilesync/responseschema/2006")), "601");
  const vreemd = (await vraag("POST", "https://autodiscover.een.test/autodiscover/autodiscover.xml", outlookVraag("a&amp;b@een.test"))).tekst;
  assert.match(vreemd, /<LoginName>a&amp;b@een\.test<\/LoginName>/, "wat iemand meestuurt, blijft tekst");
  assert.equal((await app.inject({ method: "POST", url: "/autodiscover/autodiscover.xml", headers: { "content-type": "text/xml" }, payload: "x".repeat(20_000) })).statusCode, 413);
});

test("uit is uit, en zonder certificaat valt er niets in te stellen", async () => {
  const mag = async (naam: string) => (await app.inject({ url: `/mailprogramma/mag?domain=${naam}` })).statusCode;
  assert.equal(ok(await call("PUT", "/api/mailprogramma", { aan: false })).aan, false);
  assert.equal(await thunderbird(vraag, "owner@een.test"), null); assert.equal(await outlook(vraag, "owner@een.test"), null); assert.equal(await mag("autoconfig.een.test"), 404);
  ok(await call("PUT", "/api/mailprogramma", { aan: true })); assert.equal(await mag("autoconfig.een.test"), 200);
  fs.renameSync(cert, `${cert}.weg`); assert.equal(await thunderbird(vraag, "owner@een.test"), null); assert.equal(ok(await call("GET", "/api/mailprogramma")).beschikbaar, false); fs.renameSync(`${cert}.weg`, cert);
  assert.ok(await thunderbird(vraag, "owner@een.test"));
});

test("een certificaat komt er alleen voor een naam van deze cloud die hierheen wijst", async () => {
  const mag = async (naam: string) => (await app.inject({ url: `/mailprogramma/mag?domain=${naam}` })).statusCode;
  extraDomein("twee.test"); vergeet();
  assert.equal(await mag("autoconfig.een.test"), 200); assert.equal(await mag("AUTODISCOVER.een.test"), 200);
  assert.equal(await mag("autoconfig.twee.test"), 404, "wijst nog nergens heen"); assert.equal(await mag("cloud.een.test"), 404); assert.equal(await mag("autoconfig.vreemd.test"), 404); assert.equal(await mag(""), 404);
  dns["autodiscover.twee.test"] = ["198.51.100.9"]; vergeet(); assert.equal(await mag("autodiscover.twee.test"), 404, "wijst naar een ander");
  dns["autodiscover.twee.test"] = [HIER[1]]; vergeet(); assert.equal(await mag("autodiscover.twee.test"), 200);
});

test("het scherm: per adres of een programma het zelf vindt, nagekeken bij elke server", async () => {
  const gezien: string[] = []; let stuk = "";
  kijker.haal = async (naam, ip, pad) => { gezien.push(`${naam} ${ip}`); if (ip === stuk) return { status: 0, tekst: "" }; const r = await vraag("GET", `https://${naam}${pad}`); return { status: r.status, tekst: r.tekst }; };
  const stand = async () => { for (;;) { const d = ok(await call("GET", "/api/mailprogramma")); if (!JSON.stringify(d).includes('"bezig"')) return d; await new Promise((r) => setTimeout(r, 20)); } };
  opnieuw(); let d = await stand();
  assert.deepEqual(d.adressen, [{ adres: "owner@een.test", thunderbird: "ja", outlook: "ja" }]); assert.deepEqual(d.domeinen.map((x: any) => [x.domein, x.thunderbird, x.outlook]), [["een.test", "ja", "ja"], ["twee.test", "nee", "ja"]]);
  assert.ok(gezien.includes("autoconfig.een.test 192.0.2.1") && gezien.includes("autoconfig.een.test 192.0.2.2"));
  stuk = HIER[1]; opnieuw(); d = await stand(); assert.equal(d.adressen[0].outlook, "nee", "werkt het maar bij één van de twee, dan beloven we het niet");
  // Een huisgenoot ziet zijn eigen adressen, niet de domeinen van de cloud, en kan het niet uitzetten.
  ok(await call("POST", "/api/users", { name: "Sanne", localpart: "sanne", password: "Sanne-password" })); const sanne = ok(await call("POST", "/api/login", { user: "sanne", password: "Sanne-password" })).token;
  d = ok(await call("GET", "/api/mailprogramma", undefined, sanne)); assert.deepEqual(d.adressen.map((a: any) => a.adres), ["sanne@een.test"]); assert.equal(d.domeinen, undefined); ok(await call("PUT", "/api/mailprogramma", { aan: false }, sanne), 403);
  assert.equal((await app.inject({ url: "/api/mailprogramma" })).statusCode, 401);
});

test("webserver: alleen de paar adressen die een programma nodig heeft, met een certificaat op verzoek", () => {
  const cfg = { domain: "een.test", dns: [] } as never, namen = ["autoconfig.een.test", "autodiscover.een.test"];
  assert.equal(caddyfile(cfg, [], []), caddyfile(cfg), "uit: precies wat het was"); assert.doesNotMatch(caddyfile(cfg)!, /on_demand/);
  const alleen = caddyfile(cfg, [], namen)!, samen = caddyfile(cfg, ["192.0.2.7"], namen)!;
  assert.match(alleen, /on_demand_tls \{\n\t\task http:\/\/127\.0\.0\.1:3000\/mailprogramma\/mag/); assert.match(alleen, /\nautoconfig\.een\.test, autodiscover\.een\.test \{\n\ttls \{\n\t\ton_demand\n\t\}/);
  assert.match(samen, /http:\/\/autoconfig\.een\.test, http:\/\/autodiscover\.een\.test \{\n\t@door/, "de vraag om een certificaat kan bij de andere server uitkomen"); assert.match(samen, /on_demand\n\t\tissuer acme \{\n\t\t\tdisable_tlsalpn_challenge/);
  assert.doesNotMatch(caddyfile(cfg, [], ["autoconfig.raar {\n", "autoconfig"])!, /on_demand|raar/, "een rare naam houdt de webserver niet tegen");
});

test("eigen DNS: de namen komen erbij als ze vrij zijn, en gaan weer weg als je het uitzet", async () => {
  const gezet: string[] = []; let kapot = false;
  const bij = [{ name: "nep", setRecords: async (sub: string, type: string, w: string[]) => { if (kapot) throw new Error("stuk"); gezet.push(`${sub} ${type} ${w.join(",")}`); } }] as never, ips = { ips4: HIER, ips6: [] };
  assert.equal(gmailMode() === "naast", false);
  dns = { [config.hostname]: HIER, "autodiscover.een.test": ["198.51.100.9"] };
  await zetMailnamen(bij, "een.test", ips);
  assert.deepEqual(gezet, ["autoconfig A 192.0.2.1,192.0.2.2", "autoconfig AAAA "], "autodiscover wijst al naar een ander: daar blijven we af"); assert.equal(getSetting("mailprogramma_dns"), "autoconfig");
  gezet.length = 0; dns["autoconfig.een.test"] = HIER; await zetMailnamen(bij, "een.test", { ips4: [HIER[0]], ips6: [] }); assert.equal(gezet[0], "autoconfig A 192.0.2.1", "een nieuwe server: de naam gaat mee");
  setSetting("mailprogramma_uit", "1"); kapot = true; await zetMailnamen(bij, "een.test", ips); assert.equal(getSetting("mailprogramma_dns"), "autoconfig", "mislukt: straks nog eens");
  kapot = false; gezet.length = 0; await zetMailnamen(bij, "een.test", ips); assert.deepEqual(gezet, ["autoconfig A ", "autoconfig AAAA "]); assert.equal(getSetting("mailprogramma_dns"), "");
  gezet.length = 0; await zetMailnamen(bij, "een.test", ips); await zetMailnamen([], "een.test", ips); assert.deepEqual(gezet, []);
  setSetting("mailprogramma_uit", "");
});
