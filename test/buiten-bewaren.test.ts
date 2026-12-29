/** Hoe lang blijft wat anderen bij je invullen (src/bewaartermijn/buiten.ts). */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "eigen-buiten-"));
process.env.DATA_DIR = path.join(tmp, "data"); process.env.MAIL_DOMAINS = "buiten.test"; process.env.MAIL_FROM = "owner@buiten.test";
const { buildApp } = await import("../src/server.js");
const { setPassword, createToken } = await import("../src/auth.js");
const { db } = await import("../src/db.js");
const { defaultCalendar } = await import("../src/users.js");
const { buitenRonde, buitenStand, antwoordenWegOp, zegBewaard, RUIM } = await import("../src/bewaartermijn/buiten.js");
let app: Awaited<ReturnType<typeof buildApp>>, token: string;
const DAG = 864e5, NU = Date.now(), dagen = (n: number) => NU - n * DAG;
const call = (method: string, url: string, payload?: unknown) => app.inject({ method: method as any, url, payload: payload as any, headers: { authorization: `Bearer ${token}` } });
const ok = (r: any) => { assert.equal(r.statusCode, 200, r.body); return r.json(); };
const kies = async (waarde: number | null) => ok(await call("PUT", "/api/beleid/mij", { id: "buiten-bewaren", waarde }));
const zijn = (tabel: string) => db.prepare(`SELECT id FROM ${tabel} ORDER BY id`).pluck().all() as string[];

const lijst = (id: string, o: { status?: string; tot?: number | null; gewijzigd?: number; link_tot?: number | null; wie?: boolean; user?: number }) => {
  db.prepare("INSERT INTO vragenlijsten (id,user_id,titel,vragen,status,tot,link_tot,gemaakt,gewijzigd) VALUES (?,?,'Enquête','[]',?,?,?,?,?)").run(id, o.user ?? 1, o.status ?? "open", o.tot ?? null, o.link_tot ?? null, dagen(900), o.gewijzigd ?? dagen(900));
  db.prepare("INSERT INTO vragenlijst_antwoorden (id,lijst_id,naam,antwoorden,gemaakt) VALUES (?,?,'Bezoeker','[]',?)").run(`a-${id}`, id, dagen(800));
  if (o.wie) db.prepare("INSERT INTO vragenlijst_wie (lijst_id,user_id,klaar) VALUES (?,1,1)").run(id);
};
const boeking = (id: string, eind: number, o: { zelf?: boolean } = {}) => {
  db.prepare("INSERT INTO events (uid,calendar_id,title,description,start,end,all_day,tz,updated,user_id) VALUES (?,?,'Jan Jansen: Kennismaken','jan@buiten.example\n\nOver mijn rug',?,?,0,'Europe/Amsterdam',?,1)").run(`e-${id}`, defaultCalendar(1), eind - 36e5, eind, o.zelf ? eind : eind - DAG);
  db.prepare("INSERT INTO boekingen (id,pagina_id,user_id,token_hash,uid,naam,gemaakt,eind) VALUES (?,'p',1,?,?,'Jan Jansen',?,?)").run(id, id, `e-${id}`, eind - DAG, eind);
};
const bestelling = (id: string, soort: string, status: string, factuur: string | null = null) => db.prepare("INSERT INTO bestellingen (id,user_id,maker,formulier_id,titel,soort,nummer,status,naam,mail,inhoud,excl,btw,incl,factuur_id,token_hash,gemaakt,gewijzigd) VALUES (?,1,1,'f','Vraag',?,'1',?,'Jan','jan@buiten.example','{}',0,0,0,?,?,?,?)")
  .run(id, soort, status, factuur, id, dagen(500), dagen(500));
const vraag = (id: string, beantwoord: number | null) => db.prepare("INSERT INTO klant_vragen (id,user_id,klant_id,naam,tekst,gemaakt,beantwoord) VALUES (?,1,'k','Jan','Wanneer?',?,?)").run(id, dagen(600), beantwoord);

