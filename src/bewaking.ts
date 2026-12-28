/**
 * Bewaking: hoe zwaar je cloud het heeft (processor, geheugen, schijf, verzoeken) en wanneer hij weg was, met geschiedenis.
 * Meten blijft licht: elke minuut een paar tellers van het systeem, geen extra programma's.
 *
 * Waar het staat:
 *   bewaking.json (op de server zelf)  metingen per 5 minuten, 48 uur; hoort bij deze server
 *   bewaking.hart (op de server zelf)  elke minuut het tijdstip, om een onderbreking op de minuut te kennen
 *   settings, dus ook in de back-up en op andere servers (geen nieuwe tabel; oudere servers geven het gewoon door):
 *     bewaking_hart       elke 5 minuten het tijdstip waarop de cloud nog werkte
 *     bewaking_dagen      per dag gemiddelden, pieken en aantallen (KEEP_DAGEN dagen)
 *     bewaking_storingen  de laatste onderbrekingen
 *     bewaking_sinds      vanaf wanneer er gemeten wordt
 *     bewaking_herstart   wanneer de eigenaar zelf op herstarten drukte
 *
 * Een cloud die uit staat kan zelf niets melden. Dat doet de app op de telefoon (Bereikbaar.java); staat de cloud weer aan,
 * dan ziet hij hier zelf hoe lang hij weg was.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { FastifyInstance, FastifyReply } from "fastify";
import { requireOwner } from "./auth.js";
import { runtime } from "./cluster/runtime.js";
import { config } from "./config.js";
import { db, getSetting, setSetting } from "./db.js";
import { drukControle } from "./druk.js";
import type { Check } from "./health.js";
import { blocked, meld } from "./meldingen/index.js";
import { listUsers, OWNER_ID } from "./users.js";
import { VERSION } from "./version.js";

const MIN = 60_000, UUR = 60 * MIN, DAG = 24 * UUR;
export const KEEP_PUNTEN = (48 * UUR) / (5 * MIN), KEEP_DAGEN = 90, KEEP_STORINGEN = 50;

/** Koppeling naar de server (alleen gezet als iets de cloud weer aanzet nadat hij stopt, zie main.ts). */
export const bewakingBron: { herstart?: () => void } = {};

export interface Meting { cpu: number; mem: number; schijf: number | null }
/** Eén blok van 5 minuten. n = verzoeken, ms = gemiddelde wachttijd, f = verzoeken die misgingen. */
export interface Punt extends Meting { at: number; n: number; ms: number; f: number }
export interface Dag { m: number; cpu: number; cpuMax: number; mem: number; memMax: number; schijf: number | null; /** Van welke server die schijf is: ze zijn niet even groot. */ server?: string; n: number; f: number }
export type Reden = "storing" | "bijwerken" | "herstart" | "slapen";
export interface Storing { van: number; tot: number; reden: Reden }

function json<T>(key: string, leeg: T): T {
  try { return (JSON.parse(getSetting(key) ?? "null") as T) ?? leeg; } catch { return leeg; }
}
const r1 = (n: number) => Math.round(n * 10) / 10;
const gem = (l: number[]) => (l.length ? l.reduce((a, b) => a + b, 0) / l.length : 0);
export const dagVan = (ts: number) => new Date(ts).toLocaleDateString("sv-SE", { timeZone: "Europe/Amsterdam" });

// ───────── Meten ─────────

const tellers = () => os.cpus().reduce((a, c) => { const t = c.times, idle = t.idle; return { idle: a.idle + idle, alles: a.alles + t.user + t.nice + t.sys + t.irq + idle }; }, { idle: 0, alles: 0 });
let vorigeTellers = tellers();
function schijf() {
  try { const s = fs.statfsSync(config.dataDir); return { totaal: s.blocks * s.bsize, vrij: s.bavail * s.bsize }; } catch { return null; }
}
/** Te vervangen in tests. Processor sinds de vorige keer, in procenten van de hele server. */
export const meter = {
  meet(): Meting {
    const nu = tellers(), alles = nu.alles - vorigeTellers.alles, idle = nu.idle - vorigeTellers.idle, s = schijf();
    vorigeTellers = nu;
    return { cpu: alles > 0 ? r1(100 * (1 - idle / alles)) : 0, mem: r1(100 * (1 - os.freemem() / os.totalmem())), schijf: s ? r1(100 * (1 - s.vrij / s.totaal)) : null };
  },
};

