/**
 * Een Dienst met honderden klanten, voor scripts/proef-klanten.ts en veel-klanten.test.ts. De Dienst draait in een eigen proces. Mollie, deSEC,
 * Scaleway, Hetzner en de mailserver zijn nagebootst, met de vertraging en de grenzen van de echte. Er gaat niets naar buiten.
 *
 * `tempo`: hoeveel sneller de tijd bij de aanbieders loopt. Bij 20 duurt een minuut van hun grenzen 3 seconden, en een vraag van 100 ms er 5.
 */
import { fork } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import Database from "better-sqlite3";
import { SMTPServer } from "smtp-server";
import { fakeMandate, fakeUpstream } from "./broker-fakes.js";
import { freePort } from "./cluster.js";
import { fakeServers } from "./fake-servers.js";

const MIN = 60_000, UUR = 60 * MIN, DAG = 24 * UUR;
export const slaap = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
/** Alles, met hooguit zoveel tegelijk. */
export async function samen<T>(lijst: T[], tegelijk: number, werk: (x: T, i: number) => Promise<unknown>) {
  let i = 0;
  await Promise.all(Array.from({ length: Math.min(tegelijk, lijst.length) }, async () => { while (i < lijst.length) { const n = i++; await werk(lijst[n], n); } }));
}

// ───────── De aanbieders, met hun grenzen ─────────

type Grens = { soort: string; max: number; per: number };
/** Nagekeken op 28-12-2026: desec.readthedocs.io/en/latest/rate-limits.html en docs.mollie.com/reference/rate-limiting. Hetzner: 3600 vragen per uur per project. */
function grenzen(methode: string, pad: string): Grens[] {
  const [, wie, ...rest] = pad.split("/"), lezen = methode === "GET";
  if (wie === "hz") return [{ soort: "hz", max: 3600, per: UUR }];
  if (wie === "mollie") return [{ soort: `mollie-${lezen}`, max: 60, per: 9000 }];
  if (wie !== "desec") return [];
  const alles = { soort: "desec", max: 2000, per: DAG }, zone = rest[1];
  if (rest[0] === "auth") return [alles];
  if (lezen) return [alles, { soort: "desec-lees-s", max: 10, per: 1000 }, { soort: "desec-lees-m", max: 50, per: MIN }];
  if (rest[2] !== "rrsets") return [alles, { soort: "desec-zone-s", max: 10, per: 1000 }, { soort: "desec-zone-m", max: 300, per: MIN }, { soort: "desec-zone-u", max: 1000, per: UUR }];
  return [alles, { soort: `desec-${zone}-s`, max: 2, per: 1000 }, { soort: `desec-${zone}-m`, max: 15, per: MIN }, { soort: `desec-${zone}-u`, max: 100, per: UUR }, { soort: `desec-${zone}-d`, max: 300, per: DAG }];
}
const TRAAG: Record<string, number> = { mollie: 80, desec: 120, scw: 100, op: 150, hz: 80, upc: 80 };

