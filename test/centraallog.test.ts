/** Het centrale logboek (src/centraallog): opschrijven, doorgeven tussen servers, en het scherm dat alles op volgorde zet. */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "eigen-centraallog-"));
Object.assign(process.env, { DATA_DIR: path.join(tmp, "data"), MAIL_DOMAINS: "tests.test", MAIL_FROM: "owner@tests.test" });
const { buildApp } = await import("../src/server.js"), { setPassword, createToken } = await import("../src/auth.js"), { db } = await import("../src/db.js");
const { Logdoos, GEWOON_PER_MINUUT, MAX_GEWOON, PER_MINUUT, PER_PAKKET } = await import("../src/centraallog/opslag.js"), { haalOp, antwoord } = await import("../src/centraallog/delen.js");
const { alleenHier, noteer, startLogboek, stopLogboek, zetLogdoos } = await import("../src/centraallog/vang.js"), { ruimGebeurtenissen, verschil, WACHT_MS } = await import("../src/centraallog/werk.js");
const { logGezondheid } = await import("../src/centraallog/gezondheid.js"), { rondAlles } = await import("../src/afronden.js"), { bewaarProbleem } = await import("../src/problemen.js"), { regelsVanStand } = await import("../src/console/standeigenaar.js");
const DAG = 864e5, MIN = 60_000, NU = Date.now();
let app: Awaited<ReturnType<typeof buildApp>>, owner = "", sanne = "", teller = 0;
const map = () => { const m = path.join(tmp, `d${++teller}`); fs.mkdirSync(m); return m; };
const ALLES = { aantal: 1000, soorten: ["cloud", "taak", "techniek"] as ("cloud" | "taak" | "techniek")[], alles: true };
const teksten = (d: InstanceType<typeof Logdoos>, o = {}) => d.lees({ ...ALLES, ...o }).map((r) => r.tekst);
const haal = async (vraag = "", token = owner) => { const r = await app.inject({ url: `/api/centraallog${vraag}`, headers: { authorization: `Bearer ${token}` } }); return { code: r.statusCode, json: r.json() }; };

