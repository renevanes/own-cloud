/** Bewaartermijnen (src/bewaartermijn): eerst een lijst en dan pas weg, vastzetten overal waar iets weg kan, en de prullenbak van de mail. */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "eigen-bewaren-"));
process.env.DATA_DIR = path.join(tmp, "data"); process.env.MAIL_DOMAINS = "bewaren.test"; process.env.MAIL_FROM = "owner@bewaren.test";
const { buildApp } = await import("../src/server.js");
const { setPassword, createToken } = await import("../src/auth.js");
const { db } = await import("../src/db.js");
const { addFile, change, copyTree, createFolder, restore, trash } = await import("../src/bestanden/store.js"), { getFile } = await import("../src/bestanden/basis.js");
const { blijftTot, grens } = await import("../src/bewaartermijn/kern.js"), { voorbeeldVoor } = await import("../src/bewaartermijn/voorstel.js");
const { accountVast } = await import("../src/bewaartermijn/vast.js"), { bewaarRonde, RUIM } = await import("../src/bewaartermijn/index.js"), { bewaarFeiten, wachtOpJa } = await import("../src/bewaartermijn/stand.js");
const { expungeMessages, moveMessages, syncMailbox } = await import("../src/mail/imap/mailbox.js"), { dagHier } = await import("../src/dag.js");
const { voerUit } = await import("../src/vertrek/overdracht.js");
let app: Awaited<ReturnType<typeof buildApp>>, owner: string;
const DAG = 864e5, NU = Date.now(), dagen = (n: number) => NU - n * DAG;
const call = (method: string, url: string, payload?: unknown, token = owner) => app.inject({ method: method as any, url, payload: payload as any, headers: { authorization: `Bearer ${token}` } });
const ok = (r: any, code = 200) => { assert.equal(r.statusCode, code, r.body); return r.json(); };
const nee = (r: any, tekst: RegExp, code = 423) => { assert.equal(r.statusCode, code, r.body); assert.match(r.json().error, tekst); };
const add = async (name: string) => { const id = ok(await call("POST", "/api/users", { name, localpart: name.toLowerCase(), password: `${name}-password` })).user.id as number; return [id, ok(await call("POST", "/api/login", { user: name.toLowerCase(), password: `${name}-password` })).token] as const; };
let teller = 0;
const zet = (wie: number, map: number | null, naam: string, updated: number, inhoud = `${naam}-${++teller}`) => { const t = path.join(tmp, `t${++teller}`); fs.writeFileSync(t, inhoud); return addFile(t, { owner: wie, parent: map, name: naam, size: Buffer.byteLength(inhoud), sha256: crypto.createHash("sha256").update(inhoud).digest("hex"), updated }, true).file; };
const mail = (wie: number, onderwerp: string, date: number, folder = "archive", labels: string[] = []) => Number(db.prepare("INSERT INTO messages (user_id, message_id, folder, labels, subject, from_addr, date, size) VALUES (?,?,?,?,?,'x@y.test',?,100)").run(wie, `<${++teller}@x>`, folder, JSON.stringify(labels), onderwerp, date).lastInsertRowid);
const waar = (id: number) => db.prepare("SELECT folder FROM messages WHERE id = ?").pluck().get(id) as string | undefined, weg = (id: number) => !!getFile(id)?.deleted_at;
const termijn = async (b: Record<string, unknown>, token = owner) => ok(await call("POST", "/api/bewaartermijnen", { termijn: "4w", vanaf: "wijziging", vast: 0, daarna: "vraag", ...b, ding: String(b.ding) }, token));
const lijst = async (id: string, token = owner) => ok(await call("GET", `/api/bewaartermijnen/${id}/lijst`, undefined, token));

