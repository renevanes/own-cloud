/**
 * Een gedeelde agenda en een gedeeld album met drie echte accounts, honderden handelingen door elkaar heen. Rene werkt in de webapp, Sanne in
 * een agenda-app die (zoals DAVx5 op Android) zelf bijhoudt wat er is en alleen ophaalt wat veranderde, Tim mag alleen kijken en een vierde
 * hoort er niet bij. Na elke ronde moet iedereen precies hetzelfde zien, en niemand iets wat niet voor hem is.
 * Een andere reeks proberen: ZAAD=7 RONDES=100 npx tsx --test test/samen.test.ts
 */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { XMLParser } from "fast-xml-parser";
import ICAL from "ical.js";
import { plaatje } from "./helpers/archief.js";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "samen-"));
Object.assign(process.env, { DATA_DIR: path.join(tmp, "data"), MAIL_DOMAINS: "samen.test", MAIL_FROM: "rene@samen.test" });
const { buildApp } = await import("../src/server.js");
const { setPassword, createToken } = await import("../src/auth.js");
const { db } = await import("../src/db.js");
const { importIcs, exportIcs } = await import("../src/calendar/ics.js");
const { expand } = await import("../src/calendar/recurrence.js");

const DAG = 864e5, VAN = Date.UTC(2026, 0, 1), TOT = VAN + 200 * DAG;
const RONDES = Number(process.env.RONDES ?? 40);
let zaad = Number(process.env.ZAAD ?? 20261224);
const kans = () => { zaad = (zaad * 1103515245 + 12345) & 0x7fffffff; return zaad / 0x7fffffff; }, uit = <T>(l: T[]) => l[Math.floor(kans() * l.length)];
let app: Awaited<ReturnType<typeof buildApp>>;
interface Mens { id: number; token: string; basic: string }
const mens: Record<"rene" | "sanne" | "tim" | "buur", Mens> = {} as never;
const vraag = (m: Mens, method: string, url: string, payload?: unknown, headers: Record<string, string> = {}) => app.inject({ method: method as "GET", url, payload: payload as never, headers: { authorization: `Bearer ${m.token}`, ...headers } });
const ok = (r: Awaited<ReturnType<typeof vraag>>, code = 200) => { assert.equal(r.statusCode, code, r.body); return r.headers["content-type"]?.toString().includes("json") ? r.json() : r.body; };
const deel = async (kind: string, resourceId: number, naam: keyof typeof mens, role: string) => { const s = ok(await vraag(mens.rene, "POST", "/api/sharing", { kind, resourceId, member: `${naam}@samen.test`, role })); ok(await vraag(mens[naam], "POST", `/api/sharing/${s.id}/respond`, { accept: true })); return s.id as string; };

