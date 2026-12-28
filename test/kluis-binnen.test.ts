import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import { test } from "node:test";
import { pathToFileURL } from "node:url";
const laad = (p: string) => import(pathToFileURL(`${process.cwd()}/web/kluis/${p}`).href), D = "test/helpers/wachtwoorden/", rauw = (f: string) => new Uint8Array(fs.readFileSync(D + f));
const { lees, vanBestand } = await laad("wachtwoord/binnen/lees.js"), { maakPlan } = await laad("wachtwoord/binnen/plan.js"), { twofishOpen, chacha20, salsa20 } = await laad("wachtwoord/cijfers.js");
const open = (inhoud: Uint8Array | string, sleutel = {}, naam = "x") => lees(vanBestand(new File([inhoud as BlobPart], naam)), sleutel);
const hex = (s: string) => Uint8Array.from(Buffer.from(s, "hex"));
/** Doet na wat het scherm doet: het plan in de kluis zetten. */
const zet = (items: any[], plan: any) => { const m = new Map(items.map((i) => [i.id, i])); for (const s of plan.schrijf) m.set(s.id, { ...s.inhoud, id: s.id, versie: (s.oud?.versie ?? 0) + 1, delen: 0, weg: null }); return [...m.values()]; };
const tel = (p: any) => [p.nieuw, p.bij, p.stond, p.weg];

test("versleuteling die een browser niet kent: bekende voorbeelden van Twofish, ChaCha20 en Salsa20", () => {
  // Twofish met een sleutel van 256 nullen: nul wordt 57ff… De iv zorgt dat er een geldige aanvulling uitkomt.
  const iv = new Uint8Array(16).fill(7); iv[15] = 1; assert.deepEqual([...twofishOpen(new Uint8Array(32), iv, hex("57ff739d4dc92c1bd7fc01700cc8216f"))], Array(15).fill(7));
  const sleutel = hex("0123456789abcdeffedcba987654321000112233445566778899aabbccddeeff"), ct = hex("37527be0052334b89f0cfccae87cfa20"), iv2 = new Uint8Array(16); iv2[15] = 1; assert.equal(twofishOpen(sleutel, iv2, ct).length, 15); assert.equal(twofishOpen(sleutel, new Uint8Array(16), ct), null);
  const nul = new Uint8Array(64), c = chacha20(new Uint8Array(32), new Uint8Array(12)); assert.equal(Buffer.from(c(nul)).toString("hex").slice(0, 32), "76b8e0ada0f13d90405d6ae55386bd28");
  const k = new Uint8Array(32); k[0] = 0x80; const s = salsa20(k, new Uint8Array(8)), in_ = new Uint8Array(10), een = s(in_), twee = s(in_); assert.equal(Buffer.concat([een, twee]).toString("hex"), "e3be8fdd8beca2e3ea8ef9475b29a6e7003951e1");
});

