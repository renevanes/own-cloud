// taal: niet vertalen (instellingen voor ClamAV en regels voor het logboek)
/**
 * ClamAV: de virusscanner met de lijst van bekende virussen. Draait als hulpprogramma naast de cloud, alleen op een server die er groot genoeg voor is.
 * Het programma start als er iets na te kijken is en stopt na een tijd rust, want de lijst neemt ruim een gigabyte geheugen in. Er gaat nooit een bestand
 * de deur uit: we halen alleen de lijst op, met het programma dat ClamAV daar zelf voor meelevert.
 */
import { spawn, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import type { Readable } from "node:stream";
import { geheugen } from "../assistent/modellen.js";
import { config } from "../config.js";
import { hulp, hulpProgramma } from "../hulp.js";
import { schijfVol } from "../schijfruimte.js";

const MB = 1024 ** 2, MIN = 60_000, UUR = 60 * MIN;
/** De makers vragen minstens 3 GB, liever 4, en je cloud zelf moet er ook nog bij passen. Een server van "4 GB" meldt zelf iets minder. */
export const NODIG_MB = 3700;
/** Zoveel moet er vrij zijn om te starten. */
const VRIJ_MB = 1700;
/** Groter laten we zitten: het kost te veel, en een virus past ruim in minder. */
export const MAX_BESTAND = 200 * MB;
const RUST = 20 * MIN, STARTEN = 5 * MIN, NAKIJKEN = 4 * MIN, VERS = 6 * UUR;

/** Te vervangen in tests. */
export const bron = {
  clamd: process.env.EIGEN_CLAMD ?? "/usr/sbin/clamd", freshclam: process.env.EIGEN_FRESHCLAM ?? "/usr/bin/freshclam", groepen: "/app/hulp/groepen.so",
  geheugen, map: () => path.join(config.dataDir, "virus"),
};
const lijstMap = () => path.join(bron.map(), "lijst"), werkMap = () => path.join(bron.map(), "werk");

/** Waarom ClamAV hier niet draait, of null als het kan. */
export function kanNiet(): "ontbreekt" | "geheugen" | null {
  return !fs.existsSync(bron.clamd) || !fs.existsSync(bron.freshclam) ? "ontbreekt" : bron.geheugen().totaal < NODIG_MB ? "geheugen" : null;
}

/**
 * Het programma leest bestanden van vreemden. Mogen we van gebruiker wisselen, dan draait het als de gebruiker die ClamAV daar zelf voor heeft. In de
 * container van een server mag dat niet: die is al zijn rechten kwijt (CONTAINER_LOCK in cluster/cloudinit.ts), en dan draait het net als de andere
 * hulpprogramma's onder de beperkte gebruiker van de cloud zelf.
 */
function wie(): { uid: number; gid: number } | null {
  try {
    if (process.getuid?.() !== 0 || !magWisselen()) return null;
    for (let m = bron.map(); m !== path.dirname(m); m = path.dirname(m)) if (fs.existsSync(m) && !(fs.statSync(m).mode & 1)) return null;
    const m = /^clamav:[^:]*:(\d+):(\d+):/m.exec(fs.readFileSync("/etc/passwd", "utf8")); return m ? { uid: Number(m[1]), gid: Number(m[2]) } : null;
  } catch { return null; }
}
/** CAP_CHOWN (0), CAP_SETGID (6) en CAP_SETUID (7). */
function magWisselen() { const r = parseInt(/^CapEff:\s*([0-9a-f]+)/m.exec(fs.readFileSync("/proc/self/status", "utf8"))?.[1].slice(-8) ?? "0", 16); return (r & 0xc1) === 0xc1; }
/**
 * Freshclam wil als beheerder altijd eerst zijn groepen wisselen en stopt als dat niet mag, ook als er niets te wisselen valt. Dit stukje (Dockerfile)
 * slaat alleen die ene stap over.
 */
const zonderGroepen = () => (process.getuid?.() === 0 && !magWisselen() && fs.existsSync(bron.groepen) ? { LD_PRELOAD: bron.groepen } : {});
function mappen() {
  for (const m of [bron.map(), lijstMap(), werkMap()]) { fs.mkdirSync(m, { recursive: true, mode: 0o755 }); const w = wie(); if (w && m !== bron.map()) fs.chownSync(m, w.uid, w.gid); }
}
const instelling = (naam: string, regels: string[]) => { const f = path.join(bron.map(), naam); fs.writeFileSync(f, regels.join("\n") + "\n"); return f; };

// ───────── De lijst met virussen ─────────

export interface Lijst { at: number | null; fout: string | null }
let gehaald = 0, fout: string | null = null, halen: Promise<boolean> | null = null;
const bestanden = () => { try { return fs.readdirSync(lijstMap()).filter((f) => /\.(c[lv]d|[hn]db|ldb)$/.test(f)); } catch { return []; } };
/** Wanneer de lijst voor het laatst is nagekeken. */
export const lijst = (): Lijst => ({ at: bestanden().length ? Math.max(gehaald, ...bestanden().map((f) => { try { return fs.statSync(path.join(lijstMap(), f)).mtimeMs; } catch { return 0; } })) : null, fout });

/** Haalt de lijst op, of alleen wat er nieuw is. Hooguit om de zes uur, en na een fout een uur niet: anders sluit ClamAV ons een dag buiten. */
export function werkLijstBij(nu = Date.now()): Promise<boolean> {
  if (halen) return halen;
  if (gehaald && nu - gehaald < (fout ? UUR : VERS)) return Promise.resolve(false);
  return halen = (async () => {
    mappen();
    if (schijfVol(bron.map())) { fout = "De schijf van je server is bijna vol"; return false; }
    const w = wie(), conf = instelling("freshclam.conf", [`DatabaseDirectory ${lijstMap()}`, "DatabaseMirror database.clamav.net", "DNSDatabaseInfo current.cvd.clamav.net", `DatabaseOwner ${w ? "clamav" : "root"}`,
      // Proberen of de lijst werkt laadt hem nog een keer in het geheugen, naast die van de scanner.
      "TestDatabases no", "ConnectTimeout 30", "ReceiveTimeout 600", "MaxAttempts 3"]);
    try { await hulpProgramma("de lijst met virussen")(bron.freshclam, [`--config-file=${conf}`, "--stdout"], { timeout: 30 * MIN, maxBuffer: 10 * MB, env: { ...process.env, ...zonderGroepen() } }); fout = null; }
    catch (e) { fout = "De lijst met virussen was niet op te halen"; console.warn("virusscanner: de lijst ophalen lukte niet:", String((e as { stdout?: string }).stdout || (e as Error).message).trim().split("\n").at(-1)?.slice(0, 200)); }
    gehaald = nu;
    return !fout;
  })().finally(() => { halen = null; });
}

// ───────── Het programma ─────────

interface Scanner { proc: ChildProcess; pad: string; lijst: number; dood: boolean }
let scanner: Scanner | null = null, starten: Promise<Scanner> | null = null, rust: NodeJS.Timeout | undefined, bezig = 0;
export const draait = () => !!scanner && !scanner.dood;
const fail = (m: string) => Object.assign(new Error(m), { wacht: true });

export async function stop(): Promise<void> {
  clearTimeout(rust);
  const s = scanner; scanner = null; if (!s || s.dood) return;
  const weg = new Promise<void>((k) => { s.proc.once("exit", () => k()); });
  s.proc.kill("SIGTERM"); const t = setTimeout(() => s.proc.kill("SIGKILL"), 10_000); t.unref();
  await weg; clearTimeout(t);
}

/** De assistent heeft geheugen nodig en de scanner wacht alleen op een volgend bestand: dan gaat een mens voor. Waar: er kwam iets vrij. */
export async function maakRuimte(): Promise<boolean> {
  if (!draait() || bezig || starten) return false;
  await stop(); return true;
}

async function start(): Promise<Scanner> {
  // Een nieuwere lijst: opnieuw starten. Zelf laten verversen houdt de oude en de nieuwe lijst tegelijk in het geheugen.
  const at = lijst().at; if (at === null) throw fail("de lijst met virussen is er nog niet");
  if (scanner && !scanner.dood && scanner.lijst === at) return scanner;
  await stop();
  if (bron.geheugen().vrij < VRIJ_MB) throw fail("te weinig vrij geheugen");
  mappen();
  // Een socket mag maar een kort pad hebben, en de gegevensmap kan lang zijn.
  const plek = fs.mkdtempSync(path.join(os.tmpdir(), "clam-")), pad = path.join(plek, "s"), w = wie(); if (w) fs.chownSync(plek, w.uid, w.gid);
  const conf = instelling("clamd.conf", ["Foreground yes", `LocalSocket ${pad}`, "LocalSocketMode 600", ...(w ? ["User clamav"] : []), `DatabaseDirectory ${lijstMap()}`, `TemporaryDirectory ${werkMap()}`,
    "ConcurrentDatabaseReload no", "SelfCheck 0", "ExitOnOOM yes", "MaxThreads 2", "MaxQueue 4", "ReadTimeout 180", `StreamMaxLength ${MAX_BESTAND / MB}M`, `MaxFileSize ${MAX_BESTAND / MB}M`, `MaxScanSize ${2 * MAX_BESTAND / MB}M`,
    "MaxRecursion 12", "MaxFiles 5000", "MaxScanTime 120000", "PhishingScanURLs no", "HeuristicAlerts no", "DetectPUA no", "LogVerbose no"]);
  const proc = hulp(spawn(bron.clamd, [`--config-file=${conf}`], { stdio: ["ignore", "ignore", "pipe"], env: { PATH: process.env.PATH } }), "de virusscanner");
  const s: Scanner = { proc, pad, lijst: at, dood: false }; let melding = "";
  proc.stderr?.on("data", (d: Buffer) => { melding = (melding + d.toString()).slice(-500); });
  const uit = () => { s.dood = true; if (scanner === s) scanner = null; fs.rmSync(plek, { recursive: true, force: true }); };
  proc.on("exit", uit); proc.on("error", uit);
  // Pas als de lijst geladen is, komt de socket er.
  const tot = Date.now() + STARTEN;
  while (!s.dood && !fs.existsSync(pad)) { if (Date.now() > tot) { proc.kill("SIGKILL"); break; } await new Promise((k) => setTimeout(k, 200)); }
  if (s.dood || !fs.existsSync(pad)) throw fail(`de virusscanner startte niet${melding ? `: ${melding.trim().split("\n").at(-1)!.slice(0, 200)}` : ""}`);
  return (scanner = s);
}

/** Eén bestand nakijken. Geeft de naam van het virus, of null als het schoon is. Lukt het niet, dan een fout; `wacht`: het ligt aan de scanner, niet aan het bestand. */
export async function kijkNa(inhoud: () => Readable): Promise<string | null> {
  const s = await (starten ??= start().finally(() => { starten = null; }));
  clearTimeout(rust); bezig++;
  try {
    const antwoord = await vraag(s.pad, inhoud()), m = /^stream: (.+?)(?:\([0-9a-f]+:\d+\))? (FOUND|OK)$|^stream: OK$/.exec(antwoord);
    if (!m) throw new Error(antwoord.slice(0, 200) || "geen antwoord");
    return m[2] === "FOUND" ? m[1].slice(0, 120) : null;
  } catch (e) { throw s.dood ? fail("de virusscanner stopte") : e; }
  finally { if (!--bezig) { rust = setTimeout(() => void stop(), RUST); rust.unref(); } }
}

/** Het bestand in stukken over de socket, zoals clamd dat vraagt: vier bytes lengte, dan het stuk, en een nul aan het einde. */
function vraag(pad: string, bronbestand: Readable): Promise<string> {
  return new Promise((ok, mis) => {
    const c = net.connect(pad); let uit = "";
    const klaar = (e?: Error) => { bronbestand.destroy(); c.destroy(); if (uit) ok(uit.replace(/\0/g, "").trim()); else mis(e ?? new Error("geen antwoord")); };
    c.setTimeout(NAKIJKEN, () => klaar(new Error("duurde te lang")));
    c.on("data", (d) => { uit += d.toString("utf8"); if (uit.includes("\0")) klaar(); }); c.on("error", klaar); c.on("close", () => klaar());
    bronbestand.on("error", (e) => { uit = ""; klaar(e); });
    c.once("connect", async () => {
      c.write("zINSTREAM\0");
      try {
        for await (const stuk of bronbestand as AsyncIterable<Buffer>) {
          const n = Buffer.alloc(4); n.writeUInt32BE(stuk.length); c.write(n);
          if (!c.write(stuk)) await new Promise<void>((k) => { const v = () => { c.off("drain", v); c.off("close", v); k(); }; c.on("drain", v); c.on("close", v); });
          if (c.destroyed) return;
        }
        c.write(Buffer.alloc(4));
      } catch { /* komt hierboven al binnen */ }
    });
  });
}

/** ClamAV wordt niet (meer) gebruikt: het geheugen en een paar honderd MB schijf terug. */
export async function ruimOp(): Promise<void> {
  if (scanner) await stop();
  if (!halen && fs.existsSync(bron.map())) { fs.rmSync(bron.map(), { recursive: true, force: true }); gehaald = 0; fout = null; }
}
