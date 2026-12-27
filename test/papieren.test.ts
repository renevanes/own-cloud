/** Papieren: uit scans en mail, eerst nakijken, dan in de juiste map, en op tijd op Vandaag of in Taken. */
import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "papieren-"));
Object.assign(process.env, { DATA_DIR: tmp, MAIL_DOMAINS: "huis.test", MAIL_FROM: "eigenaar@huis.test", SESSION_SECRET: "geheim-voor-de-test" });
const { buildApp } = await import("../src/server.js");
const { setPassword, createToken } = await import("../src/auth.js");
const { db } = await import("../src/db.js");
const { dagHier } = await import("../src/dag.js");
const { drainPapieren } = await import("../src/papieren/index.js");
const { soortVanPapier } = await import("../src/papieren/soort-van.js");
const { dagenErbij, schuif } = await import("../src/papieren/termijn.js");
const { naScan } = await import("../src/bestanden/scannen.js");
const { childByName, addFile, uploadDir, purgeTrash, trash, change, createFolder } = await import("../src/bestanden/store.js"), { getFile } = await import("../src/bestanden/basis.js");
const { deleteUserData } = await import("../src/users.js");
const { zoekIn } = await import("../src/zoeken.js");
const { zetPlek, metVaste, maakOmgeving } = await import("../src/omgevingen/index.js");
const crypto = await import("node:crypto");

let app: Awaited<ReturnType<typeof buildApp>>, eigenaar = "", lid = "", lidId = 0, teller = 0;
const call = (method: string, url: string, payload?: unknown, token = eigenaar, extra = {}) => app.inject({ method: method as "GET", url, payload: payload as never, headers: { authorization: `Bearer ${token}`, ...extra } });
const doe = async (method: string, url: string, body?: unknown, token = eigenaar, extra = {}) => { const r = await call(method, url, body, token, extra); assert.equal(r.statusCode, 200, r.body); return r.json(); };
const fout = async (code: number, method: string, url: string, body?: unknown, token = eigenaar) => { const r = await call(method, url, body, token); assert.equal(r.statusCode, code, r.body); return r.json().error as string; };
const VANDAAG = dagHier(), over = (n: number) => dagenErbij(VANDAAG, n), nl = (dag: string) => dag.split("-").reverse().join("-");
const polis = (o: { van?: string; eind?: string; nr?: string; datum?: string } = {}) => `${o.van ?? "Zonneveld Verzekeringen N.V."}\nKvK 12345678\nDatum: ${nl(o.datum ?? over(-20))}\nPolisblad woonverzekering\nPolisnummer: ${o.nr ?? "WP-2039485"}\nVerzekeringnemer: J. Jansen\nHoofdvervaldatum: ${nl(o.eind ?? over(45))}\nUw premie is € 18,45 per maand.\nDe verzekering wordt daarna stilzwijgend verlengd voor een periode van 12 maanden. U kunt de verzekering opzeggen met een opzegtermijn van één maand voor de hoofdvervaldatum.`;
function mail(naam: string, t: string, o: { van?: string; naam?: string; onderwerp?: string; map?: string; dag?: string; wie?: number } = {}) {
  const m = Number(db.prepare("INSERT INTO messages (user_id, message_id, folder, from_addr, from_name, to_addrs, subject, date) VALUES (?,?,?,?,?,?,?,?)").run(o.wie ?? 1, `<${++teller}@x>`, o.map ?? "inbox", o.van ?? "kim@zonneveld.test", o.naam ?? "Kim de Boer", "[]", o.onderwerp ?? "Je polis", Date.parse(o.dag ?? over(-5))).lastInsertRowid);
  const rel = `att/${++teller}`; fs.mkdirSync(path.join(tmp, "att"), { recursive: true }); fs.writeFileSync(path.join(tmp, rel), `%PDF ${teller}`);
  const a = Number(db.prepare("INSERT INTO attachments (message_id, filename, mime, size, path) VALUES (?,?,'application/pdf',9,?)").run(m, naam, rel).lastInsertRowid);
  db.prepare("INSERT INTO bijlage_tekst (id,message_id,user_id,naam,text,updated) VALUES (?,?,?,?,?,1)").run(a, m, o.wie ?? 1, naam, t); return { m, a };
}
function bestand(naam: string, map: number | null, t: string | null, wie = 1, inhoud = `x${++teller}`) {
  const dir = uploadDir(), f = path.join(dir, "0"), sha256 = crypto.createHash("sha256").update(inhoud).digest("hex"); fs.writeFileSync(f, inhoud);
  const r = addFile(f, { owner: wie, parent: map, name: naam, size: inhoud.length, sha256 }).file; tekst(r.id, t, wie); return r;
}
const tekst = (id: number, t: string | null, wie = 1) => { const sha = getFile(id)!.sha256; db.prepare("INSERT OR REPLACE INTO file_text (file_id,user_id,sha256,status,text,created,updated) VALUES (?,?,?,?,?,1,1)").run(id, wie, sha, t === null ? "queued" : "done", t ?? ""); };
const scan = (naam: string, map: number | null, t: string | null) => { const f = bestand(naam, map, t); naScan.forEach((d) => d(1, f.id)); return f; };
const inMap = (...delen: string[]) => { let op: number | null = null; for (const d of delen) { const f = childByName(1, op, d); if (!f) return undefined; op = f.id; } return getFile(op!); };
const lijst = (q = "", extra = {}) => doe("GET", `/api/papieren${q}`, undefined, eigenaar, extra);
const eerste = async () => { await drainPapieren(); const { eerste: id } = await doe("GET", "/api/papieren/nakijken"); assert.ok(id, "niets na te kijken"); return doe("GET", `/api/papieren/${id}`); };
const goed = async (id: string, b = {}) => doe("POST", `/api/papieren/${id}/goed`, b);

