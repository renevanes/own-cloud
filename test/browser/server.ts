import fs from "node:fs";
import os from "node:os";
import path from "node:path";
process.env.NODE_ENV = "test";
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "eigen-browser-"));
process.env.DATA_DIR = path.join(tmp, "data"); process.env.MAIL_FROM = "owner@browser.test"; process.env.MAIL_DOMAINS = "browser.test";
process.env.TLS_CERT_FILE = path.join(tmp, "certificaat"); fs.writeFileSync(process.env.TLS_CERT_FILE, ""); // er is een certificaat, dus mailprogramma's kunnen erbij
process.env.EIGEN_AI_MOTOR = path.resolve("test/helpers/nep-motor.mjs");
process.env.EIGEN_CLAMD = "/bestaat/niet"; // overal hetzelfde: alleen de lichte controle
process.env.EIGEN_SPRAAK_MOTOR = path.resolve("test/helpers/nep-spraak.mjs");
import { lokaalVoorTests } from "../../src/veiligophalen.js";
const { fakePostvak, fakeMicrosoft } = await import("../helpers/fake-postvak.js");
const postvak = await fakePostvak("rene@kpnmail.nl", { password: "postvak-wachtwoord" }), microsoft = await fakeMicrosoft("toegang");
process.env.GMAIL_IMAP_HOST = "127.0.0.1"; process.env.GMAIL_IMAP_PORT = "1"; // nooit naar het echte Gmail
process.env.MAILKOPIE_TEST_IMAP = postvak.address; process.env.MAILKOPIE_TEST_MICROSOFT = microsoft.url;
const { buildApp } = await import("../../src/server.js");
const { setPassword, createToken } = await import("../../src/auth.js");
(await import("../../src/druk.js")).meter.rust = () => 0; // drie servers en browsers op één machine haperen vaak; de proeven wachten niet op uitrusten
const { db, setSetting } = await import("../../src/db.js");
const { registreerOnderdeel } = await import("../../src/gebruik/index.js");
const { storeRawMessage } = await import("../../src/mail/store.js");
const { leesNieuwsbrieven } = await import("../../src/mail/nieuwsbrieven.js");
const { verversEigenaar } = await import("../../src/users.js");
const { resetRateLimitsForTests } = await import("../../src/security/rateLimit.js");
const { postvakOpAdres } = await import("../../src/postvakken/toegang.js");
const { vraag } = await import("../../src/gezin/kinderen.js");
const { bron: stijlbron } = await import("../../src/stijlen/winkel.js"), { stijlwinkel } = await import("../helpers/stijlwinkel.js");
const { sluitAf } = await import("../../src/nainbraak/start.js");
const ineens = await import("../../src/ineens/tellen.js");
const app = await buildApp();
await (await import("../helpers/webtaakproef.js")).webtaakProef(app);
/** De winkel met stijlen is dicht, behalve in de proef die er een opent; `null` sluit hem weer. */
stijlbron.adres = "uit"; let stijlen: Awaited<ReturnType<typeof stijlwinkel>> | null = null;
app.post<{ Body: { versie: number | null; nieuw?: string; stuk?: boolean } }>("/__test/stijlwinkel", async (req) => {
  const { versie, nieuw, stuk = false } = req.body; if (versie === null) { stijlen?.dicht(); stijlen = null; db.prepare("DELETE FROM stijlen").run(); return { ok: true }; }
  stijlen ??= await stijlwinkel(); stijlen.st.stuk = stuk; stijlen.geefUit("proef", { versie, ...(nieuw ? { nieuw: { nl: nieuw, en: nieuw } } : {}) }, `--proef: ${versie};`); stijlen.vergeet(); return { ok: true };
});
// De app op je telefoon geeft de service worker zelf antwoord op dit adres (OfflineSleutel.java); in een proef met window.EigenPhone doet deze server dat.
let appSleutel = 7; // 0 = een oude app, die dit nog niet kan; -1 = de telefoon hapert
app.get("/eigen-app/sleutel", async (req, reply) => (!appSleutel || req.headers["x-eigen-slot"] !== "1" ? reply.code(404).send() : reply.header("x-eigen-slot", "app").code(appSleutel < 0 ? 503 : 200).send(appSleutel < 0 ? {} : { sleutel: Buffer.alloc(32, appSleutel).toString("base64") })));
app.post<{ Body: { sleutel: number } }>("/__test/appsleutel", async (req) => { appSleutel = req.body.sleutel; return { ok: true }; });
app.post("/__test/reset", async () => {
  appSleutel = 7; lokaalVoorTests(true); // zoals bij het begin; een vorige proef kan het hebben uitgezet
  db.pragma("foreign_keys=OFF");
  for (const row of db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '%\\_fts%' ESCAPE '\\' AND name NOT LIKE '\\_%' ESCAPE '\\'").all() as { name: string }[]) db.prepare(`DELETE FROM "${row.name}"`).run();
  db.pragma("foreign_keys=ON");
  for (const u of [...ineens.bezig()]) ineens.vergeet(u); // wat een vorige proef weggooide, telt niet mee
  verversEigenaar(); // een vorige proef kan de cloud hebben overgedragen
  setPassword("browser-test-password"); resetRateLimitsForTests(); // ook zonder de inlogpogingen van een vorige proef
  const token = createToken(undefined, "Chrome Linux");
  const id = await storeRawMessage(Buffer.from('From: attacker@outside.test\r\nTo: "<img src=x onerror=window.headerXss=1>" <owner@browser.test>\r\nSubject: Header safety\r\nMessage-ID: <browser-xss@browser.test>\r\nMIME-Version: 1.0\r\nContent-Type: text/html; charset=utf-8\r\n\r\n<img src=x onerror="parent.bodyXss=1;parent.EigenPhone.set(\'backupPhotos\',false)"><p>Message body</p>'));
  return { token, id };
});
// Na een inbraak begon de cloud opnieuw; met ?mensen=1 heeft iedereen daarna een nieuw wachtwoord gekozen.
app.post<{ Querystring: { mensen?: string } }>("/__test/inbraak", async (req) => { if (req.query.mensen) db.prepare("UPDATE users SET status='active', password_hash='x' WHERE status='invited'").run(); else { db.transaction(() => sluitAf(db, Date.now()))(); verversEigenaar(); } return { ok: true }; });
// Een onderdeel dat bij een soort gebruik hoort, om het keuzescherm mee te proberen. Blijft bestaan zolang de server draait.
app.post("/__test/onderdeel", async () => { try { registreerOnderdeel({ id: "proefdeel", naam: "Proefdeel", uitleg: "Alleen in deze proef.", voor: ["zelfstandige"] }); } catch { /* er al */ } setSetting("doen_weg:1", '["mij:inrichten"]'); return { ok: true }; });
// Twee uitbreidingen; de code van het scherm geeft de proef zelf (test/browser/uitbreidingen.spec.ts).
app.post("/__test/uitbreiding", async () => {
  try {
    registreerOnderdeel({ id: "proefscherm", naam: "Proefscherm", uitleg: "Een scherm voor deze proef.", voor: [], pakket: "luisteren", icoon: "geluid", scherm: true, label: "proef" });
    registreerOnderdeel({ id: "proefgeheim", naam: "Proefgeheim", uitleg: "Alleen voor de eigenaar.", voor: [], pakket: "persoonlijk", label: "prive" });
  } catch { /* er al */ }
  for (const k of ["onderdelen", "onderdelen_anderen", "onderdelen_proef", "beleid:mij:1"]) setSetting(k, "");
  return { ok: true };
});
// Een cloud waar nog geen enkele mail in staat.
// Een ander programma op deze computer, dat elk seintje aanneemt.
app.post<{ Body: { aan: boolean } }>("/__test/lokaal", async (req) => { lokaalVoorTests(req.body.aan); return { ok: true }; });
(await import("../../src/compliance/lekken.js")).BRON.adres = ""; // geen echt nieuws ophalen in een proef
/** Bij Compliance: nieuws over een lek, en iemand bij wie vaak vergeefs is ingelogd. */
app.post("/__test/bewaken", async () => {
  const nu = Date.now(), zet = db.prepare("INSERT INTO compliance_lekken (id, at, titel, link, tekst, raakt) VALUES (?,?,?,?,?,?)"); setSetting("compliance_lekken", JSON.stringify({ gelukt: nu, fout: "" }));
  zet.run("NCSC-2026-0001", nu, "Google Chrome", "https://advisories.ncsc.nl/advisory?id=NCSC-2026-0001", "Google heeft kwetsbaarheden verholpen in Google Chrome voor Windows, macOS en Linux.", '["Chrome"]'); zet.run("NCSC-2026-0002", nu - 864e5, "Apple iOS en iPadOS", "https://advisories.ncsc.nl/advisory?id=NCSC-2026-0002", "", '["iPhone","iPad"]');
  db.prepare("INSERT INTO security_events (user_id, at, soort, aantal) VALUES (1, ?, 'mislukt', 40)").run(nu - 36e5); return { ok: true };
});
app.post("/__test/haak", async () => ({ ok: true }));
/** Een gezin met de eigenaar als ouder en Noor als kind. */
app.post("/__test/gezin", async () => {
  const post = async (url: string, payload: object) => (await app.inject({ method: "POST", url, payload, headers: { authorization: `Bearer ${createToken()}` } })).json();
  const noor = (await post("/api/users", { name: "Noor", localpart: "noor", password: "noor-password-1" })).user.id as number;
  return { noor, groep: (await post("/api/groepen", { naam: "Thuis", soort: "gezin", leden: [{ id: 1, beheer: true }, { id: noor }], delen: ["calendar"] })).id };
});
app.post("/__test/kindvraag", async () => { vraag(2, "adres", "tante@outside.test", "Tante Els"); return { ok: true }; });
app.post("/__test/leeg", async () => { db.prepare("DELETE FROM messages").run(); return { ok: true }; });
// Een uitnodiging in de inbox, over drie dagen om 10 uur.
app.post("/__test/invite", async () => {
  const day = new Date(Date.now() + 3 * 864e5).toISOString().slice(0, 10).replace(/-/g, "");
  const ics = ["BEGIN:VCALENDAR", "VERSION:2.0", "METHOD:REQUEST", "BEGIN:VEVENT", "UID:browser-invite", "SEQUENCE:0", `DTSTART:${day}T100000Z`, `DTEND:${day}T110000Z`, "SUMMARY:Overleg <img src=x onerror=window.inviteXss=1>", "LOCATION:Kantoor Utrecht", "ORGANIZER;CN=Anna de Vries:mailto:anna@outside.test", "ATTENDEE:mailto:owner@browser.test", "END:VEVENT", "END:VCALENDAR", ""].join("\r\n");
  return { id: await storeRawMessage(Buffer.from(`From: Anna de Vries <anna@outside.test>\r\nTo: owner@browser.test\r\nSubject: Uitnodiging: Overleg\r\nMessage-ID: <invite@browser.test>\r\nMIME-Version: 1.0\r\nContent-Type: multipart/alternative; boundary=b\r\n\r\n--b\r\nContent-Type: text/plain\r\n\r\nKom je ook?\r\n--b\r\nContent-Type: text/calendar; charset=utf-8; method=REQUEST\r\n\r\n${ics}\r\n--b--\r\n`)) };
});
// Een gewone mail met een gekozen onderwerp. `opmaak` in plaats van `tekst`: een mail met opmaak.
app.post<{ Body: { subject: string; to?: string; tekst?: string; opmaak?: string; van?: string; op?: number } }>("/__test/mail", async (req) => ({ id: await storeRawMessage(Buffer.from(`From: ${req.body.van ?? "Vriend"} <${(req.body.van ?? "vriend").toLowerCase().replace(/[^a-z]+/g, ".")}@outside.test>\r\n${req.body.op ? `Date: ${new Date(req.body.op).toUTCString()}\r\n` : ""}To: ${req.body.to ?? "owner@browser.test"}\r\nSubject: ${req.body.subject}\r\nMessage-ID: <${Date.now()}@browser.test>\r\nContent-Type: text/${req.body.opmaak ? "html" : "plain"}\r\n\r\n${req.body.opmaak ?? req.body.tekst ?? "Zullen we gaan?"}\r\n`), { userId: req.body.to ? postvakOpAdres(req.body.to.split("@")[0])?.id : undefined }) }));
// Een mail met een pdf en een foto erbij.
app.post("/__test/bijlagen", async () => {
  const foto = await (await import("sharp")).default({ create: { width: 60, height: 40, channels: 3, background: "#c80" } }).jpeg().toBuffer(), deel = (naam: string, mime: string, b: Buffer) => ["--g", `Content-Type: ${mime}`, `Content-Disposition: attachment; filename="${naam}"`, "Content-Transfer-Encoding: base64", "", b.toString("base64")];
  return { id: await storeRawMessage(Buffer.from(["From: Jan <jan@outside.test>", "To: owner@browser.test", "Subject: Stukken", "Message-ID: <stukken@browser.test>", "MIME-Version: 1.0", "Content-Type: multipart/mixed; boundary=g", "", "--g", "Content-Type: text/plain", "", "Zie bijlage",
    ...deel("lijstje.txt", "text/plain", Buffer.from("melk en brood")), ...deel("strand.jpg", "image/jpeg", foto), "--g--", ""].join("\r\n"))) };
});
// Een mail met een toestemming voor reizen, voor de plaatjes van Reisverzoek.
app.post("/__test/reismail", async () => {
  const pdf = fs.readFileSync("web/kluis/formulieren/reistoestemming.pdf"), deel = (naam: string, mime: string, b: Buffer) => ["--g", `Content-Type: ${mime}`, `Content-Disposition: attachment; filename="${naam}"`, "Content-Transfer-Encoding: base64", "", b.toString("base64")];
  const ochtend = new Date(); ochtend.setHours(9, 6, 0, 0);
  return { id: await storeRawMessage(Buffer.from(["From: Kim Bakker <kim@outside.test>", "To: owner@browser.test", "Subject: Toestemming voor reizen met een kind", `Date: ${ochtend.toUTCString()}`, "Message-ID: <reis@browser.test>", "MIME-Version: 1.0", "Content-Type: multipart/mixed; boundary=g", "", "--g", "Content-Type: text/plain", "", "Kun je de reistoestemming tekenen?",
    ...deel("Toestemming-voor-reizen.pdf", "application/pdf", pdf), "--g--", ""].join("\r\n"))) };
});
// Na het ophalen van voorbeeldpagina's: een gewoon adres in de lijst, zonder 127.0.0.1.
app.post<{ Body: { van: string; naar: string } }>("/__test/later-lezen-adres", async (req) => {
  db.prepare("UPDATE later_lezen SET url = replace(url, ?, ?)").run(req.body.van, req.body.naar);
  return { ok: true };
});
// Nagebootste vervoerders, zodat de plaatjes van Pakketten een echte stand laten zien.
let pakketPoort = 0;
app.post("/__test/pakketten", async () => {
  const { bron } = await import("../../src/persoonlijk/pakketten/index.js");
  if (!pakketPoort) {
    const http = await import("node:http");
    const srv = http.createServer((req, res) => {
      const u = new URL(req.url ?? "/", "http://127.0.0.1"), v = u.searchParams.get("v"), c = (u.searchParams.get("c") ?? "").toUpperCase(), nu = new Date();
      const iso = (d: Date) => d.toISOString();
      if (v === "postnl") {
        res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ colli: { [c]: { isDelivered: false, statusPhase: { index: 3, message: "De bezorger is onderweg naar je toe" }, eta: { start: iso(new Date(+nu + 2 * 3600e3)), end: iso(new Date(+nu + 4 * 3600e3)) }, observations: [{ observationDate: iso(new Date(+nu - 6 * 3600e3)), description: "Zending is gesorteerd in Utrecht" }, { observationDate: iso(nu), description: "Bezorger is onderweg" }] } } }));
        return;
      }
      res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify([{ barcode: c, events: [{ localTimestamp: iso(new Date(+nu - 10 * 3600e3)).slice(0, 19), category: "UNDERWAY", status: "PARCEL_SORTED_AT_HUB" }, { localTimestamp: iso(nu).slice(0, 19), category: "UNDERWAY", status: "OUT_FOR_DELIVERY", plannedDeliveryTimeframe: `${iso(new Date(+nu + 3600e3)).slice(0, 19)}/${iso(new Date(+nu + 3 * 3600e3)).slice(0, 19)}` }] }]));
    });
    await new Promise<void>((klaar) => srv.listen(0, "127.0.0.1", klaar)); srv.unref(); pakketPoort = (srv.address() as { port: number }).port;
  }
  bron.adres = (v, c, pc) => `http://127.0.0.1:${pakketPoort}/volg?v=${encodeURIComponent(v)}&c=${encodeURIComponent(c)}&pc=${encodeURIComponent(pc || "")}`;
  return { ok: true };
});
// Nagebootste AudD, zodat Muziek herkennen een eerder gehoord nummer kan laten zien.
let muziekPoort = 0;
app.post("/__test/muziek", async () => {
  const muziek = await import("../../src/persoonlijk/muziek.js");
  if (!muziekPoort) {
    const http = await import("node:http");
    const srv = http.createServer((_req, res) => { res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ status: "success", result: { artist: "Spinvis", title: "Kom terug", album: "Dagen van gras", release_date: "2002", song_link: "https://lis.tn/kom-terug" } })); });
    await new Promise<void>((klaar) => srv.listen(0, "127.0.0.1", klaar)); srv.unref(); muziekPoort = (srv.address() as { port: number }).port;
  }
  muziek.bron.adres = `http://127.0.0.1:${muziekPoort}/`;
  return { ok: true };
});
// Het uitstel voor de verplichte tweede inlogstap laten aflopen.
app.post<{ Body: { id: number } }>("/__test/uitstel-voorbij", async (req) => { setSetting(`tweede_stap_sinds:${req.body.id}`, "1"); return { ok: true }; });
// Een nagebootste aanbieder van bedrijfsaccounts, met een eigen inlogpagina.
const { fakeOidc } = await import("../helpers/fake-oidc.js"), idp = await fakeOidc();
(await import("../../src/veiligophalen.js")).lokaalVoorTests(true);
app.post<{ Body: Record<string, unknown> }>("/__test/bedrijf", async (req) => { idp.claims = req.body; return { url: idp.url }; });
// Een nagebootste Google Drive, en toestemming geven zoals iemand dat bij Google doet.
const { nepDrive, sleutelbestand } = await import("../helpers/google-drive.js"), { GOOGLE } = await import("../../src/gdrive/google.js"), drive = await nepDrive();
Object.assign(GOOGLE, { aanmelden: `${drive.basis}/auth`, token: `${drive.basis}/token`, intrekken: `${drive.basis}/revoke`, basis: drive.basis, mensen: drive.basis, taken: drive.basis });
app.post("/__test/drive", async () => {
  drive.staat.bestanden.clear(); drive.staat.gedeeld.clear(); drive.map("huis", "Huis"); drive.map("tuin", "Tuin", "huis"); drive.map("foto", "Foto's");
  drive.zet("brief", { name: "Brief.txt", data: "beste" }); drive.zet("hyp", { name: "Hypotheek.txt", data: "rente", in: "huis" }); drive.zet("plant", { name: "Planten.txt", data: "roos", in: "tuin" }); drive.zet("kat", { name: "kat.jpg", mimeType: "image/jpeg", data: "miauw", in: "foto" });
  drive.zet("form", { name: "Vragen", mimeType: "application/vnd.google-apps.form" }); return { geheim: drive.staat.geheim };
});
app.post<{ Body: { id: string } }>("/__test/drive-deel", async (req) => { drive.deel(req.body.id); return { sleutel: sleutelbestand() }; });
// De agenda's, contacten en taken van datzelfde Google-account, en een nagebootste Nextcloud.
app.post("/__test/google-account", async () => {
  const a = drive.account; a.staat.agendas.clear(); a.staat.lijsten.clear(); a.staat.mensen.clear(); const morgen = (uur: number) => { const d = new Date(Date.now() + 864e5); d.setHours(uur, 0, 0, 0); return { dateTime: d.toISOString(), timeZone: "Europe/Amsterdam" }; };
  a.agenda("ik@voorbeeld.test", "Privé", { primary: true }); a.agenda("club", "Voetbalclub", { accessRole: "reader", selected: false }); a.lijst("std", "Mijn taken"); a.lijst("klus", "Klussen");
  a.afspraak("ik@voorbeeld.test", "tand", { summary: "Tandarts", start: morgen(10), end: morgen(11) }); a.afspraak("ik@voorbeeld.test", "eten", { summary: "Eten bij Anna", start: morgen(18), end: morgen(20) }); a.afspraak("ik@voorbeeld.test", "kap", { summary: "Kapper", start: morgen(14), end: morgen(15) });
  a.taak("std", "t1", { title: "Melk halen" }); a.taak("klus", "t2", { title: "Schuur verven" }); a.mens("1a", { names: [{ displayName: "Anna de Vries" }], emailAddresses: [{ value: "anna@buiten.test" }] }); a.mens("2b", { names: [{ displayName: "Bram Bakker" }], phoneNumbers: [{ value: "0101234567" }] }); return { ok: true };
});
let ingelogd = () => {}; app.post("/__test/nextcloud-ja", async () => { ingelogd(); return { ok: true }; });
app.post("/__test/nextcloud", async () => {
  const { nepDav, event, kaart } = await import("../helpers/nep-dav.js"), { nepOpslag } = await import("../helpers/nep-opslag.js"), schijf = await nepOpslag("nextcloud", { basis: "/remote.php/dav/files/ik" }), nc = await nepDav("nextcloud", undefined, undefined, schijf.antwoord), p = nc.map("personal", { naam: "Werk", soort: "calendar", kan: ["VEVENT"] }), c = nc.map("contacts", { naam: "Collega's", soort: "addressbook" });
  nc.zet(p, "a.ics", event("a", "Vergadering", ":20260105T100000Z")); nc.zet(c, "k.vcf", kaart("k", "Karel Klein")); const project = schijf.map("Project"); schijf.map("Tekeningen", project); schijf.zet("Plan.txt", "plan", project); schijf.zet("Brief.txt", "beste"); schijf.map("Kluis").slot = true; ingelogd = () => { nc.staat.geeft = "app-1234"; nc.staat.ja = true; }; return { adres: nc.adres };
});
app.post<{ Body: { adres: string } }>("/__test/drive-ja", async (req) => ({ url: drive.log(req.body.adres) }));
// Een aanbieder bij wie deze cloud hoort, met de knop voor Google open (src/broker/google.ts).
let aanbieder: Awaited<ReturnType<typeof import("../helpers/dienst.js").proefDienst>> | undefined;
app.post("/__test/google-knop", async () => {
  const { proefDienst } = await import("../helpers/dienst.js"), { GOOGLE: BIJ_DIENST } = await import("../../src/broker/google.js"), { onthoudKnop } = await import("../../src/koppelingen/viadienst.js");
  Object.assign(BIJ_DIENST, { aanmelden: `${drive.basis}/auth`, token: `${drive.basis}/token` }); aanbieder ??= await proefDienst({ BROKER_PRIVACY_URL: "https://aanbieder.test/privacy" });
  const eigenaar = aanbieder.medewerker("eigenaar", `Eva${Date.now()}`).auth, k = aanbieder.klant(`klant${Date.now()}`); await aanbieder.ok("PUT", "/v1/admin/google", { stand: "aan", id: "client-1", geheim: drive.staat.geheim }, eigenaar);
  setSetting("dienst_report", JSON.stringify({ url: aanbieder.url, orderId: k.order, token: k.cloud.slice(6) })); onthoudKnop(await aanbieder.ok("POST", `/v1/orders/${k.order}/health`, { healthy: true, storageUsedBytes: 1, users: 1, nodes: [] }, k.cloud));
  return { dienst: aanbieder.url, eigenaar };
});
app.post<{ Body: { id: string; name: string; data: string } }>("/__test/drive-zet", async (req) => { drive.zet(req.body.id, req.body); return { ok: true }; });
// En een nagebootst account van Microsoft: OneDrive en Outlook.
const { nepOutlook } = await import("../helpers/outlook.js"), { MICROSOFT } = await import("../../src/gdrive/onedrive.js"), onedrive = await nepOutlook(50);
Object.assign(MICROSOFT, { apparaat: `${onedrive.basis}/apparaat`, token: `${onedrive.basis}/token`, basis: onedrive.basis });
app.post("/__test/onedrive", async () => {
  onedrive.staat.items.clear(); onedrive.map("project", "Project"); onedrive.zet("plan", { name: "Plan.txt", data: "plan", in: "project" }); onedrive.zet("brief", { name: "Brief.txt", data: "beste" }); onedrive.zet("nota", { name: "Notitieblok", soort: "pakket" }); return { ok: true };
});
app.post("/__test/outlook", async () => {
  const o = onedrive.outlook; o.agendas.length = o.mappen.length = o.lijsten.length = 0; o.mensen.set("", []); const over = (dagen: number, uur: number) => new Date(new Date().setHours(uur, 0, 0, 0) + dagen * 864e5).toISOString(), agenda = onedrive.agenda("Agenda");
  onedrive.agenda("Van Piet", { owner: { name: "Piet", address: "piet@outlook.test" }, canEdit: false }); onedrive.afspraak(agenda, "Tandarts", over(1, 10), over(1, 11)); onedrive.contact({ displayName: "Anna Bakker", emailAddresses: [{ address: "anna@voorbeeld.test" }] }); onedrive.taak(onedrive.lijst("Tasks"), "Melk halen");
  return { ok: true };
});
app.post("/__test/onedrive-ja", async () => ({ scope: onedrive.ja() }));
// En een heel bedrijf bij Microsoft 365, met een aanbieder die het open heeft staan (src/broker/microsoft.ts).
let bedrijf: Awaited<ReturnType<typeof import("../helpers/bedrijf.js").nepBedrijf>> | undefined;
app.post<{ Body: { knop?: boolean } }>("/__test/bedrijf-over", async (req) => {
  const { APP, GEHEIM, nepBedrijf, TENANT } = await import("../helpers/bedrijf.js"), { INLOG } = await import("../../src/bedrijfover/toegang.js"), { onthoudMicrosoft } = await import("../../src/bedrijfover/viadienst.js"), { MICROSOFT_INLOG } = await import("../../src/broker/microsoft.js"), { proefDienst } = await import("../helpers/dienst.js");
  bedrijf?.dicht(); const b = bedrijf = await nepBedrijf(); INLOG.basis = MICROSOFT_INLOG.basis = b.basis; MICROSOFT.basis = b.basis;
  const rene = await b.persoon("Eva Bakker", "eva@bakkerij.test"), jan = await b.persoon("Jan Smit", "jan@bakkerij.test"), info = await b.persoon("Info", "info@bakkerij.test", { uit: true, spullen: false }); await b.persoon("Noor Vos", "noor@bakkerij.test");
  rene.bericht("inbox", "Welkom", { gelezen: true }); jan.bericht("inbox", "Vraag over brood"); jan.bericht("sentitems", "Antwoord", { gelezen: true }); info.bericht("inbox", "Aanvraag"); jan.spul.zet("plan", { name: "Plan.txt", data: "het plan" });
  const verkoop = await b.schijf("Verkoop", [jan.id]); verkoop.zet("prijs", { name: "Prijslijst.txt", data: "brood 3 euro" });
  if (!req.body?.knop) return { tenant: TENANT, app: APP, geheim: GEHEIM };
  aanbieder ??= await proefDienst({ BROKER_PRIVACY_URL: "https://aanbieder.test/privacy" }); const eigenaar = aanbieder.medewerker("eigenaar", `Eva${Date.now()}`).auth, k = aanbieder.klant(`klant${Date.now()}`);
  await aanbieder.ok("PUT", "/v1/admin/microsoft", { stand: "aan", id: APP, geheim: GEHEIM }, eigenaar);
  setSetting("dienst_report", JSON.stringify({ url: aanbieder.url, orderId: k.order, token: k.cloud.slice(6) })); onthoudMicrosoft(await aanbieder.ok("POST", `/v1/orders/${k.order}/health`, { healthy: true, storageUsedBytes: 1, users: 1, nodes: [] }, k.cloud));
  return { dienst: aanbieder.url };
});
/** Inloggen bij Microsoft als beheerder, en daarna akkoord geven: waar de browser dan heen gaat. */
app.post<{ Body: { adres: string } }>("/__test/bedrijf-over-ja", async (req) => ({ naar: /adminconsent/.test(req.body.adres) ? bedrijf!.geefAkkoord(req.body.adres) : bedrijf!.logIn(req.body.adres, { rollen: ["62e90394-69f5-4237-9190-012177145e10"] }) }));
app.post("/__test/bedrijf-over-ronde", async () => { const { bedrijfRonde } = await import("../../src/bedrijfover/index.js"), { gdriveRonde } = await import("../../src/gdrive/index.js"), { bijhoudenRonde } = await import("../../src/bijhouden/index.js"); await gdriveRonde(); await bijhoudenRonde(); await bedrijfRonde(); return { ok: true }; });
// En een nagebootste Dropbox.
const { nepDropbox } = await import("../helpers/dropbox.js"), { DROPBOX } = await import("../../src/gdrive/dropbox.js"), dropbox = await nepDropbox();
Object.assign(DROPBOX, { aanmelden: `${dropbox.basis}/auth`, token: `${dropbox.basis}/token`, basis: dropbox.basis, inhoud: dropbox.basis });
app.post("/__test/dropbox", async () => {
  dropbox.staat.items.clear(); dropbox.map("/Project"); dropbox.zet("/Project/Plan.txt", "plan"); dropbox.zet("/Brief.txt", "beste"); return { ok: true };
});
app.post<{ Body: { adres: string } }>("/__test/dropbox-ja", async (req) => ({ code: dropbox.log(req.body.adres) }));
// Een melding van een onderdeel naar keuze.
const { meld } = await import("../../src/meldingen/index.js");
app.post<{ Body: { soort: string; titel: string; tekst: string; link: string } }>("/__test/melding", async (req) => ({ ok: !!meld(1, req.body.soort, req.body) }));
app.post("/__test/verplaatsen", async () => { const { bericht } = await import("../../src/opslag/vanzelfronde.js"); return { ok: !!meld(1, "cloud.verplaatsen", { ...bericht(Date.now() + 7 * 864e5, 38e9), link: "instellingen/opslagsoorten", sleutel: "opslag:vanzelf" }) }; });
// Een mail aan meerdere mensen, met een bijlage en een eigen antwoordadres.
app.post("/__test/nieuwsbrief", async () => { const id = await storeRawMessage(Buffer.from(["From: Tuinwinkel <nieuws@tuin.test>", "To: owner@browser.test", "Subject: Winteraanbieding", `Message-ID: <nieuws-${Date.now()}@browser.test>`, "List-Unsubscribe: <https://tuin.test/afmelden>", "Content-Type: text/plain", "", "Alles voor de tuin.", ""].join("\r\n"))); await leesNieuwsbrieven(); await leesNieuwsbrieven(); return { id }; });
// Binnengekomen zoals van een vreemde: met de proefzin gaat hij naar Spam.
app.post("/__test/virusmail", async () => { // één bijlage op slot, één met een waarschuwing, één gewone
  const n = Date.now(), exe = Buffer.alloc(300); exe.write("MZ"); exe.writeUInt32LE(128, 0x3c); exe.write("PE", 128); exe.writeDoubleLE(n, 200);
  const deel = (naam: string, b: Buffer) => ["--grens", "Content-Type: application/octet-stream", "Content-Transfer-Encoding: base64", `Content-Disposition: attachment; filename="${naam}"`, "", b.toString("base64").replace(/.{76}/g, "$&\r\n")];
  await (await import("../../src/mail/inbound.js")).deliverInbound(Buffer.from(["From: Een leverancier <info@leverancier.test>", "To: owner@browser.test", "Subject: Rekening van deze maand", `Message-ID: <virus-${n}@browser.test>`, `Date: ${new Date(n).toUTCString()}`, "MIME-Version: 1.0", "Content-Type: multipart/mixed; boundary=grens", "",
    "--grens", "Content-Type: text/plain", "", "De rekening zit erbij.", ...deel("rekening-van-deze-maand.pdf", exe), ...deel("bestelling.html", Buffer.from("<html><form>")), ...deel("voorwaarden.txt", Buffer.from("tekst")), "--grens--", ""].join("\r\n")), { ip: "127.0.0.1", helo: "mail.test", sender: "info@leverancier.test", recipients: ["owner@browser.test"] });
  return { ok: true };
});
app.post<{ Body: { spam: boolean } }>("/__test/nepmail", async (req) => { const n = Date.now(); await (await import("../../src/mail/inbound.js")).deliverInbound(Buffer.from(["From: Je bank <info@bank-nl.test>", "To: owner@browser.test", `Subject: ${req.body.spam ? "Laatste waarschuwing" : "Je pas verloopt"}`, `Message-ID: <nep-${n}@browser.test>`, `Date: ${new Date(n).toUTCString()}`, "Content-Type: text/html; charset=utf-8", "", `<p>Je pas verloopt morgen.</p><p><a href="https://kwaad.test/pas">www.ing.nl</a></p><p><a href="https://bank-nl.test/over">Over ons</a></p>${req.body.spam ? "<p>XJS*C4JDBQADN1.NSBN3*2IDNEN*GTUBE-STANDARD-ANTI-UBE-TEST-EMAIL*C.34X</p>" : ""}`].join("\r\n"))); return { ok: true }; });
app.post("/__test/groep", async () => ({ id: await storeRawMessage(Buffer.from(["From: Anna de Vries <anna@outside.test>", "Reply-To: anna.werk@outside.test", "To: owner@browser.test, Piet <piet@outside.test>", "Cc: Klaas <klaas@outside.test>", "Subject: Etentje", "Message-ID: <groep@browser.test>", "MIME-Version: 1.0", 'Content-Type: multipart/mixed; boundary="g"', "", "--g", "Content-Type: text/plain", "", "Wie komt er?", "--g", 'Content-Type: text/plain; name="menu.txt"', 'Content-Disposition: attachment; filename="menu.txt"', "", "Soep", "--g--", ""].join("\r\n"))) }));
// Gezichtsherkenning: een nagebootste herkenner (iedere foto toont dezelfde persoon) en foto's op verzoek.
const { setFaceEngine, drainFaces } = await import("../../src/photos/faces/index.js");
const { addPhotoFromFile } = await import("../../src/photos/store.js");
const { drainFototijd } = await import("../../src/photos/fototijd.js");
const sharp = (await import("sharp")).default;
setFaceEngine({ analyze: async () => { const v = new Float32Array(128); v[3] = 1; return [{ box: [0.3, 0.1, 0.3, 0.4], score: 0.95, embedding: v }]; } });
app.post("/__test/faces", async () => {
  for (let i = 0; i < 3; i++) {
    const file = path.join(tmp, `face-${Date.now()}-${i}.jpg`);
    await sharp(path.resolve("test/fixtures/astronaut.jpg")).modulate({ brightness: 1 + i / 10 }).toFile(file);
    await addPhotoFromFile(file, { takenAt: Date.UTC(2026, 5, i + 1) });
  }
  return { ok: true };
});
// Drie foto's uit Nederland met de tijd die ze vroeger kregen: twee uur te laat. Daarna kijkt de cloud ze na.
app.post("/__test/fototijd", async () => {
  for (let i = 0; i < 3; i++) {
    const file = path.join(tmp, `tijd-${Date.now()}-${i}.jpg`);
    await sharp(path.resolve("test/fixtures/astronaut.jpg")).modulate({ brightness: 1 + i / 10 }).withExif({ IFD2: { DateTimeOriginal: `2026:07:0${i + 1} 12:00:00` } } as never).toFile(file);
    const { id } = await addPhotoFromFile(file, { filename: `strand ${i + 1}.jpg` }); db.prepare("UPDATE photos SET taken_at = ? WHERE id = ?").run(Date.UTC(2026, 6, i + 1, 12), id);
  }
  setSetting("fototijd", ""); return { goed: await drainFototijd() };
});
// Veel groepen tegelijk, om te kijken of het scherm kort blijft.
app.post("/__test/many-faces", async () => {
  const photos = db.prepare("SELECT id, user_id FROM photos ORDER BY id DESC LIMIT 2").all() as { id: number; user_id: number }[];
  const ins = db.prepare("INSERT INTO faces (photo_id, user_id, x, y, w, h, score, embedding, cluster, created) VALUES (?,?,0.3,0.1,0.3,0.4,0.9,'',?,0)");
  for (let g = 1; g <= 9; g++) for (const p of photos) ins.run(p.id, p.user_id, 9000 + g);
  return { ok: true };
});
// De cloud kijkt zelf ook elke tien seconden: loopt die ronde net, dan doet de aanroep hier niets. Daarom doorgaan tot er geen foto meer openstaat.
const totKlaar = async (open: string, ronde: () => Promise<number>) => {
  for (const einde = Date.now() + 20_000; db.prepare(open).get(); await new Promise((r) => setTimeout(r, 100))) {
    if (Date.now() > einde) throw new Error("Na 20 seconden zijn nog niet alle foto's bekeken");
    await ronde();
  }
};
app.post("/__test/drain-faces", async () => {
  await totKlaar("SELECT 1 FROM photos p JOIN face_users u ON u.user_id = p.user_id AND u.enabled = 1 LEFT JOIN face_scans s ON s.photo_id = p.id WHERE s.photo_id IS NULL AND p.deleted_at IS NULL AND p.is_video = 0", drainFaces);
  return { done: db.prepare("SELECT COUNT(*) FROM face_scans WHERE status = 'done'").pluck().get() };
});
// Foto's zoeken op inhoud: een nagebootst model dat elke foto een ruimtevaarder vindt.
const { zetKijker, drainInhoud } = await import("../../src/photos/inhoud/index.js"), as = (i: number) => { const v = new Float32Array(768); v[i] = 1; return v; };
zetKijker({ foto: async () => as(1), zin: async (zin) => as(/astronaut|ruimtevaarder/.test(zin) ? 1 : 2) });
const { zetRekenen, leesNotities } = await import("../../src/betekenis/index.js");
zetRekenen(async (_soort, tekst) => { const v = new Float32Array(384); v[/cadeau|verjaardag/i.test(tekst) ? 1 : /auto|garage/i.test(tekst) ? 2 : 3 + tekst.length % 300] = 1; return v; });
app.post("/__test/lees-notities", async () => ({ done: await leesNotities(8000, Date.now() + 120_000) }));
app.post("/__test/drain-inhoud", async () => { await totKlaar("SELECT 1 FROM photos p LEFT JOIN foto_inhoud i ON i.photo_id = p.id WHERE i.photo_id IS NULL AND p.deleted_at IS NULL", drainInhoud); return { ok: true }; });
// De assistent met een nagebootste motor: het model lijkt opgehaald.
const { MODELLEN, modelPad, kiesModel } = await import("../../src/assistent/modellen.js");
app.post("/__test/assistent", async () => {
  fs.mkdirSync(path.dirname(modelPad(MODELLEN[0])), { recursive: true }); fs.writeFileSync(modelPad(MODELLEN[0]), ""); fs.truncateSync(modelPad(MODELLEN[0]), MODELLEN[0].grootte);
  kiesModel(MODELLEN[0].id); return { ok: true };
});
// Het spraakmodel lijkt opgehaald; het spraakprogramma is nagebootst (EIGEN_SPRAAK_MOTOR).
const spraak = await import("../../src/persoonlijk/uitschrijven/model.js");
app.post("/__test/spraak", async () => {
  const m = spraak.MODELLEN[0], f = spraak.modelPad(m); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, ""); fs.truncateSync(f, m.grootte);
  spraak.kies(m.id); return { ok: true };
});
// Kosten zoals het cluster ze aanlevert.
app.post("/__test/kosten", async () => {
  const { kostenBron } = await import("../../src/kosten.js"), maand = (terug: number) => { const d = new Date(); return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() - terug, 15)).toISOString().slice(0, 7); };
  kostenBron.maanden = () => [{ maand: maand(1), naam: "UpCloud", bedrag: 17.25, geschat: false }];
  kostenBron.rekening = (id) => (id === "upcloud" ? { naam: "UpCloud", url: "https://hub.upcloud.com", uitleg: null, tegoed: 6, gelezen: Date.now(), verwacht: null, maanden: [{ maand: maand(0), bedrag: 4.5, geschat: false, posten: [{ naam: "Servers", bedrag: 3.5 }, { naam: "Opslag", bedrag: 1 }], delen: [{ naam: "UpCloud Frankfurt", bedrag: 3.5 }] }, { maand: maand(1), bedrag: 17.25, geschat: false, posten: [{ naam: "Servers", bedrag: 17.25 }] }] } : null);
  const { vastVerkeer } = await import("../../src/cluster/tarieven.js"), sinds = Date.now() - 12 * 864e5, leeg = { uit: 0, binnen: 0, gratis: 0, naar_opslag: 0, naar_servers: 0, kort: false, sinds };
  const delen = { servers: 2, opslagen: 2, tijdelijk: [], oud: { bytes: 4e8, bedrag: 0.5, onbekend: false }, ophalen: 0.009, los: { aantal: 3, onbekend: 1 }, verkeer: [
    { ...leeg, soort: "server" as const, id: "a", naam: "UpCloud Frankfurt", aanbieder: "upcloud", uit: 42e9, binnen: 18e9, naar_opslag: 12e9, naar_servers: 21e9, hele: 108e9, prijs: vastVerkeer("servers", "upcloud") },
    { ...leeg, soort: "server" as const, id: "b", naam: "Hetzner Helsinki", aanbieder: "hetzner", uit: 1e9, binnen: 2e9, hele: 3e9, prijs: vastVerkeer("servers", "hetzner") },
    { ...leeg, soort: "opslag" as const, id: "c", naam: "Scaleway, Parijs", aanbieder: "scaleway", uit: 96e9, binnen: 14e9, gratis: 3e9, hele: 248e9, prijs: vastVerkeer("opslag", "scaleway") },
    { ...leeg, soort: "opslag" as const, id: "d", naam: "Andere opslag", aanbieder: "x", uit: 1e6, hele: 2e6 }] };
  kostenBron.stand = async () => ({ delen, total: 18, complete: true, sleeping: false, at: Date.now(), regels: [
    { soort: "server", id: "a", naam: "UpCloud Frankfurt", aanbieder: "upcloud", maand: 6.2, hoe: "prijslijst" },
    { soort: "server", id: "b", naam: "Hetzner Helsinki", aanbieder: "hetzner", maand: 5, hoe: "prijslijst" },
    { soort: "opslag", id: "c", naam: "Scaleway, Parijs", aanbieder: "scaleway", maand: 5, hoe: "gemeten", bytes: 3e9 },
  ], providers: [{ id: "upcloud", name: "UpCloud", servers: 11.2, storage: 5, verkeer: 1.7, tijdelijk: 0.1, los: 0.88, bytes: 3e9, total: 18, source: "geschat", spent: 4.5, balance: 6 }] });
  const vandaag = new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Amsterdam" });
  kostenBron.vooruit = () => ({ dagen: 20, dagNu: 0.59, groeiMaand: 1.2, stijgt: 0.4 });
  kostenBron.dagen = (soort, id) => (soort === "server" && id === "a" ? [{ dag: vandaag, bedrag: 0.2, maand: 6.2 }] : []);
  kostenBron.goedkoper = async () => [
    { id: "los", naam: "Schijven, kopieën en adressen die niets meer doen", uitleg: "Er zijn er 3 achtergebleven. Weghalen kan bij Alle onderdelen.", scheelt: 0.88, telt: true, naar: "#instellingen/onderdelen/kwijt" },
    { id: "goedkoop", naam: "Oude bestanden in de goedkope soort", uitleg: "Wat je lang niet opent, kan goedkoper staan.", scheelt: 0.4, groep: "opslag", telt: true, naar: "#instellingen/opslagsoorten" },
  ];
  db.prepare("DELETE FROM inkoop WHERE id IN ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa3')").run();
  const factuur = db.prepare("INSERT INTO inkoop (id,user_id,soort,ding,naam,status,leverancier,datum,incl,btw,valuta,gemaakt,gewijzigd) VALUES (?,1,'bestand',?,'x.pdf','goed',?,?,?,?,'EUR',1,1)");
  factuur.run("aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1", 901, "UpCloud Ltd", "2026-12-03", 2178, 378);
  factuur.run("aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2", 902, "Openprovider", "2026-11-01", 1452, 252);
  factuur.run("aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa3", 903, "Openprovider", "2026-12-01", 1452, 252);
  return { ok: true };
});
// Bewaking: een dag en een maand aan metingen, met onderbrekingen, en een herstart die alleen telt.
// Opslag: een grote mail, een mail in de prullenbak en hetzelfde bestand op twee plekken.
app.post("/__test/opslag", async () => {
  const { addFile, createFolder } = await import("../../src/bestanden/store.js"), { createHash } = await import("node:crypto");
  const zet = (name: string, size: number, vul: string, parent: number | null) => { const f = path.join(tmp, `opslag-${name}`), b = Buffer.alloc(size, vul); fs.writeFileSync(f, b); addFile(f, { owner: 1, parent, name, size, sha256: createHash("sha256").update(b).digest("hex") }); };
  zet("Offerte.pdf", 2.4e6, "a", null); zet("Offerte kopie.pdf", 2.4e6, "a", createFolder(1, null, "Oud").id); zet("Vakantiefilm.mp4", 38e6, "b", null);
  await storeRawMessage(Buffer.from(`From: a@outside.test\r\nTo: owner@browser.test\r\nSubject: Oude nieuwsbrief\r\nMessage-ID: <opslag@browser.test>\r\n\r\n${"tekst ".repeat(20000)}`), { folder: "trash" });
  return { ok: true };
});
let herstarts = 0;
app.post("/__test/bewaking", async () => {
  const b = await import("../../src/bewaking.js"), { config } = await import("../../src/config.js"), { setSetting } = await import("../../src/db.js"), nu = Date.now(), MIN = 60_000;
  fs.writeFileSync(path.join(config.dataDir, "bewaking.json"), JSON.stringify(Array.from({ length: 280 }, (_, i) => ({ at: nu - (280 - i) * 5 * MIN, cpu: Math.round(12 + 9 * Math.sin(i / 17) + (i > 200 && i < 215 ? 55 : 0) + (i * 7) % 5), mem: 61 + (i % 40) / 10, schijf: 38 + i / 280, n: 20 + (i * 13) % 37, ms: 24, f: i % 90 === 0 ? 1 : 0 })).filter((_, i) => i < 120 || i > 124)));
  b.begin();
  setSetting("bewaking_hart", String(nu)); setSetting("bewaking_sinds", String(nu - 29 * 864e5));
  setSetting("bewaking_dagen", JSON.stringify(Object.fromEntries(Array.from({ length: 29 }, (_, i) => [b.dagVan(nu - (29 - i) * 864e5), { m: 288, cpu: 10 + (i * 5) % 14, cpuMax: 70, mem: 60 + i % 7, memMax: 80, schijf: 30 + i / 4, n: 6000 + i * 90, f: 2 }]))));
  setSetting("bewaking_storingen", JSON.stringify([{ van: nu - 13 * 36e5, tot: nu - 13 * 36e5 + 21 * MIN, reden: "storing" }, { van: nu - 5 * 864e5, tot: nu - 5 * 864e5 + 4 * MIN, reden: "bijwerken" }]));
  b.bewakingBron.herstart = () => { herstarts++; };
  return { ok: true };
});
await (await import("./luisteren.js")).luisterProef(app);
app.get("/__test/herstarts", async () => ({ herstarts }));
// Een storing in de cloud zelf, met de oorzaak erbij zoals hij in het echt bewaard wordt; de proef geeft het kenmerk aan de browser.
app.post("/__test/probleem", async () => ({ kenmerk: (await import("../../src/problemen.js")).bewaarProbleem("POST /api/contacts", 500, new Error("Bram Vermeer (bram@outside.test) past niet", { cause: new Error("SQLITE_FULL: database or disk is full") })) }));
// De cloud ligt eruit: "fout" = de webserver ervoor geeft een kale 502, "stil" = er komt helemaal geen antwoord.
let storing = "", wachten: (() => void)[] = [];
app.post<{ Body: { soort: string } }>("/__test/storing", async (req) => { storing = req.body.soort; for (const weg of wachten.splice(0)) weg(); return { ok: true }; });
/** Een ander toestel, dat je cloud nog wel kan bereiken. */
app.post<{ Body: { method: "PATCH" | "DELETE" | "POST"; url: string; payload: object; auth: Record<string, string> } }>("/__test/binnen", async (req) => (await app.inject({ method: req.body.method, url: req.body.url, payload: req.body.payload, headers: req.body.auth })).json());
const gewoon = app.server.listeners("request") as ((...a: unknown[]) => void)[]; app.server.removeAllListeners("request");
app.server.on("request", (req, res) => {
  // "antwoordkwijt": wijzigingen komen wel aan, maar het antwoord raakt onderweg kwijt.
  if (storing === "antwoordkwijt" && !req.url?.startsWith("/__test/")) {
    if (req.method !== "GET") { const eind = res.end.bind(res); res.end = ((...a: Parameters<typeof eind>) => { setTimeout(() => req.socket.destroy(), 50); void a; return res; }) as typeof res.end; res.writeHead = (() => res) as typeof res.writeHead; res.write = (() => true) as typeof res.write; }
    for (const doe of gewoon) doe.call(app.server, req, res);
  } else if (!storing || /^\/(__test|eigen-app)\//.test(req.url ?? "")) for (const doe of gewoon) doe.call(app.server, req, res);
  else if (storing === "fout") res.writeHead(502).end(); else wachten.push(() => req.socket.destroy());
});
await app.listen({ port: Number(process.env.BROWSER_POORT ?? 4137), host: "127.0.0.1" });
const close = async () => { await app.close(); db.close(); fs.rmSync(tmp, { recursive: true, force: true }); process.exit(0); };
process.on("SIGTERM", () => void close()); process.on("SIGINT", () => void close());
