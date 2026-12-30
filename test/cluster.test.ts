/**
 * End-to-end: echte processen, lokale "aanbieder", bestands-opslag. Doorloopt de hele levenscyclus van de slak.
 * Duurt ±2–3 minuten. Overslaan met SKIP_CLUSTER=1.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import Database from "better-sqlite3";
import nodemailer from "nodemailer";
import sharp from "sharp";
import { api, killAll, nodeDirs, pidOf, readDb, servers, startFirstNode, waitFor, zetWachtwoord, type Harness } from "./helpers/cluster.js";
import { keysFor } from "../src/cluster/config.js";
import { openJson } from "../src/cluster/crypto.js";
import { restoreFromStore } from "../src/cluster/backup.js";
import { FsStore } from "../src/cluster/stores.js";

const root = path.resolve(import.meta.dirname, "..");
const base = fs.mkdtempSync(path.join(os.tmpdir(), "slak-"));
const PW = "slakkenhuis-geheim";

type NodeRow = { id: string; kind: string; status: string; api_url: string; cluster_url: string; provider: string };

function registry(h: Harness, via?: string): NodeRow[] {
  const dirs = nodeDirs(h);
  for (const id of via ? [via] : Object.keys(dirs)) {
    try {
      const rows = readDb(dirs[id], (db) => db.prepare("SELECT * FROM nodes").all() as NodeRow[]);
      if (rows) return rows;
    } catch { /* volgende */ }
  }
  return [];
}

function alive(pid: number | undefined) {
  if (!pid) return false;
  try { process.kill(pid, 0); return true; } catch { return false; }
}

/** Levende nodes met hun API-adres (uit de procesadministratie van de lokale aanbieder). */
function liveApis(h: Harness): { id: string; apiUrl: string }[] {
  const out: { id: string; apiUrl: string }[] = [];
  for (const s of Object.values(servers(h.base))) {
    const log = path.join(s.dir, "node.log");
    const m = fs.existsSync(log) ? /web (\d+)/.exec(fs.readFileSync(log, "utf8")) : null;
    if (m && alive(s.pid)) out.push({ id: s.nodeId, apiUrl: `http://127.0.0.1:${m[1]}` });
  }
  if (alive(h.first.pid)) out.push({ id: "n-first", apiUrl: `http://127.0.0.1:${h.first.http}` });
  return out;
}

async function localStatus(apiUrl: string, token: string) {
  return (await api(apiUrl, "/api/cluster/local", { token }).catch(() => null))?.json;
}

/** Zoekt de huidige leider door alle levende data-nodes te vragen. */
async function findLeader(h: Harness, token: string): Promise<NodeRow> {
  return waitFor("leider", async () => {
    for (const n of liveApis(h)) {
      const s = await localStatus(n.apiUrl, token);
      if (s?.role === "leader" && s.leaseUntil > Date.now()) return { id: n.id, api_url: n.apiUrl, kind: "data" } as NodeRow;
    }
    return null;
  }, 30_000);
}

/**
 * Een wijziging sturen zoals een toestel dat doet: zegt de cloud "nog niet bevestigd", dan hetzelfde verzoek met hetzelfde nummer opnieuw
 * (api() onthoudt het nummer, dus hij gebeurt maar één keer). Elk ander antwoord telt meteen. De oorzaak uit het logboek komt in de uitvoer.
 */
async function bevestigd(h: Harness, n: NodeRow, pad: string, token: string, body?: unknown, wat: { method?: string; headers?: Record<string, string> } = {}) {
  return waitFor(`bevestiging van ${pad}`, async () => {
    const r = await api(n.api_url, pad, { method: "POST", token, body, ...wat });
    // Op een drukke machine kan de leider even kwijt zijn dat hij het is (CLUSTER_FAST rekent in tienden van seconden): dan is er niets gewijzigd.
    if (!r.json?.uncertain && !(r.status === 503 && /wisselt van leider/.test(r.json?.error))) return r;
    const log = path.join(path.dirname(nodeDirs(h)[n.id]), "node.log");
    console.log(`${pad}: opnieuw sturen.`, fs.existsSync(log) ? fs.readFileSync(log, "utf8").split("\n").filter((l) => l.includes("[bevestigen]")).slice(-3).join(" | ") : "");
    return null;
  }, 20_000);
}