const puntenFile = () => path.join(config.dataDir, "bewaking.json"), hartFile = () => path.join(config.dataDir, "bewaking.hart");
let punten: Punt[] = [], minuten: (Meting & { at: number })[] = [], verzoeken = { n: 0, ms: 0, f: 0 };
let laatsteMeting = 0, laatstePunt = 0, laatsteDagen = 0, laatsteHart = 0;
/** Tot wanneer de cloud zeker werkte. null: nog opzoeken (net gestart, of net de leider geworden). */
let gezien: number | null = null;
let vandaag: { dag: string; d: Dag } | null = null;

/** Alsof de server net startte: alles uit het geheugen, en inlezen wat er op schijf staat. Tests gebruiken dit ook. */
export function begin(now = Date.now()) {
  punten = []; minuten = []; verzoeken = { n: 0, ms: 0, f: 0 }; laatsteMeting = 0; laatstePunt = now; laatsteDagen = now; laatsteHart = 0; gezien = null; vandaag = null;
  vorigeTellers = tellers();
  try { const l = JSON.parse(fs.readFileSync(puntenFile(), "utf8")) as unknown; if (Array.isArray(l)) punten = (l as Punt[]).filter((p) => p?.at > now - 48 * UUR && p.at <= now); } catch { /* nog niets gemeten */ }
}
function schrijf(file: string, tekst: string) {
  try { fs.writeFileSync(file + ".tmp", tekst, { mode: 0o600 }); fs.renameSync(file + ".tmp", file); } catch (e) { console.error("bewaking:", (e as Error).message); }
}
function hart(): number {
  let lokaal = 0;
  try { lokaal = Number(fs.readFileSync(hartFile(), "utf8")) || 0; } catch { /* nieuwe server */ }
  return Math.max(lokaal, Number(getSetting("bewaking_hart") ?? 0) || 0);
}

// ───────── Onderbrekingen ─────────

/** Waarom de cloud weg was, voor zover dat te zien is aan wat er net daarvoor gebeurde. */
function redenVan(van: number, tot: number): Reden {
  const ts = Number(getSetting("bewaking_herstart") ?? 0);
  if (ts >= van - 6 * MIN && ts <= tot) return "herstart";
  if (db.prepare("SELECT 1 FROM cluster_events WHERE kind = 'sleep' AND ts BETWEEN ? AND ?").get(van - 15 * MIN, tot)) return "slapen";
  if (db.prepare("SELECT 1 FROM cluster_jobs WHERE type = 'update' AND created <= ? AND updated >= ?").get(tot, van - 10 * MIN)) return "bijwerken";
  return "storing";
}
export const duur = (ms: number) => {
  const m = Math.max(1, Math.round(ms / MIN));
  if (m < 60) return `${m} ${m === 1 ? "minuut" : "minuten"}`;
  const u = Math.floor(m / 60), rest = m % 60;
  return u < 48 ? `${u} uur${rest ? ` en ${rest} ${rest === 1 ? "minuut" : "minuten"}` : ""}` : `${Math.round(u / 24)} dagen`;
};
function onderbreking(van: number, tot: number) {
  const reden = redenVan(van, tot);
  setSetting("bewaking_storingen", JSON.stringify([{ van, tot, reden }, ...json<Storing[]>("bewaking_storingen", [])].slice(0, KEEP_STORINGEN)));
  // Slapen en zelf herstarten was de bedoeling; bijwerken alleen melden als het echt lang duurde.
  if (reden === "slapen" || reden === "herstart" || (reden === "bijwerken" && tot - van < 15 * MIN)) return;
  const uur = (t: number) => new Date(t).toLocaleTimeString("nl-NL", { hour: "2-digit", minute: "2-digit", timeZone: "Europe/Amsterdam" });
  meld(OWNER_ID, "cloud.storing", { titel: "Je cloud was even weg", tekst: `Van ongeveer ${uur(van)} tot ${uur(tot)}, ${duur(tot - van)}. Nu werkt alles weer.`, link: "instellingen/bewaking", sleutel: `storing:${van}` }, tot);
}

