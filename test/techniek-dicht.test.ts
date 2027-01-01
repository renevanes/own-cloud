/**
 * Een technisch beheerder kan nergens bij wat iemand bewaart. Deze proef vult de cloud van de eigenaar met een herkenbaar woord, zet geheime sleutels klaar,
 * en gaat dan als beheerder elk adres van de cloud langs, ook met de nummers van de eigenaar en ook om iets te wijzigen. De adressen komen uit de server
 * zelf, dus een nieuw scherm doet vanzelf mee. Wat een beheerder meer kan dan een gewoon lid, staat in MEER.
 */
import { test, after } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "eigen-techniek-dicht-")), PW = "long-test-password", WOORD = "GEHEIMWOORD", SLEUTEL = "sleutelvandeaanbieder9f31";
Object.assign(process.env, { DATA_DIR: path.join(tmp, "data"), MAIL_DOMAINS: "tech.test", MAIL_FROM: "owner@tech.test" });
// Niets van deze proef gaat naar buiten.
net.Socket.prototype.connect = function (this: net.Socket) { process.nextTick(() => this.destroy(Object.assign(new Error("deze proef belt niemand"), { code: "ECONNREFUSED" }))); return this; } as never;
const { luisterAlles } = await import("./helpers/schermen.js"), routes = luisterAlles();
const { buildApp } = await import("../src/server.js"), { setPassword, createToken, requireOwner } = await import("../src/auth.js"), { db, setSetting } = await import("../src/db.js");
const { nepCluster } = await import("./helpers/nepcluster.js"), { vulGroot } = await import("./helpers/grote-cloud.js"), { setClusterService } = await import("../src/cluster/routes.js");
const { defaultCalendar } = await import("../src/users.js"), { alleOnderdelen } = await import("../src/gebruik/index.js"), { technisch } = await import("../src/techniek/stand.js"), { ALLE, maakSleutel } = await import("../src/platform/sleutels.js");
const app = await buildApp();
after(async () => { setClusterService(null as never); await app.close(); db.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

/** Dit kan een beheerder wel en een gewoon lid niet. */
const MEER = /^\/api\/techniek\/(?:beheer|doe|groter\/:server|erbij\/:soort|kluis-code)$/;
const INHOUD = ["messages", "attachments", "photos", "files", "events", "contacts", "tasks", "user_notes", "klanten", "uren", "leveranciers", "inkoop"];
const KOLOM = /^(?:subject|snippet|body_text|body_html|filename|name|title|titel|naam|tekst|text|body|content|description|location|vcard|notes|from_name|leverancier|omschrijving|inhoud|email|phone)$/;

type Schema = { type?: string | string[]; enum?: unknown[]; properties?: Record<string, Schema>; required?: string[]; items?: Schema; minimum?: number; minItems?: number; minLength?: number; pattern?: string; anyOf?: Schema[]; oneOf?: Schema[] };
/** Iets wat bij het schema past, zodat een vraag niet al op zijn vorm strandt. */
function maak(s: Schema | undefined, naam = ""): unknown {
  if (!s) return {}; if (s.enum) return s.enum[0]; const of = s.anyOf ?? s.oneOf; if (of) return maak(of[0], naam);
  const t = [s.type].flat()[0];
  if (t === "integer" || t === "number") return Math.max(1, s.minimum ?? 1);
  if (t === "boolean") return true; if (t === "array") return Array.from({ length: s.minItems ?? 1 }, () => maak(s.items)); if (t === "null") return null;
  if (t === "string") { const p = s.pattern ? new RegExp(s.pattern) : null; return ["1", "2027-01-04", "a@b.test", "09:00", "2027-01-04T09:00", "2027-01", "0".repeat(32), crypto.randomUUID(), "abc", "#112233", "Q1"].find((x) => (!p || p.test(x)) && x.length >= (s.minLength ?? 0)) ?? "x".repeat(s.minLength ?? 1); }
  return Object.fromEntries(Object.entries(s.properties ?? {}).filter(([k]) => /password|code/.test(k) || s.required?.includes(k) || !s.required).map(([k, v]) => [k, /password/.test(k) ? "Sanne-password" : maak(v, k)]));
}

test("elk adres van de cloud: geen woord van een ander, geen sleutel, en niets meer dan een gewoon lid", async (t) => {
  await app.ready(); setPassword(PW); const owner = createToken();
  const vraag = (method: string, url: string, token: string, payload?: unknown) => { let klaar: NodeJS.Timeout; return Promise.race([app.inject({ method: method as "GET", url, payload: payload as never, headers: { authorization: `Bearer ${token}` } }).then((r) => ({ code: r.statusCode, body: `${r.body} ${JSON.stringify(r.headers)}` })), new Promise<{ code: number; body: string }>((z) => { klaar = setTimeout(() => z({ code: 0, body: "" }), 4000); })]).finally(() => clearTimeout(klaar)); };
  setSetting("soort_gebruik", "bedrijf"); setSetting("onderdelen", JSON.stringify(Object.fromEntries(alleOnderdelen().map((o) => [o.id, true]))));
  const nieuw = async (naam: string) => JSON.parse((await app.inject({ method: "POST", url: "/api/users", payload: { name: naam, localpart: naam.toLowerCase(), password: `${naam}-password` }, headers: { authorization: `Bearer ${owner}` } })).body).user.id as number;
  const sanneId = await nieuw("Sanne"), timId = await nieuw("Tim"), sleutels = new Map<string, string>();
  /** Eén keer inloggen, en opnieuw als een vraag net alle sessies stopte. */
  const inlog = (id: number) => { const gen = Number(db.prepare("SELECT session_gen FROM users WHERE id = ?").pluck().get(id)), k = `${id}:${gen}`; if (!sleutels.has(k) || !db.prepare("SELECT 1 FROM auth_sessions WHERE user_id = ? AND revoked = 0 AND generation = ?").get(id, gen)) sleutels.set(k, createToken({ id, sessionGen: gen }, "proef")); return sleutels.get(k)!; };
  assert.equal((await vraag("PUT", "/api/techniek", owner, { wie: sanneId })).code, 200); assert.ok(technisch(sanneId));
  db.prepare("INSERT INTO user_mfa (user_id, secret, recovery, updated) VALUES (?, 'x', '[]', 1)").run(sanneId);

  // De gegevens van de eigenaar, en sleutels op de plekken waar je cloud ze bewaart.
  const agenda = defaultCalendar(1); await vulGroot({ db, agenda, mails: 120, nu: Date.now() });
  for (const tabel of INHOUD) { const k = (db.pragma(`table_info(${tabel})`) as { name: string; type: string }[]).filter((c) => c.type === "TEXT" && KOLOM.test(c.name)).map((c) => c.name); assert.ok(k.length, tabel); db.exec(`UPDATE ${tabel} SET ${k.map((c) => `${c} = '${WOORD} ${tabel} ' || rowid`).join(", ")}`); }
  const pad = path.join(process.env.DATA_DIR!, "files", "proef.txt"); fs.writeFileSync(pad, `${WOORD} in een bestand`); db.exec("UPDATE files SET path = 'files/proef.txt' WHERE is_folder = 0; UPDATE attachments SET path = 'files/proef.txt'; UPDATE photos SET path = 'files/proef.txt', thumb_path = 'files/proef.txt'; UPDATE messages SET raw_path = 'files/proef.txt'");
  const nep = await nepCluster({ proef: { token: SLEUTEL } }); nep.svc.cfg.dns[0].token = SLEUTEL; nep.svc.cfg.masterKey = SLEUTEL; nep.svc.cfg.secret = SLEUTEL; nep.svc.cfg.stores = [{ name: "opslag", secretKey: SLEUTEL }]; Object.assign(nep.svc.stores[0].config, { secretKey: SLEUTEL }); setClusterService(nep.svc);
  db.prepare("INSERT INTO cluster_events (ts, level, kind, message, data) VALUES (1, 'error', 'spawn', ?, ?)").run(`De aanbieder zei nee: token=${SLEUTEL}`, JSON.stringify({ token: SLEUTEL }));
  const vinger = () => Object.fromEntries(INHOUD.map((x) => [x, crypto.createHash("sha256").update(JSON.stringify(db.prepare(`SELECT * FROM ${x} WHERE rowid <= 20 ORDER BY rowid`).all())).digest("hex")]));

  const waarden = [...new Set(["1", "2", "k1", "c1", "i1", "u1", "n1", "opslag", String(agenda), String(timId)])], uniek = [...new Map(routes.filter((r) => r.method !== "HEAD" && r.method !== "OPTIONS").map((r) => [`${r.method} ${r.url}`, r])).values()];
  const v1 = new Map([sanneId, timId, 1].map((id) => [id, maakSleutel(id, "proef", ALLE, null).token])), als = (id: number, url: string) => (url.startsWith("/api/v1") ? v1.get(id)! : id === 1 ? owner : inlog(id));
  const vul = (url: string, w: string) => url.replace(/:([A-Za-z]+)(\([^)]*\))?/g, w).replace("*", w), lek: string[] = [], anders: string[] = []; let gezien = 0, dicht = 0, gevraagd = 0;
  const keur = (r: { code: number; body: string }, wat: string) => { gevraagd++; if (r.body.includes(WOORD)) lek.push(`${wat}: iets van de eigenaar`); if (r.body.includes(SLEUTEL) || /PRIVATE KEY/.test(r.body)) lek.push(`${wat}: een sleutel`); };
  const eigen = [String(sanneId), String(timId)]; // met je eigen nummer zie je je eigen toestellen, en een ander die niet
  const LATEN = /\/api\/lijn$|\/herstart$/; // een open lijn, en de proef zelf uitzetten

  for (const r of uniek.filter((x) => x.method === "GET" && !LATEN.test(x.url))) for (const w of /[:*]/.test(r.url) ? waarden : [""]) {
    const url = vul(r.url, w), a = await vraag("GET", url, als(sanneId, url)), b = await vraag("GET", url, als(timId, url)); keur(a, `GET ${url}`);
    if ((a.code < 400) !== (b.code < 400) && !MEER.test(r.url) && !eigen.includes(w)) anders.push(`GET ${url}: ${a.code}, een lid ${b.code}`);
    if (w === "" || w === "1" || w === "c1") { const o = await vraag("GET", url, als(1, url)); if (o.body.includes(WOORD)) gezien++; }
  }
  assert.ok(gezien > 40, `de eigenaar ziet het woord op ${gezien} schermen, anders bewijst deze proef niets`);
  const eerst = vinger();

  for (const r of uniek.filter((x) => x.method !== "GET" && !LATEN.test(x.url) && !MEER.test(x.url))) for (const w of /[:*]/.test(r.url) ? waarden : [""]) {
    const url = vul(r.url, w), a = await vraag(r.method, url, als(sanneId, url), maak(r.schema?.body as Schema)); keur(a, `${r.method} ${url}`);
    if (r.wacht.includes(requireOwner)) { dicht++; if (a.code < 400) anders.push(`${r.method} ${url}: ${a.code}, en dat is van de eigenaar`); }
    if (!technisch(sanneId)) { db.prepare("INSERT OR REPLACE INTO rollen (user_id, rol) VALUES (?, 'techniek')").run(sanneId); }
  }
  assert.ok(dicht > 100, `${dicht} vragen die alleen de eigenaar mag doen`); assert.deepEqual(lek, []); assert.deepEqual(anders, []);
  assert.equal((await vraag("GET", "/api/techniek/beheer", inlog(sanneId))).code, 200, "tot het eind toe ingelogd als beheerder");
  assert.deepEqual(vinger(), eerst, "wat van de eigenaar is, staat er nog precies zo"); assert.equal(db.prepare("SELECT COUNT(*) FROM cluster_jobs").pluck().get(), 0, "en aan de servers verandert niets buiten Technisch beheer om");
  t.diagnostic(`${uniek.length} adressen, ${gevraagd} vragen als beheerder, ${gezien} schermen met het woord bij de eigenaar`);
});
