/**
 * Elk scherm van een grote cloud één keer openen, en kijken wat er te lang duurt. Eén vraag die lang duurt, houdt iedereen op. Alles is
 * nagemaakt en staat in een eigen tijdelijke map; er is geen echte cloud bij betrokken.
 *
 *   npx tsx scripts/proef-schermen.ts [mails=60000] [grens in ms=250] [seconden achtergrondwerk=30] [alleen adressen met deze tekst]
 *
 * Vraagt vanzelf elk adres op dat geen nummer nodig heeft, dus een nieuw scherm doet mee zonder iets te doen. Eindigt met een fout als iets
 * over de grens gaat. De andere aantallen volgen de mails: half zoveel foto's, een derde bestanden, een vijfde afspraken.
 */
import dc from "node:diagnostics_channel";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import perf from "node:perf_hooks";

const [mails = 60_000, grens = 250, achtergrond = 30] = process.argv.slice(2, 5).map(Number), alleen = process.argv[5] ?? "", DAG = 864e5, nu = Date.now();
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "proef-schermen-"));
Object.assign(process.env, { DATA_DIR: path.join(tmp, "data"), MAIL_DOMAINS: "groot.test", MAIL_FROM: "rene@groot.test" });
type Adres = { url: string; vraag: Record<string, unknown> };
const adressen: Adres[] = [];
dc.subscribe("fastify.initialization", (m) => (m as { fastify: { addHook: Function } }).fastify.addHook("onRoute", (r: { method: string | string[]; url: string; schema?: { querystring?: { properties?: object } } }) => {
  if ([r.method].flat().includes("GET") && !/[:*]/.test(r.url)) adressen.push({ url: r.url, vraag: { ...r.schema?.querystring?.properties } });
}));
const { buildApp } = await import("../src/server.js");
const { setPassword, createToken } = await import("../src/auth.js");
const { db, setSetting } = await import("../src/db.js");
const { defaultCalendar } = await import("../src/users.js");
const { alleOnderdelen } = await import("../src/gebruik/index.js");
const { ALLE, maakSleutel } = await import("../src/platform/sleutels.js");

const app = await buildApp(); setPassword("proef-wachtwoord"); setSetting("soort_gebruik", "bedrijf"); setSetting("onderdelen", JSON.stringify(Object.fromEntries(alleOnderdelen().map((o) => [o.id, true]))));

// ───────── Vullen ─────────

const WOORDEN = "factuur vergadering vakantie rekening school foto bestelling afspraak verslag groeten bevestiging recept offerte project planning huis tuin auto trein muziek".split(" ");
const w = (n: number) => WOORDEN[(n * 7919 + (n >> 4)) % WOORDEN.length], zin = (n: number, k: number) => Array.from({ length: k }, (_, i) => w(n * 13 + i * 31)).join(" ");
const dag = (n: number) => new Date(nu + n * DAG).toISOString().slice(0, 10);
/** Rijen in een tabel; kolommen die verplicht zijn en hier niet genoemd worden krijgen iets kleins. */
function vul(tabel: string, aantal: number, rij: (i: number) => Record<string, unknown>) {
  const kolommen = db.pragma(`table_info(${tabel})`) as { name: string; type: string; notnull: number; dflt_value: unknown; pk: number }[], voorbeeld = rij(0);
  const nodig = kolommen.filter((k) => k.name in voorbeeld || (k.notnull && k.dflt_value === null && !(k.pk && k.type === "INTEGER")));
  const zet = db.prepare(`INSERT INTO ${tabel} (${nodig.map((k) => k.name).join(",")}) VALUES (${nodig.map(() => "?").join(",")})`);
  db.transaction(() => { for (let i = 0; i < aantal; i++) { const r = rij(i); zet.run(...nodig.map((k) => (k.name in r ? r[k.name] : k.name === "user_id" ? 1 : k.type === "INTEGER" ? nu : `${tabel}-${i}`))); } })();
}
const t0 = Date.now(), deel = (n: number) => Math.max(20, Math.round(mails * n)), agenda = defaultCalendar(1);
vul("messages", mails, (i) => ({ message_id: `<${i}@x.test>`, thread_key: `t${i >> 1}`, folder: i % 9 === 0 ? "sent" : i % 4 ? "archive" : "inbox", labels: i % 6 ? "[]" : '["Werk"]', from_addr: `afzender${i % 3000}@elders${i % 400}.test`, from_name: `${w(i)} ${i % 3000}`,
  to_addrs: '[{"address":"rene@groot.test","name":"Rene"}]', cc_addrs: "[]", subject: `${zin(i, 3)} ${i}`, snippet: zin(i, 12), body_text: zin(i, 60 + (i % 300)), body_html: i % 2 ? `<p>${zin(i, 900)}</p>` : null, date: nu - i * 30 * 60_000, is_read: Number(i > 50), is_starred: Number(i % 90 === 0), raw_path: `mail/raw/${i}.eml`, size: 9000 + (i % 5000), user_id: 1 }));
