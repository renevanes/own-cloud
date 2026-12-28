/** Een heel postvak, een hele agenda, takenlijst of adresboek in één keer naar een andere omgeving (src/omgevingen/geheel.ts en breng.ts). */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "omgeving-heel-"));
Object.assign(process.env, { DATA_DIR: tmp, MAIL_DOMAINS: "huis.test", MAIL_FROM: "rene@huis.test", SESSION_SECRET: "geheim-voor-de-test" });
const { buildApp } = await import("../src/server.js");
const { setPassword, createToken } = await import("../src/auth.js");
const { db } = await import("../src/db.js");
const { deliverInbound, withEnvelope } = await import("../src/mail/inbound.js");
const { runtime } = await import("../src/cluster/runtime.js");

type Uitkomst = { id: string; naam: string; aantal: Record<string, number>; over: { reden: string; aantal: number }[] };
let app: Awaited<ReturnType<typeof buildApp>>, rene = "", sanneId = 0, info = 0, prive = 0, werk = 0, club = 0;
const doe = async (method: string, url: string, payload?: unknown, code = 200) => { const r = await app.inject({ method: method as "GET", url, payload: payload as never, headers: { authorization: `Bearer ${rene}` } }); assert.equal(r.statusCode, code, `${method} ${url}: ${r.body}`); return r.body ? r.json() : null; };
const breng = async (naar: number, keuze: object[], extra = {}) => (await doe("POST", `/api/omgevingen/${naar}/breng`, { keuze, ...extra })).verplaatst as Uitkomst;
const terug = async (id: string) => (await doe("POST", `/api/omgevingen/verplaatst/${id}/terug`)).verplaatst as { terug: number; blijft: number };
let n = 0;
/** Geeft het nummer in het Message-ID, om op te antwoorden. */
const mail = async (onderwerp: string, o: { aan?: string; op?: number } = {}) => { await deliverInbound(withEnvelope(Buffer.from([`Message-ID: <h${++n}@x.test>`, ...(o.op ? [`In-Reply-To: <h${o.op}@x.test>`, `References: <h${o.op}@x.test>`] : []), `Date: ${new Date(Date.now() - 36e5 + n * 1000).toUTCString()}`, "From: Els <els@acme.test>", `To: ${o.aan ?? "rene@huis.test"}`, `Subject: ${onderwerp}`, "", "Dag"].join("\r\n")), [o.aan ?? "rene@huis.test"])); return n; };
const nummer = (onderwerp: string) => db.prepare("SELECT id FROM messages WHERE subject = ?").pluck().get(onderwerp) as number;
const inbox = async (o: number) => (await doe("GET", `/api/mail/messages?folder=inbox&postvak=alle&omgeving=${o}`)).map((m: { subject: string }) => m.subject).sort() as string[];
const ongelezen = async (o: number) => (await doe("GET", `/api/mail/folders?postvak=alle&omgeving=${o}`)).folders.find((f: { folder: string }) => f.folder === "inbox").unread as number;
/** Alles wat over plekken bewaard is: na terugzetten moet dit precies hetzelfde zijn. */
const plekken = () => db.prepare("SELECT soort, ding, omgeving_id FROM omgeving_plek WHERE user_id = 1 ORDER BY soort, ding").all();
const apart = () => db.prepare("SELECT COUNT(*) FROM omgeving_plek WHERE user_id = 1 AND soort = 'gesprek'").pluck().get() as number;