/** Zoals een echte mailserver: bij "probeer later" (4xx, bijvoorbeeld tijdens een leiderwissel) opnieuw, met dezelfde Message-ID. */
async function bezorg(tr: nodemailer.Transporter, mail: { from: string; to: string; subject: string; text: string }) {
  const messageId = `<${crypto.randomUUID()}@elders.nl>`;
  for (let poging = 1; ; poging++) try { return await tr.sendMail({ ...mail, messageId }); } catch (e) {
    const code = (e as { responseCode?: number }).responseCode ?? 0;
    if (code < 400 || code >= 500 || poging === 10) throw e;
    console.log(`${mail.subject}: opnieuw bezorgen.`, (e as Error).message); await new Promise((r) => setTimeout(r, 1000));
  }
}

test("de slak: vermenigvuldigen, repliceren, failover, zelfherstel, fencing, back-up, slapen en wekken", { skip: process.env.SKIP_CLUSTER === "1", timeout: 600_000 }, async (t) => {
  const h = await startFirstNode(base, { autoReplaceAfterMin: 0.4 });
  let token = "";
  t.after(() => { if (!process.env.KEEP) killAll(h); });

  await t.test("1. vermenigvuldigt zichzelf tot 2 data-nodes + 1 witness", async () => {
    await waitFor("3 nodes klaar", () => registry(h, "n-first").filter((r) => r.status === "ready").length === 3, 90_000, 1000);
    const dns = await waitFor("dns-records", () => {
      const parsed = JSON.parse(fs.readFileSync(path.join(base, "dns.json"), "utf8"));
      if (parsed["mail/A"]?.values?.[0] !== "127.0.0.1") return null;
      if (parsed["/MX"]?.values?.[0] !== "10 mail.test.nl.") return null;
      return parsed;
    }, 30_000, 200);
    assert.deepEqual(dns["mail/A"].values, ["127.0.0.1"]);
    assert.deepEqual(dns["/MX"].values, ["10 mail.test.nl."]);
  });

  const rows = registry(h, "n-first");
  const follower = rows.find((r) => r.kind === "data" && r.id !== "n-first")!;
  const leaderApi = `http://127.0.0.1:${h.first.http}`;

  await t.test("2. wachtwoord op leider, inloggen via volger (doorgestuurd)", async () => {
    await zetWachtwoord(h, PW);
    const r = await waitFor("login via volger", async () => { const x = await api(follower.api_url, "/api/login", { method: "POST", body: { password: PW } });
      // Wisselde de leiding vlak na het zetten, dan staat het wachtwoord alleen nog bij de vorige leider.
      if (x.status === 401) await zetWachtwoord(h, PW);
      return x.status === 200 && x;
    });
    token = r.json.token;
    assert.ok(token);
  });

  const start = Date.parse("2026-11-02T09:00:00+01:00");
  let eventCreatedAt = 0;
  await t.test("3. schrijven via volger komt bij leider en terug op volger", async () => {
    await new Promise((r) => setTimeout(r, 50));
    eventCreatedAt = Date.now();
    await new Promise((r) => setTimeout(r, 50));
    const r = await bevestigd(h, follower, "/api/events", token, { title: "Tandarts", start, end: start + 3600e3 });
    assert.equal(r.status, 200, r.text);
    // Semi-synchroon: na het antwoord staat het al op de volger
    const onFollower = readDb(nodeDirs(h)[follower.id], (db) => db.prepare("SELECT title FROM events WHERE title = 'Tandarts'").get());
    assert.ok(onFollower, "staat direct op de volger");
  });

  await t.test("3b. servers die nog verschilden van vroeger worden één keer nagekeken en weer gelijk", async () => {
    const hoofd = path.join(h.first.dir, "data"), reserve = nodeDirs(h)[follower.id], schrijf = (map: string, sql: string) => { const d = new Database(path.join(map, "eigen-cloud.sqlite"), { timeout: 10_000 }); try { d.transaction(() => d.exec(sql)).immediate(); } finally { d.close(); } };
    const nagekeken = () => readDb(hoofd, (db) => (db.prepare("SELECT value FROM settings WHERE key = 'sleutels_gelijk'").pluck().get() as string | undefined)?.includes(follower.id));
    await waitFor("de eerste keer nagekeken", nagekeken);
    const stil = (sql: string) => `UPDATE _repl_meta SET applying = 1; ${sql}; UPDATE _repl_meta SET applying = 0`;
    schrijf(hoofd, stil("INSERT INTO mail_labels VALUES (1, 'Alleen op de hoofdserver', 1)")); schrijf(reserve, stil("INSERT INTO mail_labels VALUES (1, 'Alleen op de reserve', 2)"));
    schrijf(hoofd, "DELETE FROM settings WHERE key = 'sleutels_gelijk'");
    await waitFor("opnieuw nagekeken", nagekeken);
    for (const map of [hoofd, reserve]) assert.deepEqual(readDb(map, (db) => db.prepare("SELECT name, created FROM mail_labels ORDER BY created").raw().all()), [["Alleen op de hoofdserver", 1], ["Alleen op de reserve", 2]]);
  });

  let photoRel = "";
  await t.test("4. foto-upload: bestand wordt naar volger en opslag gekopieerd (versleuteld)", async () => {
    const img = await sharp({ create: { width: 64, height: 64, channels: 3, background: "#e76f51" } }).jpeg().toBuffer();
    const fd = new FormData();
    fd.append("file", new Blob([img], { type: "image/jpeg" }), "slak.jpg");
    const r = await fetch(leaderApi + "/api/photos/upload", { method: "POST", body: fd, headers: { authorization: `Bearer ${token}` } });
    assert.equal(r.status, 200);
    photoRel = readDb(path.join(h.first.dir, "data"), (db) => (db.prepare("SELECT path FROM photos").get() as { path: string }).path)!;
    await waitFor("foto op volger", () => fs.existsSync(path.join(nodeDirs(h)[follower.id], photoRel)), 20_000);
    await waitFor("foto in opslag", () => fs.existsSync(path.join(base, "store-backup", "blobs", photoRel)), 20_000);
    const stored = fs.readFileSync(path.join(base, "store-backup", "blobs", photoRel));
    assert.ok(!stored.includes(img.subarray(0, 64)), "opgeslagen bestand is versleuteld");
  });

  await t.test("5. secundaire MX: mail naar de volger komt bij de leider aan", async () => {
    const followerSmtp = Number(/SMTP luistert op poort (\d+)/.exec(fs.readFileSync(path.join(path.dirname(nodeDirs(h)[follower.id]), "node.log"), "utf8"))![1]);
    const tr = nodemailer.createTransport({ host: "127.0.0.1", port: followerSmtp, secure: false, ignoreTLS: true });
    await bezorg(tr, { from: "jos@elders.nl", to: "rene@test.nl", subject: "Via MX2", text: "hallo slak" });
    await waitFor("mail bij leider", () => readDb(path.join(h.first.dir, "data"), (db) => db.prepare("SELECT 1 FROM messages WHERE subject = 'Via MX2'").get()), 20_000);
  });

  let annaToken = "";
  await t.test("5b. meerdere gebruikers: toevoegen zodra alle servers het kennen, inloggen via volger, mail via MX2, alles gerepliceerd", async () => {
    // De leider weet pas na een versieronde dat elke server de tabel users kent.
    await waitFor("gebruikers toevoegen mogelijk", async () => (await api(leaderApi, "/api/users", { token })).json?.canAdd === true, 30_000);
    const r = await bevestigd(h, { id: "n-first", api_url: leaderApi } as NodeRow, "/api/users", token, { name: "Anna", localpart: "anna", password: "anna-slak-wachtwoord" });
    assert.equal(r.status, 200, r.text);
    const annaId = r.json.user.id;
    const login = await waitFor("Anna logt in via de volger", async () => {
      const x = await api(follower.api_url, "/api/login", { method: "POST", body: { user: "anna@test.nl", password: "anna-slak-wachtwoord" } });
      return x.status === 200 && x;
    });
    annaToken = login.json.token;
    const ev = await bevestigd(h, follower, "/api/events", annaToken, { title: "Zwemles Anna", start, end: start + 3600e3 });
    assert.equal(ev.status, 200, ev.text);
    const followerSmtp = Number(/SMTP luistert op poort (\d+)/.exec(fs.readFileSync(path.join(path.dirname(nodeDirs(h)[follower.id]), "node.log"), "utf8"))![1]);
    const tr = nodemailer.createTransport({ host: "127.0.0.1", port: followerSmtp, secure: false, ignoreTLS: true });
    await bezorg(tr, { from: "oma@elders.nl", to: "anna@test.nl", subject: "Voor Anna via MX2", text: "hoi" });
    const check = (dir: string) => readDb(dir, (db) =>
      db.prepare("SELECT user_id FROM messages WHERE subject = 'Voor Anna via MX2'").pluck().get() === annaId &&
      db.prepare("SELECT user_id FROM events WHERE title = 'Zwemles Anna'").pluck().get() === annaId &&
      db.prepare("SELECT localpart FROM users WHERE id = ?").pluck().get(annaId) === "anna");
    await waitFor("bij Anna op de leider", () => check(path.join(h.first.dir, "data")), 20_000);
    await waitFor("en gerepliceerd naar de volger", () => check(nodeDirs(h)[follower.id]), 20_000);
    // Afgeschermd: de eigenaar ziet Anna's afspraak niet, Anna niet die van de eigenaar
    const own = (await api(follower.api_url, `/api/events?from=${start - 864e5}&to=${start + 864e5}`, { token })).json;
    assert.deepEqual(own.map((e: { title: string }) => e.title), ["Tandarts"]);
    const hers = (await api(follower.api_url, `/api/events?from=${start - 864e5}&to=${start + 864e5}`, { token: annaToken })).json;
    assert.deepEqual(hers.map((e: { title: string }) => e.title), ["Zwemles Anna"]);
    assert.equal((await api(follower.api_url, "/api/cluster/status", { token: annaToken })).status, 403, "servers beheren is voor de eigenaar");
  });

  let newLeader!: NodeRow;
  await t.test("6. failover: leider valt weg → volger wordt leider dankzij witness, schrijven werkt", async () => {
    process.kill(-h.first.pid, "SIGKILL");
    newLeader = await findLeader(h, token);
    assert.equal(newLeader.id, follower.id);
    const r = await waitFor("schrijven op nieuwe leider", async () => {
      const x = await api(newLeader.api_url, "/api/events", { method: "POST", token, body: { title: "Na failover", start, end: start + 1800e3 } });
      return x.status === 200 && x;
    }, 20_000);
    assert.equal(r.status, 200);
    const events = await api(newLeader.api_url, `/api/events?from=${start - 864e5}&to=${start + 864e5}`, { token });
    assert.deepEqual(events.json.map((e: { title: string }) => e.title).sort(), ["Na failover", "Tandarts"]);
  });

  await t.test("6b. centraal logboek: de laatste regels van de weggevallen server staan bij de andere, en ook die van de meekijker", async () => {
    const log = async (vraag: string) => (await api(newLeader.api_url, `/api/centraallog?${vraag}`, { token })).json;
    const weg = await log("server=n-first&aantal=200");
    assert.ok(weg.regels.some((r: { tekst: string }) => /^Deze server is gestart/.test(r.tekst)), JSON.stringify(weg.regels.slice(0, 5)));
    const meekijker = rows.find((r) => r.kind === "witness")!.id;
    await waitFor("regels van de meekijker", async () => (await log(`server=${meekijker}`)).regels.length > 0, 20_000);
    assert.ok((await log("welke=cloud&aantal=200")).regels.length > 0);
  });

  await t.test("7. zelfherstel: vervangt de weggevallen node automatisch", async () => {
    await waitFor("vervanger klaar en oude node verwijderd", () => {
      const r = registry(h, newLeader.id);
      const first = r.find((x) => x.id === "n-first");
      return first?.status === "removed" && r.filter((x) => x.kind === "data" && x.status === "ready").length === 2;
    }, 120_000, 1000);
  });

  await t.test("8. split-brain onmogelijk: bevroren leider met niet-gerepliceerde schrijfactie herstelt zichzelf", async () => {
    const leader = await findLeader(h, token);
    const pid = pidOf(h, leader.id)!, termVoor = (await localStatus(leader.api_url, token)).term as number;
    const dbFile = path.join(nodeDirs(h)[leader.id], "eigen-cloud.sqlite");
    let other: { id: string; apiUrl: string };
    try {
      const db = new Database(dbFile, { timeout: 100 });
      // Bevriest hij net midden in een schrijfactie, dan houdt hij de database op slot: laat hem die afmaken en bevries opnieuw.
      for (let n = 0; ; n++) {
        process.kill(-pid, "SIGSTOP");
        // Binnen de lease mag nog geschreven worden: deze wijziging bereikt het cluster nooit (verweesd).
        try { db.prepare("INSERT INTO settings (key, value) VALUES ('verweesd', 'ja')").run(); break; } catch (e) {
          if ((e as { code?: string }).code !== "SQLITE_BUSY" || n >= 20) throw e;
          process.kill(-pid, "SIGCONT"); await new Promise((r) => setTimeout(r, 50));
        }
      }
      other = await waitFor("nieuwe leider tijdens bevriezing", async () => {
        for (const n of liveApis(h).filter((x) => x.id !== leader.id)) {
          const s = await localStatus(n.apiUrl, token);
          if (s?.role === "leader") return n;
        }
        return null;
      }, 30_000);
      // Lease verlopen: de bevroren leider kan niets meer schrijven, ook niet via een ander proces.
      assert.throws(() => db.prepare("INSERT INTO settings (key, value) VALUES ('split', 'brain')").run(), /NOT_LEADER/);
      db.close();
      const w = await waitFor("schrijven op nieuwe leider", async () => {
        const x = await api(other.apiUrl, "/api/events", { method: "POST", token, body: { title: "Tijdens bevriezing", start, end: start + 600e3 } });
        return x.status === 200 && x;
      }, 20_000);
      assert.equal(w.status, 200);
    } finally {
      try { process.kill(-pid, "SIGCONT"); } catch { /* al vervangen */ }
    }
    // Oude leider ziet het conflict, bewaart zijn oude database en herstelt vanaf de opslag.
    const dataDir = nodeDirs(h)[leader.id];
    await waitFor("oude database bewaard", () => fs.existsSync(path.join(dataDir, "orphans")) && fs.readdirSync(path.join(dataDir, "orphans")).length > 0, 30_000);
    await waitFor("oude leider bijgewerkt en zonder verweesde wijziging", () => readDb(dataDir, (db) =>
      !!db.prepare("SELECT 1 FROM events WHERE title = 'Tijdens bevriezing'").get() && !db.prepare("SELECT 1 FROM settings WHERE key = 'verweesd'").get()), 40_000);
    const onLeader = readDb(nodeDirs(h)[other!.id], (db) => db.prepare("SELECT 1 FROM settings WHERE key = 'verweesd'").get());
    assert.equal(onLeader, undefined, "verweesde schrijfactie is nergens in het cluster terechtgekomen");
    // Hij doet weer mee: als volger, of hij is op een drukke machine intussen opnieuw gekozen. Dat laatste telt alleen in een nieuwere ronde.
    let stand: { role?: string; term?: number; leaseUntil?: number } | undefined;
    await waitFor("oude leider doet weer mee", async () => {
      stand = await localStatus(leader.api_url, token);
      return stand?.role === "follower" || stand?.role === "leader" && stand.term! > termVoor && stand.leaseUntil! > Date.now();
    }, 20_000).catch((e) => { console.log("stand van de oude leider:", JSON.stringify(stand)); throw e; });
  });

  await t.test("9. back-up: herstel uit de back-upopslag, ook naar een eerder tijdstip", async () => {
    const keys = keysFor(h.cfg);
    const store = new FsStore(h.cfg.stores[1]);
    await waitFor("segmenten bijgewerkt", async () => {
      const out = path.join(base, "restore-now.sqlite");
      const r = await restoreFromStore(store, keys.db!, out);
      return r && readDb(base, () => true) !== undefined && new Database(out, { readonly: true }).prepare("SELECT 1 FROM events WHERE title = 'Na failover'").get();
    }, 20_000);
    const out = path.join(base, "restore-pit.sqlite");
    await restoreFromStore(store, keys.db!, out, { until: eventCreatedAt });
    const pit = new Database(out, { readonly: true });
    assert.equal(pit.prepare("SELECT COUNT(*) AS n FROM events WHERE title = 'Tandarts'").get().n, 0, "tijdstip vóór de afspraak");
    assert.ok(pit.prepare("SELECT 1 FROM settings WHERE key = 'password_hash'").get(), "wachtwoord was er al");
    pit.close();
  });

  await t.test("10. brandoefening via de API slaagt voor beide opslagplaatsen", async () => {
    const leader = await findLeader(h, token), sinds = Date.now();
    const r = await bevestigd(h, leader, "/api/cluster/jobs", token, { type: "drill" });
    assert.equal(r.status, 200, r.text);
    const ev = await waitFor("drill-resultaat", async () => {
      const s = await api(leader.api_url, "/api/cluster/status", { token });
      return s.json?.events?.find((e: { kind: string; ts: number }) => e.kind === "drill" && e.ts >= sinds);
    }, 30_000);
    assert.match(ev.message, /geslaagd/, ev.message);
    // En de uitslag van deze test staat leesbaar op het scherm Back-uptests. Vlak na de start testte de cloud zichzelf ook al, toen er nog niets in stond.
    const laatste = await waitFor("uitslag op het scherm", async () => {
      const s = (await api(leader.api_url, "/api/backuptests", { token })).json;
      return s?.bezig === null && s.tests[0]?.at >= sinds && s.tests[0];
    }, 30_000);
    assert.equal(laatste.uit, "goed"); assert.equal(laatste.plekken.length, 2);
    for (const p of laatste.plekken) { assert.ok(p.goed > 0 && p.goed === p.totaal, JSON.stringify(p)); assert.ok(p.inhoud.mails > 0 && p.duur >= 0 && p.tot > 0, JSON.stringify(p)); }
  });

  await t.test("10a. tijdmachine: verwijderde afspraak en foto terughalen", async () => {
    const leader = await findLeader(h, token);
    const evs = (await api(leader.api_url, `/api/events?from=${start - 864e5}&to=${start + 864e5}`, { token })).json;
    const tandarts = evs.find((e: { title: string }) => e.title === "Tandarts");
    const photo = (await api(leader.api_url, "/api/photos", { token })).json[0];
    // Bestanden: een document in een map, dat daarna echt weg is (map verwijderd en prullenbak geleegd).
    const folder = (await bevestigd(h, leader, "/api/bestanden/map", token, { naam: "Belangrijk" })).json;
    // Ook een upload sturen we opnieuw als de cloud hem nog niet kon bevestigen; hetzelfde bestand komt er dan geen tweede keer in.
    const up = await waitFor("upload bevestigd", async () => {
      const fd = new FormData(); fd.append("file", new Blob(["het testament"]), "testament.txt");
      const r = await fetch(`${leader.api_url}/api/bestanden/upload?map=${folder.id}`, { method: "POST", headers: { authorization: `Bearer ${token}` }, body: fd });
      return r.status !== 503 && (await r.json()) as { id: number }[];
    }, 20_000);
    const contact = (await bevestigd(h, leader, "/api/contacts", token, { name: "Loodgieter Jansen", phone: "010-7654321" })).json;
    const lijst = (await bevestigd(h, leader, "/api/taken/lijsten", token, { naam: "Klussen" })).json;
    const taak = (await bevestigd(h, leader, "/api/taken", token, { titel: "Kraan maken", lijst: lijst.id })).json;
    const notitie = (await bevestigd(h, leader, "/api/notities", token, { titel: "Wifi", tekst: "eerste versie" })).json;
    await new Promise((r) => setTimeout(r, 1500)); // zeker na de laatste wijziging
    const before = Date.now();
    await new Promise((r) => setTimeout(r, 1500));
    assert.equal((await bevestigd(h, leader, `/api/events/${tandarts.id}`, token, undefined, { method: "DELETE" })).status, 200);
    assert.equal((await bevestigd(h, leader, `/api/photos/${photo.id}`, token, undefined, { method: "DELETE" })).status, 200);
    for (let i = 0; i < 2; i++) assert.equal((await bevestigd(h, leader, `/api/bestanden/${folder.id}`, token, undefined, { method: "DELETE" })).status, 200);
    assert.equal((await api(leader.api_url, `/api/bestanden/${up[0].id}`, { token })).status, 404);
    assert.equal((await bevestigd(h, leader, `/api/contacts/${contact.id}`, token, undefined, { method: "DELETE", headers: { "if-match": `"contact-${contact.id}-1"` } })).status, 200);
    assert.equal((await bevestigd(h, leader, `/api/taken/lijsten/${lijst.id}`, token, undefined, { method: "DELETE" })).status, 200);
    assert.equal((await bevestigd(h, leader, `/api/taken/${taak.id}`, token, undefined, { method: "DELETE" })).status, 200);
    assert.equal((await bevestigd(h, leader, `/api/notities/${notitie.id}`, token, { tekst: "per ongeluk overschreven", basis: notitie.gewijzigd }, { method: "PATCH" })).status, 200);
    const info = (await api(leader.api_url, "/api/timemachine", { token })).json;
    assert.equal(info.available, true);
    const prev = await waitFor("voorbeeld", async () => {
      const r = await api(leader.api_url, "/api/timemachine/preview", { method: "POST", token, body: { at: before } });
      return r.status === 200 && r.json.counts.events >= 1 && r.json.counts.photos >= 1 && r.json;
    }, 30_000);
    const ev = prev.items.events.find((e: { title: string }) => e.title === "Tandarts");
    assert.equal(ev.reason, "verwijderd");
    const ph = prev.items.photos.find((p: { id: number }) => p.id === photo.id);
    assert.equal(ph.reason, "in prullenbak");
    const thumb = await fetch(`${leader.api_url}/api/timemachine/${prev.id}/photos/${photo.id}/thumb`, { headers: { authorization: `Bearer ${token}` } });
    assert.equal(thumb.status, 200);
    const r = await bevestigd(h, leader, "/api/timemachine/restore", token, { id: prev.id, events: [ev.uid], photos: [ph.id], files: [up[0].id], contacts: [contact.id], notes: [notitie.id], tasks: [taak.id] });
    assert.equal(r.status, 200, r.text);
    assert.deepEqual(r.json.restored, { messages: 0, events: 1, photos: 1, files: 1, contacts: 1, notes: 1, tasks: 1 });
    assert.deepEqual([prev.items.contacts, prev.items.notes, prev.items.tasks].map((l: { reason: string }[]) => l.map((x) => x.reason)), [["verwijderd"], ["gewijzigd"], ["in prullenbak"]]);
    assert.equal((await api(leader.api_url, "/api/contacts", { token })).json.filter((c: { name: string }) => c.name === "Loodgieter Jansen").length, 1);
    const klussen = (await api(leader.api_url, "/api/taken/lijsten", { token })).json.find((l: { naam: string }) => l.naam === "Klussen");
    assert.equal(klussen.open, 1, "de taak staat weer in zijn lijst, die opnieuw is gemaakt");
    const notities = (await api(leader.api_url, "/api/notities", { token })).json.items.map((n: { begin: string }) => n.begin).sort();
    assert.deepEqual(notities, ["eerste versie", "per ongeluk overschreven"], "wat er nu staat blijft");
    const top = (await api(leader.api_url, "/api/bestanden", { token })).json.items;
    assert.deepEqual(top.map((f: { naam: string }) => f.naam), ["Belangrijk"], "de map is opnieuw gemaakt");
    const back = (await api(leader.api_url, `/api/bestanden?map=${top[0].id}`, { token })).json.items[0];
    assert.equal((await api(leader.api_url, `/api/bestanden/${back.id}/inhoud/x`, { token })).text, "het testament");
    const after = (await api(leader.api_url, `/api/events?from=${start - 864e5}&to=${start + 864e5}`, { token })).json;
    assert.ok(after.some((e: { title: string }) => e.title === "Tandarts"));
    assert.equal((await api(leader.api_url, "/api/photos", { token })).json.length, 1, "foto uit de prullenbak terug");
  });

  await t.test("10b. verhuizen van de leider zelf: overdracht, nieuwe node, oude weg — zonder dataverlies", async () => {
    const leader = await findLeader(h, token);
    const r = await bevestigd(h, leader, "/api/cluster/jobs", token, { type: "move", params: { nodeId: leader.id, to: { provider: "local", region: "ams", size: "s", country: "NL" } } });
    assert.equal(r.status, 200, r.text);
    await waitFor("oude leider weg", () => !alive(pidOf(h, leader.id)), 90_000, 500);
    const nl = await findLeader(h, token);
    assert.notEqual(nl.id, leader.id);
    const w = await waitFor("schrijven na verhuizing", async () => {
      const x = await api(nl.api_url, "/api/events", { method: "POST", token, body: { title: "Na verhuizing", start: start + 7200e3, end: start + 9000e3 } });
      return x.status === 200 && x;
    }, 20_000);
    assert.equal(w.status, 200);
    const events = await api(nl.api_url, `/api/events?from=${start - 864e5}&to=${start + 864e5}`, { token });
    assert.deepEqual(events.json.map((e: { title: string }) => e.title).sort(), ["Na failover", "Na verhuizing", "Tandarts", "Tijdens bevriezing"]);
    await waitFor("weer 2 data-nodes + witness", async () => {
      const s = await api(nl.api_url, "/api/cluster/status", { token });
      return (s.json?.nodes ?? []).filter((n: { status: string }) => n.status === "ready").length === 3;
    }, 60_000, 1000);
  });

  await t.test("10c. wisselen: de reserve wordt de hoofdcloud, en de oude de reserve", async () => {
    const oud = await findLeader(h, token);
    const hoofd = (nodeId: string) => api(oud.api_url, "/api/cluster/hoofd", { method: "POST", token, body: { nodeId } });
    const nodes = (await api(oud.api_url, "/api/cluster/status", { token })).json.nodes as { id: string; kind: string; status: string }[];
    const reserve = nodes.find((n) => n.kind === "data" && n.status === "ready" && n.id !== oud.id)!;
    assert.equal((await hoofd(nodes.find((n) => n.kind === "witness" && n.status === "ready")!.id)).status, 409, "een getuige heeft geen gegevens");
    await waitFor("wissel", async () => (await hoofd(reserve.id)).status === 200, 60_000, 1000);
    await waitFor("de reserve leidt", async () => (await findLeader(h, token)).id === reserve.id, 30_000, 500);
    await waitFor("beide nog klaar, en alles er", async () => {
      const r = await api(oud.api_url, `/api/events?from=${start - 864e5}&to=${start + 864e5}`, { token }).catch(() => null);
      return r?.status === 200 && r.json.some((e: { title: string }) => e.title === "Na verhuizing");
    }, 20_000);
  });

  await t.test("11. slapen: alles weggeschreven, alle servers weg, manifest 'asleep'", async () => {
    const leader = await findLeader(h, token);
    const r = await api(leader.api_url, "/api/cluster/jobs", { method: "POST", token, body: { type: "sleep" } });
    assert.equal(r.status, 200);
    await waitFor("alle processen weg", () => Object.values(servers(base)).every((s) => !alive(s.pid)) && Object.keys(servers(base)).length === 0, 60_000, 500);
    const keys = keysFor(h.cfg);
    const m = openJson<{ state: string; topology: unknown[] }>(keys.manifest!, fs.readFileSync(path.join(base, "store-replica", "manifest.enc")), "manifest");
    assert.equal(m.state, "asleep");
    assert.equal(m.topology.length, 3);
  });

  await t.test("12. wekken met de CLI: data terug, cluster vult zichzelf weer aan", async () => {
    const eigenCfg = path.join(base, "eigen.json");
    fs.writeFileSync(eigenCfg, JSON.stringify({ ...h.cfg, bootstrapLeader: false }));
    const out = spawnSync(process.execPath, ["--import", "./scripts/ts.mjs", "src/cluster/cli.ts", "wake"], { cwd: root, env: { ...process.env, EIGEN_CONFIG: eigenCfg, CLUSTER_FAST: "1" }, encoding: "utf8" });
    assert.equal(out.status, 0, out.stderr + out.stdout);
    const woke = await waitFor("gewekte node", () => Object.values(servers(base))[0], 10_000);
    const apiUrl = await waitFor("api van gewekte node", () => {
      const log = fs.existsSync(path.join(woke.dir, "node.log")) ? fs.readFileSync(path.join(woke.dir, "node.log"), "utf8") : "";
      const m = /web (\d+)/.exec(log);
      return m && `http://127.0.0.1:${m[1]}`;
    }, 30_000);
    const login = await waitFor("inloggen na wekken", async () => { const x = await api(apiUrl, "/api/login", { method: "POST", body: { password: PW } }); return x.status === 200 && x; }, 30_000);
    const tk = login.json.token;
    const events = await api(apiUrl, `/api/events?from=${start - 864e5}&to=${start + 864e5}`, { token: tk });
    assert.deepEqual(events.json.map((e: { title: string }) => e.title).sort(), ["Na failover", "Na verhuizing", "Tandarts", "Tijdens bevriezing"]);
    const photo = (await api(apiUrl, "/api/photos", { token: tk })).json[0];
    const orig = await fetch(`${apiUrl}/api/photos/${photo.id}/original`, { headers: { authorization: `Bearer ${tk}` } });
    assert.equal(orig.status, 200, "foto wordt uit de opslag teruggehaald");
    const anna = await api(apiUrl, "/api/login", { method: "POST", body: { user: "anna", password: "anna-slak-wachtwoord" } });
    assert.equal(anna.status, 200, "extra gebruiker kan na het wekken nog inloggen");
    const annaMail = (await api(apiUrl, "/api/mail/messages?folder=inbox", { token: anna.json.token })).json;
    assert.deepEqual(annaMail.map((m: { subject: string }) => m.subject), ["Voor Anna via MX2"]);
    void annaToken;
    await waitFor("weer 2 data-nodes + witness", async () => {
      const s = await api(apiUrl, "/api/cluster/status", { token: tk });
      const ready = (s.json?.nodes ?? []).filter((n: { status: string }) => n.status === "ready");
      return ready.length === 3;
    }, 120_000, 1000);
  });
});