vul("attachments", deel(0.3), (i) => ({ message_id: i * 3 + 1, filename: `${w(i)}-${i}.pdf`, mime: "application/pdf", size: 60_000 + i, path: `mail/attachments/${i}` }));
vul("photos", deel(0.5), (i) => ({ sha256: `foto${i}`, filename: `IMG_${i}.jpg`, mime: "image/jpeg", size: 3e6, width: 4000, height: 3000, taken_at: nu - i * 3 * 3600e3, lat: i % 3 ? 50 + (i % 900) / 200 : null, lon: i % 3 ? 4 + (i % 700) / 200 : null, camera: "Telefoon", path: `photos/originals/${i}.jpg`, thumb_path: null, added: nu, user_id: 1 }));
const mappen = Math.round(deel(0.3) / 40);
vul("files", deel(0.3), (i) => ({ user_id: 1, parent_id: i < mappen ? (i < 40 ? null : (i % 40) + 1) : (i % mappen) + 1, name: i < mappen ? `Map ${i}` : `${zin(i, 2)} ${i}.pdf`, ...(i < mappen ? { is_folder: 1 } : { size: 2e5, mime: "application/pdf", path: `files/${i}`, sha256: `best${i}` }), created: nu, updated: nu - i }));
vul("events", deel(0.2), (i) => ({ uid: `e${i}`, calendar_id: agenda, title: zin(i, 2), start: nu + (i - deel(0.2) * 0.8) * 4 * 3600e3, end: nu + (i - deel(0.2) * 0.8) * 4 * 3600e3 + 3600e3, tz: "Europe/Amsterdam", rrule: i % 100 ? null : "FREQ=WEEKLY", updated: nu, user_id: 1 }));
vul("contacts", deel(0.05), (i) => ({ id: `c${i}`, user_id: 1, name: `${w(i)} Achternaam${i}`, email: `afzender${i}@elders${i % 400}.test`, phone: `06${10000000 + i}`, vcard: `BEGIN:VCARD\r\nVERSION:3.0\r\nUID:c${i}\r\nFN:${w(i)} Achternaam${i}\r\nEMAIL:afzender${i}@elders${i % 400}.test\r\nBDAY:19${60 + (i % 40)}-0${1 + (i % 9)}-1${i % 9}\r\nEND:VCARD\r\n`, revision: 1, updated: nu }));
vul("tasks", deel(0.1), (i) => ({ user_id: 1, title: zin(i, 4), due: i % 3 ? dag((i % 400) - 200) : null, tz: "Europe/Amsterdam", done_at: i % 5 ? nu - i * 60_000 : null, created: nu, updated: nu }));
vul("user_notes", deel(0.05), (i) => { const k = (db.pragma("table_info(user_notes)") as { name: string }[]).map((c) => c.name); return { user_id: 1, ...(k.includes("title") ? { title: zin(i, 3) } : {}), ...(k.includes("body") ? { body: zin(i, 200) } : {}), created: nu, updated: nu - i }; });
vul("klanten", Math.min(5000, deel(0.02)), (i) => ({ id: `k${i}`, user_id: 1, naam: `Klant ${w(i)} ${i}`, adressen: JSON.stringify([`@elders${i % 400}.test`]) }));
vul("uren", deel(0.2), (i) => ({ id: `u${i}`, user_id: 1, klant_id: `k${i % 200}`, dag: dag(-(i % 1500)), minuten: 60, tekst: zin(i, 4), tarief: 9000 }));
vul("leveranciers", deel(0.005), (i) => ({ user_id: 1 }));
vul("inkoop", deel(0.05), (i) => ({ id: `i${i}`, user_id: 1, soort: "mail", ding: i + 1, naam: `factuur-${i}.pdf`, status: i % 10 ? "goed" : "nieuw", leverancier: `Leverancier ${i % 300}`, nummer: `N${i}`, datum: dag(-(i % 1500)), incl: 12100, btw: 2100, betaald: i % 7 ? dag(-(i % 1500)) : null }));
vul("meldingen", 500, (i) => ({ user_id: 1, soort: "mail.nieuw", titel: zin(i, 3), bericht: i + 1, lijst: 1, telefoon: 0, computer: 0 }));
vul("cloud_log", 10_000, (i) => ({ user_id: 1 }));
console.log(`Gevuld in ${Math.round((Date.now() - t0) / 1000)} s: ${mails} mails, database ${Math.round(fs.statSync(path.join(tmp, "data", "eigen-cloud.sqlite")).size / 1e6)} MB`);