before(async () => {
  app = await buildApp(); setPassword("long-test-password"); owner = createToken();
  await app.inject({ method: "POST", url: "/api/users", headers: { authorization: `Bearer ${owner}` }, payload: { name: "Sanne", localpart: "sanne", password: "sanne-password" } });
  sanne = (await app.inject({ method: "POST", url: "/api/login", payload: { user: "sanne", password: "sanne-password" } })).json().token;
});
after(async () => { stopLogboek(); await app.close(); db.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

test("dezelfde fout is één regel met een aantal; na een uur een nieuwe, en een gebeurtenis altijd", () => {
  const d = new Logdoos(map(), "n-1");
  for (let i = 0; i < 5; i++) d.noteer("error", "techniek", `opslag ${i} antwoordt niet`, NU + i * MIN);
  assert.deepEqual(d.lees(ALLES).map((r) => [r.tekst, r.keer, r.at, r.tot]), [["opslag 4 antwoordt niet", 5, NU, NU + 4 * MIN]]);
  for (let i = 5; i < 70; i++) d.noteer("error", "techniek", `opslag ${i} antwoordt niet`, NU + i * MIN);
  assert.deepEqual(d.lees(ALLES).map((r) => r.keer), [10, 60]);
  d.noteer("error", "techniek", "opslag 1 antwoordt niet", NU + 90 * MIN); assert.equal(d.lees(ALLES).length, 3, "na tien minuten stilte begint hij opnieuw");
  d.noteer("info", "cloud", "Server erbij", NU); d.noteer("info", "cloud", "Server erbij", NU); assert.equal(teksten(d, { soorten: ["cloud"] }).length, 2);
  d.sluit();
});

test("te veel tegelijk: het logboek loopt niet vol, en zegt wat er ontbreekt", () => {
  const d = new Logdoos(map(), "n-1");
  for (let i = 0; i < PER_MINUUT + 50; i++) d.noteer("info", "cloud", `regel ${String.fromCharCode(97 + (i % 26))}${i}`, NU);
  assert.equal(teksten(d).length, PER_MINUUT); d.noteer("info", "cloud", "later", NU + 2 * MIN);
  assert.ok(teksten(d).includes("Er kwam zoveel tegelijk dat 50 regels niet zijn opgeschreven."));
  // Wat het programma gewoon vertelt verdringt een fout nooit: niet in dezelfde minuut, en niet als het vol raakt.
  const druk = new Logdoos(map(), "n-1"), regel = (i: number) => `gewoon ${i.toString(26).replace(/\d/g, (c) => "qrstuvwxyz"[+c])}`; druk.noteer("error", "techniek", "de oudste fout", NU - MIN);
  for (let i = 0; i < 100; i++) druk.noteer("info", "techniek", regel(i), NU); druk.noteer("error", "techniek", "toch nog", NU);
  assert.equal(teksten(druk).length, GEWOON_PER_MINUUT + 2); assert.ok(teksten(druk).includes("toch nog"));
  const bron = "x", vol = Array.from({ length: MAX_GEWOON + 40 }, (_, i) => ({ id: `x-${i + 2}`, bron, nr: i + 2, at: NU + i, tot: NU + i, niveau: "info", soort: "techniek", tekst: regel(i), keer: 1 }) as const);
  druk.neem({ regels: [{ ...vol[0], id: "x-1", nr: 1, niveau: "error", tekst: "lang geleden" }, ...vol], bronnen: { x: "n-9" }, meer: false }); druk.ruimOp(NU - DAG);
  const over = druk.lees({ ...ALLES, aantal: 9999, server: "n-9" }); assert.equal(over.length, MAX_GEWOON + 1); assert.equal(over.filter((r) => r.tekst === "lang geleden").length, 1); druk.sluit(); d.sluit();
});

test("doorgeven: alleen wat nieuw is, ook van een server die weg is, en nooit iets over jezelf", () => {
  const a = new Logdoos(map(), "n-a"), b = new Logdoos(map(), "n-b"), c = new Logdoos(map(), "n-c");
  for (let i = 0; i < PER_PAKKET + 20; i++) a.noteer("info", "cloud", `a ${i}`, NU + i * MIN);
  let p = a.geef(b.stand()); assert.ok(p.meer); assert.equal(b.neem(p), PER_PAKKET);
  p = a.geef(b.stand()); assert.ok(!p.meer); assert.equal(b.neem(p), 20); assert.equal(a.geef(b.stand()).regels.length, 0, "niets meer te geven");
  a.noteer("warn", "techniek", "hapering", NU); b.neem(a.geef(b.stand())); a.noteer("warn", "techniek", "hapering", NU + MIN); b.neem(a.geef(b.stand()));
  assert.deepEqual(b.lees({ ...ALLES, zoek: "hapering" }).map((r) => [r.keer, r.server]), [[2, "n-a"]], "hetzelfde nog eens: dezelfde regel, met het nieuwe aantal");
  // a bestaat niet meer; c hoort het van b.
  b.noteer("info", "cloud", "van b", NU); let x; do { x = b.geef(c.stand()); c.neem(x); } while (x.meer);
  assert.equal(c.lees({ ...ALLES, server: "n-a" }).length, PER_PAKKET + 21); assert.deepEqual(c.servers().map((s) => s.server), ["n-a", "n-b", "n-c"]);
  const vals = { id: `${c.bron}-1`, bron: c.bron, nr: 99, at: NU, tot: NU, niveau: "info", soort: "cloud", tekst: "nep", keer: 1 } as const;
  assert.equal(c.neem({ regels: [vals, { ...vals, id: "x-1", bron: "y" }, { ...vals, id: "z-1", bron: "z", soort: "anders" as never }, null as never], bronnen: {}, meer: false }), 0);
  for (const d of [a, b, c]) d.sluit();
});

test("ophalen: een server die niet antwoordt of te oud is houdt de rest niet op", async () => {
  const hier = new Logdoos(map(), "n-1"), daar = new Logdoos(map(), "n-2"); daar.noteer("warn", "cloud", "van de reserve", NU);
  zetLogdoos(hier);
  await haalOp({ self: { id: "n-1" }, members: () => ["n-1", "n-2", "n-3", "n-4"].map((id) => ({ id, kind: "data", clusterUrl: "", voter: true }) as never),
    vraag: async (m, b) => { if (m.id === "n-3") throw new Error("weg"); if (m.id === "n-4") return {}; assert.equal(m.id, "n-2"); return daar.geef((b as { heeft: Record<string, number> }).heeft); } });
  assert.deepEqual(teksten(hier), ["van de reserve"]);
  assert.deepEqual([antwoord(undefined).regels.length, antwoord("onzin").regels.length, antwoord(hier.stand()).regels.length], [1, 1, 0]);
  zetLogdoos(null); assert.deepEqual(antwoord({}), { regels: [], bronnen: {}, meer: false }); hier.sluit(); daar.sluit();
});

test("opruimen na de gekozen tijd, en daarna komt oud niet terug", () => {
  const a = new Logdoos(map(), "n-a"), b = new Logdoos(map(), "n-b");
  a.noteer("info", "cloud", "oud", NU - 100 * DAG); a.noteer("info", "cloud", "nieuw", NU); b.neem(a.geef({}));
  b.ruimOp(NU - 90 * DAG); assert.deepEqual(teksten(b), ["nieuw"]); b.neem(a.geef(b.stand())); assert.deepEqual(teksten(b), ["nieuw"]);
  a.ruimOp(NU + DAG); a.noteer("info", "cloud", "hierna", NU); b.neem(a.geef(b.stand())); assert.deepEqual(teksten(b).sort(), ["hierna", "nieuw"], "de nummers lopen door als alles weg is");
  a.sluit(); b.sluit();
});

test("alles wat het programma opschrijft komt erin, zonder geheimen; stoppen en plotseling stoppen zijn te zien; een kapot bestand is geen ramp", async () => {
  const m = map(); let d = (await startLogboek(m, "n-1"))!;
  console.error("opslag:", Object.assign(new Error("token=abc123def456 van rene@voorbeeld.nl"), { stack: "Error: token=abc123def456 van rene@voorbeeld.nl\n    at doe (src/x.ts:1:2)" }));
  alleenHier(() => console.warn("niet centraal")); console.log("gewoon"); noteer("info", "taak", "een taak");
  const alles = teksten(d); assert.ok(alles.some((t) => /^opslag: Error: token=\[geheim\] van \[e-mail\]\n\s+at doe/.test(t)), alles.join("\n"));
  assert.ok(!alles.includes("niet centraal") && alles.includes("gewoon") && alles.includes("een taak") && alles.some((t) => /^Deze server is gestart, met versie /.test(t)));
  assert.ok(!alles.includes("Deze server stopte onverwacht")); stopLogboek();
  d = (await startLogboek(m))!; assert.ok(teksten(d).includes("Deze server stopte onverwacht"), "de vorige keer sloot niemand af"); assert.equal(d.server, "");
  await rondAlles(10); stopLogboek(); d = (await startLogboek(m, "n-1"))!; assert.equal(teksten(d).filter((t) => t === "Deze server stopte onverwacht").length, 1); stopLogboek();
  fs.writeFileSync(path.join(m, "logboek.sqlite"), "geen database"); for (const s of ["-wal", "-shm"]) fs.rmSync(path.join(m, `logboek.sqlite${s}`), { force: true });
  d = (await startLogboek(m, "n-1"))!; assert.equal(teksten(d).length, 1); stopLogboek(); noteer("error", "cloud", "zonder logboek gebeurt er niets");
});

test("taken: lukt niet, lukt weer, wacht al even en waarop", () => {
  const rust = { fout: null, stil: false, wacht: null };
  let { was, meldingen } = verschil("Foto's", undefined, rust, NU); assert.deepEqual(meldingen, []);
  const stap = (is: Partial<typeof rust> | object, na: number) => { const r = verschil("Foto's", was, { ...rust, ...is }, NU + na); was = r.was; return r.meldingen.map(([n, t]) => `${n} ${t}`); };
  assert.deepEqual(stap({ fout: "geen antwoord" }, 1), ["warn Foto's: lukt nu niet. geen antwoord"]); assert.deepEqual(stap({ fout: "geen antwoord" }, 2), []);
  assert.deepEqual(stap({}, 3), ["info Foto's: lukt weer"]);
  assert.deepEqual(stap({ wacht: "beurt" }, 4), []); assert.deepEqual(stap({}, 5), [], "even wachten is gewoon");
  assert.deepEqual(stap({ wacht: "tweede" }, 6), []); assert.deepEqual(stap({ wacht: "tweede" }, 6 + WACHT_MS.tweede), ["warn Foto's: wacht tot nieuwe bestanden ook op een tweede plek staan"]);
  assert.deepEqual(stap({ wacht: "tweede" }, 7 + WACHT_MS.tweede), []); assert.deepEqual(stap({}, 8 + WACHT_MS.tweede), ["info Foto's: gaat weer verder"]);
  assert.deepEqual(stap({ stil: true }, 9), ["info Foto's: stilgezet door de eigenaar"]); assert.deepEqual(stap({}, 10), ["info Foto's: mag weer verder van de eigenaar"]);
});

test("het scherm: alles op volgorde uit elke bron, met filter, zoeken en bladeren", async () => {
  db.exec("DELETE FROM cluster_events; DELETE FROM app_errors");
  const d = new Logdoos(map(), "n-1"); zetLogdoos(d);
  db.prepare("INSERT INTO nodes (id, name, kind, provider, region, status, created, updated) VALUES ('n-1', NULL, 'data', 'upcloud', 'de-fra1', 'ready', 1, 1)").run();
  const event = (ts: number, kind: string, level: string, message: string) => db.prepare("INSERT INTO cluster_events (ts, level, kind, message) VALUES (?, ?, ?, ?)").run(ts, level, kind, message);
  event(NU - 6000, "node", "info", "Nieuwe dataserver is klaar"); event(NU - 5000, "job", "error", "De back-uptest: mislukt. Geen ideeën meer"); event(NU - 200 * DAG, "node", "info", "Heel lang geleden");
  d.noteer("warn", "techniek", "spool: fetch failed\n    at x", NU - 4000); d.noteer("info", "techniek", "vraagt stemmen", NU - 3000); d.noteer("info", "taak", "Foto's bekijken: lukt weer", NU - 2000);
  await app.inject({ method: "POST", url: "/api/fouten", headers: { authorization: `Bearer ${owner}` }, payload: { toestel: "Pixel", android: "16", fouten: [{ soort: "CRASH", at: NU - 1000, versie: "1.9", tekst: "java.lang.NullPointerException: leeg\n\tat x" }] } });
  await app.inject({ method: "POST", url: "/api/fouten", headers: { authorization: `Bearer ${sanne}` }, payload: { toestel: "Van Sanne", android: "16", fouten: [{ soort: "CRASH", at: NU - 900, versie: "1.9", tekst: "java.lang.IllegalStateException: iets" }] } });
  const { json } = await haal(), t = (j: any) => j.regels.map((r: any) => r.tekst);
  assert.deepEqual(json.regels.map((r: any) => [r.soort, r.niveau, r.waar, r.tekst]), [
    ["app", "error", "Pixel", "NullPointerException: leeg"], ["taak", "info", "UpCloud Frankfurt", "Foto's bekijken: lukt weer"], ["techniek", "warn", "UpCloud Frankfurt", "spool: fetch failed"],
    ["taak", "error", null, "De back-uptest: mislukt. Geen ideeën meer"], ["cloud", "info", null, "Nieuwe dataserver is klaar"]]);
  assert.match(json.regels[2].detail, /at x/); assert.equal(json.regels[4].detail, null); assert.deepEqual([json.mis, json.meer, json.bewaarDagen, json.meelezen], [{ fout: 2, let: 1 }, false, 90, true]);
  assert.deepEqual(json.servers.map((s: any) => [s.id, s.naam]), [["n-1", "UpCloud Frankfurt"]]);
  assert.equal(t((await haal("?welke=mis")).json).length, 3); assert.deepEqual(t((await haal("?welke=cloud")).json), ["Nieuwe dataserver is klaar"]); assert.equal(t((await haal("?welke=taak")).json).length, 2);
  assert.deepEqual(t((await haal("?welke=techniek")).json), ["vraagt stemmen", "spool: fetch failed"]); assert.deepEqual(t((await haal("?welke=app")).json), ["NullPointerException: leeg"]);
  assert.deepEqual(t((await haal("?zoek=IDEEEN")).json), ["De back-uptest: mislukt. Geen ideeën meer"]); assert.deepEqual(t((await haal("?zoek=pixel")).json), ["NullPointerException: leeg"]);
  assert.equal(t((await haal("?server=n-1")).json).length, 2); assert.equal((await haal("?server=n-9")).json.regels.length, 0);
  const gezien: string[] = []; let voor = "";
  for (let i = 0; i < 9; i++) { const s = (await haal(`?aantal=2${voor}`)).json; gezien.push(...s.regels.map((r: any) => r.id)); if (!s.meer) break; voor = `&voor=${s.regels.at(-1).tot}`; assert.ok(i < 5); }
  assert.deepEqual(gezien, json.regels.map((r: any) => r.id));
  for (let i = 0; i < 7; i++) event(NU - 7000, "node", "info", `Tegelijk ${i}`);
  assert.equal((await haal(`?aantal=2&voor=${NU - 6500}`)).json.regels.length, 7, "wat op één moment gebeurde blijft bij elkaar");
  assert.equal((await haal("", sanne)).code, 403); assert.equal((await app.inject({ url: "/api/centraallog" })).statusCode, 401); assert.equal((await haal("?welke=onzin")).code, 400);
  zetLogdoos(null); assert.equal((await haal()).code, 200, "zonder eigen bestand is er nog wat in de cloud zelf staat"); d.sluit();
});

test("gezondheid en problemen komen erin; een kenmerk van een andere server is terug te vinden; opruimen laat uitslagen staan", async () => {
  db.exec("DELETE FROM cluster_events"); const d = new Logdoos(map(), "n-2"); zetLogdoos(d);
  const c = (id: string, status: string) => ({ id, group: "Back-up", title: "Back-up is bij", status, detail: "23246 wijzigingen achter" }) as never;
  logGezondheid({ a: "ok", b: "fail", e: "warn" }, [c("a", "warn"), c("b", "ok"), c("e", "warn")]);
  assert.deepEqual(d.lees(ALLES).map((r) => `${r.niveau} ${r.tekst}`).sort(), ["info Gezondheid, weer in orde: Back-up is bij", "warn Gezondheid, Back-up is bij: 23246 wijzigingen achter"]);
  const k = bewaarProbleem("GET /api/x", 500, new Error("kapot")); assert.ok(teksten(d, { zoek: k }).some((t) => t.startsWith(`GET /api/x, antwoord 500: Error: kapot (${k})`)));
  d.noteer("error", "techniek", "GET /api/y, antwoord 500: Error: elders (EC-ABCDEF)\nat y");
  const p = (await app.inject({ url: "/api/probleem?kenmerk=EC-ABCDEF", headers: { authorization: `Bearer ${owner}` } })).json();
  assert.match(p.probleem.tekst, /elders/); assert.ok(p.gebeurd.some((g: any) => /n-2: Gezondheid/.test(g.tekst)), JSON.stringify(p.gebeurd));
  for (const kind of ["node", "drill"]) db.prepare("INSERT INTO cluster_events (ts, level, kind, message) VALUES (?, 'info', ?, 'x')").run(NU - 100 * DAG, kind);
  assert.equal(ruimGebeurtenissen(NU), 1); assert.deepEqual(db.prepare("SELECT kind FROM cluster_events").pluck().all(), ["drill"]);
  // Meelezen bij onderhoud: de regels gaan mee in het versleutelde verslag, tenzij de eigenaar dat uitzet.
  const l = (await haal()).json; assert.ok(regelsVanStand(null, null, null, null, l).some((r) => r.includes("elders (EC-ABCDEF) | at y")));
  assert.ok(regelsVanStand({ events: [{ ts: NU, level: "warn", message: "zelf gemeld" }] }, null, null, null).some((r) => /warn zelf gemeld$/.test(r)));
  // Ook hoe de back-uptests ervoor staan, en waarom een oefening nog niet begint.
  const tests = { doelen: [{ id: "compleet", stand: "goed", gelukt: NU, volgende: 0, plekken: [{ naam: "Parijs", stand: "goed" }] }], tests: [], ramp: { bezig: null, waarom: "prijs", plek: null, prijs: null, grens: 1 } };
  const t = regelsVanStand(null, null, null, null, null, tests); assert.ok(t.some((r) => /^back-uptest compleet: goed, .*volgende zo meteen \(Parijs goed\)$/.test(r)), t.join("\n")); assert.ok(t.includes("oefening: kan nu niet: prijs, prijs ?, grens 1 euro"));
  const loopt = (bezig: object) => regelsVanStand(null, null, null, null, null, { ...tests, ramp: { ...tests.ramp, bezig: { begin: NU, tot: NU, plek: "Parijs", stap: "aansluiten", gedaan: 3, van: 9, ...bezig } } }).find((r) => r.startsWith("oefening"));
  assert.match(loopt({ fase: "bij" })!, /^oefening: bezig met bij aansluiten 3\/9, sinds .*, uiterlijk .* in Parijs/); assert.match(loopt({ fase: "opruimen" })!, /^oefening: bezig met opruimen, sinds /);
  zetLogdoos(null); d.sluit();
});