before(async () => {
  app = await buildApp(); setPassword("een-lang-wachtwoord"); rene = createToken();
  await doe("POST", "/api/omgevingen/begin"); club = (await doe("POST", "/api/omgevingen", { naam: "Club", soort: "samenwerking", kleur: "#2f6db3" })).id;
  const alle = (await doe("GET", "/api/omgevingen")).lijst as { id: number; naam: string }[]; prive = alle[0].id; werk = alle.find((o) => o.naam === "Werk")!.id;
  sanneId = (await doe("POST", "/api/users", { name: "Sanne", localpart: "sanne", password: "Sanne-wachtwoord", invite: false })).user.id;
  info = (await doe("POST", "/api/postvakken", { name: "Info", localpart: "info", members: [1, sanneId] })).id;
  for (const s of ["Etentje", "Offerte", "Kantine", "Factuur"]) await mail(s); await mail("Vraag aan info", { aan: "info@huis.test" });
  await breng(werk, [{ soort: "bericht", ids: [nummer("Offerte")] }]); await breng(club, [{ soort: "bericht", ids: [nummer("Kantine")] }]);
});
after(async () => { await app.close(); db.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

test("een heel postvak: alle mail staat er meteen, nieuwe mail ook, en terug is alles weer precies zoals het was", async () => {
  const was = plekken(); assert.deepEqual([await inbox(prive), await inbox(werk), await inbox(club)], [["Etentje", "Factuur", "Vraag aan info"], ["Offerte"], ["Kantine"]]);
  assert.deepEqual(await doe("GET", "/api/omgevingen/apart?postvakken=1"), { [werk]: 1, [club]: 1 });
  const uit = await breng(werk, [{ soort: "postvak", ids: [1] }]); assert.deepEqual([uit.aantal, uit.over, uit.naam], [{ postvak: 1 }, [], "Mijn postvak"]);
  // Wat je zelf bij de club zette, blijft daar. Wat al in Werk stond, hoeft niet meer apart te worden onthouden.
  assert.deepEqual([await inbox(prive), await inbox(werk), await inbox(club)], [["Vraag aan info"], ["Etentje", "Factuur", "Offerte"], ["Kantine"]]); assert.equal(apart(), 1); assert.deepEqual([await ongelezen(prive), await ongelezen(werk), await ongelezen(club)], [1, 3, 1]);
  await mail("Net binnen"); await mail("Re: Offerte", { op: 2 }); assert.deepEqual(await inbox(werk), ["Etentje", "Factuur", "Net binnen", "Offerte", "Re: Offerte"]);
  const [eerder] = await doe("GET", "/api/omgevingen/verplaatst"); assert.deepEqual([eerder.naam, eerder.naar, eerder.aantal], ["Mijn postvak", "Werk", { postvak: 1 }]);
  assert.deepEqual(await terug(uit.id), { terug: 2, blijft: 0 }); assert.deepEqual(plekken(), was); assert.deepEqual(await inbox(werk), ["Offerte", "Re: Offerte"]); assert.ok((await inbox(prive)).includes("Net binnen"));
});

test("wat je zelf ergens anders zette gaat alleen mee als je dat kiest", async () => {
  const was = plekken(), uit = await breng(werk, [{ soort: "postvak", ids: [1] }], { mee: true }); assert.deepEqual(uit.aantal, { postvak: 1 });
  assert.deepEqual(await inbox(club), []); assert.ok((await inbox(werk)).includes("Kantine")); assert.equal(apart(), 0);
  await terug(uit.id); assert.deepEqual(plekken(), was); assert.deepEqual(await inbox(club), ["Kantine"]);
  // Het postvak blijft waar het is, en wat ergens anders stond komt er weer bij.
  const thuis = await breng(prive, [{ soort: "postvak", ids: [1] }], { mee: true }); assert.deepEqual(thuis.aantal, { bericht: 2 }); assert.deepEqual([await inbox(werk), await inbox(club)], [[], []]); await terug(thuis.id); assert.deepEqual(plekken(), was);
});

test("alle mail aanvinken is hetzelfde als het hele postvak; wat je uitvinkt blijft achter, ook met een nieuw antwoord", async () => {
  // Een gesprek uit een ander postvak dat hier apart staat, hoort ook bij "alle mail hier".
  await doe("PUT", `/api/omgevingen/${club}/dingen`, { soort: "postvak", ids: [info] }); await breng(prive, [{ soort: "bericht", ids: [nummer("Vraag aan info")] }]);
  const was = plekken(), uit = await breng(werk, [{ soort: "bericht", alles: true, niet: [nummer("Etentje")] }], { van: prive }); assert.deepEqual(uit.aantal, { postvak: 1, bericht: 1 });
  assert.deepEqual(await inbox(prive), ["Etentje"]); assert.deepEqual(await inbox(club), ["Kantine"]); assert.deepEqual(await inbox(werk), ["Factuur", "Net binnen", "Offerte", "Re: Offerte", "Vraag aan info"]);
  await mail("Re: Etentje", { op: 1 }); assert.deepEqual(await inbox(prive), ["Etentje", "Re: Etentje"]); assert.equal(apart(), 3, "alleen wat ergens anders staat dan zijn postvak");
  await terug(uit.id); assert.deepEqual(plekken(), was); await doe("PUT", `/api/omgevingen/${prive}/dingen`, { soort: "postvak", ids: [info] });
  // Met een zoekwoord blijft het om losse gesprekken gaan.
  const los = await breng(werk, [{ soort: "bericht", alles: true }], { van: prive, filter: { q: "Factuur" } }); assert.deepEqual(los.aantal, { bericht: 1 }); await terug(los.id);
});

test("verhuisde het postvak daarna nog eens, dan laat terugzetten het met rust", async () => {
  const eerst = await breng(werk, [{ soort: "postvak", ids: [1] }]), daarna = await breng(club, [{ soort: "postvak", ids: [1] }]), nu = plekken();
  const uit = await terug(eerst.id); assert.equal(uit.terug, 0); assert.ok(uit.blijft > 0); assert.deepEqual(plekken(), nu);
  await terug(daarna.id); assert.ok((await inbox(werk)).includes("Factuur")); await breng(prive, [{ soort: "postvak", ids: [1] }]);
});

test("een hele agenda, takenlijst en adresboek, met alles wat er later bij komt", async () => {
  const agenda = (await doe("GET", "/api/calendars"))[0].id, om = Date.now() + 864e5; const plan = (title: string) => doe("POST", "/api/events", { calendar_id: agenda, title, start: om, end: om + 36e5 });
  await plan("Overleg"); await doe("POST", "/api/taken", { titel: "Offerte maken" }); await doe("POST", "/api/contacts", { name: "Els Acme", email: "els@acme.test" });
  const tel = async (o: number) => { const t = await doe("GET", `/api/omgevingen/${o}/los/telling`); return [t.afspraak, t.taak, t.contact]; }, was = plekken(); assert.deepEqual([await tel(prive), await tel(werk)], [[1, 1, 1], [0, 0, 0]]);
  const uit = await breng(werk, [{ soort: "agenda", ids: [agenda] }, { soort: "takenlijst", ids: [0] }, { soort: "adresboek", ids: [0] }]); assert.deepEqual([uit.aantal, uit.naam], [{ agenda: 1, takenlijst: 1, adresboek: 1 }, ""]);
  await plan("Later"); assert.deepEqual([await tel(prive), await tel(werk)], [[0, 0, 0], [2, 1, 1]]);
  assert.deepEqual(await terug(uit.id), { terug: 3, blijft: 0 }); assert.deepEqual(plekken(), was); assert.deepEqual(await tel(prive), [2, 1, 1]);
});

test("een ander zijn postvak, een kopie en een server die nog niet bij is", async () => {
  assert.deepEqual((await breng(werk, [{ soort: "postvak", ids: [sanneId] }])).over.map((x) => x.aantal), [1]); assert.deepEqual(await doe("GET", `/api/omgevingen/apart?postvakken=${sanneId}`), {});
  await doe("POST", `/api/omgevingen/${werk}/breng`, { keuze: [{ soort: "postvak", ids: [1] }], kopie: true }, 400); await doe("POST", `/api/omgevingen/${werk}/breng`, { keuze: [{ soort: "postvak", ids: [] }] }, 400);
  const echt = runtime.featureMissing; runtime.featureMissing = (f) => f === "omgevingen-heel-v1";
  try {
    await doe("POST", `/api/omgevingen/${werk}/breng`, { keuze: [{ soort: "postvak", ids: [1] }] }, 503);
    const uit = await breng(werk, [{ soort: "bericht", alles: true }], { van: prive }); assert.equal(uit.aantal.postvak, undefined); assert.ok(uit.aantal.bericht > 2); await terug(uit.id);
  } finally { runtime.featureMissing = echt; }
});

test("dertigduizend gesprekken die al apart stonden: het postvak staat er meteen, en de cloud blijft antwoorden", async () => {
  const zet = db.prepare("INSERT INTO omgeving_plek (user_id, soort, ding, omgeving_id) VALUES (1, 'gesprek', ?, ?)"); db.transaction(() => { for (let i = 0; i < 30_000; i++) zet.run(`1:veel-${i}@x.test`, i % 3 ? werk : club); })();
  const was = db.prepare("SELECT COUNT(*), SUM(omgeving_id), MIN(ding), MAX(ding) FROM omgeving_plek WHERE user_id = 1").raw().get();
  let langst = 0, vorig = performance.now(), loopt = true; const kijk = () => { const nu = performance.now(); langst = Math.max(langst, nu - vorig); vorig = nu; if (loopt) setImmediate(kijk); }; kijk();
  try {
    const uit = await breng(werk, [{ soort: "postvak", ids: [1] }]); assert.equal(db.prepare("SELECT COUNT(*) FROM omgeving_plek WHERE user_id = 1 AND soort = 'gesprek' AND omgeving_id = ?").pluck().get(werk), 0); assert.ok(apart() >= 10_000, "wat bij de club staat blijft daar");
    assert.equal((await terug(uit.id)).blijft, 0);
  } finally { loopt = false; }
  if (process.env.METEN) console.log(`langste stuk: ${Math.round(langst)} ms`); assert.ok(langst < 1500, `één stuk duurde ${Math.round(langst)} ms`);
  assert.deepEqual(db.prepare("SELECT COUNT(*), SUM(omgeving_id), MIN(ding), MAX(ding) FROM omgeving_plek WHERE user_id = 1").raw().get(), was);
});
