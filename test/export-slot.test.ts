/** De download van al je gegevens met een wachtwoord erop (src/slotzip.ts): open met andere programma's, dicht voor wie het wachtwoord niet heeft. */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "export-slot-"));
Object.assign(process.env, { DATA_DIR: tmp, MAIL_DOMAINS: "huis.test", MAIL_FROM: "rene@huis.test", SESSION_SECRET: "geheim-voor-de-test" });
const { buildApp } = await import("../src/server.js");
const { setPassword, createToken } = await import("../src/auth.js");
const { db } = await import("../src/db.js");
const { SlotZip, WACHTWOORD } = await import("../src/slotzip.js");
const { maakWachtwoord } = await import(new URL("../web/kluis/geheim.js", import.meta.url).href);

const WW = "paarse-olifant-fietst-42";
let app: Awaited<ReturnType<typeof buildApp>>, owner = "", lid = "";
const call = (method: string, url: string, payload?: unknown, token = owner) => app.inject({ method: method as "GET", url, payload: payload as never, headers: { authorization: `Bearer ${token}` } });
before(async () => {
  app = await buildApp(); setPassword("een-lang-wachtwoord"); owner = createToken();
  assert.equal((await call("POST", "/api/users", { name: "Lid", localpart: "lid", password: "lid-wachtwoord-1", invite: false })).statusCode, 200);
  lid = (await call("POST", "/api/login", { user: "lid", password: "lid-wachtwoord-1" })).json().token;
  assert.equal((await call("POST", "/api/notities", { titel: "Pincode-bankpas", tekst: "GEHEIM-4711" })).statusCode, 200);
});
after(async () => { await app.close(); db.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

/** Openen volgens de beschrijving van WinZip, los van hoe slotzip.ts het maakt: de plek en de maten komen uit de lijst achteraan. */
function openZip(zip: Buffer, wachtwoord: string) {
  const eind = zip.lastIndexOf("PK\x05\x06", undefined, "latin1"), eind64 = Number(zip.readBigUInt64LE(eind - 20 + 8)), lijst = Number(zip.readBigUInt64LE(eind64 + 48));
  assert.equal(zip.readUInt32LE(lijst), 0x02014b50); assert.equal(zip.readUInt16LE(lijst + 10), 99);
  const n = zip.readUInt16LE(lijst + 28), binnen = Number(zip.readBigUInt64LE(lijst + 46 + n + 4)), inpak = Number(zip.readBigUInt64LE(lijst + 46 + n + 12));
  const data = 30 + zip.readUInt16LE(26) + zip.readUInt16LE(28), k = crypto.pbkdf2Sync(wachtwoord, zip.subarray(data, data + 16), 1000, 66, "sha1");
  if (!k.subarray(64).equals(zip.subarray(data + 16, data + 18))) throw new Error("wachtwoord klopt niet");
  const dicht = zip.subarray(data + 18, data + inpak - 10); assert.equal(dicht.length, binnen);
  if (!crypto.createHmac("sha1", k.subarray(32, 64)).update(dicht).digest().subarray(0, 10).equals(zip.subarray(data + inpak - 10, data + inpak))) throw new Error("gewijzigd");
  const uit = Buffer.alloc(binnen), blok = Buffer.alloc(16);
  for (let i = 0; i < binnen; i += 16) {
    blok.writeUInt32LE(i / 16 + 1, 0); const s = crypto.createCipheriv("aes-256-ecb", k.subarray(0, 32), null).setAutoPadding(false).update(blok);
    for (let j = i; j < Math.min(i + 16, binnen); j++) uit[j] = dicht[j] ^ s[j - i];
  }
  return { naam: zip.subarray(lijst + 46, lijst + 46 + n).toString(), uit };
}
const maak = async (stukken: Buffer[], wachtwoord = WW) => { const z = new SlotZip("binnen.zip", wachtwoord), uit: Buffer[] = []; z.on("data", (b) => uit.push(b)); const klaar = new Promise((r) => z.on("end", r)); for (const s of stukken) z.write(s); z.end(); await klaar; return Buffer.concat(uit); };

test("wat erin gaat komt er weer uit, hoe de stukken ook vallen; geknoei valt op", async () => {
  for (const maten of [[], [1], [16], [5, 11, 1, 40_000, 3], [15, 17, 65_536]]) {
    const stukken = maten.map((n) => crypto.randomBytes(n)), zip = await maak(stukken); assert.ok(openZip(zip, WW).uit.equals(Buffer.concat(stukken)), String(maten));
  }
  const zelfde = Buffer.from("steeds hetzelfde"), a = await maak([zelfde]), b = await maak([zelfde]); assert.ok(!a.equals(b), "elke keer een andere sleutel");
  assert.throws(() => openZip(a, "een-ander-wachtwoord")); a[30 + a.readUInt16LE(26) + a.readUInt16LE(28) + 20] ^= 1; assert.throws(() => openZip(a, WW), /gewijzigd/);
});

test("een ander programma opent hem ook", { skip: spawnSync("7z", ["i"]).status !== 0 && "vraagt 7z" }, async () => {
  const data = crypto.randomBytes(300_000), f = path.join(tmp, "a.zip"); fs.writeFileSync(f, await maak([data]));
  assert.ok(execFileSync("7z", ["e", "-so", `-p${WW}`, f], { maxBuffer: 1 << 24, stdio: ["ignore", "pipe", "ignore"] }).equals(data));
  assert.notEqual(spawnSync("7z", ["t", "-pfout-wachtwoord", f]).status, 0);
});

test("je gegevens op slot: niets leesbaars van buiten, en binnenin de gewone download", async () => {
  for (const w of ["kort", "veertien-teken", "wachtwoord-met-é", " begint-met-spatie"]) assert.equal((await call("POST", "/api/export/slot", { wachtwoord: w })).statusCode, w === "veertien-teken" ? 200 : 400, w);
  assert.match(maakWachtwoord(), new RegExp(WACHTWOORD));
  const { bon } = (await call("POST", "/api/export/slot", { wachtwoord: WW })).json(), r = await call("GET", `/api/export/download?bon=${bon}`);
  assert.equal(r.statusCode, 200); assert.match(String(r.headers["content-disposition"]), /eigen-cloud-export-op-slot\.zip/);
  assert.ok(!r.rawPayload.includes("metadata.json"), "ook de namen niet");
  const { naam, uit } = openZip(r.rawPayload, WW), f = path.join(tmp, "binnen.zip"); assert.equal(naam, "eigen-cloud-export.zip"); fs.writeFileSync(f, uit);
  assert.match(execFileSync("unzip", ["-p", f, "metadata.json"], { encoding: "utf8" }), /GEHEIM-4711/); assert.match(execFileSync("unzip", ["-p", f, "manifest.json"], { encoding: "utf8" }), /"complete": true/);
  // De telefoon mag het nog eens proberen; een ander heeft niets aan de bon, en zonder geldige bon komt er nooit een open bestand.
  assert.equal((await call("GET", `/api/export/download?bon=${bon}`)).statusCode, 200);
  assert.equal((await call("GET", `/api/export/download?bon=${bon}`, undefined, lid)).statusCode, 410); assert.equal((await call("GET", "/api/export/download?bon=verzonnen")).statusCode, 410);
  assert.ok((await call("GET", "/api/export/download")).rawPayload.includes("metadata.json"), "zonder slot kan nog steeds");
});