export async function aanbieders(tempo = 1) {
  const up = fakeUpstream(), srv = fakeServers("dienst-token"), poort = { up: await up.listening, srv: await srv.listening };
  const agent = new http.Agent({ keepAlive: true, maxSockets: 200 }), hits = new Map<string, number[]>();
  /** `hangt`: deze aanbieder antwoordt niet meer. `stuk`: hij geeft een fout 503. `vol`: er mag niets meer bij in het account. `grenzen`: false = laat alles door. */
  const st = { hangt: new Set<string>(), stuk: new Set<string>(), vol: new Set<string>(), grenzen: true, geteld: {} as Record<string, number>, geweigerd: {} as Record<string, number>, zones: new Map<string, number>() };
  const server = http.createServer(async (req, res) => {
    const stukken: Buffer[] = []; for await (const d of req) stukken.push(d as Buffer);
    const pad = req.url!.split("?")[0], wie = pad.split("/")[1], nu = Date.now();
    st.geteld[wie] = (st.geteld[wie] ?? 0) + 1;
    const zone = wie === "desec" && req.method !== "GET" ? /^\/desec\/domains\/([^/]+)\/rrsets/.exec(pad)?.[1] : undefined;
    if (zone) st.zones.set(zone, (st.zones.get(zone) ?? 0) + 1);
    if (st.hangt.has(wie)) return void setTimeout(() => res.destroy(), 40_000).unref();
    await slaap((TRAAG[wie] ?? 50) / tempo);
    const klaar = (code: number, body: unknown, kop: Record<string, string> = {}) => { res.writeHead(code, { "content-type": "application/json", ...kop }); res.end(JSON.stringify(body)); };
    if (st.stuk.has(wie)) return klaar(503, { message: "service unavailable" });
    if (st.vol.has(wie) && req.method === "POST") return klaar(403, wie === "desec" ? { detail: "Domain limit exceeded." } : { type: "quotas_exceeded", message: "quota exceeded", details: [{ resource: "projects", quota: 25 }] });
    if (st.grenzen) {
      const g = grenzen(req.method!, pad), wacht = g.map(({ soort, max, per }) => { const w = per / tempo, l = (hits.get(soort) ?? []).filter((t) => nu - t < w); hits.set(soort, l); return l.length >= max ? l[l.length - max] + w - nu : 0; });
      const langst = Math.max(0, ...wacht);
      if (langst > 0) { st.geweigerd[wie] = (st.geweigerd[wie] ?? 0) + 1; return klaar(429, { detail: "Request was throttled." }, { "retry-after": String(Math.ceil(langst / 1000)) }); }
      for (const { soort } of g) hits.get(soort)!.push(nu);
    }
    const door = http.request({ agent, host: "127.0.0.1", port: ["hz", "upc"].includes(wie) ? poort.srv : poort.up, method: req.method, path: req.url, headers: req.headers }, (r) => { res.writeHead(r.statusCode!, r.headers); r.pipe(res); });
    door.on("error", () => res.destroy()); door.end(Buffer.concat(stukken));
  });
  const port = await new Promise<number>((r) => server.listen(0, "127.0.0.1", () => r((server.address() as { port: number }).port)));
  return {
    up, srv, st, url: `http://127.0.0.1:${port}`,
    /** Tel opnieuw vanaf nul. */
    opnieuw() { st.geteld = {}; st.geweigerd = {}; st.zones.clear(); hits.clear(); up.calls.length = srv.calls.length = 0; },
    async close() { agent.destroy(); server.closeAllConnections(); await new Promise((r) => server.close(r)); await up.close(); await srv.close(); },
  };
}

/** Een mailserver die over elke mail even doet. */
export async function mailserver() {
  const st = { ms: 0, mails: [] as { aan: string; onderwerp: string; tekst: string }[] };
  const server = new SMTPServer({ logger: false, authOptional: true, disabledCommands: ["STARTTLS", "AUTH"], onData(stroom, sessie, klaar) {
    const s: Buffer[] = []; stroom.on("data", (d: Buffer) => s.push(d));
    stroom.on("end", () => { const tekst = Buffer.concat(s).toString("utf8"), kop = /^Subject: (.*(?:\r?\n .*)*)/m.exec(tekst)?.[1].replace(/\r?\n /g, "") ?? ""; setTimeout(() => { st.mails.push({ aan: sessie.envelope.rcptTo[0].address, onderwerp: kop, tekst }); klaar(); }, st.ms); });
  } });
  server.on("error", () => { /* een verbinding die wegvalt */ });
  const port = await new Promise<number>((r) => server.listen(0, "127.0.0.1", () => r((server.server.address() as { port: number }).port)));
  return { st, port, close: () => new Promise<void>((r) => server.close(() => r())) };
}

// ───────── De Dienst en zijn klanten ─────────

export interface Klant { email: string; domein: string; bundel: string; token: string; order: string; sleutel: string; server: string; ip: string }
export interface Antwoord { status: number; json: any; ms: number }