// ───────── Elke vraag aan de database meten ─────────

const soort = Object.getPrototypeOf(db.prepare("SELECT 1")) as Record<string, (...a: unknown[]) => unknown>;
let traagst = { ms: 0, q: "" }, aantal = 0;
for (const naam of ["all", "get", "run"]) {
  const echt = soort[naam];
  soort[naam] = function (this: { source: string }, ...a: unknown[]) { const t = performance.now(); try { return echt.apply(this, a); } finally { const ms = performance.now() - t; aantal++; if (ms > traagst.ms) traagst = { ms, q: this.source.replace(/\s+/g, " ").slice(0, 260) }; } };
}

// ───────── Elk scherm ─────────

const VAST: Record<string, string> = { q: "factuur", dag: dag(0), van: dag(-30), tot: dag(30), from: String(nu - 30 * DAG), to: String(nu + 30 * DAG), jaar: String(new Date().getFullYear()), kwartaal: "3", vandaag: dag(0), tz: "Europe/Amsterdam", duur: "60", gebied: "4,50,6,53", lat: "52", lon: "5", adres: "afzender1@elders1.test", in: "Map 1" };
/** Hoort niet bij een scherm: haalt alles op in één bestand, gaat naar buiten, of is openbaar. */
const OVERSLAAN = /^\/(?!api\/|ical)|\/export\/download|\/terug$|\/start$|openapi|\.apk$|qr/;
type Vraag = { url: string; method?: string; headers?: Record<string, string>; payload?: string };
const xml = { depth: "1", "content-type": "application/xml" }, haal = (soort: string, namen: string[]) => `<x:${soort}-multiget xmlns:D="DAV:" xmlns:x="urn:ietf:params:xml:ns:${soort === "calendar" ? "caldav" : "carddav"}"><D:prop><D:getetag/></D:prop>${namen.map((n) => `<D:href>${n}</D:href>`).join("")}</x:${soort}-multiget>`;
const EXTRA: Vraag[] = [
  ...["/api/mail/messages?folder=inbox&limit=50", `/api/mail/messages?folder=archive&limit=50&before=${nu - 300 * DAG}`, "/api/mail/messages?q=factuur", "/api/mail/messages?q=factuur%20vergadering&folder=inbox", "/api/mail/messages?label=Werk", "/api/mail/messages/500", "/api/photos?limit=200", "/api/photos?q=IMG_44",
    "/api/bestanden?map=3", "/api/taken?klaar=1", "/api/klanten/k3", "/api/klanten/k3/tijdlijn?tz=Europe%2FAmsterdam", "/api/facturen/open?klant=k3", `/api/events?from=${nu - 15 * DAG}&to=${nu + 15 * DAG}`, `/api/agenda/samen?mensen=1&van=${nu}&tot=${nu + 7 * DAG}`, `/api/agenda/samen/momenten?mensen=1&van=${nu}&tot=${nu + 7 * DAG}&duur=60`].map((url) => ({ url })),
  // Wat een telefoon of computer elk kwartier vraagt om agenda en contacten bij te houden.
  { url: "/dav/calendars/1/", method: "PROPFIND", headers: xml }, { url: `/dav/calendars/1/${agenda}/`, method: "PROPFIND", headers: xml },
  { url: "/dav/addressbooks/1/", method: "PROPFIND", headers: xml }, { url: "/dav/addressbooks/1/contacts/", method: "PROPFIND", headers: xml },
  { url: `/dav/calendars/1/${agenda}/`, method: "REPORT", headers: xml, payload: haal("calendar", Array.from({ length: 50 }, (_, i) => `/dav/calendars/1/${agenda}/e${i}.ics`)) },
  { url: "/dav/addressbooks/1/contacts/", method: "REPORT", headers: xml, payload: haal("addressbook", Array.from({ length: 50 }, (_, i) => `/dav/addressbooks/1/contacts/c${i}.vcf`)) },
  { url: `/dav/calendars/1/${agenda}/nieuw.ics`, method: "PUT", headers: { "content-type": "text/calendar" }, payload: "BEGIN:VCALENDAR\r\nVERSION:2.0\r\nBEGIN:VEVENT\r\nUID:nieuw\r\nDTSTART:20270101T100000Z\r\nDTEND:20270101T110000Z\r\nSUMMARY:Nieuw\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n" },
];
const sleutel = maakSleutel(1, "proef", ALLE, null).token, token = createToken();
const vast = perf.monitorEventLoopDelay({ resolution: 5 }), uit: { url: string; ms: number; stil: number; kb: number; code: number; vragen: number; q: typeof traagst }[] = [];
await app.ready(); vast.enable();
const vragen: Vraag[] = [...adressen.filter((a) => !OVERSLAAN.test(a.url)).map(({ url, vraag }) => { const p = new URLSearchParams(Object.keys(vraag).filter((k) => k in VAST).map((k) => [k, VAST[k]])); return { url: p.size ? `${url}?${p}` : url }; }), ...EXTRA].filter((v) => v.url.includes(alleen));
for (const v of vragen) {
  const headers = { ...v.headers, authorization: `Bearer ${v.url.startsWith("/api/v1") ? sleutel : token}` };
  // De eerste keer kost laden en onthouden; wat telt is hoe lang het dan nog duurt. Beide keren mag niets de rest ophouden.
  let ms = 0, r!: Awaited<ReturnType<typeof app.inject>>; traagst = { ms: 0, q: "" };
  vast.reset(); await new Promise((r) => setTimeout(r, 15));
  for (let i = 0; i < (v.method === "PUT" ? 1 : 2); i++) { aantal = 0; const t = performance.now(); r = await app.inject({ ...v, method: (v.method ?? "GET") as "GET", headers }); ms = performance.now() - t; }
  await new Promise((r) => setTimeout(r, 12));
  uit.push({ url: `${v.method ? `${v.method} ` : ""}${v.url}`, ms, stil: vast.max / 1e6, kb: r.rawPayload.length / 1024, code: r.statusCode, vragen: aantal, q: traagst });
}
vast.disable();
uit.sort((a, b) => Math.max(b.ms, b.stil) - Math.max(a.ms, a.stil));
const over = uit.filter((r) => Math.max(r.ms, r.stil) > grens), leeg = uit.filter((r) => r.code >= 400);
console.log(`\n${uit.length} adressen, ${over.length} over de grens van ${grens} ms\n    duur  houdt op   groot  vragen`);
for (const r of uit.slice(0, Math.max(over.length, 15))) console.log(`${r.ms.toFixed(0).padStart(5)} ms ${r.stil.toFixed(0).padStart(6)} ms ${r.kb.toFixed(0).padStart(5)} kB ${String(r.vragen).padStart(6)}  ${r.url.slice(0, 110)}\n${" ".repeat(18)}traagste vraag ${r.q.ms.toFixed(0)} ms: ${r.q.q}`);
console.log("\nVeel vragen aan de database of een groot antwoord:");
for (const r of uit.filter((r) => r.vragen > 300 || r.kb > 1500)) console.log(`  ${r.vragen}x ${r.kb.toFixed(0)} kB ${r.url.slice(0, 110)}`);
if (leeg.length) console.log("\nGaven geen gegevens, dus niet gemeten:", leeg.map((r) => `${r.code} ${r.url.slice(0, 60)}`).join(", "));

// ───────── Werk op de achtergrond ─────────

let stil = 0;
if (achtergrond) {
  console.log(`\nAchtergrondwerk, ${achtergrond} seconden:`);
  let vorige = performance.now(); const tot = Date.now() + achtergrond * 1000; traagst = { ms: 0, q: "" };
  while (Date.now() < tot) {
    await new Promise((r) => setTimeout(r, 20));
    const n = performance.now(), weg = n - vorige - 20; vorige = n;
    if (weg > grens) { stil++; console.log(`${weg.toFixed(0).padStart(7)} ms stil; traagste vraag ${traagst.ms.toFixed(0)} ms: ${traagst.q}`); }
    traagst = { ms: 0, q: "" };
  }
  console.log(stil ? `${stil} keer te lang stil` : "Nooit te lang stil");
}
await app.close(); db.close(); fs.rmSync(tmp, { recursive: true, force: true });
process.exit(over.length || stil ? 1 : 0);