before(async () => {
  app = await buildApp(); setPassword("een-lang-wachtwoord"); eigenaar = createToken();
  await fout(404, "GET", "/api/papieren"); await doe("PUT", "/api/gebruik", { soort: "gezin" }); await lijst();
  lidId = (await doe("POST", "/api/users", { name: "Lid", localpart: "lid", password: "lid-wachtwoord-1", invite: false })).user.id;
  lid = (await doe("POST", "/api/login", { user: "lid", password: "lid-wachtwoord-1" })).token;
});
beforeEach(() => { for (const t of ["papieren", "papier_gezien", "papier_leer", "meldingen", "tasks", "file_text", "files", "attachments", "messages", "omgeving_plek", "omgevingen"]) db.prepare(`DELETE FROM ${t}`).run(); db.prepare("DELETE FROM settings WHERE key LIKE 'papieren%'").run(); });
after(async () => { await app.close(); db.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

test("een scan: hij wacht op de tekst, je kijkt hem na en hij komt in de juiste map", async () => {
  const f = scan("Scan 27-12.pdf", null, null); await drainPapieren(); let l = await lijst(); assert.deepEqual([l.lezen, l.nakijken, l.totaal], [1, 0, 0]);
  tekst(f.id, polis()); const p = await eerste();
  assert.deepEqual([p.afzender, p.soort, p.titel, p.datum, p.eind, p.opzeg, p.verlengt, p.bedrag, p.per, p.kenmerk], ["Zonneveld Verzekeringen", "verzekering", "Woonverzekering", over(-20), over(45), "1m", "12m", 1845, "maand", "WP-2039485"]);
  assert.match(p.waar.opzeg, /opzegtermijn van één maand/); assert.deepEqual(p.plan, { pad: ["Papieren", "Verzekeringen", "Zonneveld Verzekeringen"], naam: `${over(-20)} Zonneveld Verzekeringen Woonverzekering.pdf`, blijft: false });
  assert.equal(getFile(f.id)!.parent_id, null, "nog niet verplaatst"); assert.equal(soortVanPapier(1, f.id), null); assert.deepEqual((await doe("GET", "/api/papieren/vandaag")), { nakijken: 1, totaal: 0, items: [] });
  await goed(p.id); const na = inMap("Papieren", "Verzekeringen", "Zonneveld Verzekeringen", `${over(-20)} Zonneveld Verzekeringen Woonverzekering.pdf`); assert.equal(na?.id, f.id); assert.equal(soortVanPapier(1, f.id), "verzekering");
  l = await lijst(); assert.deepEqual([l.nakijken, l.totaal, l.soorten], [0, 1, { verzekering: 1 }]);
  await drainPapieren(); assert.equal((await lijst()).nakijken, 0, "niet nog een keer");
});
test("een contract uit je mail wordt een kopie in Bestanden; andere bijlagen blijven weg", async () => {
  mail("Polis.pdf", polis()); mail("Algemene voorwaarden.pdf", `Algemene voorwaarden\n${polis({ nr: "X-1111" })}`); mail("Factuur.pdf", `Voorbeeld B.V.\nFactuur\nFactuurnummer: F-2026-00123\nTotaal te betalen € 121,00\n${"Levering van het abonnement. ".repeat(10)}`);
  mail("oud.pdf", polis({ nr: "OUD-1234" }), { dag: over(-500) }); mail("weg.pdf", polis({ nr: "WEG-1234" }), { map: "trash" }); mail("verlopen.pdf", polis({ nr: "VER-1234", datum: over(-400), eind: over(-40) }).replace(/De verzekering wordt.*/s, "De verzekering eindigt van rechtswege.")); const { a } = mail("nog eens.pdf", polis());
  const p = await eerste(); assert.equal(p.bijlage, a, "de nieuwste, één keer"); assert.equal(p.afzender, "Zonneveld Verzekeringen"); assert.ok(p.bericht); assert.equal((await lijst()).nakijken, 1);
  const g = await goed(p.id, { soort: "contract", titel: "Huisverzekering" }); assert.equal(g.status, "goed"); const f = getFile(g.bestand)!; assert.equal(f.name, `${over(-20)} Zonneveld Verzekeringen Huisverzekering.pdf`); assert.ok(inMap("Papieren", "Contracten", "Zonneveld Verzekeringen", f.name));
  assert.equal(fs.readFileSync(path.join(tmp, f.path!), "utf8").slice(0, 4), "%PDF"); assert.equal(db.prepare("SELECT COUNT(*) FROM attachments WHERE id = ?").pluck().get(a), 1, "de mail blijft");
  // Verder terug kijken vindt ook de oude.
  await doe("PUT", "/api/papieren/keuzes", { vanaf: over(-600) }); await drainPapieren(); assert.equal((await lijst()).nakijken, 1);
});
test("mail en scans kun je uitzetten, en alles in Bestanden kan er ook bij", async () => {
  await doe("PUT", "/api/papieren/keuzes", { mail: false, scans: false }); mail("Polis.pdf", polis()); scan("Scan.pdf", null, polis()); bestand("Oud contract.pdf", null, polis({ nr: "ANDER-55" })); bestand("Notulen.pdf", null, "Notulen van de vergadering. ".repeat(20));
  await drainPapieren(); assert.equal((await lijst()).nakijken, 0);
  await doe("PUT", "/api/papieren/keuzes", { alles: true }); await drainPapieren(); assert.equal((await lijst()).nakijken, 2, "de scan en het contract, niet de notulen");
  const { map } = await doe("POST", "/api/papieren/map", {}); scan("Nieuw.pdf", map, "Zomaar een brief"); await drainPapieren(); assert.equal((await lijst()).nakijken, 3, "in de map Papieren altijd");
  assert.equal((await doe("DELETE", "/api/papieren/nakijken")).aantal, 3); await drainPapieren(); assert.equal((await lijst()).nakijken, 0); assert.ok(inMap("Oud contract.pdf"), "het bestand blijft");
});
test("op tijd op Vandaag: opzeggen, laten doorlopen, en volgend jaar opnieuw", async () => {
  scan("a.pdf", null, polis({ eind: over(45) })); const p = await eerste(); await goed(p.id);
  const dag = schuif(over(45), "1m", -1); let v = await doe("GET", "/api/papieren/vandaag"); assert.equal(v.totaal, 1); assert.equal(v.items[0].aandacht, dag); assert.deepEqual(v.items[0].stand, { wat: "opzeggen", uiterlijk: dag, eind: over(45) });
  const m = db.prepare("SELECT titel, link, telefoon, computer FROM meldingen WHERE soort = 'taken.papier'").all() as { titel: string; link: string; telefoon: number; computer: number }[]; assert.equal(m.length, 1); assert.match(m[0].titel, /^Opzeggen kan tot en met \d+ \p{L}+: Woonverzekering, Zonneveld Verzekeringen$/u); assert.deepEqual([m[0].link, m[0].telefoon, m[0].computer], [`deel/papieren/${p.id}`, 0, 0], "nooit vanzelf op je telefoon");
  await doe("POST", `/api/papieren/${p.id}/doe`, { wat: "gehad" }); assert.equal((await doe("GET", "/api/papieren/vandaag")).totaal, 0); await doe("POST", `/api/papieren/${p.id}/doe`, { wat: "terug" }); assert.equal((await doe("GET", "/api/papieren/vandaag")).totaal, 1);
  const o = await doe("POST", `/api/papieren/${p.id}/doe`, { wat: "opgezegd" }); assert.deepEqual(o.stand, { wat: "opgezegd", eind: over(45) }); assert.equal((await doe("GET", "/api/papieren/vandaag")).totaal, 0);
  await doe("PUT", `/api/papieren/${p.id}`, { eind: over(50) }); assert.equal((await doe("GET", "/api/papieren/vandaag")).totaal, 1, "een nieuwe einddatum is een nieuwe afspraak");
  await doe("PUT", `/api/papieren/${p.id}`, { vooraf: 5 }); assert.equal((await doe("GET", "/api/papieren/vandaag")).totaal, 0);
  await doe("PUT", "/api/papieren/keuzes", { waar: "nergens" }); assert.deepEqual(await doe("GET", "/api/papieren/vandaag"), { nakijken: 0, totaal: 0, items: [] });
});
test("in Taken: één taak, en gedaan is gedaan", async () => {
  await doe("PUT", "/api/papieren/keuzes", { waar: "taken" }); scan("a.pdf", null, polis()); const p = await eerste(); await goed(p.id);
  const taken = () => db.prepare("SELECT id, title, due, done_at, remind_at FROM tasks ORDER BY id").all() as { id: number; title: string; due: string; done_at: number | null; remind_at: number | null }[];
  assert.equal(taken().length, 1); assert.match(taken()[0].title, /^Opzeggen kan tot en met .*Zonneveld/); assert.deepEqual([taken()[0].due, taken()[0].remind_at], [VANDAAG, null]); assert.equal((await doe("GET", "/api/papieren/vandaag")).totaal, 0, "niet ook nog op Vandaag");
  await drainPapieren(); assert.equal(taken().length, 1);
  await doe("POST", `/api/papieren/${p.id}/doe`, { wat: "opgezegd" }); assert.ok(taken()[0].done_at, "hier geregeld, dan is de taak ook klaar"); await doe("POST", `/api/papieren/${p.id}/doe`, { wat: "terug" }); assert.equal(taken().length, 2);
  db.prepare("UPDATE tasks SET done_at = 1 WHERE id = ?").run(taken()[1].id); await drainPapieren(); assert.equal(taken().length, 2); assert.equal((await doe("GET", `/api/papieren/${p.id}`)).aandacht, null, "de taak afvinken is genoeg");
  await doe("PUT", "/api/papieren/keuzes", { waar: "beide" }); await drainPapieren(); assert.equal(taken().length, 2);
});
test("wat je verbetert onthoudt hij voor de volgende van die afzender, ook je eigen map", async () => {
  const t = (eind: string, datum: string) => `Vereniging De Kade\ninfo@dekade.test\nDatum: ${nl(datum)}\nJouw plek in de haven\nVastgezet tot aan ${nl(eind)}\n${"Welkom aan de kade. ".repeat(12)}`; scan("a.pdf", null, t(over(100), over(-30)));
  let p = await eerste(); assert.deepEqual([p.soort, p.eind], ["anders", null]); const eigen = createFolder(1, null, "Boot").id;
  await goed(p.id, { afzender: "Haven De Kade", soort: "contract", titel: "Ligplaats", eind: over(100), map: eigen }); assert.ok(inMap("Boot", `${over(-30)} Haven De Kade Ligplaats.pdf`));
  scan("b.pdf", null, t(over(465), over(-2))); p = await eerste(); assert.deepEqual([p.afzender, p.soort, p.eind], ["Haven De Kade", "contract", over(465)]); assert.deepEqual(p.plan.pad, ["Boot"]); assert.equal(p.voorganger.titel, "Ligplaats");
  const g = await goed(p.id, { titel: "Ligplaats", vervangt: p.voorganger.id }); assert.equal((await doe("GET", `/api/papieren/${p.voorganger.id}`)).vervangen, true); assert.equal(getFile(g.bestand)!.parent_id, eigen);
  await doe("DELETE", `/api/papieren/${p.id}`); assert.equal((await lijst()).items[0].vervangen, false, "zonder de opvolger telt hij weer mee");
});
test("de map: per soort, per jaar of gewoon laten staan; verbeteren verhuist mee", async () => {
  await doe("PUT", "/api/papieren/keuzes", { indeling: "jaar", hernoem: false }); scan("scan1.pdf", null, polis({ nr: "A-1000" })); let p = await eerste(); await goed(p.id); assert.ok(inMap("Papieren", over(-20).slice(0, 4), "Verzekeringen", "scan1.pdf"));
  await doe("PUT", `/api/papieren/${p.id}`, { soort: "wonen" }); assert.ok(inMap("Papieren", over(-20).slice(0, 4), "Wonen", "scan1.pdf"), "de soort verbeterd, dan verhuist het bestand mee");
  const f = change(inMap("Papieren", over(-20).slice(0, 4), "Wonen", "scan1.pdf")!, { parent: null }); await doe("PUT", `/api/papieren/${p.id}`, { soort: "bank" }); assert.equal(getFile(f.id)!.parent_id, null, "zelf verplaatst: dan blijft het daar");
  await doe("PUT", "/api/papieren/keuzes", { opbergen: false }); const map = createFolder(1, null, "Hier").id; scan("scan2.pdf", map, polis({ nr: "A-2000", van: "Ander B.V." })); p = await eerste(); assert.equal(p.plan.blijft, true); await goed(p.id); assert.ok(inMap("Hier", "scan2.pdf"));
});
test("een bestand of bijlage zelf toevoegen; niet van een ander", async () => {
  const f = bestand("Brief.pdf", null, "Zomaar een brief over niets"), { id } = await doe("POST", "/api/papieren", { bestand: f.id }); assert.equal((await doe("POST", "/api/papieren", { bestand: f.id })).id, id); assert.equal((await doe("GET", `/api/papieren/${id}`)).soort, "anders");
  const { a } = mail("Rekening.pdf", "Factuur\nte betalen € 12,00", { map: "archive" }); assert.ok((await doe("POST", "/api/papieren", { bijlage: a })).id);
  await fout(400, "POST", "/api/papieren", {}); await fout(400, "POST", "/api/papieren", { bestand: f.id, bijlage: a }); await fout(403, "POST", "/api/papieren", { bestand: f.id }, lid); await fout(404, "POST", "/api/papieren", { bijlage: a }, lid); await fout(404, "POST", "/api/papieren", { bestand: 99999 });
  for (const [m, u, b] of [["GET", ""], ["PUT", "", {}], ["DELETE", ""], ["POST", "/goed", {}], ["POST", "/plan", {}], ["POST", "/doe", { wat: "gehad" }]] as const) await fout(404, m, `/api/papieren/${id}${u}`, b, lid);
  assert.match(await fout(400, "PUT", `/api/papieren/${id}`, { eind: "2027-02-31" }), /bestaat niet/); assert.match(await fout(400, "PUT", `/api/papieren/${id}`, { datum: "2027-02-01", eind: "2026-01-01" }), /vóór de datum/); await fout(400, "PUT", `/api/papieren/${id}`, { opzeg: "10x" }); await fout(400, "PUT", `/api/papieren/${id}`, { soort: "vis" });
  assert.match(await fout(400, "POST", `/api/papieren/${id}/doe`, { wat: "opgezegd" }), /tot wanneer/);
});
test("weggegooid is weg: uit de lijst, uit Vandaag en uit zoeken, en daarna helemaal", async () => {
  scan("a.pdf", null, polis()); const p = await eerste(); await goed(p.id); const f = getFile((await doe("GET", `/api/papieren/${p.id}`)).bestand)!;
  const vind = async () => zoekIn("papieren", 1, ["zonneveld"], 5); assert.ok(JSON.stringify(await vind()).includes(p.id));
  trash(f); assert.equal((await lijst()).totaal, 0); assert.equal((await doe("GET", "/api/papieren/vandaag")).totaal, 0); await fout(404, "GET", `/api/papieren/${p.id}`); assert.ok(!JSON.stringify(await vind()).includes(p.id));
  await doe("POST", `/api/bestanden/${f.id}/terugzetten`); assert.equal((await lijst()).totaal, 1); trash(getFile(f.id)!); db.prepare("UPDATE files SET deleted_at = 1 WHERE id = ?").run(f.id); purgeTrash(); await drainPapieren();
  assert.equal(db.prepare("SELECT COUNT(*) FROM papieren").pluck().get(), 0); assert.equal(db.prepare("SELECT COUNT(*) FROM papier_leer").pluck().get(), 0, "ook wat we leerden");
});
test("zoeken let niet op accenten, en sorteren op soort, afzender en einddatum", async () => {
  for (const [van, nr, eind] of [["Énergie Nu B.V.", "A-1001", over(300)], ["Bank Zuid N.V.", "A-1002", over(60)], ["Alfa B.V.", "A-1003", over(200)]]) { scan(`${nr}.pdf`, null, polis({ van, nr, eind }).replace("KvK 12345678\n", "")); await goed((await eerste()).id); }
  const namen = async (q: string) => (await lijst(q)).items.map((x: { afzender: string }) => x.afzender); assert.deepEqual(await namen("?q=energie"), ["Énergie Nu"]); assert.deepEqual(await namen("?q=a-1002"), ["Bank Zuid"]); assert.deepEqual(await namen("?sorteer=afzender"), ["Alfa", "Bank Zuid", "Énergie Nu"]);
  assert.deepEqual(await namen("?sorteer=eind"), ["Bank Zuid", "Alfa", "Énergie Nu"]); assert.equal((await lijst("?aantal=1&vanaf=1")).items.length, 1); assert.equal((await lijst("?soort=bank")).totaal, 0);
});
test("per omgeving een eigen map, lijst en takenlijst", async () => {
  const vast = metVaste(1), werk = maakOmgeving(1, { naam: "Werk", soort: "bedrijf", kleur: "#123456" }), map = createFolder(1, null, "Zaak").id; zetPlek(1, "bestand", map, werk);
  await doe("PUT", "/api/papieren/keuzes", { waar: "taken" }); scan("w.pdf", map, polis({ nr: "W-1000" })); let p = await eerste(); assert.deepEqual(p.plan.pad, ["Papieren", "Verzekeringen", "Zonneveld Verzekeringen"]); const g = await goed(p.id); const pad = (await doe("GET", `/api/bestanden?map=${getFile(g.bestand)!.parent_id}`)).path?.map((x: { name: string }) => x.name) ?? []; assert.ok(!pad.length || pad[0] === "Papieren Werk", JSON.stringify(pad)); assert.ok(inMap("Papieren Werk"));
  scan("p.pdf", null, polis({ nr: "P-1000" })); p = await eerste(); await goed(p.id); assert.ok(inMap("Papieren"));
  assert.equal((await lijst()).totaal, 2); assert.equal((await lijst("", { "x-omgeving": String(werk) })).totaal, 1); assert.equal((await lijst("", { "x-omgeving": String(vast.id) })).items[0].id, p.id);
  const l = db.prepare("SELECT list_id FROM tasks ORDER BY id").pluck().all() as (number | null)[]; assert.equal(l.length, 2); assert.ok(l[0]); assert.equal(l[1], null);
});
test("weggaan: alles is weg, en een ander ziet er niets van", async () => {
  mail("Polis.pdf", polis(), { wie: lidId }); await drainPapieren(); assert.equal((await doe("GET", "/api/papieren", undefined, lid)).nakijken, 1); assert.equal((await lijst()).nakijken, 0); await doe("PUT", "/api/papieren/keuzes", { vooraf: 14 }, lid);
  deleteUserData(lidId); assert.equal(db.prepare("SELECT (SELECT COUNT(*) FROM papieren) + (SELECT COUNT(*) FROM papier_gezien) + (SELECT COUNT(*) FROM papier_leer) + (SELECT COUNT(*) FROM settings WHERE key LIKE 'papieren%')").pluck().get(), 0);
});
