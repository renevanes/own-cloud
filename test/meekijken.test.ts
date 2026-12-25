/** Meekijken met toestemming: de code, wat de helper wel en niet ziet, het logboek en stoppen. */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "eigen-meekijken-"));
process.env.DATA_DIR = path.join(tmp, "data"); process.env.MAIL_DOMAINS = "kijk.test"; process.env.MAIL_FROM = "owner@kijk.test";
const { buildApp } = await import("../src/server.js");
const { setPassword, createToken } = await import("../src/auth.js");
const { db } = await import("../src/db.js");
const health = await import("../src/health.js");
const { zetBeleid } = await import("../src/beleid/index.js");
const { dienst, vraagDienst } = await import("../src/meekijken/dienst.js");
const { getUser } = await import("../src/users.js");
const { wisAangemeld } = await import("../src/vertrek/index.js");
let app: Awaited<ReturnType<typeof buildApp>>, token: string, sanne: string, sanneId: number, ip = 0;
const call = (method: string, url: string, payload?: unknown, t = token) => app.inject({ method: method as any, url, payload: payload as any, headers: { authorization: `Bearer ${t}` } });
const ok = (r: any, code = 200) => { assert.equal(r.statusCode, code, r.body); return r.json(); };
const ga = (url: string, o: { velden?: Record<string, string>; cookie?: string; ip?: string } = {}) => app.inject({
  method: o.velden ? "POST" : "GET", url, remoteAddress: o.ip ?? `198.51.100.${(ip = (ip + 1) % 250) + 1}`,
  headers: { ...(o.cookie ? { cookie: o.cookie } : {}), ...(o.velden ? { "content-type": "application/x-www-form-urlencoded" } : {}) }, ...(o.velden ? { payload: new URLSearchParams(o.velden).toString() } : {}),
});
const koek = (r: any) => String(r.headers["set-cookie"]).split(";")[0];
const PAD = "/d/meekijken";
const open = async (delen: string[], t = token, minuten = 60) => ok(await call("POST", "/api/meekijken", { delen, minuten }, t)) as { code: string; url: string; beurten: any[] };
const binnen = async (code: string, naam = "Piet") => { const r = await ga(PAD, { velden: { code, naam } }); assert.equal(r.statusCode, 303, r.body); return koek(r); };
const beurten = async (t = token) => ok(await call("GET", "/api/meekijken", undefined, t)).beurten as any[];