export async function veelKlanten(o: { tempo?: number; env?: Record<string, string> } = {}) {
  const tempo = o.tempo ?? 1, a = await aanbieders(tempo), mail = await mailserver(), dir = fs.mkdtempSync(path.join(os.tmpdir(), "veel-klanten-")), port = await freePort(), url = `http://127.0.0.1:${port}`;
  const env = {
    BROKER_DATA_DIR: dir, BROKER_PORT: String(port), BROKER_PUBLIC_URL: url, BROKER_LIST_URL: "uit", BROKER_COMPANY_NAME: "Proef B.V.", BROKER_ADMIN_EMAIL: "beheer@dienst.test",
    MOLLIE_API_KEY: "test_mollie", MOLLIE_API_URL: `${a.url}/mollie`, DESEC_TOKEN: "desec-dienst", DESEC_URL: `${a.url}/desec`, SCW_SECRET_KEY: "scw-org-geheim", SCW_ORGANIZATION_ID: "org-1", SCW_API_URL: `${a.url}/scw`,
    HETZNER_TOKEN: "dienst-token", HETZNER_API_URL: `${a.url}/hz`, BROKER_SMTP_URL: `smtp://127.0.0.1:${mail.port}`, BROKER_MAIL_FROM: "Dienst <dienst@dienst.test>", BROKER_LOOP_MS: String(30_000 / tempo), ...o.env,
  };
  const wacht = new Map<number, { goed: (x: any) => void; fout: (e: Error) => void }>();
  let kind!: ReturnType<typeof fork>, n = 0;
  const start = () => new Promise<void>((goed, fout) => {
    kind = fork(new URL("./veel-klanten-dienst.ts", import.meta.url).pathname, { env: { ...process.env, ...env }, execArgv: ["--import", path.resolve("scripts/ts.mjs")], stdio: ["ignore", process.env.PROEF_LOG ? "inherit" : "ignore", process.env.PROEF_LOG ? "inherit" : "ignore", "ipc"] });
    kind.once("exit", (code) => { fout(new Error(`de Dienst stopte (${code})`)); for (const w of wacht.values()) w.fout(new Error("de Dienst stopte")); wacht.clear(); });
    kind.on("message", (m: { id: number; uit?: unknown; fout?: string }) => { if (!m.id) return goed(); const w = wacht.get(m.id); wacht.delete(m.id); if (m.fout) w?.fout(new Error(m.fout)); else w?.goed(m.uit); });
  });
  const doe = <T = unknown>(wat: string, arg?: unknown) => new Promise<T>((goed, fout) => { const id = ++n; wacht.set(id, { goed, fout }); kind.send({ id, doe: wat, arg }); });
  await start();
  const agent = new http.Agent({ keepAlive: true, maxSockets: 500 });
  const vraag = (methode: string, pad: string, body?: unknown, kop: Record<string, string> = {}) => new Promise<Antwoord>((goed, fout) => {
    const t = performance.now(), data = body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body);
    const r = http.request(url + pad, { method: methode, agent, headers: { ...(data !== undefined ? { "content-type": typeof body === "string" ? "application/x-www-form-urlencoded" : "application/json", "content-length": Buffer.byteLength(data) } : {}), ...kop } }, async (res) => {
      const s: Buffer[] = []; for await (const d of res) s.push(d as Buffer);
      const tekst = Buffer.concat(s).toString("utf8"); let json: any = null; try { json = JSON.parse(tekst); } catch { /* geen JSON */ }
      goed({ status: res.statusCode!, json, ms: performance.now() - t });
    });
    r.on("error", fout); r.end(data);
  });
  const db = new Database(path.join(dir, "dienst.sqlite")), sha = (s: string) => crypto.createHash("sha256").update(s).digest("hex");
  const klanten: Klant[] = [];
  return {
    a, mail, db, url, dir, tempo, klanten, doe, vraag,
    /** Een ingelogde eigenaar; geeft de koppen voor het beheer. */
    eigenaar() {
      const t = crypto.randomBytes(32).toString("hex");
      db.prepare("INSERT INTO staff (id, email, name, role, created_at) VALUES ('proef', 'eigenaar@dienst.test', 'Eigenaar', 'eigenaar', ?)").run(Date.now());
      db.prepare("INSERT INTO staff_sessions (token_hash, staff_id, created_at, last_used_at) VALUES (?, 'proef', ?, ?)").run(sha(t), Date.now(), Date.now());
      return { authorization: `Staff ${t}` };
    },
    /** Een klant die al is ingelogd, zoals de app hem kent. Inloggen zelf is een mail en twee vragen; daar loopt het niet vast. */
    klant(i: number, bundel: string): Klant {
      const t = crypto.randomBytes(32).toString("hex"), k: Klant = { email: `klant${i}@post.test`, domein: `klant${i}.test`, bundel, token: `Bearer ${t}`, order: "", sleutel: "", server: "", ip: `10.${1 + (i >> 8)}.${i & 255}.7` };
      db.prepare("INSERT INTO customers (id, email, created_at) VALUES (?, ?, ?)").run(`k${i}`, k.email, Date.now());
      db.prepare("INSERT INTO sessions (token_hash, customer_id, expires_at, created_at) VALUES (?, ?, ?, ?)").run(sha(t), `k${i}`, Date.now() + 400 * DAG, Date.now());
      klanten.push(k);
      return k;
    },
    async bestel(k: Klant) {
      const r = await vraag("POST", "/v1/orders", { bundle: k.bundel, domain: { mode: "own", name: k.domein }, acceptTerms: true }, { authorization: k.token, "x-forwarded-for": k.ip });
      if (r.status === 200) k.order = r.json.orderId;
      return r;
    },
    /** De klant betaalt bij Mollie, en Mollie laat het de Dienst weten. */
    betaal(k: Klant) {
      const p = [...a.up.st.mollie.payments.values()].find((x) => x.metadata?.orderId === k.order)!, m = `mdt_${k.order}`;
      Object.assign(p, { status: "paid", mandateId: m, method: "ideal", paidAt: new Date().toISOString() });
      a.up.st.mollie.mandates.push(fakeMandate(m, p.customerId, "directdebit"));
      return vraag("POST", "/v1/mollie/webhook", `id=${p.id}`);
    },
    /** Het pakket ophalen: daarmee kan de cloud van deze klant zich melden. */
    async pakket(k: Klant) {
      const kit = (await vraag("GET", `/v1/orders/${k.order}/kit`, undefined, { authorization: k.token })).json;
      k.sleutel = `Token ${kit?.dns?.token}`; k.server = `Bearer ${kit?.providers?.find((p: any) => p.id === "hetzner")?.fields.token}`;
      return kit;
    },
    /** De melding die een cloud elk kwartier stuurt. */
    meld: (k: Klant, x: { gezond?: boolean; versie?: string; kent?: unknown } = {}) => vraag("POST", `/v1/orders/${k.order}/health`, {
      version: x.versie ?? "1.280", healthy: x.gezond !== false, problems: x.gezond === false ? ["Een server antwoordt niet"] : [], storageUsedBytes: 20e9, users: 2, nodes: [{ id: "s1", region: "fsn1", status: "ready" }, { id: "s2", region: "hel1", status: "ready" }], ...(x.kent ? { kent: x.kent } : {}),
    }, { authorization: k.sleutel }),
    /** De Dienst een tijd uit en weer aan. */
    async herstart(naUit?: () => unknown) { await doe("stop").catch(() => {}); await new Promise((r) => (kind.exitCode !== null ? r(0) : kind.once("exit", r))); await naUit?.(); await start(); },
    async close() { db.close(); await doe("stop").catch(() => {}); agent.destroy(); await mail.close(); await a.close(); fs.rmSync(dir, { recursive: true, force: true }); },
  };
}
export type Proef = Awaited<ReturnType<typeof veelKlanten>>;