before(async () => { app = await buildApp(); setPassword("long-test-password"); token = createToken(); });
after(async () => { await app.close(); db.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

test("zonder keuze blijft alles, en wie iets invult krijgt niets beloofd", async () => {
  assert.equal(buitenStand(1), null, "niets van anderen: dan staat er ook geen regel op het scherm");
  lijst("dicht", { status: "dicht", gewijzigd: dagen(400), wie: true }); lijst("datum", { tot: dagen(400) }); lijst("link", { link_tot: dagen(400) }); lijst("pas", { status: "dicht", gewijzigd: dagen(10), wie: true });
  lijst("open", { wie: true, link_tot: dagen(400) }); lijst("altijd", {}); lijst("ander", { status: "dicht", gewijzigd: dagen(400), user: 2 });
  boeking("oud", dagen(400)); boeking("zelf", dagen(400), { zelf: true }); boeking("nieuw", dagen(10)); boeking("komt", NU + 5 * DAG);
  bestelling("aanvraag", "aanvraag", "klaar"); bestelling("bezig", "aanvraag", "bezig"); bestelling("factuur", "aanvraag", "klaar", "f1"); bestelling("koop", "bestelling", "klaar");
  vraag("beantwoord", dagen(400)); vraag("wacht", null);
  await buitenRonde(NU); await buitenRonde(NU + 100 * DAG);
  assert.equal(zijn("vragenlijst_antwoorden").length, 7); assert.equal(zijn("boekingen").length, 4); assert.equal(zijn("klant_vragen").length, 2); assert.equal(zegBewaard(1), "");
  const s = buitenStand(1, NU)!; assert.equal(s.dagen, 0); assert.equal(s.op, null); assert.equal(antwoordenWegOp(1, "dicht", NU), null);
});

test("na een keuze eerst twee weken niets, en dan alleen wat voorbij is", async () => {
  await kies(365); await buitenRonde(NU);
  const s = ok(await call("GET", "/api/bewaartermijnen")).buiten; assert.deepEqual(s.per, { antwoorden: 3, boekingen: 2, aanvragen: 1, klantvragen: 1 }); assert.equal(s.aantal, 7); assert.equal(s.op, NU + RUIM * DAG);
  assert.equal(antwoordenWegOp(1, "dicht", NU), NU + RUIM * DAG); assert.equal(antwoordenWegOp(1, "pas", NU), dagen(10) + 365 * DAG); assert.equal(antwoordenWegOp(1, "open", NU), null);
  assert.match(zegBewaard(1), /365 dagen/);
  await buitenRonde(NU + (RUIM - 1) * DAG); assert.equal(zijn("vragenlijst_antwoorden").length, 7, "je kunt je nog bedenken");
  await kies(180); await buitenRonde(NU + 13 * DAG); await buitenRonde(NU + (RUIM + 1) * DAG); assert.equal(zijn("vragenlijst_antwoorden").length, 7, "korter maken begint opnieuw");
  await kies(365); await buitenRonde(NU + 28 * DAG);
  assert.deepEqual(zijn("vragenlijst_antwoorden"), ["a-altijd", "a-ander", "a-open", "a-pas"]); assert.equal(zijn("vragenlijsten").length, 7, "de vragen blijven, om nog eens te gebruiken");
  assert.deepEqual(db.prepare("SELECT lijst_id FROM vragenlijst_wie ORDER BY 1").pluck().all(), ["open", "pas"]);
  assert.deepEqual(zijn("boekingen"), ["komt", "nieuw"]); assert.deepEqual(zijn("bestellingen"), ["bezig", "factuur", "koop"], "wat bij de administratie hoort blijft"); assert.deepEqual(zijn("klant_vragen"), ["wacht"]);
});

test("de afspraak blijft in de agenda zonder naam, en wat je er zelf bij schreef blijft staan", () => {
  const e = (id: string) => db.prepare("SELECT title, description FROM events WHERE uid = ?").get(`e-${id}`);
  assert.deepEqual(e("oud"), { title: "Kennismaken", description: null });
  assert.deepEqual(e("zelf"), { title: "Kennismaken", description: "jan@buiten.example\n\nOver mijn rug" });
  assert.deepEqual(e("nieuw"), { title: "Jan Jansen: Kennismaken", description: "jan@buiten.example\n\nOver mijn rug" });
});

test("in het verslag staat hoeveel, niet van wie, en stoppen kan altijd", async () => {
  const v = ok(await call("GET", "/api/bewaartermijnen")).verslag.filter((x: any) => x.soort === "buiten");
  assert.deepEqual(Object.fromEntries(v.map((x: any) => [x.naam, x.aantal])), { antwoorden: 3, boekingen: 2, aanvragen: 1, klantvragen: 1 }); assert.ok(v.every((x: any) => x.door === null && !/Jan/.test(JSON.stringify(x))));
  await kies(null); await buitenRonde(NU + 900 * DAG); assert.equal(zijn("boekingen").length, 2);
  await kies(365); await buitenRonde(NU + 900 * DAG); assert.equal(zijn("boekingen").length, 2, "daarna weer eerst twee weken");
});
