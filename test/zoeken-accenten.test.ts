/** Elk zoekveld let niet op accenten en hoofdletters: "ideeen" vindt "Ideeën", en "IDEEËN" vindt ook wat zonder trema is opgeschreven. */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import vm from "node:vm";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "eigen-accenten-"));
process.env.DATA_DIR = path.join(tmp, "data"); process.env.MAIL_DOMAINS = "accent.test"; process.env.MAIL_FROM = "owner@accent.test";
const { buildApp } = await import("../src/server.js");
const { setPassword, createToken } = await import("../src/auth.js");
const { db } = await import("../src/db.js");
const { plat } = await import("../src/plat.js");
let app: Awaited<ReturnType<typeof buildApp>>, token: string;
const call = (method: string, url: string, payload?: unknown) => app.inject({ method: method as any, url, payload: payload as any, headers: { authorization: `Bearer ${token}` } });
const ok = async (method: string, url: string, payload?: unknown) => { const r = await call(method, url, payload); assert.ok(r.statusCode < 300, `${url}: ${r.body}`); return r.json(); };
const MET = "Cadeau-ideeën", ZONDER = "cadeau-ideeen", LOS = "Cadeau-ideee\u0308n"; // LOS: het trema als los teken achter de letter, zoals een Mac een bestandsnaam opschrijft
const dag = Date.now() + 864e5;

