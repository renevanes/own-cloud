/** Compliance (src/compliance): dekt alles wat een norm vraagt, meet eerlijk, en bewaart wat iemand vastlegt. */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "eigen-compliance-"));
Object.assign(process.env, { DATA_DIR: path.join(tmp, "data"), APP_DIST_DIR: path.join(tmp, "app"), MAIL_DOMAINS: "norm.test", MAIL_FROM: "owner@norm.test" });
const { buildApp } = await import("../src/server.js"), { setPassword, createToken } = await import("../src/auth.js"), { db, setSetting } = await import("../src/db.js");
const { alleOnderdelen } = await import("../src/gebruik/index.js"), { MAATREGELEN } = await import("../src/compliance/iso.js"), { GROEPEN, isoVan, ONDERWERPEN, verwijst } = await import("../src/compliance/onderwerpen.js");
const { KIESBAAR, NORMEN } = await import("../src/compliance/normen.js"), { bewaar, GEEN_VERWERKING, meldenVoor, REGISTERS, RISICOS, VERWERKINGEN, zwaarte } = await import("../src/compliance/registers.js");
const { alles, maatregelen, standVan, teDoen, verklaar, verloop } = await import("../src/compliance/stand.js"), { complianceRonde } = await import("../src/compliance/ronde.js"), { feitenVan, meet } = await import("../src/compliance/meten.js"), { dossier } = await import("../src/compliance/dossier.js");
const { MENU } = await import(new URL("../web/shared/menu.js", import.meta.url).href);