/** Deel van de tijd dat de cloud werkte, over de laatste 30 dagen. Bewust slapen telt niet mee. */
export function bereikbaar(now = Date.now()) {
  const begonnen = Number(getSetting("bewaking_sinds") ?? 0) || now, sinds = Math.max(begonnen, now - 30 * DAG);
  let weg = 0, slaap = 0;
  for (const s of json<Storing[]>("bewaking_storingen", [])) {
    const d = Math.max(0, s.tot - Math.max(s.van, sinds));
    if (s.reden === "slapen") slaap += d; else weg += d;
  }
  const totaal = now - sinds - slaap;
  return { procent: totaal > 0 ? Math.max(0, Math.floor(1000 * (1 - weg / totaal) * 10) / 100) : 100, sinds, weg };
}

// ───────── De ronde ─────────

function telDag(p: Punt[], now: number) {
  const dag = dagVan(now), dagen = json<Record<string, Dag>>("bewaking_dagen", {});
  if (vandaag?.dag !== dag) vandaag = { dag, d: dagen[dag] ?? { m: 0, cpu: 0, cpuMax: 0, mem: 0, memMax: 0, schijf: null, n: 0, f: 0 } };
  const d = vandaag.d;
  for (const x of p) {
    d.cpu = (d.cpu * d.m + x.cpu) / (d.m + 1); d.mem = (d.mem * d.m + x.mem) / (d.m + 1); d.m++;
    d.cpuMax = Math.max(d.cpuMax, x.cpu); d.memMax = Math.max(d.memMax, x.mem); if (x.schijf !== null) { d.schijf = x.schijf; if (runtime.server) d.server = runtime.server; } d.n += x.n; d.f += x.f;
  }
}
function bewaarDagen() {
  if (!vandaag) return;
  const dagen = json<Record<string, Dag>>("bewaking_dagen", {});
  dagen[vandaag.dag] = { ...vandaag.d, cpu: r1(vandaag.d.cpu), mem: r1(vandaag.d.mem) };
  for (const k of Object.keys(dagen).sort().slice(0, -KEEP_DAGEN)) delete dagen[k];
  setSetting("bewaking_dagen", JSON.stringify(dagen));
}

/** Elke paar seconden; meet zelf hooguit eens per minuut. */
export function bewaakRonde(now = Date.now()) {
  // Alleen de server die nu het werk doet, weet of de cloud als geheel weg was.
  const mag = runtime.isLeader() && !blocked();
  if (!mag) gezien = null;
  else {
    const wasBekend = gezien !== null;
    if (gezien === null) gezien = hart();
    // Zonder bestand op deze server is het tijdstip maar op 5 minuten nauwkeurig.
    let lokaal = wasBekend;
    if (!lokaal) try { lokaal = Number(fs.readFileSync(hartFile(), "utf8")) === gezien; } catch { /* nieuwe server */ }
    if (!getSetting("bewaking_sinds")) setSetting("bewaking_sinds", String(now));
    if (gezien && now - gezien > (lokaal ? 3 : 8) * MIN) onderbreking(gezien, now);
    gezien = now;
  }
  if (now - laatsteMeting < MIN && now >= laatsteMeting) return;
  laatsteMeting = now;
  minuten.push({ at: now, ...meter.meet() });
  minuten = minuten.filter((m) => m.at > now - UUR && m.at <= now);
  if (mag) schrijf(hartFile(), String(now));
  if (mag && now - laatsteHart >= 5 * MIN) { laatsteHart = now; setSetting("bewaking_hart", String(now)); }
  if (now - laatstePunt < 5 * MIN) return;
  const blok = minuten.filter((m) => m.at > laatstePunt);
  laatstePunt = now;
  const v = verzoeken; verzoeken = { n: 0, ms: 0, f: 0 };
  const p: Punt = { at: now, cpu: r1(gem(blok.map((m) => m.cpu))), mem: r1(gem(blok.map((m) => m.mem))), schijf: blok.at(-1)?.schijf ?? null, n: v.n, ms: v.n ? Math.round(v.ms / v.n) : 0, f: v.f };
  punten = [...punten, p].slice(-KEEP_PUNTEN);
  schrijf(puntenFile(), JSON.stringify(punten));
  if (!mag) { vandaag = null; return; }
  // Een nieuwe dag: eerst de vorige afsluiten.
  if (vandaag && vandaag.dag !== dagVan(now)) { bewaarDagen(); laatsteDagen = 0; }
  telDag([p], now);
  if (now - laatsteDagen >= UUR) { bewaarDagen(); laatsteDagen = now; }
}