test("KeePass 4 en 3.1: wachtwoord met sleutelbestand, mappen, inlogcodes, eigen velden en eerdere versies", async () => {
  const r = await open(rauw("keepass4.kdbx"), { wachtwoord: "proef één", sleutelbestand: rauw("keepass.key") }); assert.deepEqual([r.naam, r.items.length, r.bijlagen], ["KeePass", 3, 1]);
  const [a, b, c] = r.items; assert.deepEqual([a.naam, a.gebruiker, a.wachtwoord, a.map, a.sites], ["Voorbeeld & Zoon <nl>", "sanne@voorbeeld.test", "tweede-Geheim é€", "Werk/Servers", ["https://www.voorbeeld.test/inloggen", "https://extra.voorbeeld.test"]]);
  assert.equal(a.notitie, "Regel één\nRegel twee\n\nKlantnummer: 12345"); assert.match(a.totp, /secret=GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ/); assert.deepEqual([a.versies.length, a.versies[0].wachtwoord], [1, "eerste-Geheim"]); assert.ok(a.wwSinds > 0);
  assert.match(b.totp, /digits=8&period=60/); assert.equal(c.notitie, "1234 links, 5678 rechts"); assert.ok(!JSON.stringify(r).includes("prullenbak"));
  await assert.rejects(open(rauw("keepass4.kdbx")), { reden: "wachtwoord" }); await assert.rejects(open(rauw("keepass4.kdbx"), { wachtwoord: "proef één" }), { reden: "wachtwoord" });
  const stuk = rauw("keepass4.kdbx"); stuk[200]! ^= 1; await assert.rejects(open(stuk, { wachtwoord: "proef één", sleutelbestand: rauw("keepass.key") }), /beschadigd/);
  const drie = await open(rauw("keepass3.kdbx"), { wachtwoord: "1", sleutelbestand: rauw("keepass3.key") }); assert.deepEqual([drie.items[0].naam, drie.items[0].wachtwoord], ["Voorbeeldsite", "geheim123"]);
});
/** Een klein bestand zoals KeePass 1 het maakt, met AES. */
function kdb(wachtwoord: string, rondes = 6000) {
  const veld = (soort: number, d: Buffer) => { const k = Buffer.alloc(6); k.writeUInt16LE(soort); k.writeUInt32LE(d.length, 2); return Buffer.concat([k, d]); }, t = (s: string) => Buffer.from(`${s}\0`), u32 = (n: number) => { const b = Buffer.alloc(4); b.writeUInt32LE(n); return b; }, eind = veld(0xffff, Buffer.alloc(0));
  const groep = (id: number, naam: string, diep: number) => [veld(1, u32(id)), veld(2, t(naam)), veld(8, Buffer.from([diep, 0])), eind], regel = (n: number, groepId: number, v: string[]) => [veld(1, Buffer.alloc(16, n)), veld(2, u32(groepId)), ...[4, 5, 6, 7, 8].map((s, i) => veld(s, t(v[i] ?? ""))), veld(10, Buffer.from([0x1f, 0x96, 0x42, 0x10, 0x00])), eind];
  const regels = [regel(1, 2, ["Bank", "https://bank.test", "sanne", "geheim-é", "notitie"]), regel(2, 3, ["Weg", "", "x", "y"]), regel(3, 1, ["Meta-Info", "$", "SYSTEM", ""])], open = Buffer.concat([...groep(1, "Thuis", 0), ...groep(2, "Geld", 1), ...groep(3, "Backup", 0), ...regels.flat()]);
  const sha = (...d: Buffer[]) => crypto.createHash("sha256").update(Buffer.concat(d)).digest(), zaad = crypto.randomBytes(16), iv = crypto.randomBytes(16), zaad2 = crypto.randomBytes(32), ecb = crypto.createCipheriv("aes-256-ecb", zaad2, null); let s = sha(Buffer.from(wachtwoord, "latin1")); for (let n = 0; n < rondes; n++) s = ecb.update(s);
  const c = crypto.createCipheriv("aes-256-cbc", sha(zaad, sha(s)), iv);
  return new Uint8Array(Buffer.concat([u32(0x9aa2d903), u32(0xb54bfb65), u32(3), u32(0x00030004), zaad, iv, u32(3), u32(regels.length), sha(open), zaad2, u32(rondes), c.update(open), c.final()]));
}
test("KeePass 1 (.kdb): een wachtwoord met een accent, mappen in mappen, en zonder de prullenbak", async () => {
  const b = kdb("wachtwoord met é"), r = await open(b, { wachtwoord: "wachtwoord met é" }); assert.deepEqual(r.items.map((i: any) => [i.naam, i.map, i.wachtwoord, i.sites[0]]), [["Bank", "Thuis/Geld", "geheim-é", "https://bank.test"]]); assert.equal(new Date(r.items[0].wwSinds).getUTCFullYear(), 2021);
  await assert.rejects(open(b, { wachtwoord: "iets anders" }), { reden: "wachtwoord" });
});