before(async () => { app = await buildApp(); setPassword("long-test-password"); owner = createToken(); });
after(async () => { await app.close(); db.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

test("rekenen: de laatste dag en de grens zijn het altijd eens", () => {
  for (const vanaf of ["wijziging", "jaar"] as const) for (const t of ["4w", "3m", "12m", "84m"]) for (let i = 0; i < 400; i += 7) {
    const moment = Date.UTC(2024, 0, 1 + i, 13), tot = blijftTot({ termijn: t, vanaf }, moment), na = new Date(Date.parse(tot) + DAG).toISOString().slice(0, 10);
    assert.ok(moment >= grens({ termijn: t, vanaf }, tot), `${tot} hoort er nog bij`); assert.ok(moment < grens({ termijn: t, vanaf }, na), `${na} niet meer`);
  }
  assert.equal(blijftTot({ termijn: "84m", vanaf: "jaar" }, Date.UTC(2026, 4, 3)), "2033-12-31", "administratie: zeven jaar na het jaar waar het bij hoort");
});

test("voorstellen uit de naam van een map of label", () => {
  for (const [naam, id] of [["Sollicitaties 2026", "sollicitanten"], ["Facturen", "administratie"], ["Boekhouding", "administratie"], ["Loonstroken", "salaris"], ["Oud-medewerkers", "uit-dienst"], ["Vakantie", undefined], ["Manufacturen", undefined]]) assert.equal(voorbeeldVoor(naam!)?.id, id, naam);
});

test("een map: eerst een lijst, houden wat moet blijven, en pas na een ja naar de prullenbak", async () => {
  const map = createFolder(1, null, "Sollicitaties"), jan = createFolder(1, map.id, "Jan"), els = createFolder(1, map.id, "Els"), rest = createFolder(1, map.id, "Bewaren");
  const a = zet(1, jan.id, "cv.pdf", dagen(60)), b = zet(1, jan.id, "brief.pdf", dagen(50)), c = zet(1, els.id, "cv.pdf", dagen(60)), d = zet(1, els.id, "nieuw.pdf", dagen(2)), e = zet(1, rest.id, "vast.pdf", dagen(300)), los = zet(1, map.id, "vacature.pdf", dagen(90));
  assert.ok(ok(await call("GET", "/api/bewaartermijnen")).voorstellen.some((v: any) => v.ding === String(map.id) && v.voorbeeld === "sollicitanten"));
  const r = await termijn({ soort: "map", ding: map.id }); assert.equal(r.open, 5); assert.equal(wachtOpJa(1), 1); assert.ok(ok(await call("GET", "/api/doen")).items.some((x: any) => x.id === "mij:bewaren"));
  assert.ok(!ok(await call("GET", "/api/bewaartermijnen")).voorstellen.some((v: any) => v.ding === String(map.id)));
  await termijn({ soort: "map", ding: rest.id, termijn: "60m" }); // dichterbij, dus die telt daar
  let l = await lijst(r.id); assert.deepEqual(l.items.map((x: any) => x.id), [los.id, a.id, c.id, b.id].sort((x, y) => getFile(x)!.updated - getFile(y)!.updated || x - y)); assert.equal(l.items.find((x: any) => x.id === a.id).sub, "Jan");
  ok(await call("POST", `/api/bewaartermijnen/${r.id}/houd`, { dingen: [los.id] }));
  nee(await call("POST", `/api/bewaartermijnen/${r.id}/weg`, { dag: l.dag, kenmerk: l.kenmerk }), /veranderd/, 409); assert.ok(!weg(a.id), "wat je goedkeurt is precies wat je zag");
  l = await lijst(r.id); assert.equal(l.aantal, 3);
  assert.equal(ok(await call("POST", `/api/bewaartermijnen/${r.id}/weg`, { dag: l.dag, kenmerk: l.kenmerk })).aantal, 3);
  assert.deepEqual([jan, a, b, c, els, d, e, los, map].map((f) => weg(f.id)), [true, true, true, true, false, false, false, false, false]);
  assert.equal(getFile(a.id)!.trash_root, jan.id, "de hele map van Jan ging in één keer, met zijn naam erbij");
  assert.equal((await lijst(r.id)).aantal, 0); assert.equal(wachtOpJa(1), 0);
  restore(getFile(jan.id)!); assert.equal((await lijst(r.id)).aantal, 0, "wat iemand terugzet, komt niet meteen weer op de lijst");
  const v = ok(await call("GET", "/api/bewaartermijnen")).verslag[0]; assert.deepEqual([v.naam, v.aantal, v.oudste, v.nieuwste], ["Sollicitaties", 3, a.updated, b.updated]);
  assert.ok(!JSON.stringify(ok(await call("GET", "/api/logboek?aantal=50")).regels.filter((x: any) => x.soort.startsWith("termijn"))).includes("Sollicitaties"), "in het logboek van de cloud staat geen naam");
});

test("vanzelf gaat pas weg nadat het twee weken op de lijst stond, en nooit vlak na een nieuwe keuze", async () => {
  const map = createFolder(1, null, "Tijdelijk"), oud = zet(1, map.id, "oud.txt", dagen(200)), net = zet(1, map.id, "net.txt", dagen(28 + 5)), nieuw = zet(1, map.id, "nieuw.txt", dagen(1));
  const r = await termijn({ soort: "map", ding: map.id, daarna: "vanzelf" }); assert.equal(r.open, 2); assert.ok(r.vanzelfOp > NU + 13 * DAG);
  await bewaarRonde(NU, true); assert.ok(!weg(oud.id));
  db.prepare("UPDATE bewaarregels SET gewijzigd = ? WHERE id = ?").run(dagen(RUIM + 1), r.id);
  await bewaarRonde(NU, true); assert.deepEqual([oud, net, nieuw].map((f) => weg(f.id)), [true, false, false]);
  assert.equal(ok(await call("GET", "/api/bewaartermijnen")).verslag.find((x: any) => x.naam === "Tijdelijk").door, null);
  // Eén keer per dag is genoeg.
  zet(1, map.id, "ook-oud.txt", dagen(200)); await bewaarRonde(NU); assert.equal(ok(await call("GET", "/api/bewaartermijnen")).verslag.filter((x: any) => x.naam === "Tijdelijk").length, 1);
});

test("vastzetten: niet weg, niet anders, niet uit de map, via welke weg ook", async () => {
  const map = createFolder(1, null, "Boeken 2025"), sub = createFolder(1, map.id, "Kwartaal 1"), f = zet(1, sub.id, "balans.pdf", dagen(20)), elders = createFolder(1, null, "Elders"), tot = `${Number(dagHier().slice(0, 4)) + 7}-12-31`;
  nee(await call("PUT", `/api/bewaartermijnen/vast/${map.id}`, { tot: "2020-01-01" }), /nog komt/, 400);
  ok(await call("PUT", `/api/bewaartermijnen/vast/${map.id}`, { tot, reden: "Belastingdienst" }));
  for (const id of [f.id, sub.id, map.id]) nee(await call("DELETE", `/api/bestanden/${id}`), /ligt/);
  nee(await call("PATCH", `/api/bestanden/${f.id}`, { map: elders.id }), /binnen die map/); ok(await call("PATCH", `/api/bestanden/${f.id}`, { map: map.id })); ok(await call("PATCH", `/api/bestanden/${f.id}`, { map: sub.id, naam: "balans 2025.pdf" }));
  assert.throws(() => zet(1, sub.id, "balans 2025.pdf", NU, "andere inhoud"), /niets anders in/); assert.throws(() => trash(getFile(map.id)!), /ligt iets vast/);
  copyTree(getFile(f.id)!, 1, elders.id, "kopie.pdf"); // een kopie is vrij
  const kopie = db.prepare("SELECT id FROM files WHERE parent_id = ?").pluck().get(elders.id) as number; ok(await call("DELETE", `/api/bestanden/${kopie}`));
  const s = ok(await call("GET", `/api/bewaartermijnen/vast/${f.id}`)); assert.deepEqual(s.slot, { tot, map: "Boeken 2025" }); assert.equal(s.eigen, null);
  // Ook een map erboven kan niet weg; en wat vastligt komt op geen enkele lijst.
  const boven = createFolder(1, null, "Alles"); change(getFile(map.id)!, { parent: boven.id }); nee(await call("DELETE", `/api/bestanden/${boven.id}`), /ligt iets vast/);
  assert.equal((await termijn({ soort: "map", ding: boven.id, termijn: "4w" })).open, 0);
  // Een ander kan er niet aan komen.
  const [, piet] = await add("Piet"); assert.equal((await call("DELETE", `/api/bewaartermijnen/vast/${map.id}`, undefined, piet)).statusCode, 404);
  ok(await call("DELETE", `/api/bewaartermijnen/vast/${map.id}`)); ok(await call("DELETE", `/api/bestanden/${f.id}`));
  const log = ok(await call("GET", "/api/logboek?aantal=50")).regels.map((x: any) => x.soort); assert.ok(log.includes("vast-bij") && log.includes("vast-weg"));
});

test("een termijn die vastzet: wat nog moet blijven kan niet weg, wat erover is wel", async () => {
  const map = createFolder(1, null, "Administratie"), jaar = new Date().getFullYear(), oud = zet(1, map.id, "oud.pdf", Date.UTC(jaar - 9, 5, 1)), nieuw = zet(1, map.id, "nieuw.pdf", Date.UTC(jaar - 3, 5, 1)), vast = `${jaar - 3 + 7}-12-31`;
  const r = await termijn({ soort: "map", ding: map.id, termijn: "84m", vanaf: "jaar", vast: 1 }); assert.equal(r.open, 1);
  nee(await call("DELETE", `/api/bestanden/${nieuw.id}`), new RegExp(`31 december ${vast.slice(0, 4)}`)); nee(await call("DELETE", `/api/bestanden/${map.id}`), /ligt iets vast/);
  zet(1, map.id, "nieuw.pdf", Date.UTC(jaar - 2, 1, 1), "verbeterd"); // anders worden mag bij deze keuze
  ok(await call("PATCH", `/api/bewaartermijnen/${r.id}`, { termijn: "84m", vanaf: "jaar", vast: 2, daarna: "vraag" })); assert.throws(() => zet(1, map.id, "nieuw.pdf", NU, "nog eens"), /niets anders in/);
  ok(await call("DELETE", `/api/bestanden/${oud.id}`));
  ok(await call("PATCH", `/api/bewaartermijnen/${r.id}`, { termijn: "12m", vanaf: "wijziging", vast: 0, daarna: "vraag" })); ok(await call("DELETE", `/api/bestanden/${nieuw.id}`));
  assert.ok(ok(await call("GET", "/api/logboek?aantal=50")).regels.some((x: any) => x.soort === "termijn-losser"));
});

test("mail: het label telt boven de map, de langste termijn wint, en vast is vast", async () => {

  for (const n of ["Klant", "Contract"]) ok(await call("POST", "/api/mail/labels", { name: n }));
  const a = mail(1, "alleen klant", dagen(100), "archive", ["Klant"]), b = mail(1, "allebei", dagen(100), "archive", ["Klant", "Contract"]), c = mail(1, "geen label", dagen(400), "archive"), d = mail(1, "vers", dagen(3), "archive", ["Klant"]);
  const klant = await termijn({ soort: "label", ding: "Klant" }), contract = await termijn({ soort: "label", ding: "Contract", termijn: "84m", vast: 1 }), archief = await termijn({ soort: "mailmap", ding: "archive", termijn: "12m" });
  nee(await call("POST", "/api/bewaartermijnen", { soort: "mailmap", ding: "inbox", termijn: "12m", vanaf: "wijziging", vast: 1, daarna: "vraag" }), /Postvak IN/, 400);
  const nrs = async (id: string) => (await lijst(id)).items.map((x: any) => x.id); assert.deepEqual([await nrs(klant.id), await nrs(contract.id), await nrs(archief.id)], [[a], [], [c]]);
  nee(await call("DELETE", `/api/mail/messages/${b}`), /ligt vast/); nee(await call("PATCH", `/api/mail/messages/${b}`, { folder: "spam" }), /ligt vast/); nee(await call("POST", "/api/mail/bulk", { ids: [a, b], folder: "trash" }), /Eén van deze/);
  nee(await call("POST", "/api/mail/bulk", { ids: [b], removeLabel: "Contract" }), /kan het label er niet af/); nee(await call("PUT", "/api/mail/labels", { from: "Contract", to: "" }), /bewaartermijn/); assert.deepEqual([waar(a), waar(b)], ["archive", "archive"]);
  ok(await call("PATCH", `/api/mail/messages/${b}`, { folder: "inbox" })); syncMailbox(1, "inbox"); expungeMessages(1, "inbox", [b]); assert.equal(waar(b), "inbox"); assert.throws(() => moveMessages(1, [b], "trash"), /ligt vast/);
  ok(await call("PUT", "/api/mail/labels", { from: "Contract", to: "Contracten" })); assert.equal(db.prepare("SELECT ding FROM bewaarregels WHERE id = ?").pluck().get(contract.id), "Contracten"); nee(await call("DELETE", `/api/mail/messages/${b}`), /ligt vast/);
  const k = await lijst(klant.id); assert.equal(ok(await call("POST", `/api/bewaartermijnen/${klant.id}/weg`, { dag: k.dag, kenmerk: k.kenmerk })).aantal, 1); assert.deepEqual([waar(a), waar(d)], ["trash", "archive"]);
  // Na de gewone tijd van de prullenbak is het echt weg, ook al wist je cloud de rest van de prullenbak niet.
  const zelf = mail(1, "zelf weggegooid", dagen(500), "trash"); await bewaarRonde(NU + 29 * DAG); assert.equal(waar(a), "trash"); await bewaarRonde(NU + 31 * DAG); assert.equal(waar(a), undefined); assert.equal(waar(zelf), "trash");
});

test("de prullenbak van de mail leegt zichzelf alleen als iemand dat kiest, en vanaf dat moment", async () => {
  const t = mail(1, "weg", dagen(500), "trash"), s = mail(1, "spam", dagen(500), "spam"), terug = mail(1, "terug", dagen(500), "trash");
  await bewaarRonde(NU); assert.equal(waar(t), "trash");
  ok(await call("PUT", "/api/beleid", { id: "mail-weg-bewaren", stand: "verplicht", waarde: 30 }));
  await bewaarRonde(NU); assert.deepEqual([waar(t), waar(s)], ["trash", "spam"], "er is nooit meteen iets weg"); ok(await call("PATCH", `/api/mail/messages/${terug}`, { folder: "inbox" }));
  await bewaarRonde(NU + 31 * DAG); assert.deepEqual([waar(t), waar(s), waar(terug)], [undefined, undefined, "inbox"]);
});

test("een groep: wie hem beheert kiest, een gewoon lid niet; en bij vertrek gaat alles mee", async () => {
  const [anna, tAnna] = await add("Anna"), [bob, tBob] = await add("Bob"), g = ok(await call("POST", "/api/groepen", { naam: "Team", soort: "team", leden: [{ id: anna, beheer: true }, { id: bob, beheer: false }], delen: ["file"] })).id as number;
  const map = db.prepare("SELECT id FROM files WHERE user_id = ? AND parent_id IS NULL").pluck().get(g) as number; assert.ok(map); const f = zet(g, map, "notulen.txt", dagen(10));
  assert.equal((await call("POST", "/api/bewaartermijnen", { van: g, soort: "map", ding: String(map), termijn: "84m", vanaf: "jaar", vast: 1, daarna: "vraag" }, tBob)).statusCode, 404);
  const r = await termijn({ van: g, soort: "map", ding: map, termijn: "84m", vanaf: "jaar", vast: 1 }, tAnna); assert.equal(ok(await call("GET", "/api/bewaartermijnen", undefined, tAnna)).regels[0].id, r.id); assert.equal(ok(await call("GET", "/api/bewaartermijnen", undefined, tBob)).regels.length, 0);
  nee(await call("DELETE", `/api/bestanden/${f.id}`, undefined, tAnna), /ligt vast/); assert.equal((await call("DELETE", `/api/bewaartermijnen/${r.id}`, undefined, tBob)).statusCode, 404);
  // Anna gaat weg, Bob neemt haar bestanden over: wat vastlag ligt nog vast.
  const eigen = zet(anna, null, "contract.pdf", dagen(5)), klus = createFolder(anna, null, "Klus"); ok(await call("PUT", `/api/bewaartermijnen/vast/${eigen.id}`, { tot: "2090-01-01" }, tAnna)); await termijn({ soort: "map", ding: klus.id }, tAnna);
  voerUit({ user_id: anna, naar: bob, delen: JSON.stringify(["bestanden"]), adres: 0 } as any);
  nee(await call("DELETE", `/api/bestanden/${eigen.id}`, undefined, tBob), /ligt vast/); const nu = ok(await call("GET", "/api/bewaartermijnen", undefined, tBob)); assert.deepEqual([nu.vast.map((v: any) => v.bestand), nu.regels.map((x: any) => x.ding)], [[eigen.id], [String(klus.id)]]);
  assert.equal(db.prepare("SELECT COUNT(*) FROM vastgezet WHERE user_id = ?").pluck().get(anna), 0);
  const feit = bewaarFeiten()!; assert.ok(feit.termijnen > 3 && feit.vastgezet === 1 && feit.laatst);
  nee(await call("DELETE", `/api/groepen/${g}`, { confirm: "Team" }), /ligt nog iets vast/, 409);
  // Een account met iets wat vastligt gaat niet ongemerkt weg, ook niet als je bij het overdragen de bestanden vergeet.
  assert.deepEqual([accountVast(bob), accountVast(bob, new Set(["bestanden"])), accountVast(anna)], [true, false, false]);
  ok(await call("POST", `/api/users/${bob}/vertrek`, { naar: 1, delen: ["agenda"] })); db.prepare("UPDATE vertrek SET stand = 'akkoord' WHERE user_id = ?").run(bob);
  nee(await call("POST", `/api/users/${bob}/vertrek/uitvoeren`, { confirm: "bob" }), /ligt nog iets vast/, 409);
  nee(await call("DELETE", `/api/users/${bob}`, { confirm: "bob" }), /ligt nog iets vast/, 409); assert.ok(getFile(eigen.id));
  ok(await call("DELETE", `/api/users/${bob}`, { confirm: "bob", toch: true })); assert.ok(!getFile(eigen.id)); assert.ok(db.prepare("SELECT 1 FROM cloud_log WHERE soort = 'vast-weg' AND over = ?").get(bob));

});