/** Zoveel geheugen (MB) was op deze server de laatste twee dagen bijna altijd genoeg. */
export function geheugenInGebruik(): number {
  const l = (punten.length ? punten : minuten).map((p) => p.mem).sort((a, b) => a - b);
  return ((l.length ? l[Math.floor((l.length - 1) * 0.9)] : 100 * (1 - os.freemem() / os.totalmem())) / 100) * (os.totalmem() / 1024 ** 2);
}

// ───────── Voor Gezondheid ─────────

/** Dagen tot de schijf vol is als het zo doorgaat, of null (te weinig gemeten, of hij groeit niet). */
export function dagenTotVol(dagen: Record<string, Dag>): number | null {
  const l = Object.entries(dagen).filter(([, d]) => d.schijf !== null).sort(([a], [b]) => a.localeCompare(b)).slice(-14).filter(([, d], _i, alle) => d.server === alle.at(-1)![1].server);
  if (l.length < 4) return null;
  const [a, b] = [l[0], l.at(-1)!], n = (Date.parse(b[0]) - Date.parse(a[0])) / DAG, per = (b[1].schijf! - a[1].schijf!) / n;
  return per > 0.05 ? Math.max(0, Math.floor((100 - b[1].schijf!) / per)) : null;
}

export function bewakingControles(): Check[] {
  const out: Check[] = [];
  const add = (id: string, title: string, status: Check["status"], detail: string) => out.push({ id, group: "Servers", title, status, detail });
  if (minuten.length >= 10) {
    const mem = Math.round(gem(minuten.slice(-15).map((m) => m.mem)));
    add("load.mem", "Werkgeheugen", mem >= 97 ? "fail" : mem >= 90 ? "warn" : "ok", `${mem}% in gebruik${mem >= 90 ? ". Je cloud kan traag worden of zichzelf herstarten. Blijft dit zo, neem dan een grotere server." : ""}`);
  }
  if (minuten.length >= 45) {
    const cpu = Math.round(gem(minuten.map((m) => m.cpu)));
    add("load.cpu", "Processor", cpu >= 90 ? "warn" : "ok", `${cpu}% bezig in het laatste uur${cpu >= 90 ? ". Dat hoort bij overstappen, foto's verwerken of een back-uptest. Houdt het dagen aan, neem dan een grotere server." : ""}`);
  }
  const zwaar = drukControle(); if (zwaar) out.push(zwaar);
  const vol = dagenTotVol(json("bewaking_dagen", {}));
  if (vol !== null) add("disk.growth", "Ruimte voor de komende weken", vol < 14 ? "warn" : "ok", vol < 14 ? `Als het zo doorgaat is de schijf over ongeveer ${vol} ${vol === 1 ? "dag" : "dagen"} vol` : "Genoeg voor de komende twee weken");
  return out;
}

/** De cloud opnieuw starten zodra dit antwoord weg is. Kan het nu niet, dan een fout met de reden. */
export function herstart(reply: FastifyReply) {
  const nee = (statusCode: number, message: string) => Object.assign(new Error(message), { statusCode });
  if (!bewakingBron.herstart) throw nee(400, "Deze cloud kan zichzelf niet herstarten. Doe het op de computer waar hij draait.");
  // Een back-uptest mag: die gaat na het herstarten verder (cluster/backuptest.ts).
  if (db.prepare("SELECT 1 FROM cluster_jobs WHERE status IN ('pending','running') AND type != 'drill'").get()) throw nee(409, "Je cloud is nog ergens mee bezig, bijvoorbeeld een back-up of een update. Probeer het zo nog eens.");
  if (Date.now() - Number(getSetting("bewaking_herstart") ?? 0) < 2 * MIN) throw nee(409, "Je cloud is net herstart. Wacht een paar minuten.");
  setSetting("bewaking_herstart", String(Date.now()));
  // Pas stoppen als het antwoord weg is, en alleen als het bewaren veilig bevestigd werd.
  reply.raw.once("finish", () => { if (reply.raw.statusCode < 400) setTimeout(() => bewakingBron.herstart?.(), 500); });
}