test("de back-up van René Tools: alleen de stukjes die nodig zijn, met de nummers van KeePass", async () => {
  const f = vanBestand(new File([rauw("tools.rtb")], "backup-1.rtb")), r = await lees(f, { wachtwoord: "geheime zin met é" }); assert.deepEqual([r.naam, r.items.length], ["René Tools", 2]);
  const a = r.items[0]; assert.deepEqual([a.naam, a.map, a.favoriet, a.codes, a.wwSinds, a.anders.id, a.versies[0].wachtwoord], ["Voorbeeldwinkel", "Winkels", true, "aaa-111\n✓ bbb-222", 1705000000000, "1a86da1a025b11f28ac99dfc9ce53c55", "oud"]); assert.match(a.totp, /^otpauth:/);
  await assert.rejects(lees(f, { wachtwoord: "fout" }), { reden: "wachtwoord" }); await assert.rejects(lees(f), { reden: "wachtwoord" }); await assert.rejects(open(rauw("tools.rtb").slice(0, 50_000), { wachtwoord: "geheime zin met é" }), /beschadigd|niet compleet|past niet/);
});
test("het herstelbestand van de authenticator van René Tools, met een herstelcode", async () => {
  const vb = JSON.parse(fs.readFileSync(`${D}herstel.json`, "utf8")), html = `<!doctype html><script type="application/json" id="herstel-data">${JSON.stringify(vb.gegevens)}</script>`, r = await open(html, { wachtwoord: vb.codes[1].toLowerCase().replaceAll("-", " ") });
  assert.ok(r.items.length > 0 && r.items.some((i: any) => i.totp)); assert.ok(r.items.every((i: any) => i.naam)); await assert.rejects(open(html), { reden: "herstelcode" }); await assert.rejects(open(html, { wachtwoord: `${vb.codes[0].slice(0, -1)}!` }), /tikfout/);
});

