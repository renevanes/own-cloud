/** Mailregels in gewone woorden, en voorstellen uit wat je zelf steeds doet. */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "gewoon-"));
Object.assign(process.env, { DATA_DIR: tmp, MAIL_DOMAINS: "huis.test", MAIL_FROM: "rene@huis.test", SESSION_SECRET: "geheim-voor-de-test" });
const { buildApp } = await import("../src/server.js");
const { setPassword, createToken } = await import("../src/auth.js");
const { db } = await import("../src/db.js");
const { leesZin, voorstellen } = await import("../src/mail/gewoon.js");

let app: Awaited<ReturnType<typeof buildApp>>, token = "";
const doe = async (method: string, url: string, payload?: unknown, code = 200) => { const r = await app.inject({ method: method as "GET", url, payload: payload as never, headers: { authorization: `Bearer ${token}` } }); assert.equal(r.statusCode, code, r.body); return r.json(); };
before(async () => { app = await buildApp(); setPassword("een-lang-wachtwoord"); token = createToken(); });
after(async () => { await app.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

/** Kort opgeschreven: de voorwaarden, dan map, label, gelezen en ster. */
const kort = (zin: string) => { const r = leesZin(zin); return [r.conditions.map((c) => `${c.field}=${c.pattern}`).join("&"), r.folder ?? "", r.label ?? "", [r.read && "gelezen", r.star && "ster"].filter(Boolean).join("+")].join("|"); };
test("zinnen lezen, in het Nederlands en Engels", () => {
  for (const [zin, uit] of [
    ["Mail van KPN naar archief", "from=KPN|archive||"],
    ["Alle mail van KPN met een bijlage naar archief met label Telefoon", "from=KPN&attachment=1|archive|Telefoon|"],
    ["mail van Jansen en Zonen krijgt het label Klanten en een ster", "from=Jansen en Zonen||Klanten|ster"],
    ["Mail van nieuws@winkel.nl moet naar de prullenbak", "from=nieuws@winkel.nl|trash||"],
    ["Zet mail van de gemeente als gelezen in archief", "from=gemeente|archive||gelezen"],
    ["mail met factuur in het onderwerp label Facturen", "subject=factuur||Facturen|"],
    ["mail over de verbouwing krijgt label Huis", "subject=verbouwing||Huis|"],
    ['Mail van "Archief Utrecht" een ster geven', "from=Archief Utrecht|||ster"],
    ["mail aan info@huis.nl label Info", "to=info@huis.nl||Info|"],
    ["mail met het woord korting naar de prullenbak", "body=korting|trash||"],
    ["Mail from Amazon with an attachment to archive and label Orders", "from=Amazon&attachment=1|archive|Orders|"],
    ["Mark mail from Bob as read", "from=Bob|||gelezen"],
    ["Mail with invoice in the subject goes to the trash", "subject=invoice|trash||"],
    ["doe iets handigs", "|||"],
  ] as const) assert.equal(kort(zin), uit, zin);
});
test("lange onzin blijft snel", () => { const t = Date.now(); leesZin(`mail ${"met a en ".repeat(33)}`.slice(0, 300)); leesZin(`van ${"a ".repeat(148)}`); leesZin(" met".repeat(75)); assert.ok(Date.now() - t < 300); });

test("voorstellen uit wat je steeds doet, en een nee blijft een nee", async () => {
  const nu = Date.now(), zet = db.prepare("INSERT INTO messages (user_id, folder, labels, from_addr, from_name, to_addrs, date) VALUES (1,?,?,?,?,?,?)");
  const mail = (n: number, adres: string, map: string, labels: string[] = [], dag = 1) => { for (let i = 0; i < n; i++) zet.run(map, JSON.stringify(labels), adres, adres.split("@")[0], "[]", nu - dag * 864e5); };
  mail(8, "nieuws@winkel.test", "trash"); mail(6, "Bank@bank.test", "archive", ["Geld"]); mail(5, "vriend@x.test", "inbox"); mail(4, "weinig@x.test", "archive"); mail(9, "oud@x.test", "archive", [], 90); mail(7, "maat@x.test", "trash"); mail(5, "wissel@x.test", "archive"); mail(3, "wissel@x.test", "inbox");
  zet.run("sent", "[]", "rene@huis.test", "Rene", JSON.stringify([{ name: "", address: "maat@x.test" }]), nu);
  assert.deepEqual((await doe("GET", "/api/mail/rules/voorstellen")).map((v: any) => [v.adres, v.aantal, v.folder, v.label]), [["nieuws@winkel.test", 8, "trash", null], ["bank@bank.test", 6, "archive", "Geld"]]);
  await doe("POST", "/api/mail/rules/voorstellen/nee", { adressen: ["nieuws@winkel.test"] }); await doe("POST", "/api/mail/rules", { conditions: [{ field: "from", pattern: "bank@bank.test" }], folder: "archive", label: "Geld" });
  assert.deepEqual(await voorstellen(1), []);
  await doe("POST", "/api/mail/rules/lezen", { tekst: "doe iets" }, 400); assert.equal((await doe("POST", "/api/mail/rules/lezen", { tekst: "mail van KPN naar archief" })).folder, "archive");
});