before(async () => {
  health.net.resolver = { resolveTxt: async () => [], resolveMx: async () => [], resolve4: async () => [], resolve6: async () => [], resolveSrv: async () => [], reverse: async () => [] } as any;
  app = await buildApp(); setPassword("long-test-password"); token = createToken();
  ok(await call("POST", "/api/users", { name: "Sanne", localpart: "sanne", password: "sanne-password" })); sanneId = db.prepare("SELECT id FROM users WHERE localpart='sanne'").pluck().get() as number; sanne = createToken(getUser(sanneId)!);
  const mail = db.prepare("INSERT INTO messages (message_id,folder,from_addr,from_name,to_addrs,subject,snippet,body_text,body_html,date,is_read,raw_path,size,user_id) VALUES (?,?,?,?,?,?,?,?,?,?,0,?,10,?)");
  mail.run("a", "inbox", "bank@ver.test", "De <bank>", "[]", "Je <afschrift>", "GEHEIM-knipsel", "GEHEIM-tekst", "<p>GEHEIM-html</p>", Date.now(), "x", 1);
  mail.run("b", "inbox", "arts@ver.test", "Arts", "[]", "Van Sanne", "", "", "", Date.now(), "y", sanneId);
  ok(await call("POST", "/api/events", { title: "Tandarts", description: "GEHEIM-omschrijving", location: "GEHEIM-plek", start: Date.now() + 3600e3, end: Date.now() + 7200e3 }));
  const zet = db.prepare("INSERT INTO files (user_id,parent_id,is_folder,name,size,created,updated) VALUES (?,?,?,?,?,?,?)");
  const map = zet.run(1, null, 1, "Belasting", 0, 1, 1).lastInsertRowid; zet.run(1, map, 0, "aangifte.pdf", 2000, 1, 1); zet.run(sanneId, null, 0, "dagboek.txt", 1, 1, 1);
});
after(async () => { await app.close(); db.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

test("de code werkt één keer, zonder code zie je niets, en de eigenaar van de gegevens weet het meteen", async () => {
  ok(await call("POST", "/api/meekijken", { delen: [], minuten: 60 }), 400); ok(await call("POST", "/api/meekijken", { delen: ["kluis"], minuten: 60 }), 400); ok(await call("POST", "/api/meekijken", { delen: ["mail"], minuten: 9999 }), 400);
  assert.equal((await app.inject({ method: "GET", url: "/api/meekijken" })).statusCode, 401);
  const { code, url, beurten: b } = await open(["mail"]); assert.match(code, /^[0-9A-Z]{5}-[0-9A-Z]{5}$/); assert.match(url, /\/d\/meekijken$/); assert.equal(b[0].loopt, true); assert.equal(b[0].begonnen, null);
  assert.doesNotMatch(JSON.stringify(db.prepare("SELECT * FROM meekijk_toestemming").all()), new RegExp(code.replace("-", "-?")), "alleen de hash");
  const start = await ga(PAD); assert.match(start.body, /name="code"/); assert.doesNotMatch(start.body, /<script/); assert.match(String(start.headers["content-security-policy"]), /default-src 'none'/);
  assert.equal((await ga(PAD, { velden: { code: "AAAAA-AAAAA", naam: "Piet" } })).statusCode, 403); assert.equal((await ga(`${PAD}/mail`)).statusCode, 403); assert.equal((await ga(PAD, { velden: { code, naam: " " } })).statusCode, 403);
  const r = await ga(PAD, { velden: { code: code.toLowerCase().replace("-", " "), naam: "Piet <b>" } }); assert.equal(r.statusCode, 303); assert.match(String(r.headers["set-cookie"]), /HttpOnly/); assert.match(String(r.headers["set-cookie"]), /SameSite=Strict/); assert.match(String(r.headers["set-cookie"]), /Path=\/d\/meekijken/);
  assert.equal((await ga(PAD, { velden: { code, naam: "Tweede" } })).statusCode, 403, "een tweede keer niet");
  const m = db.prepare("SELECT * FROM meldingen WHERE soort='cloud.meekijken'").all() as any[]; assert.equal(m.length, 1); assert.equal(m[0].user_id, 1); assert.match(m[0].titel, /Piet <b> kijkt nu mee/); assert.match(m[0].tekst, /niet bevestigd/);
  assert.match((await ga(PAD, { cookie: koek(r) })).body, /Piet &lt;b&gt;/);
});

test("alleen de gekozen onderdelen, van deze ene persoon, en nooit de inhoud", async () => {
  const c = await binnen((await open(["mail", "agenda", "bestanden", "fotos", "instellingen", "techniek"])).code), zie = async (p: string) => { const r = await ga(`${PAD}/${p}`, { cookie: c }); assert.equal(r.statusCode, 200, r.body); return r.body; };
  const mail = await zie("mail?map=inbox"); assert.match(mail, /Je &lt;afschrift&gt;/); assert.match(mail, /De &lt;bank&gt;/);
  const agenda = await zie("agenda"); assert.match(agenda, /Tandarts/); const map = Number(/map=(\d+)/.exec(await zie("bestanden"))![1]), inhoud = await zie(`bestanden?map=${map}`); assert.match(inhoud, /aangifte\.pdf/);
  const alles = [mail, agenda, inhoud, await zie("mail"), await zie("fotos"), await zie("instellingen"), await zie("techniek")].join(); assert.doesNotMatch(alles, /GEHEIM|Van Sanne|dagboek/);
  assert.equal((await ga(`${PAD}/bestanden?map=${db.prepare("SELECT id FROM files WHERE name='dagboek.txt'").pluck().get()}`, { cookie: c })).statusCode, 404);
  for (const p of ["kluis", "constructor", "__proto__"]) assert.equal((await ga(`${PAD}/${p}`, { cookie: c })).statusCode, 403);
  // Met het koekje van de helper werkt de gewone cloud niet.
  assert.equal((await app.inject({ method: "GET", url: "/api/meekijken", headers: { cookie: c } })).statusCode, 401);
  const weinig = await binnen((await open(["agenda"])).code); assert.equal((await ga(`${PAD}/mail`, { cookie: weinig })).statusCode, 403); assert.equal((await ga(`${PAD}/agenda`, { cookie: c })).statusCode, 403, "een nieuwe toestemming stopt de vorige");
  const van = await binnen((await open(["techniek", "mail"], sanne)).code); const t = (await ga(`${PAD}/techniek`, { cookie: van })).body; assert.doesNotMatch(t, /MX|Eigen domein/, "de cloud zelf is alleen van de eigenaar"); assert.match((await ga(`${PAD}/mail?map=inbox`, { cookie: van })).body, /Van Sanne/);
});

test("alles wat de helper opent staat in het logboek, en een tip komt aan als tekst", async () => {
  const c = await binnen((await open(["mail", "bestanden"])).code); await ga(`${PAD}/mail?map=inbox`, { cookie: c }); await ga(`${PAD}/mail?map=inbox`, { cookie: c }); await ga(`${PAD}/bestanden`, { cookie: c });
  assert.equal((await ga(`${PAD}/tip`, { cookie: c, velden: { tekst: "" } })).statusCode, 400); assert.equal((await ga(`${PAD}/tip`, { cookie: c, velden: { tekst: "Zet <je> regel uit" } })).statusCode, 303); assert.equal((await ga(`${PAD}/tip`, { velden: { tekst: "x" } })).statusCode, 403);
  const [b] = await beurten(); assert.deepEqual(b.log.map((r: any) => [r.soort, r.detail]).reverse(), [["begin", ""], ["mail", "inbox"], ["bestanden", ""], ["tip", "Zet <je> regel uit"]]);
  assert.equal(db.prepare("SELECT tekst FROM meldingen WHERE soort='cloud.meekijken' ORDER BY id DESC LIMIT 1").pluck().get(), "Zet <je> regel uit"); assert.match((await ga(PAD, { cookie: c })).body, /Zet &lt;je&gt; regel uit/);
  assert.ok(!(await beurten(sanne)).some((x) => x.log.some((r: any) => r.soort === "tip")), "een ander ziet jouw logboek niet");
  const cloud = ok(await call("GET", "/api/logboek?groep=delen&aantal=100")).regels; assert.ok(cloud.some((r: any) => r.soort === "meekijk-begin" && r.wie === "Piet" && r.buiten && r.over === "Owner")); assert.doesNotMatch(JSON.stringify(cloud), /inbox|Zet <je>/);
});

test("stoppen: door jou, de helper, de eigenaar van de cloud, de tijd, en als het niet meer mag", async () => {
  let c = await binnen((await open(["mail"], sanne)).code, "Joke"); const zie = async () => (await ga(`${PAD}/mail`, { cookie: c })).statusCode; assert.equal(await zie(), 200);
  ok(await call("DELETE", "/api/meekijken", undefined, sanne)); assert.equal(await zie(), 403); assert.equal((await beurten(sanne))[0].door, "jij"); ok(await call("DELETE", "/api/meekijken", undefined, sanne), 404);
  c = await binnen((await open(["mail"], sanne)).code); assert.match((await ga(`${PAD}/klaar`, { cookie: c, velden: {} })).body, /gestopt/); assert.equal(await zie(), 403); assert.equal((await beurten(sanne))[0].door, "helper");
  c = await binnen((await open(["mail"], sanne)).code, "Joke"); const [m] = ok(await call("GET", "/api/toegang")).meekijken.filter((x: any) => x.van === "Sanne"); assert.equal(m.wie, "Joke"); ok(await call("DELETE", `/api/toegang/meekijken/${m.id}`, undefined, sanne), 403); ok(await call("DELETE", `/api/toegang/meekijken/${m.id}`)); assert.equal(await zie(), 403); assert.equal((await beurten(sanne))[0].door, "eigenaar");
  c = await binnen((await open(["mail"], sanne)).code); db.prepare("UPDATE meekijk_toestemming SET tot=? WHERE user_id=? AND gestopt IS NULL").run(Date.now() - 1, sanneId); assert.equal(await zie(), 403); assert.equal((await beurten(sanne))[0].door, "tijd");
  const oud = await open(["mail"], sanne); db.prepare("UPDATE meekijk_toestemming SET tot=? WHERE user_id=? AND gestopt IS NULL").run(Date.now() - 1, sanneId); assert.equal((await ga(PAD, { velden: { code: oud.code, naam: "Piet" } })).statusCode, 403, "een verlopen code");
  c = await binnen((await open(["mail"], sanne)).code); zetBeleid("cloud", { meekijken: { stand: "verplicht", waarde: false } }); assert.equal(await zie(), 403); ok(await call("POST", "/api/meekijken", { delen: ["mail"], minuten: 60 }, sanne), 403); assert.equal(ok(await call("GET", "/api/meekijken", undefined, sanne)).mag, false); zetBeleid("cloud", { meekijken: null });
  db.transaction(() => wisAangemeld(sanneId))(); assert.equal((await beurten(sanne)).length, 0); assert.equal(db.prepare("SELECT COUNT(*) FROM meekijk_log WHERE user_id=?").pluck().get(sanneId), 0);
});

test("raden heeft geen zin", async () => {
  const codes = await Promise.all(Array.from({ length: 12 }, () => ga(PAD, { velden: { code: "BBBBB-BBBBB", naam: "x" }, ip: "192.0.2.9" }).then((r) => r.statusCode))); assert.ok(codes.includes(429), String(codes));
});

test("de aanbieder bevestigt wie de helper is", async () => {
  const { proefDienst } = await import("./helpers/dienst.js"); const d = await proefDienst();
  try {
    const hulp = d.medewerker("support", "Hanna"), klant = d.klant("klant"), geheim = klant.cloud.replace("Token ", "");
    dienst.vraag = (b) => vraagDienst(JSON.stringify({ url: d.url, orderId: klant.order, token: geheim }), b);
    const { url } = await d.ok("POST", `/v1/admin/clouds/${klant.order}/meekijken`, {}, hulp.auth); assert.match(url, /^https:\/\/cloud\.klant\.test\/d\/meekijken\?bewijs=/); const bewijs = new URL(url).searchParams.get("bewijs")!;
    assert.match((await ga(`${PAD}?bewijs=${bewijs}`)).body, new RegExp(`value="${bewijs}"`));
    const { code } = await open(["techniek"]); assert.equal((await ga(PAD, { velden: { code: "CCCCC-CCCCC", bewijs } })).statusCode, 403, "een verkeerde code kost je bewijs niet");
    assert.equal((await ga(PAD, { velden: { code, bewijs } })).statusCode, 303); const [b] = await beurten(); assert.equal(b.bevestigd, true); assert.match(b.wie, /^Hanna \(.+\)$/);
    assert.match((await ga(PAD, { velden: { code: (await open(["techniek"])).code, bewijs } })).body, /kon niet bevestigen/, "een bewijs werkt één keer");
    dienst.vraag = (x) => vraagDienst(JSON.stringify({ url: d.url, orderId: klant.order, token: "b".repeat(64) }), x); assert.equal(await dienst.vraag("x".repeat(32)), null);
    assert.equal(await vraagDienst(undefined, bewijs), null);
  } finally { dienst.vraag = undefined; await d.stop(); }
});