test("Bitwarden: gewoon en met een wachtwoord; kaarten gaan niet mee", async () => {
  const j = { encrypted: false, folders: [{ id: "f1", name: "Werk/Mail" }], items: [
    { id: "AAAA-1", folderId: "f1", type: 1, name: "Post", notes: "let op", favorite: true, fields: [{ name: "Pin", value: "1234", type: 1 }], login: { uris: [{ uri: "https://post.test" }], username: "sanne", password: "nieuw", totp: "GEZDGNBVGY3TQOJQ" }, passwordHistory: [{ lastUsedDate: "2025-01-02T10:00:00Z", password: "oud" }], creationDate: "2024-01-01T10:00:00Z" },
    { id: "b", type: 3, name: "Bankpas" }, { id: "c", type: 2, name: "Wifi", notes: "thuis" }, { id: "d", type: 1, name: "Weg", deletedDate: "2025-01-01", login: {} }] };
  const klopt = (r: any) => { assert.deepEqual([r.naam, r.items.length, r.overgeslagen], ["Bitwarden", 2, 2]); assert.deepEqual([r.items[0].map, r.items[0].notitie, r.items[0].versies[0].wachtwoord, r.items[0].id], ["Werk/Mail", "let op\n\nPin: 1234", "oud", "aaaa-1"]); assert.match(r.items[0].totp, /secret=GEZD/); }; klopt(await open(JSON.stringify(j)));
  const zout = "c2FsdA==", hoofd = crypto.pbkdf2Sync("sesam", zout, 1000, 32, "sha256"), stuk = (n: string) => crypto.createHmac("sha256", hoofd).update(`${n}\x01`).digest(), enc = stuk("enc"), mac = stuk("mac");
  const dicht = (t: string) => { const iv = crypto.randomBytes(16), c = crypto.createCipheriv("aes-256-cbc", enc, iv), ct = Buffer.concat([c.update(t), c.final()]); return `2.${iv.toString("base64")}|${ct.toString("base64")}|${crypto.createHmac("sha256", mac).update(iv).update(ct).digest("base64")}`; };
  const slot = JSON.stringify({ encrypted: true, passwordProtected: true, salt: zout, kdfType: 0, kdfIterations: 1000, encKeyValidation_DO_NOT_EDIT: dicht("x"), data: dicht(JSON.stringify(j)) }); klopt(await open(slot, { wachtwoord: "sesam" })); await assert.rejects(open(slot), { reden: "wachtwoord" }); await assert.rejects(open(slot, { wachtwoord: "nee" }), { reden: "wachtwoord" });
  await assert.rejects(open(JSON.stringify({ encrypted: true, items: [] })), /Bitwarden-account/);
});
test("tabellen uit browsers en andere programma's", async () => {
  const een = async (csv: string) => { const r = await open(csv); return { ...r.items[0], programma: r.naam, aantal: r.items.length, over: r.overgeslagen }; };
  const chrome = await een("name,url,username,password,note\nwinkel.test,https://winkel.test/in,tim,\"a\"\"b,c\",\"regel 1\nregel 2\"\n"); assert.deepEqual([chrome.programma, chrome.wachtwoord, chrome.notitie, chrome.sites[0]], ["Google", 'a"b,c', "regel 1\nregel 2", "https://winkel.test/in"]);
  const firefox = await een('"url","username","password","httpRealm","formActionOrigin","guid","timeCreated","timeLastUsed","timePasswordChanged"\r\n"https://winkel.test","tim","x","","https://winkel.test","{1}","1700000000000","1700000000001","1700000000002"\r\n'); assert.deepEqual([firefox.programma, firefox.wwSinds, firefox.notitie], ["Firefox", 1700000000002, ""]);
  const lastpass = await een("url,username,password,totp,extra,name,grouping,fav\nhttp://sn,,,,geheim briefje,Notitie,Werk\\Mail,1\n"); assert.deepEqual([lastpass.programma, lastpass.sites, lastpass.notitie, lastpass.map, lastpass.favoriet], ["LastPass", [], "geheim briefje", "Werk/Mail", true]);
  const keepassxc = await een('"Group","Title","Username","Password","URL","Notes","TOTP","Icon"\n"Root/Werk","A","b","c","https://a.test","","otpauth://totp/A:b?secret=GEZDGNBVGY3TQOJQ","0"\n'); assert.deepEqual([keepassxc.programma, keepassxc.map], ["KeePassXC", "Werk"]); assert.match(keepassxc.totp, /GEZDGNBV/);
  const nl = await een("Naam;Gebruikersnaam;Wachtwoord;Website;Klantnummer\nBank;sanne;geheim;bank.test;99\n"); assert.deepEqual([nl.naam, nl.gebruiker, nl.wachtwoord, nl.sites, nl.notitie], ["Bank", "sanne", "geheim", ["bank.test"], "Klantnummer: 99"]);
  const bw = await een("folder,favorite,type,name,notes,fields,reprompt,login_uri,login_username,login_password,login_totp\nWerk,,login,A,,Pin: 1,0,\"https://a.test,https://b.test\",u,p,\nx,,card,Pas,,,0,,,,\n"); assert.deepEqual([bw.programma, bw.sites.length, bw.notitie, bw.over, bw.aantal], ["Bitwarden", 2, "Pin: 1", 1, 1]);
  for (const x of ["datum,bedrag\n1,2\n", "zomaar tekst", "", "{}", "<html></html>", "\x00\x01\x02"]) await assert.rejects(open(x), /herkennen we niet|is leeg/, JSON.stringify(x));
});
test("1Password, Proton Pass en authenticators", async () => {
  const { Zip } = await import(pathToFileURL(`${process.cwd()}/web/shared/zip.js`).href), inZip = async (naam: string, j: object) => { const z = new Zip(); (globalThis as any).Document ??= class {}; await z.zet(naam, JSON.stringify(j)); return new Uint8Array(await z.blob("application/zip").arrayBuffer()); };
  const een = await open(await inZip("export.data", { accounts: [{ vaults: [{ attrs: { name: "Privé" }, items: [{ uuid: "u1", categoryUuid: "001", createdAt: 1700000000, overview: { title: "Bank", url: "https://bank.test", urls: [{ url: "https://bank.test" }] }, details: { loginFields: [{ designation: "username", value: "sanne" }, { designation: "password", value: "x" }], notesPlain: "n", sections: [{ fields: [{ title: "code", value: { totp: "GEZDGNBVGY3TQOJQ" } }, { title: "Pin", value: { concealed: "12" } }] }], passwordHistory: [{ value: "oud", time: 1710000000 }] } }, { categoryUuid: "002" }] }] }] }));
  assert.deepEqual([een.naam, een.items.length, een.overgeslagen, een.items[0].gebruiker, een.items[0].notitie, een.items[0].sites.length, een.items[0].versies[0].wachtwoord, een.items[0].wwSinds], ["1Password", 1, 1, "sanne", "n\n\nPin: 12", 1, "oud", 1710000000000]); assert.ok(een.items[0].totp);
  const pp = await open(await inZip("Proton Pass/data.json", { encrypted: false, vaults: { a: { name: "Werk", items: [{ itemId: "i1", state: 1, createTime: 1700000000, data: { type: "login", metadata: { name: "Post", note: "" }, content: { itemEmail: "s@voorbeeld.test", itemUsername: "sanne", password: "p", urls: ["https://post.test"], totpUri: "" }, extraFields: [] } }, { data: { type: "creditCard" } }] } } })); assert.deepEqual([pp.naam, pp.items[0].gebruiker, pp.items[0].notitie, pp.overgeslagen], ["Proton Pass", "sanne", "E-mail: s@voorbeeld.test", 1]);
  const db = { version: 3, entries: [{ type: "totp", uuid: "e1", name: "sanne", issuer: "Bank", note: "", favorite: true, info: { secret: "GEZDGNBVGY3TQOJQ", algo: "SHA256", digits: 8, period: 60 }, groups: ["g"] }, { type: "hotp", info: { secret: "GEZDGNBVGY3TQOJQ" } }], groups: [{ uuid: "g", name: "Werk" }] };
  const ae = (r: any) => assert.deepEqual([r.naam, r.items.length, r.overgeslagen, r.items[0].naam, r.items[0].map, r.items[0].totp.slice(-32)], ["Aegis", 1, 1, "Bank", "Werk", "digits=8&period=60&algorithm=SHA256".slice(-32)]); ae(await open(JSON.stringify({ version: 1, header: { slots: null, params: null }, db })));
  const gcm = (k: Buffer, d: Buffer) => { const nonce = crypto.randomBytes(12), c = crypto.createCipheriv("aes-256-gcm", k, nonce), uit = Buffer.concat([c.update(d), c.final()]); return { uit, p: { nonce: nonce.toString("hex"), tag: c.getAuthTag().toString("hex") } }; }, hoofd = crypto.randomBytes(32), zout = crypto.randomBytes(32), s = gcm(crypto.scryptSync("sesam", zout, 32, { N: 1024, r: 8, p: 1 }), hoofd), i = gcm(hoofd, Buffer.from(JSON.stringify(db)));
  const dicht = JSON.stringify({ version: 1, header: { slots: [{ type: 2 }, { type: 1, key: s.uit.toString("hex"), key_params: s.p, n: 1024, r: 8, p: 1, salt: zout.toString("hex") }], params: i.p }, db: i.uit.toString("base64") }); ae(await open(dicht, { wachtwoord: "sesam" })); await assert.rejects(open(dicht, { wachtwoord: "nee" }), { reden: "wachtwoord" });
  const fas = await open(JSON.stringify({ schemaVersion: 4, services: [{ name: "Bank", secret: "GEZDGNBVGY3TQOJQ", otp: { account: "sanne", issuer: "Bank BV", digits: 6, period: 30, algorithm: "SHA1", tokenType: "TOTP" }, groupId: "g" }], groups: [{ id: "g", name: "Werk" }] })); assert.deepEqual([fas.naam, fas.items[0].naam, fas.items[0].gebruiker, fas.items[0].map], ["2FAS", "Bank BV", "sanne", "Werk"]);
  const ente = await open(`otpauth://totp/Bank:sanne?secret=GEZDGNBVGY3TQOJQ&issuer=Bank\notpauth://hotp/x?secret=GEZDGNBVGY3TQOJQ&counter=1\n`); assert.deepEqual([ente.items.length, ente.overgeslagen], [1, 1]);
});