const UUR = 36e5, DAG = 864e5;
(await import("../src/compliance/lekken.js")).BRON.adres = ""; // geen echt nieuws ophalen in een proef
let app: Awaited<ReturnType<typeof buildApp>>, owner = "", lid = "", lidId = 0;
const call = (method: string, url: string, payload?: unknown, token = owner, headers = {}) => app.inject({ method: method as "GET", url, payload: payload as never, headers: { authorization: `Bearer ${token}`, ...headers } });
const ok = (r: any, code = 200) => { assert.equal(r.statusCode, code, r.body); return r.json(); };
before(async () => {
  app = await buildApp(); setPassword("long-test-password"); owner = createToken();
  lidId = ok(await call("POST", "/api/users", { name: "Sanne", localpart: "sanne", password: "sanne-wachtwoord-1", invite: false })).user.id;
  lid = ok(await call("POST", "/api/login", { user: "sanne", password: "sanne-wachtwoord-1" })).token;
});
after(async () => { await app.close(); db.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

test("elke maatregel van ISO 27001 hoort bij een onderwerp, en elke verwijzing bestaat", () => {
  const nrs = MAATREGELEN.map((m) => m.nr), per = (h: string) => nrs.filter((n) => n.startsWith(`${h}.`)).length;
  assert.deepEqual([nrs.length, new Set(nrs).size, per("5"), per("6"), per("7"), per("8")], [93, 93, 37, 8, 14, 34]);
  const gedekt = new Set(ONDERWERPEN.flatMap(isoVan)); assert.deepEqual(nrs.filter((n) => !gedekt.has(n)), []); assert.deepEqual([...gedekt].filter((n) => !nrs.includes(n)), []);
  // De managementeisen (hoofdstuk 4 tot en met 10), de tien maatregelen van NIS2 en de criteria voor beveiliging van SOC 2.
  const alle = (norm: string) => new Set(ONDERWERPEN.flatMap((o) => verwijst(o, norm as never)));
  for (let h = 4; h <= 10; h++) assert.ok(alle("iso27001").has(`Hoofdstuk ${h}`), `hoofdstuk ${h}`);
  for (const l of "abcdefghij") assert.ok(alle("cbw").has(`Maatregel ${l}`), `NIS2 ${l}`);
  for (const [n, tot] of [[1, 5], [2, 3], [3, 4], [4, 2], [5, 3], [6, 8], [7, 5], [8, 1], [9, 2]]) for (let i = 1; i <= tot; i++) assert.ok(alle("soc2").has(`CC${n}.${i}`), `SOC 2 CC${n}.${i}`);
  for (const id of KIESBAAR) assert.ok(alle(id).size, id);
  const ids = new Set(ONDERWERPEN.map((o) => o.id)); assert.equal(ids.size, ONDERWERPEN.length); assert.deepEqual(RISICOS.flatMap((r) => r.bij).filter((id) => !ids.has(id)), []);
  assert.deepEqual(ONDERWERPEN.filter((o) => !GROEPEN.some(([g]) => g === o.groep)), []);
});

test("elk scherm waar je naartoe gestuurd wordt bestaat", () => {
  // Gezondheid heeft geen eigen regel in het menu (web/features/menu.js zet hem erbij).
  const schermen = new Set(["gezondheid"].concat(Object.entries(MENU as Record<string, { regels: { sec?: string }[] }>).flatMap(([id, m]) => [id, ...m.regels.map((r) => r.sec ?? "")])));
  const m = meet(), slecht = { ...m, mensen: 3, zonderStap: 2, eigenaarStap: false, eis: false, noodhulp: false, stil: 1, gasten: 1, toestellenOud: 1, linksAan: true, chat: 0, niveau: 0, mailStreng: false,
    gezond: { tls: "fail", firewall: "fail", software: "fail", echtheid: "fail" } as never, cluster: { schijven: ["nee", "onbekend"] as never, doelen: { compleet: "mis", heel: "nooit", terug: "mis", ramp: "nooit" } as never, plekken: 1, werkt: "zwak" as never } };
  const naar = [...ONDERWERPEN.flatMap((o) => (o.naar ? [o.naar[0]] : [])), ...Object.values(feitenVan(slecht)).flat().flatMap((f) => (f.naar ? [f.naar] : []))];
  assert.deepEqual([...new Set(naar)].filter((n) => !schermen.has(n)), []);
});

test("bewaart een onderdeel gegevens van mensen, dan staat het in het register van verwerkingen", () => {
  const bekend = new Set([...VERWERKINGEN.flatMap((v) => (v.als ? [v.als] : [])), ...GEEN_VERWERKING]);
  assert.deepEqual(alleOnderdelen().map((o) => o.id).filter((id) => !bekend.has(id)), [], "Zet dit onderdeel in src/compliance/registers.ts bij VERWERKINGEN, of bij GEEN_VERWERKING als er niets over anderen in staat.");
  const velden = new Set(REGISTERS.verwerkingen.velden.map((v) => v.id)); for (const v of VERWERKINGEN) assert.deepEqual(Object.keys(v.waarden()).filter((k) => !velden.has(k)), [], v.id);
});

test("wat je cloud ziet wordt een stand, en een eigen keuze gaat voor tot hij verloopt", () => {
  const goed = { stand: "goed" as const, tekst: "" }, let_op = { stand: "let" as const, tekst: "" }, v = (stand: string, oud = false) => ({ stand, oud, tekst: "x", naam: "", at: 0, maanden: 12, tot: 0 }) as never;
  assert.equal(standVan({}, [goed], null), "goed"); assert.equal(standVan({}, [goed, let_op], null), "let"); assert.equal(standVan({ vraag: "?" }, [goed], null), "jij"); assert.equal(standVan({ vraag: "?" }, [goed], v("gedaan")), "goed");
  assert.equal(standVan({ vraag: "?" }, [let_op], v("gedaan")), "let", "een verklaring verbergt niet wat je cloud ziet"); assert.equal(standVan({}, [let_op], v("aanvaard")), "aanvaard"); assert.equal(standVan({}, [let_op], v("aanvaard", true)), "let"); assert.equal(standVan({}, [goed], v("nvt", true)), "jij");
  const f = feitenVan({ ...meet(), cluster: { schijven: ["ja", "ja"] as never, doelen: { compleet: "goed", heel: "goed", terug: "goed", ramp: "nooit" } as never, plekken: 3, werkt: "sterk" as never } });
  assert.ok(f.backup.every((x) => x.stand !== "let")); assert.ok(f.uitval.every((x) => x.stand === "goed")); assert.ok(f.versleuteling.some((x) => /schijven van je servers zijn versleuteld/.test(x.tekst)));
});

test("alleen de eigenaar wijzigt, een controleur kijkt mee en een ander ziet niets", async () => {
  ok(await call("GET", "/api/compliance", undefined, lid), 403);
  const d = ok(await call("GET", "/api/compliance")); assert.equal(d.beheer, true); assert.equal(d.onderwerpen.length, ONDERWERPEN.length); assert.equal(d.normen.length, NORMEN.length); assert.deepEqual(d.normen.filter((n: any) => n.gekozen).map((n: any) => n.id), ["avg", "iso27001"]);
  ok(await call("PUT", `/api/users/${lidId}/rol`, { rol: "controleur" }));
  assert.equal(ok(await call("GET", "/api/compliance", undefined, lid)).beheer, false); assert.equal(ok(await call("GET", "/api/compliance/register/risicos", undefined, lid)).beheer, false);
  for (const [m, url, body] of [["POST", "/api/compliance/onderwerp/kader", { stand: "nvt", tekst: "zomaar" }], ["PUT", "/api/compliance/normen", { normen: [] }], ["POST", "/api/compliance/register/risicos", { waarden: { naam: "x" } }], ["PUT", "/api/compliance/register/risicos/lek", { waarden: { naam: "x" } }], ["DELETE", "/api/compliance/register/risicos/lek"]] as const) ok(await call(m, url, body, lid), 403);
  const en = ok(await call("GET", "/api/compliance", undefined, owner, { "accept-language": "en" })); assert.equal(en.onderwerpen.find((o: any) => o.id === "kader").naam, "Policy and duties"); assert.ok(!/[Jj]e cloud|nog niet/.test(JSON.stringify(en.onderwerpen.map((o: any) => o.feiten))), "ook wat er gemeten is staat in het Engels");
  ok(await call("PUT", "/api/compliance/normen", { normen: ["avg", "bestaat-niet", "nen7510"] })); assert.deepEqual(ok(await call("GET", "/api/compliance")).normen.filter((n: any) => n.gekozen).map((n: any) => n.id), ["avg", "nen7510"]);
});

test("vastleggen, opnieuw nakijken en de geschiedenis", async () => {
  const nu = Date.now(), zoek = async (t = nu) => (await alles(undefined, t)).onderwerpen.find((o) => o.id === "wetten")!;
  ok(await call("POST", "/api/compliance/onderwerp/wetten", { stand: "gedaan", tekst: " " }), 400); ok(await call("POST", "/api/compliance/onderwerp/bestaat-niet", { stand: "gedaan", tekst: "Zo doen we het" }), 404);
  assert.equal((await zoek()).stand, "jij"); ok(await call("POST", "/api/compliance/onderwerp/wetten", { stand: "gedaan", tekst: "Zo doen we het", maanden: 6 }));
  assert.equal((await zoek(Date.now() + DAG)).stand, "goed"); assert.equal((await zoek(nu + 200 * DAG)).stand, "jij"); assert.deepEqual(teDoen(nu + 200 * DAG), { lek: false, gemeld: false, vraag: false, opnieuw: 1 }); assert.equal(teDoen(Date.now())!.opnieuw, 0);
  ok(await call("POST", "/api/compliance/onderwerp/wetten", { stand: "leeg" })); assert.equal((await zoek()).verklaring, null);
  assert.deepEqual(ok(await call("GET", "/api/compliance/onderwerp/wetten")).eerder.map((v: any) => v.stand), ["leeg", "gedaan"], "wat er stond blijft te zien");
});

test("een maatregel volgt zijn onderwerpen, en kan niet van toepassing zijn", async () => {
  ok(await call("POST", "/api/compliance/onderwerp/8.30", { stand: "gedaan", tekst: "Doen we" }), 400); ok(await call("POST", "/api/compliance/onderwerp/8.30", { stand: "nvt", tekst: "Wij laten niets maken" }));
  const l = ok(await call("GET", "/api/compliance/iso")).maatregelen, m = (nr: string) => l.find((x: any) => x.nr === nr); assert.equal(l.length, 93); assert.equal(m("8.30").stand, "nvt"); assert.equal(m("5.1").stand, "jij"); assert.equal(m("8.28").stand, "goed");
  const o = (await alles()).onderwerpen, erg = maatregelen(o.map((x) => (x.id === "leveranciers" ? { ...x, stand: "let" as const } : x))).find((x) => x.nr === "5.23")!; assert.equal(erg.stand, "let", "hoort hij bij meer onderwerpen, dan telt de slechtste");
});

test("een datalek: 72 uur, het staat bij wat er moet gebeuren en het gaat nooit weg", async () => {
  const nu = Date.now(), lek = { soort: "datalek", risico: "zoek", ontdekt: nu, gemeld: null, klaar: "nee" };
  assert.equal(meldenVoor(lek), nu + 72 * UUR); for (const x of [{ risico: "nee" }, { gemeld: nu }, { klaar: "ja" }, { soort: "storing" }]) assert.equal(meldenVoor({ ...lek, ...x }), null);
  ok(await call("POST", "/api/compliance/register/voorvallen", { waarden: { naam: "Mail verkeerd" } }), 400); ok(await call("POST", "/api/compliance/register/voorvallen", { waarden: { naam: "Mail verkeerd", ontdekt: nu + 3 * DAG } }), 400);
  const { id } = ok(await call("POST", "/api/compliance/register/voorvallen", { waarden: { naam: "Mail verkeerd", soort: "datalek", ontdekt: nu - 70 * UUR, aantal: 3, onbekend: "x" } }));
  const rij = async () => ok(await call("GET", "/api/compliance/register/voorvallen")).rijen[0]; assert.match((await rij()).let, /binnen 2 uur/); assert.equal((await rij()).waarden.aantal, 3); assert.equal((await rij()).waarden.onbekend, undefined);
  const doen = async () => ok(await call("GET", "/api/doen")).items.find((x: any) => x.id === "cloud:datalek"); assert.equal((await doen()).weg, false); ok(await call("DELETE", `/api/compliance/register/voorvallen/${id}`), 400);
  ok(await call("PUT", `/api/compliance/register/voorvallen/${id}`, { waarden: { ...(await rij()).waarden, risico: "nee", waarom: "Alleen een voornaam", klaar: "ja" } })); assert.equal(await doen(), undefined); assert.equal((await rij()).open, false);
});

test("de lijsten: een voorstel telt pas als iemand hem nakeek, en wat weg is komt niet terug", async () => {
  assert.deepEqual([[1, 1], [1, 2], [2, 2], [2, 3], [3, 3]].map(([kans, ernst]) => zwaarte({ kans: String(kans), ernst: String(ernst) })), ["laag", "laag", "middel", "hoog", "hoog"]);
  const haal = async (soort: string) => ok(await call("GET", `/api/compliance/register/${soort}`)).rijen as any[], r = await haal("risicos"); assert.equal(r.length, RISICOS.length); assert.ok(r.every((x) => x.open && !x.eigen)); assert.ok(r[0].bij.length);
  ok(await call("PUT", "/api/compliance/register/risicos/lek", { waarden: { ...r.find((x) => x.id === "lek").waarden, kans: "9", doen: "aanvaard" } })); ok(await call("DELETE", "/api/compliance/register/risicos/telaat")); ok(await call("DELETE", "/api/compliance/register/risicos/telaat"), 404); ok(await call("PUT", "/api/compliance/register/risicos/verzonnen", { waarden: { naam: "x" } }), 404);
  const n = await haal("risicos"), lek = n.find((x) => x.id === "lek"); assert.equal(n.length, RISICOS.length - 1); assert.equal(lek.open, false); assert.equal(lek.waarden.kans, "1", "een keuze die niet bestaat wordt de eerste"); assert.equal(lek.waarden.doen, "aanvaard");
  assert.ok((await haal("verwerkingen")).some((x) => x.id === "mail")); ok(await call("GET", "/api/compliance/register/constructor"), 404); const eigen = ok(await call("POST", "/api/compliance/register/leveranciers", { waarden: { naam: "Boekhouder", contract: "ja", sinds: "2026-02-30x" } })).id; assert.equal((await haal("leveranciers")).find((x) => x.id === eigen).waarden.sinds, null);
  const a = await alles(undefined, Date.now() + 400 * DAG); assert.ok(a.lijsten.risicos.find((x) => x.id === "lek")!.open, "na een jaar opnieuw");
});

test("het verloop groeit alleen als er iets verandert", async () => {
  const nu = Date.now(); await complianceRonde(nu); const n = verloop().length; assert.equal(n, ONDERWERPEN.length); await complianceRonde(nu + UUR / 60); await complianceRonde(nu + DAG); assert.equal(verloop().length, n);
  verklaar("kader", { stand: "nvt", tekst: "Alleen privé", maanden: 24 }, 1, nu + DAG); await complianceRonde(nu + 2 * DAG); assert.deepEqual(verloop("kader").map((v) => v.stand), ["nvt", "jij"]);
  await complianceRonde(nu + 1500 * DAG); assert.ok(verloop("kader").length >= 1, "de laatste stand blijft altijd"); setSetting("compliance_ronde", "");
});

test("het dossier: leesbaar, te controleren, en zonder namen tenzij je erom vraagt", async () => {
  bewaar("leveranciers", null, { naam: "=1+1 <b>Bedrijf</b>", contract: "nee" }, 1, false); fs.mkdirSync(process.env.APP_DIST_DIR!, { recursive: true }); fs.writeFileSync(path.join(process.env.APP_DIST_DIR!, "softwarelijst.cdx.json"), "{}");
  verklaar("mensen", { stand: "gedaan", tekst: "Iedereen <script>tekent</script>", maanden: 12 }, 1);
  const maak = async (mensen: boolean) => dossier(await alles(), { t: (s) => s, taal: "nl", mensen }), zonder = await maak(false), met = await maak(true), namen = zonder.map((s) => s.naam), tekst = (l: typeof zonder, naam: RegExp) => String(l.find((s) => naam.test(s.naam))!.inhoud);
  assert.equal(namen[0], "00 Overzicht.html"); assert.ok(namen.some((n) => /softwarelijst|Onderdelen van anderen/.test(n))); assert.ok(!namen.some((n) => /Mensen|Logboek/.test(n))); assert.ok(!zonder.some((s) => /Sanne|sanne@/.test(String(s.inhoud)))); assert.match(tekst(met, /Mensen/), /Sanne/);
  const html = tekst(zonder, /Overzicht/); assert.match(html, /Het is geen certificaat/); assert.ok(!html.includes("<script>")); assert.match(tekst(zonder, /Leveranciers/), /'=1\+1/); assert.equal(tekst(zonder, /maatregelen/).trim().split("\r\n").length, 94);
  for (const regel of tekst(zonder, /SHA256SUMS/).trim().split("\n")) { const [som, naam] = [regel.slice(0, 64), regel.slice(66)]; assert.equal(crypto.createHash("sha256").update(zonder.find((s) => s.naam === naam)!.inhoud).digest("hex"), som); }

  const r = await call("GET", "/api/compliance/dossier", undefined, lid); assert.equal(r.statusCode, 200, "een controleur mag het ook"); assert.equal(r.rawPayload.readUInt32LE(0), 0x04034b50); assert.match(String(r.headers["content-disposition"]), /dossier-\d{4}-\d\d-\d\d\.zip/);
  const { bon } = ok(await call("POST", "/api/export/slot", { wachtwoord: "paarse-olifant-fietst-42" })), slot = await call("GET", `/api/compliance/dossier?bon=${bon}&mensen=1`); assert.match(String(slot.headers["content-disposition"]), /-op-slot\.zip/); assert.ok(!slot.rawPayload.includes("Overzicht"));
  assert.equal((await call("GET", "/api/compliance/dossier?bon=verlopen")).statusCode, 410, "nooit stilletjes zonder slot"); assert.equal(ok(await call("GET", "/api/logboek?aantal=50")).regels.filter((x: any) => x.soort === "compliance-dossier").length, 2);
});