before(async () => {
  app = await buildApp(); setPassword("long-test-password"); token = createToken();
  const mail = db.prepare("INSERT INTO messages (user_id, message_id, thread_key, folder, from_addr, from_name, to_addrs, subject, snippet, body_text, date, is_read, is_starred) VALUES (1,?,?,'inbox',?,?,?,?,'','',?,1,0)");
  const foto = db.prepare("INSERT INTO photos (sha256, path, filename, mime, taken_at, added, size, user_id) VALUES (?,?,?,'image/jpeg',?,1,1,1)");
  await ok("PUT", "/api/uitbreidingen/chat", { aan: true }); const { id: gesprek } = await ok("POST", "/api/chat/gesprekken", { mens: 1 });
  await ok("PUT", "/api/uitbreidingen/wiki", { aan: true }); const { id: ruimte } = await ok("POST", "/api/wiki/ruimtes", { naam: "Ruimte" });
  for (const [nr, naam] of [MET, ZONDER, LOS, "Iets anders"].entries()) {
    mail.run(`${nr}`, `${nr}`, `mens${nr}@buiten.test`, naam, JSON.stringify([{ address: `aan${nr}@buiten.test`, name: naam }]), naam, dag + nr);
    foto.run(`${nr}`, `x/${nr}`, `${naam}.jpg`, dag + nr);
    await ok("POST", "/api/taken", { titel: naam }); await ok("POST", "/api/taken", { titel: `Taak ${nr}`, notitie: naam });
    await ok("POST", "/api/notities", { titel: naam, tekst: "" }); await ok("POST", "/api/notities", { titel: "", tekst: `Lijstje\n${naam}` });
    await ok("POST", "/api/bestanden/map", { naam: `${naam} ${nr}` });
    await ok("POST", "/api/contacts", { name: `${naam} ${nr}` });
    await ok("POST", `/api/chat/${gesprek}/berichten`, { tekst: `Kijk eens naar ${naam}`, sleutel: `accenten-${nr}` });
    await ok("POST", "/api/wiki/paginas", { ruimte, titel: `Pagina ${nr}`, tekst: `Lees __${naam}__ eens.` });
    await ok("POST", "/api/events", { title: naam, start: dag, end: dag + 36e5 });
    db.prepare("INSERT INTO bedrijf_over_mens (koppeling_id, extern, naam, adres) VALUES ('b', ?, ?, ?)").run(`${nr}`, naam, `mens${nr}@bedrijf.test`); db.prepare("INSERT INTO bedrijf_over_schijf (koppeling_id, extern, naam) VALUES ('b', ?, ?)").run(`${nr}`, naam);
  }
  for (const [nr, naam] of [MET, ZONDER, LOS, "Iets anders"].entries()) db.prepare("INSERT INTO cluster_events (ts, level, kind, message) VALUES (?, 'info', 'node', ?)").run(Date.now() - nr, naam);
  db.prepare("INSERT INTO bedrijf_over (koppeling_id, user_id, naam, stand, delen, tot, gemaakt) VALUES ('b', 1, 'bedrijf.test', 'gestopt', '{}', 1, 1)").run();
});
after(async () => { await app.close(); db.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

test("in elk scherm vindt een woord zonder accenten ook wat er met accenten staat, en andersom", async () => {
  const plekken: [string, string, number][] = [
    ["Centraal logboek", "/api/centraallog?zoek=", 3],
    ["Bedrijf overzetten: mensen", "/api/bedrijfover/mensen?zoek=", 3], ["Bedrijf overzetten: schijven", "/api/bedrijfover/schijven?zoek=", 3],
    ["Taken", "/api/taken?q=", 6], ["Notities", "/api/notities?q=", 6], ["Bestanden", "/api/bestanden?q=", 3], ["Foto's", "/api/photos?q=", 3], ["Chat", "/api/chat/zoek?q=", 3], ["Wiki", "/api/wiki/zoek?q=", 3], ["Agenda", `/api/events?from=${dag - 864e5}&to=${dag + 864e5}&q=`, 3],
    ["Mail", "/api/mail/messages?q=", 3], ["Mail van", "/api/mail/messages?q=van:", 3], ["Mail aan", "/api/mail/messages?q=aan:", 3], ["Mail onderwerp", "/api/mail/messages?q=onderwerp:", 3],
    ...["contacten", "mail", "agenda", "bestanden", "fotos", "chat", "wiki"].map((s): [string, string, number] => [`Alles: ${s}`, `/api/zoeken?soort=${s}&q=`, 3]), ...["taken", "notities"].map((s): [string, string, number] => [`Alles: ${s}`, `/api/zoeken?soort=${s}&q=`, 6]),
  ];
  for (const [naam, url, aantal] of plekken) for (const q of [MET, ZONDER, LOS, "IDEEËN", "ideeen"]) {
    const r = await ok("GET", url + encodeURIComponent(q)), n = Array.isArray(r) ? r.length : r.schijven ? r.schijven.length : r.groepen ? r.groepen.reduce((t: number, g: any) => t + g.totaal, 0) : r.totaal ?? (r.items ?? r.mensen ?? r.regels).length;
    assert.equal(n, aantal, `${naam}, zoeken op ${q}`);
  }
  for (const q of ["%", "_", "100%"]) for (const url of ["/api/taken?q=", "/api/notities?q=", "/api/bestanden?q=", "/api/photos?q="]) { const r = await ok("GET", url + encodeURIComponent(q)); assert.equal(Array.isArray(r) ? r.length : r.totaal, 0, `${url}${q} is geen jokerteken`); }
});

test("de webapp en het toestel zonder verbinding vergelijken precies zoals de cloud", async () => {
  const web = await import("../web/shared/plat.js" as string) as { plat: typeof plat; platOpPlek: (s: string) => string }, toestel = vm.createContext({ URL, Intl, self: { addEventListener() {} } }) as any;
  vm.runInContext(`${fs.readFileSync("web/sw-zoeken.js", "utf8")}\nthis.plat = plat;`, toestel);
  for (const s of [MET, LOS, "ÀÉÎÕÜ çñ ŠŽ", "Straße Ærø Łódź", "МОСКВА Ελλάδα", "日本 🙂", "", null, 12]) { assert.equal(web.plat(s), plat(s)); assert.equal(toestel.plat(s), plat(s)); }
  // In een boek of document moet elke letter op zijn plek blijven, anders wijst het zoeken de verkeerde plek aan.
  for (const s of [MET, "ÀÉÎÕÜ çñ ŠŽ", "МОСКВА", "İstanbul ß 한국 🙂"]) assert.equal(web.platOpPlek(s).length, s.length);
  assert.equal(web.platOpPlek(MET), ZONDER); assert.equal(web.platOpPlek("МОСКВА"), "москва");
});