// ───────── Het scherm ─────────

/** Wat er verder op de achtergrond loopt of bleef liggen, naast het zware werk (achtergrond.ts). */
export function overigWerk(now = Date.now()) {
  const tel = (sql: string, ...p: unknown[]) => db.prepare(sql).pluck().get(...p) as number;
  return {
    mail: tel("SELECT COUNT(*) FROM mail_outbox WHERE status IN ('processing','retry') OR (status = 'queued' AND next_attempt <= ?)", now), mailFout: tel("SELECT COUNT(*) FROM mail_outbox WHERE status IN ('failed','uncertain') AND updated > ?", now - 7 * DAG),
    overstappen: tel("SELECT COUNT(*) FROM import_jobs WHERE status IN ('queued','running')"), overstappenFout: tel("SELECT COUNT(*) FROM import_jobs WHERE status = 'paused'"),
    opdrachten: db.prepare("SELECT type, status, updated FROM cluster_jobs WHERE status IN ('pending','running') OR (status = 'failed' AND updated > ?) ORDER BY created DESC LIMIT 10").all(now - 7 * DAG) as { type: string; status: string; updated: number }[],
  };
}

export function bewakingRoutes(app: FastifyInstance) {
  app.addHook("preHandler", requireOwner);

  app.get("/api/bewaking", async () => {
    const now = Date.now(), s = schijf(), nu = minuten.at(-1), dagen = json<Record<string, Dag>>("bewaking_dagen", {});
    if (vandaag) dagen[vandaag.dag] = vandaag.d;
    const tel = (sql: string, ...p: unknown[]) => db.prepare(sql).pluck().get(...p) as number;
    return {
      nu: { cpu: nu?.cpu ?? null, mem: nu?.mem ?? null, memTotaal: os.totalmem(), kernen: os.cpus().length, schijf: s ? r1(100 * (1 - s.vrij / s.totaal)) : null, schijfVrij: s?.vrij ?? null },
      versie: VERSION(), gestart: Math.round(now - process.uptime() * 1000), cluster: runtime.enabled, herstart: !!bewakingBron.herstart,
      servers: tel("SELECT COUNT(*) FROM nodes WHERE status = 'ready'"),
      bereikbaar: bereikbaar(now), storingen: json<Storing[]>("bewaking_storingen", []), punten: punten.filter((p) => p.at > now - DAG),
      dagen: Object.entries(dagen).sort(([a], [b]) => a.localeCompare(b)).slice(-30).map(([dag, d]) => ({ dag, cpu: r1(d.cpu), cpuMax: d.cpuMax, mem: r1(d.mem), memMax: d.memMax, schijf: d.schijf, n: d.n, f: d.f })),
      gebruikers: { totaal: listUsers().filter((u) => u.status === "active").length, actief: tel("SELECT COUNT(DISTINCT user_id) FROM auth_sessions WHERE revoked = 0 AND last_used > ?", now - DAG) },
      werk: overigWerk(now),
      logboek: db.prepare("SELECT ts, level, message FROM cluster_events WHERE kind != 'job' ORDER BY id DESC LIMIT 30").all(),
    };
  });

  app.post("/api/bewaking/herstart", async (_req, reply) => { herstart(reply); return { ok: true }; });
}

/** Verzoeken tellen en elke paar seconden kijken of er iets te meten is. Grote bestanden en open verbindingen tellen niet als traag. */
export function installBewaking(app: FastifyInstance) {
  begin();
  app.addHook("onResponse", async (req, reply) => {
    if (!req.url.startsWith("/api/")) return;
    verzoeken.n++; verzoeken.ms += Math.min(reply.elapsedTime, 10_000);
    if (reply.statusCode >= 500 && reply.statusCode !== 507) verzoeken.f++;
  });
  const timer = setInterval(() => { try { bewaakRonde(); } catch (e) { console.error("bewaking:", (e as Error).message); } }, 5_000);
  timer.unref(); app.addHook("onClose", async () => { clearInterval(timer); });
}