test("nog een keer binnenhalen geeft niets dubbel, ook niet uit een andere bron", async () => {
  const tools = await open(rauw("tools.rtb"), { wachtwoord: "geheime zin met é" }); let p = await maakPlan(tools, []); assert.deepEqual(tel(p), [2, 0, 0, 0]); let kluis = zet([], p); assert.equal(kluis[0].herkomst, "René Tools"); assert.ok(kluis[0].versies.length === 1 && kluis.every((i) => i.soort === "login"));
  p = await maakPlan(tools, kluis); assert.deepEqual([...tel(p), p.schrijf.length], [0, 0, 2, 0, 0]);
  // Dezelfde login uit KeePass zelf, en uit de browser
  const kp = { bron: "keepass", naam: "KeePass", items: [{ naam: "Voorbeeldwinkel", gebruiker: "tim", wachtwoord: "Tools-geheim-1", sites: ["https://winkel.test"], notitie: "", totp: tools.items[0].totp, codes: "aaa-111\n✓ bbb-222", id: tools.items[0].anders.id }] }; assert.deepEqual(tel(await maakPlan(kp, kluis)), [0, 0, 1, 0]);
  p = await maakPlan(await open("name,url,username,password\nwinkel.test,https://www.winkel.test/in,Tim,Tools-geheim-1\nwinkel.test,https://www.winkel.test/in,tim,ander-wachtwoord\n"), kluis); assert.deepEqual(tel(p), [1, 0, 1, 0]);
  // In de prullenbak: het blijft weg
  const weg = kluis.map((i) => ({ ...i, weg: 1 })); p = await maakPlan(tools, weg); assert.deepEqual(tel(p), [0, 0, 0, 2]);
});
test("veranderd in de bron, hier, of op beide plekken", async () => {
  const bron = (over = {}) => ({ bron: "keepass", naam: "KeePass", items: [{ naam: "Bank", gebruiker: "sanne", wachtwoord: "een", sites: ["bank.test"], notitie: "", totp: "", codes: "", id: "k1", ...over }] }), { wijzig } = await laad("wachtwoord/login.js");
  let kluis = zet([], await maakPlan(bron(), []));
  let p = await maakPlan(bron({ wachtwoord: "twee" }), kluis); assert.deepEqual(tel(p), [0, 1, 0, 0]); assert.deepEqual([p.schrijf[0].inhoud.wachtwoord, p.schrijf[0].inhoud.versies[0].wachtwoord, p.schrijf[0].inhoud.versies[0].door, p.schrijf[0].oud.versie], ["twee", "een", "KeePass", 1]);
  kluis = kluis.map((i) => ({ ...wijzig(i, { notitie: "hier erbij" }), id: i.id, versie: 2, delen: 0, weg: null })); p = await maakPlan(bron({ wachtwoord: "twee" }), kluis); assert.deepEqual([p.schrijf[0].inhoud.wachtwoord, p.schrijf[0].inhoud.notitie], ["twee", "hier erbij"], "alleen wat in de bron veranderde");
  kluis = kluis.map((i) => ({ ...wijzig(i, { wachtwoord: "hier" }), id: i.id, versie: 3, delen: 0, weg: null })); p = await maakPlan(bron({ wachtwoord: "daar" }), kluis); assert.equal(p.schrijf[0].inhoud.wachtwoord, "hier"); assert.equal(p.schrijf[0].inhoud.versies[0].wachtwoord, "daar"); kluis = zet(kluis, p); assert.deepEqual(tel(await maakPlan(bron({ wachtwoord: "daar" }), kluis)), [0, 0, 1, 0]);
});
test("inlogcodes uit een authenticator komen bij de login die er al is; notities met dezelfde naam blijven apart", async () => {
  const kluis = zet([], await maakPlan({ bron: "csv", naam: "Google", items: [{ naam: "bank.test", gebruiker: "sanne", wachtwoord: "x", sites: ["https://bank.test"] }] }, [])), auth = { bron: "2fas", naam: "2FAS", items: [{ naam: "Bank", gebruiker: "Sanne", totp: "otpauth://totp/?secret=GEZDGNBVGY3TQOJQ&digits=6&period=30&algorithm=SHA1" }, { naam: "Forum", gebruiker: "tim", totp: "otpauth://totp/?secret=MFRGGZDFMZTWQ2LK&digits=6&period=30&algorithm=SHA1" }] };
  let p = await maakPlan(auth, kluis); assert.deepEqual(tel(p), [1, 1, 0, 0]); const na = zet(kluis, p); assert.equal(na.length, 2); assert.ok(na[0].totp && na[0].wachtwoord === "x"); assert.deepEqual(tel(await maakPlan(auth, na)), [0, 0, 2, 0]);
  p = await maakPlan({ bron: "csv", naam: "x", items: [{ naam: "Code", notitie: "een" }, { naam: "Code", notitie: "twee" }, { naam: "Code", notitie: "een" }, {}] }, []); assert.deepEqual([...tel(p), p.stuk], [2, 0, 1, 0, 1]);
});
test("dezelfde inlogcode bij twee accounts: het tweede wachtwoord raakt niet kwijt", async () => {
  const csv = "name,url,username,password,totp\nWinkel,https://winkel.test,sanne,een,JBSWY3DPEHPK3PXP\nWinkel zakelijk,https://zaak.test,sanne,twee,JBSWY3DPEHPK3PXP", er = zet([], await maakPlan(await open(csv), []));
  assert.deepEqual(er.map((i) => i.wachtwoord).sort(), ["een", "twee"]); assert.deepEqual(tel(await maakPlan(await open(csv), er)), [0, 0, 2, 0]);
});
test("buiten de kluis bewaren en weer binnenhalen: alles is er nog, ook rare tekens in een wachtwoord", async () => {
  const { alsCsv } = await laad("wachtwoord/bewaren.js"), { alsAdressen } = await laad("wachtwoord/binnen/json.js"), { inhoudVan } = await laad("wachtwoord/login.js");
  const items = [{ naam: 'De "Winkel", hoek', gebruiker: "sanne", wachtwoord: '=1+1,"; \\n é', sites: ["https://winkel.test/a?b=1,2", "https://www.winkel.test"], notitie: "regel 1\nregel 2", totp: "otpauth://totp/?secret=JBSWY3DPEHPK3PXP&digits=8&period=60&algorithm=SHA256", codes: "", map: "Thuis/Winkels", favoriet: true }, { naam: "Wifi", gebruiker: "", wachtwoord: "", sites: [], notitie: "sleutel onder de mat", totp: "", codes: "" }];
  const terug = (await open(alsCsv(items))).items; assert.deepEqual(terug.map(inhoudVan), items.map(inhoudVan)); assert.deepEqual([terug[0].map, terug[0].favoriet], ["Thuis/Winkels", true]);
  assert.match(alsCsv([{ ...items[1], codes: "✓ aaa\nbbb" }]), /\(gebruikt\) aaa\nbbb/); assert.equal((await open(alsAdressen(items))).items[0].totp, items[0].totp);
});
test("duizenden logins: het plan is er binnen een paar tellen", async () => {
  const items = Array.from({ length: 4000 }, (_, n) => ({ naam: `Site ${n}`, gebruiker: n % 3 ? "sanne@voorbeeld.test" : `g${n}`, wachtwoord: `w${n}`, sites: [`https://site${n}.test`], notitie: "", totp: "", codes: "", id: `k${n}` })), t = Date.now(), p = await maakPlan({ bron: "keepass", naam: "KeePass", items }, []); assert.equal(p.nieuw, 4000); assert.deepEqual(tel(await maakPlan({ bron: "keepass", naam: "KeePass", items }, zet([], p))), [0, 0, 4000, 0]); assert.ok(Date.now() - t < 25_000, `${Date.now() - t} ms`); console.log(`4000 logins: ${Date.now() - t} ms`);
});