before(async () => {
  app = await buildApp(); setPassword("een-lang-wachtwoord"); mens.rene = { id: 1, token: createToken(), basic: "" };
  for (const naam of ["sanne", "tim", "buur"] as const) {
    const password = `${naam}-heeft-een-wachtwoord`, id = ok(await vraag(mens.rene, "POST", "/api/users", { name: naam, localpart: naam, password, invite: false })).user.id;
    mens[naam] = { id, token: ok(await vraag(mens.rene, "POST", "/api/login", { user: naam, password })).token, basic: "" };
  }
});
after(async () => { await app.close(); db.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

/** Een agenda-app: eigen kopie, en ophalen wat er veranderde via ctag, etags en multiget. Alleen de standaard, niets van Eigen Cloud. */
class AgendaApp {
  kopie = new Map<string, { etag: string; data: string }>(); private ctag = "";
  constructor(private m: Mens, public pad: string) {}
  private xml = new XMLParser({ removeNSPrefix: true, isArray: (n) => n === "response", parseTagValue: false });
  private async dav(method: string, body: string, depth: string) {
    const r = await vraag(this.m, method, this.pad, body, { "content-type": "application/xml", depth });
    return { status: r.statusCode, lijst: r.statusCode === 207 ? (this.xml.parse(r.body).multistatus.response as any[]).map((x) => ({ href: x.href as string, prop: [x.propstat].flat()[0]?.prop, weg: /404/.test(x.status ?? "") })) : [] };
  }
  async bij() {
    const kop = await this.dav("PROPFIND", `<propfind xmlns="DAV:"><prop><getctag xmlns="http://calendarserver.org/ns/"/></prop></propfind>`, "0");
    if (kop.status === 404) { this.kopie.clear(); return false; }
    const ctag = String(kop.lijst[0].prop.getctag); if (ctag === this.ctag) return true;
    const er = (await this.dav("PROPFIND", `<propfind xmlns="DAV:"><prop><getetag/></prop></propfind>`, "1")).lijst.filter((x) => x.href !== this.pad), nieuw = er.filter((x) => this.kopie.get(x.href)?.etag !== x.prop.getetag);
    for (const h of this.kopie.keys()) if (!er.some((x) => x.href === h)) this.kopie.delete(h);
    if (nieuw.length) for (const x of (await this.dav("REPORT", `<C:calendar-multiget xmlns="DAV:" xmlns:C="urn:ietf:params:xml:ns:caldav"><prop><getetag/><C:calendar-data/></prop>${nieuw.map((n) => `<href>${n.href}</href>`).join("")}</C:calendar-multiget>`, "1")).lijst)
      if (x.weg) this.kopie.delete(x.href); else this.kopie.set(x.href, { etag: x.prop.getetag, data: x.prop["calendar-data"].replaceAll("&#13;", "\r") });
    this.ctag = ctag; return true;
  }
  put(href: string, data: string, etag?: string) { return vraag(this.m, "PUT", href, data, { "content-type": "text/calendar", ...(etag ? { "if-match": etag } : { "if-none-match": "*" }) }); }
  /** Wat iemand in deze app op het scherm ziet: elke afspraak met zijn tijd. */
  zicht() {
    const cal = Number(db.prepare("INSERT INTO calendars (name,color,user_id) VALUES ('kopie','#000000',?)").run(mens.buur.id).lastInsertRowid);
    try { for (const { data } of this.kopie.values()) importIcs(data, cal, mens.buur.id); return dagen(db.prepare("SELECT * FROM events WHERE calendar_id=?").all(cal)); }
    finally { db.prepare("DELETE FROM events WHERE calendar_id=?").run(cal); db.prepare("DELETE FROM calendars WHERE id=?").run(cal); }
  }
}
const regel = (e: any) => `${new Date(e.occurrence_start ?? e.start).toISOString()} ${e.title}${e.location ? ` @${e.location}` : ""}`;
const dagen = (rijen: any[]) => rijen.flatMap((e) => expand(e, VAN, TOT)).map(regel).sort();
const ics = (uid: string, titel: string, start: number, extra = "") => { const t = (n: number) => new Date(n).toISOString().replace(/[-:]|\.\d+/g, ""); return `BEGIN:VCALENDAR\r\nVERSION:2.0\r\nPRODID:-//proef//NL\r\nBEGIN:VEVENT\r\nUID:${uid}\r\nDTSTAMP:${t(VAN)}\r\nDTSTART:${t(start)}\r\nDTEND:${t(start + 36e5)}\r\nSUMMARY:${titel}\r\n${extra}END:VEVENT\r\nEND:VCALENDAR\r\n`; };

test("gedeelde agenda: veel handelingen door elkaar, en iedereen ziet steeds hetzelfde", async () => {
  const gezin = ok(await vraag(mens.rene, "POST", "/api/calendars", { name: "Gezin" })).id as number, eigen = ok(await vraag(mens.rene, "POST", "/api/calendars", { name: "Werk" })).id as number;
  let shareSanne = await deel("calendar", gezin, "sanne", "write"); await deel("calendar", gezin, "tim", "read");
  const sanne = new AgendaApp(mens.sanne, `/dav/calendars/${mens.sanne.id}/${gezin}/`), tim = new AgendaApp(mens.tim, `/dav/calendars/${mens.tim.id}/${gezin}/`);
  const lijst = async (m: Mens) => (ok(await vraag(m, "GET", `/api/events?from=${VAN}&to=${TOT}`)) as any[]).filter((e) => e.calendar_id === gezin);
  const model = new Map<string, true>(); let n = 0, botsing = 0; // titels die er horen te zijn
  const tijd = () => VAN + Math.floor(kans() * 180) * DAG + Math.floor(kans() * 20) * 36e5;
  const rijen = () => db.prepare("SELECT * FROM events WHERE calendar_id=? AND uid NOT LIKE '%#%'").all(gezin) as any[];

  const web = async () => {
    const m = uit([mens.rene, mens.rene, mens.sanne]), wat = kans(), alle = rijen(), e = alle.length ? uit(alle) : null;
    if (wat < 0.4 || !e) { const title = `web ${++n}`; ok(await vraag(m, "POST", "/api/events", { title, start: tijd(), end: TOT, calendar_id: gezin, ...(kans() < 0.3 ? { rrule: uit(["FREQ=WEEKLY;COUNT=6", "FREQ=DAILY;COUNT=5", "FREQ=MONTHLY"]) } : {}) })); model.set(title, true); return; }
    if (wat < 0.65) { const title = `web ${++n}`, start = tijd(), r = await vraag(m, "PATCH", `/api/events/${e.id}`, { title, start, end: start + 36e5 }); if (r.statusCode === 404) return; ok(r); return; }
    if (wat < 0.75 && e.rrule) { const k = expand(e, VAN, TOT); if (k.length) await vraag(m, "DELETE", `/api/events/${e.id}?occurrence=${uit(k).occurrence_start}`); return; }
    if (wat < 0.85) { await vraag(mens.rene, "PATCH", `/api/events/${e.id}`, { calendar_id: eigen }); return; } // Rene haalt iets uit de gezinsagenda
    await vraag(m, "DELETE", `/api/events/${e.id}`);
  };
  const viaApp = async () => {
    const wat = kans(), hrefs = [...sanne.kopie.keys()], href = hrefs.length ? uit(hrefs) : "";
    if (wat < 0.4 || !href) { const uid = `sanne-${++n}`; ok(await sanne.put(`${sanne.pad}${uid}.ics`, ics(uid, `app ${n}`, tijd(), kans() < 0.3 ? "RRULE:FREQ=WEEKLY;COUNT=4\r\n" : "LOCATION:Zwembad\\, hal 2\r\n")), 201); return; }
    const { etag, data } = sanne.kopie.get(href)!;
    // Wijzigen of wissen met wat de app dacht dat er stond. Was een ander net eerder, dan hoort dat te botsen en niet te overschrijven.
    const r = wat < 0.8 ? await sanne.put(href, data.replace(/SUMMARY:.*/, `SUMMARY:app ${++n}`), etag) : await vraag(mens.sanne, "DELETE", href, undefined, { "if-match": etag });
    if (r.statusCode === 412 || r.statusCode === 404) botsing++;
    else assert.ok(r.statusCode < 300, `${r.statusCode} ${r.body}`);
  };
  for (let ronde = 0; ronde < RONDES; ronde++) {
    // Sannes app loopt soms een paar handelingen achter.
    await Promise.all([web(), viaApp()]); await web(); await viaApp();
    if (ronde % 15 === 14) { ok(await vraag(mens.rene, "DELETE", `/api/sharing/${shareSanne}`)); assert.equal(await sanne.bij(), false); assert.equal((await lijst(mens.sanne)).length, 0, "delen gestopt: meteen niets meer te zien"); shareSanne = await deel("calendar", gezin, "sanne", "write"); }
    await sanne.bij(); await tim.bij();
    const hoort = (await lijst(mens.rene)).map(regel).sort();
    assert.deepEqual((await lijst(mens.sanne)).map(regel).sort(), hoort, `ronde ${ronde}: Sanne in de webapp`);
    assert.deepEqual(sanne.zicht(), hoort, `ronde ${ronde}: Sanne in haar agenda-app`);
    assert.deepEqual(tim.zicht(), hoort, `ronde ${ronde}: Tim in zijn agenda-app`);
    assert.equal((await lijst(mens.buur)).length, 0);
  }
  assert.ok(botsing > 0, `er botste te weinig om iets te bewijzen: ${botsing}`); assert.ok(rijen().length > 10);
  // Tim en de buur kunnen niets wijzigen, langs geen enkele weg.
  const e = rijen()[0], voor = JSON.stringify(rijen()), [href, r] = [...tim.kopie][0];
  for (const m of [mens.tim, mens.buur]) {
    const pad = href.replace(`/${mens.tim.id}/`, `/${m.id}/`);
    for (const a of [vraag(m, "PATCH", `/api/events/${e.id}`, { title: "x" }), vraag(m, "DELETE", `/api/events/${e.id}`), vraag(m, "POST", "/api/events", { title: "x", start: VAN, end: TOT, calendar_id: gezin }), vraag(m, "PUT", pad, r.data, { "content-type": "text/calendar", "if-match": r.etag }), vraag(m, "DELETE", pad, undefined, { "if-match": r.etag })]) assert.ok((await a).statusCode >= 400);
  }
  assert.equal(JSON.stringify(rijen()), voor);
});

test("gedeeld album: samen vullen en opruimen, ieder houdt zijn eigen foto's", async () => {
  const album = ok(await vraag(mens.rene, "POST", "/api/albums", { name: "Vakantie" })).id as number, rol = { rene: "owner", sanne: "write", tim: "read" } as const;
  let share = await deel("album", album, "sanne", "write"); await deel("album", album, "tim", "read");
  const van = new Map<number, { wie: keyof typeof mens; sha: string; weg?: boolean }>(), erin = new Set<number>(); let n = 0;
  const upload = async (wie: keyof typeof mens, metAlbum: boolean) => {
    const beeld = await plaatje(++n, "samen"), b = "grens", r = await vraag(mens[wie], "POST", `/api/photos/upload${metAlbum ? `?album=${album}` : ""}`, Buffer.concat([Buffer.from(`--${b}\r\nContent-Disposition: form-data; name="file"; filename="f${n}.jpg"\r\nContent-Type: image/jpeg\r\n\r\n`), beeld, Buffer.from(`\r\n--${b}--\r\n`)]), { "content-type": `multipart/form-data; boundary=${b}` });
    if (metAlbum && wie === "tim") return void ok(r, 404);
    const id = ok(r)[0].id as number; van.set(id, { wie, sha: crypto.createHash("sha256").update(beeld).digest("hex") }); if (metAlbum) erin.add(id);
  };
  for (let i = 0; i < 120; i++) {
    const wie = uit(["rene", "sanne", "tim"] as const), mijn = [...van].filter(([, p]) => p.wie === wie && !p.weg).map(([id]) => id), wat = kans();
    if (wat < 0.4 || !mijn.length) await upload(wie, kans() < 0.7);
    else if (wat < 0.6) { const id = uit(mijn), r = await vraag(mens[wie], "POST", `/api/albums/${album}/photos`, { photo_ids: [id] }); assert.equal(r.statusCode, rol[wie] === "read" ? 404 : 200); if (r.statusCode === 200) erin.add(id); }
    else if (wat < 0.75 && erin.size) { const id = uit([...erin]), r = await vraag(mens[wie], "DELETE", `/api/albums/${album}/photos/${id}`); assert.equal(r.statusCode, rol[wie] === "read" ? 404 : 200); if (r.statusCode === 200) erin.delete(id); }
    else if (wat < 0.85) { const id = uit(mijn); ok(await vraag(mens[wie], "DELETE", `/api/photos/${id}`)); van.get(id)!.weg = true; }
    else if (wat < 0.95) { const ander = [...van].filter(([, p]) => p.wie !== wie).map(([id]) => id); if (ander.length) assert.equal((await vraag(mens[wie], "DELETE", `/api/photos/${uit(ander)}`)).statusCode, 404, "van een ander kun je niets wissen"); }
    else { ok(await vraag(mens.sanne, "DELETE", `/api/sharing/${share}`)); for (const id of erin) if (van.get(id)!.wie === "sanne") erin.delete(id); assert.equal((await vraag(mens.sanne, "GET", `/api/photos?album=${album}`)).json().length ?? 0, 0); share = await deel("album", album, "sanne", "write"); }
    const hoort = [...erin].filter((id) => !van.get(id)!.weg).sort((a, b) => a - b);
    for (const m of ["rene", "sanne", "tim"] as const) assert.deepEqual((ok(await vraag(mens[m], "GET", `/api/photos?album=${album}&limit=200`)) as any[]).map((p) => p.id).sort((a, b) => a - b), hoort, `stap ${i}: ${m}`);
  }
  for (const [id, p] of van) {
    if (!p.weg) assert.equal(crypto.createHash("sha256").update((await vraag(mens[p.wie], "GET", `/api/photos/${id}/original`)).rawPayload).digest("hex"), p.sha);
    const zichtbaar = erin.has(id) && !p.weg;
    for (const m of ["rene", "sanne", "tim", "buur"] as const) if (m !== p.wie) for (const s of ["original", "thumb"]) assert.equal((await vraag(mens[m], "GET", `/api/photos/${id}/${s}`)).statusCode === 200, zichtbaar && m !== "buur", `${m} ${id} ${s}`);
  }
});

test("de tijd van een afspraak schuift nooit, wat een agendabestand ook wel of niet meestuurt", () => {
  const cal = Number(db.prepare("INSERT INTO calendars (name,color,user_id) VALUES ('tijden','#000000',1)").run().lastInsertRowid);
  const lees = (velden: string, extra = "", kop = "") => { const uid = crypto.randomUUID(); importIcs(`BEGIN:VCALENDAR\r\nVERSION:2.0\r\n${kop}${extra}BEGIN:VEVENT\r\nUID:${uid}\r\nSUMMARY:x\r\n${velden}END:VEVENT\r\nEND:VCALENDAR\r\n`, cal, 1); return db.prepare("SELECT * FROM events WHERE uid=?").get(uid) as any; };
  const zomer = Date.UTC(2026, 6, 1, 7), winter = Date.UTC(2026, 0, 5, 8); // negen uur in Amsterdam
  assert.equal(lees("DTSTART;TZID=Europe/Amsterdam:20260701T090000\r\nDTEND;TZID=Europe/Amsterdam:20260701T100000\r\n").start, zomer, "alleen de naam van de tijdzone");
  assert.equal(lees("DTSTART;TZID=W. Europe Standard Time:20260105T090000\r\n").start, winter, "de naam van Windows");
  assert.equal(lees("DTSTART;TZID=/mozilla.org/20070129_1/Europe/Amsterdam:20260701T090000\r\n").start, zomer, "de naam van een oude Thunderbird");
  assert.equal(lees("DTSTART:20260701T090000\r\n").start, zomer, "zonder tijdzone: gewoon negen uur hier");
  assert.equal(lees("DTSTART:20260701T090000\r\n", "", "X-WR-TIMEZONE:America/New_York\r\n").start, Date.UTC(2026, 6, 1, 13), "de tijdzone van de hele agenda");
  assert.equal(lees("DTSTART:20260701T070000Z\r\nDURATION:PT90M\r\n").end, zomer + 90 * 6e4, "een duur in plaats van een eind");
  const reeks = lees("DTSTART;TZID=Europe/Amsterdam:20260105T090000\r\nRRULE:FREQ=WEEKLY\r\nEXDATE;TZID=Europe/Amsterdam:20260112T090000\r\n");
  assert.deepEqual(expand(reeks, winter, winter + 15 * DAG).map((e) => e.occurrence_start), [winter, winter + 14 * DAG]); assert.equal(expand(reeks, zomer - 4 * DAG, zomer)[0].occurrence_start, Date.UTC(2026, 5, 29, 7));
  // Een reeks in UTC blijft op zijn eigen klok, ook als hier de zomertijd ingaat.
  const utc = lees("DTSTART:20260105T090000Z\r\nRRULE:FREQ=WEEKLY\r\n"); assert.equal(utc.tz, "UTC"); assert.equal(expand(utc, zomer - 4 * DAG, zomer)[0].occurrence_start, Date.UTC(2026, 5, 29, 9));
  // Een bestand dat Amsterdam verkeerd uitlegt, mag dat niet voor iedereen op de server veranderen.
  const fout = "BEGIN:VTIMEZONE\r\nTZID:Europe/Amsterdam\r\nBEGIN:STANDARD\r\nDTSTART:19700101T000000\r\nTZOFFSETFROM:+0500\r\nTZOFFSETTO:+0500\r\nEND:STANDARD\r\nEND:VTIMEZONE\r\n";
  assert.equal(lees("DTSTART;TZID=Europe/Amsterdam:20260701T090000\r\n", fout).start, zomer);
  assert.equal(lees("DTSTART;TZID=Europe/Amsterdam:20260701T090000\r\n").start, zomer);
  // En wat wij zelf uitgeven, leest een programma dat alleen op de meegestuurde regels let (Outlook) ook goed.
  const uitvoer = exportIcs([{ ...reeks, tz: "Europe/Amsterdam" }]).replaceAll("Europe/Amsterdam", "Onbekend");
  const v = new ICAL.Component(ICAL.parse(uitvoer)); ICAL.TimezoneService.register(v.getFirstSubcomponent("vtimezone")!);
  assert.equal(new ICAL.Event(v.getFirstSubcomponent("vevent")!).startDate.toJSDate().getTime(), winter);
});
