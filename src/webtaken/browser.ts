// taal: niet vertalen (opties voor de browser en regels voor het logboek)
/**
 * De browser waarmee je server een webtaak doet. Een hulpprogramma (Chromium zonder scherm, uit Debian) dat alleen draait zolang er een taak loopt: elke keer een
 * verse, in zijn eigen lege map, en daarna is alles weg. Hij zit in het hok (hulp/hok.c): niet bij je gegevens, niet bij de sleutels van je cloud, en
 * naar buiten alleen langs de poortwachter. Kan een server het hok niet maken, dan start er geen browser en doet je telefoon de taak.
 *
 * De browser zegt eerlijk wat hij is. Laat een website dat niet toe, dan gaan we daar niet omheen.
 */
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { Readable, Writable } from "node:stream";
import { fileURLToPath } from "node:url";
import { geheugen } from "../assistent/modellen.js";
import { config } from "../config.js";
import { hulp } from "../hulp.js";
import { hoofddomein } from "../inkoop/websites.js";
import { Lijn, VensterDicht, type Params } from "./cdp.js";
import { nooit } from "./nooit.js";
import { maakPoort, type Poort } from "./poortwachter.js";

const naast = (f: string) => fileURLToPath(new URL(`../../hulp/${f}`, import.meta.url));
/** Te vervangen in tests. */
export const bron = {
  hok: process.env.EIGEN_HOK ?? naast("hok"), browser: process.env.EIGEN_BROWSER ?? "/usr/bin/chromium-headless-shell", robot: naast("webtaak-robot.js"),
  geheugen, map: () => path.join(config.dataDir, "tmp", "webtaken"),
};
/** Een inlogpagina vraagt zo'n 165 MB en een zware website 350 (gemeten op 29-12-2026). Daarnaast moet je cloud zelf ruimte houden. */
export const NODIG_MB = 1700;
const VRIJ_MB = 550, MAX_MB = 750, MAX_BESTAND = 50 * 1024 ** 2, MAX_SAMEN = 200 * 1024 ** 2;

export type Nee = "ontbreekt" | "slot" | "geheugen";
let proef: { nee: Nee | null; op: number } | null = null;
/** Waarom deze server geen webtaken kan doen, of null als het kan. */
export function kanNiet(nu = Date.now()): Nee | null {
  if (!fs.existsSync(bron.hok) || !fs.existsSync(bron.browser)) return "ontbreekt";
  if (bron.geheugen().totaal < NODIG_MB) return "geheugen";
  // Het hok proberen met een programma dat niets doet: kan deze server het, en is er echt niets te lezen?
  if (!proef || nu - proef.op > (proef.nee ? 10 : 24 * 60) * 60_000) {
    const r = spawnSync(bron.hok, [os.tmpdir(), "1", "/bin/true"], { timeout: 5_000, encoding: "utf8", env: {} });
    proef = { nee: r.status === 0 ? null : "slot", op: nu }; if (proef.nee) console.warn("webtaken: het hok voor de browser werkt hier niet:", (r.stderr || r.error?.message || `uitgang ${r.status}`).trim().slice(0, 200));
  }
  return proef.nee;
}
export const krap = () => bron.geheugen().vrij < VRIJ_MB;

/** Wat er misging, in een vast woord (opslag.ts, REDENEN). */
export class Mis extends Error { constructor(readonly reden: string, tekst = reden) { super(tekst); } }

export interface Koekje { name: string; value: string; domain: string; path: string; expires: number; httpOnly: boolean; secure: boolean; session?: boolean; sameSite?: string; partitionKey?: unknown }
export interface Sessie { koekjes: Koekje[]; opslag: Record<string, { l: Record<string, string>; s: Record<string, string> }> }
export interface Stand { url: string; titel: string; klaar: boolean; aanmelden: boolean; mens: boolean; maat: number }
export interface Opgehaald { naam: string; pad: string; grootte: number }
interface Blad { target: string; sessie: string; frame: string; van?: string; wereld?: number }

const slaap = (ms: number) => new Promise<void>((k) => setTimeout(k, ms));
/** Gegevens als stukje code: ook tekens die in een pagina iets betekenen, blijven gewoon tekst. */
const alsCode = (o: unknown) => JSON.stringify(o).replace(/[<>/\u2028\u2029]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`);

/** Deed deze opdracht het venster zelf dicht ("Sluiten"), dan is hij gewoon gelukt. */
const sloot = (e: unknown) => e instanceof VensterDicht && e.aangekomen;
/** Wat de robot één keer mag doen: nog een keer proberen zou op de pagina eronder klikken. */
const DOET = new Set(["klik", "vul", "kies"]);

export class Browser {
  private bladen: Blad[] = []; private klok?: NodeJS.Timeout; private halen = new Map<string, { naam: string; grootte: number; af: boolean }>();
  private gestopt = false; private bezocht = new Set<string>();
  /** Waarom de browser zelf stopte. */
  reden = "";
  /** Klaar opgehaalde bestanden, op volgorde. */
  bestanden: Opgehaald[] = [];
  /** Hoeveel er bezig of klaar zijn: zo is te zien of een tik iets ophaalde. */
  begonnen = 0;
  /** Een vraag van de website zelf ("Weet je het zeker?"). Zonder `vraag` is het antwoord nee. */
  vraag?: (tekst: string) => boolean | Promise<boolean>;
  /** Een ander adres in beeld; gooi of geef een vast woord terug om te stoppen. */
  naar?: (host: string) => string | null;
  beeld?: (jpeg: string) => void;

  private constructor(private proc: ChildProcess, private lijn: Lijn, private poort: Poort, private map: string, readonly maat: { breed: number; hoog: number }) {}

  static async start(o: { breed?: boolean; eigen?: string[]; sessie?: Sessie | null } = {}): Promise<Browser> {
    if (kanNiet()) throw new Mis("server"); if (krap()) throw new Mis("geheugen");
    fs.mkdirSync(bron.map(), { recursive: true, mode: 0o700 });
    const map = fs.mkdtempSync(path.join(bron.map(), "b-")), poort = await maakPoort(o.eigen), maat = o.breed ? { breed: 1280, hoog: 800 } : { breed: 412, hoog: 780 };
    fs.mkdirSync(path.join(map, "neer"));
    const proc = hulp(spawn(bron.hok, [map, String(poort.poort), bron.browser, "--headless", "--no-sandbox", "--remote-debugging-pipe", `--user-data-dir=${path.join(map, "profiel")}`, `--proxy-server=http://127.0.0.1:${poort.poort}`,
      "--proxy-bypass-list=<-loopback>", "--force-webrtc-ip-handling-policy=disable_non_proxied_udp", "--disable-gpu", "--disable-dev-shm-usage", "--disable-background-networking", "--disable-component-update", "--disable-domain-reliability",
      "--disable-sync", "--disable-extensions", "--disable-breakpad", "--no-first-run", "--no-default-browser-check", "--mute-audio", "--lang=nl-NL", "--disable-features=Translate,OptimizationHints,MediaRouter,DialMediaRouteProvider",
      `--window-size=${maat.breed},${maat.hoog}`, "--js-flags=--max-old-space-size=384", "about:blank"],
    { stdio: ["ignore", "ignore", "pipe", "pipe", "pipe"], detached: true, env: { HOME: map, TMPDIR: map, PATH: "/usr/bin:/bin", LANG: "nl_NL.UTF-8", TZ: process.env.TZ } }), "de browser voor webtaken");
    let log = ""; proc.stderr?.on("data", (d: Buffer) => { log = (log + d.toString()).slice(-1000); });
    const lijn = new Lijn(proc.stdio[3] as Writable, proc.stdio[4] as Readable), b = new Browser(proc, lijn, poort, map, maat);
    const uit = () => { lijn.sluit(); void b.stop(); }; proc.once("exit", uit); proc.once("error", uit);
    try { await b.begin(o.sessie ?? null); return b; }
    catch (e) { await b.stop(); if (!/^\s*$/.test(log)) console.warn("webtaken: de browser startte niet:", log.trim().split("\n").at(-1)!.slice(0, 300)); throw e instanceof Mis ? e : new Mis(b.reden || "server", (e as Error).message); }
  }

  private async begin(sessie: Sessie | null) {
    const l = this.lijn;
    l.bij("Target.targetCreated", (p) => { const t = p.targetInfo as { targetId: string; type: string; openerId?: string }; if (t.type === "page" && t.openerId && this.bladen.some((b) => b.target === t.openerId)) void this.pak(t.targetId, t.openerId).catch(() => {}); });
    l.bij("Target.targetDestroyed", (p) => { const was = this.blad?.target; this.bladen = this.bladen.filter((b) => b.target !== p.targetId); if (was === p.targetId && this.blad) void this.kijk(this.blad).catch(() => {}); });
    l.bij("Browser.downloadWillBegin", (p) => { this.begonnen++; this.halen.set(String(p.guid), { naam: String(p.suggestedFilename || "bestand"), grootte: 0, af: false }); });
    l.bij("Browser.downloadProgress", (p) => this.voortgang(p as { guid: string; state: string; receivedBytes: number; totalBytes: number }));
    l.bij("Page.screencastFrame", (p, s) => { void l.stuur("Page.screencastFrameAck", { sessionId: p.sessionId }, s).catch(() => {}); if (s === this.blad?.sessie) this.beeld?.(String(p.data)); });
    l.bij("Page.javascriptDialogOpening", (p, s) => void this.dialoog(p, s));
    l.bij("Network.requestWillBeSent", (p, s) => { if (p.type === "Document" && s === this.blad?.sessie && p.frameId === this.blad?.frame) this.gaat((p.request as { url: string }).url); });
    await l.stuur("Browser.getVersion", {}, undefined, 30_000);
    await l.stuur("Browser.setDownloadBehavior", { behavior: "allowAndName", downloadPath: path.join(this.map, "neer"), eventsEnabled: true });
    await l.stuur("Target.setDiscoverTargets", { discover: true });
    if (sessie?.koekjes.length) await l.stuur("Storage.setCookies", { cookies: sessie.koekjes.map(({ session, expires, ...k }) => ({ ...k, ...(session || expires < 0 ? {} : { expires }) })) }).catch(() => {});
    this.opslag = sessie?.opslag ?? {};
    const er = (await l.stuur<{ targetInfos: { targetId: string; type: string }[] }>("Target.getTargets")).targetInfos.find((t) => t.type === "page");
    await this.pak(er?.targetId ?? (await l.stuur<{ targetId: string }>("Target.createTarget", { url: "about:blank" })).targetId);
    this.klok = setInterval(() => { if (this.verbruik() > MAX_MB) { this.reden = "geheugen"; void this.stop(); } }, 1_000); this.klok.unref();
  }
  private opslag: Sessie["opslag"] = {};
  private get blad(): Blad | undefined { return this.bladen.at(-1); }

  /** Een nieuw venster van de website wordt de pagina waar we op werken, tot het weer dichtgaat. */
  private async pak(target: string, van?: string) {
    const l = this.lijn, { sessionId: s } = await l.stuur<{ sessionId: string }>("Target.attachToTarget", { targetId: target, flatten: true });
    await Promise.all([l.stuur("Page.enable", {}, s), l.stuur("Network.enable", { maxTotalBufferSize: 0, maxResourceBufferSize: 0 }, s),
      l.stuur("Emulation.setDeviceMetricsOverride", { width: this.maat.breed, height: this.maat.hoog, deviceScaleFactor: this.maat.breed > 600 ? 1 : 1.5, mobile: this.maat.breed < 600 }, s), l.stuur("Emulation.setTouchEmulationEnabled", { enabled: false }, s)]);
    // Waar een website iets onthoudt buiten de koekjes om: alleen terugzetten zolang er nog niets staat.
    if (Object.keys(this.opslag).length) await l.stuur("Page.addScriptToEvaluateOnNewDocument", { worldName: "wt-opslag", source: `(() => { try { const o = ${alsCode(this.opslag)}[location.origin]; if (!o || localStorage.length || sessionStorage.length) return; for (const k in o.l) localStorage.setItem(k, o.l[k]); for (const k in o.s) sessionStorage.setItem(k, o.s[k]); } catch {} })()` }, s);
    const { frameTree } = await l.stuur<{ frameTree: { frame: { id: string; url: string } } }>("Page.getFrameTree", {}, s), b: Blad = { target, sessie: s, frame: frameTree.frame.id, van };
    this.bladen.push(b); if (van) this.gaat(frameTree.frame.url); await this.kijk(b);
  }
  private async kijk(b: Blad) { if (this.beeld) await this.lijn.stuur("Page.startScreencast", { format: "jpeg", quality: 60, maxWidth: Math.round(this.maat.breed * (this.maat.breed > 600 ? 1 : 1.5)), maxHeight: Math.round(this.maat.hoog * (this.maat.breed > 600 ? 1 : 1.5)) }, b.sessie); }
  /** Meekijken: `beeld` krijgt bij elke verandering een nieuw plaatje. */
  async toon(f: (jpeg: string) => void) { this.beeld = f; if (this.blad) await this.kijk(this.blad); }

  private gaat(url: string) {
    let u: URL; try { u = new URL(url); } catch { return; } if (!/^https?:$/.test(u.protocol)) return;
    this.bezocht.add(u.hostname); const r = nooit(u.hostname) ? "verboden" : this.naar?.(u.hostname);
    if (r) { this.reden = r; void this.lijn.stuur("Page.stopLoading", {}, this.blad?.sessie).catch(() => {}); }
  }
  private async dialoog(p: Params, s?: string) {
    const soort = String(p.type), ja = soort === "alert" || soort === "beforeunload" ? true : await Promise.resolve(this.vraag?.(String(p.message ?? "").slice(0, 300)) ?? false).catch(() => false);
    await this.lijn.stuur("Page.handleJavaScriptDialog", { accept: ja }, s).catch(() => {});
  }
  private voortgang(p: { guid: string; state: string; receivedBytes: number; totalBytes: number }) {
    const h = this.halen.get(p.guid); if (!h || h.af) return; h.grootte = Math.max(p.receivedBytes, p.totalBytes); h.af = p.state !== "inProgress";
    if (h.grootte > MAX_BESTAND || [...this.halen.values()].reduce((n, x) => n + x.grootte, 0) > MAX_SAMEN) { h.af = true; this.reden = "groot"; void this.lijn.stuur("Browser.cancelDownload", { guid: p.guid }).catch(() => {}); return; }
    const pad = path.join(this.map, "neer", p.guid); if (p.state === "completed" && fs.existsSync(pad)) this.bestanden.push({ naam: h.naam, pad, grootte: fs.statSync(pad).size });
  }
  haaltOp = () => [...this.halen.values()].some((h) => !h.af);

  private verbruik(): number {
    let kb = 0, gedeeld = 0;
    try {
      for (const d of fs.readdirSync("/proc")) {
        if (!/^\d+$/.test(d)) continue;
        try {
          const st = fs.readFileSync(`/proc/${d}/stat`, "utf8"); if (Number(st.slice(st.lastIndexOf(")") + 2).split(" ")[2]) !== this.proc.pid) continue;
          const s = fs.readFileSync(`/proc/${d}/status`, "utf8"), van = (k: string) => Number(new RegExp(`^${k}:\\s+(\\d+)`, "m").exec(s)?.[1] ?? 0); kb += van("RssAnon") + van("RssShmem"); gedeeld = Math.max(gedeeld, van("RssFile"));
        } catch { /* net gestopt */ }
      }
    } catch { return 0; }
    return (kb + gedeeld) / 1024;
  }

  // ───────── Wat iemand (of een stap) doet ─────────

  private leeft() { if (this.reden) throw new Mis(this.reden); if (this.gestopt || !this.blad) throw new Mis("gestopt"); return this.blad; }
  /** Een functie van de robot (hulp/webtaak-robot.js), in zijn eigen wereld: de website ziet hem niet en kan er niet aan zitten. */
  async robot<T>(naam: string, ...a: unknown[]): Promise<T> {
    for (let keer = 0; ; keer++) {
      const b = this.leeft(); let doet = false;
      try {
        if (b.wereld === undefined) {
          const w = (await this.lijn.stuur<{ executionContextId: number }>("Page.createIsolatedWorld", { frameId: b.frame, worldName: "wt" }, b.sessie)).executionContextId;
          await this.lijn.stuur("Runtime.evaluate", { contextId: w, expression: fs.readFileSync(bron.robot, "utf8") }, b.sessie); b.wereld = w;
        }
        doet = DOET.has(naam);
        const r = await this.lijn.stuur<{ result: { value?: string }; exceptionDetails?: { exception?: { description?: string }; text: string } }>("Runtime.evaluate", { contextId: b.wereld, userGesture: true, returnByValue: true, expression: `__wt.${naam}(${a.map((x) => JSON.stringify(x ?? null)).join(",")})` }, b.sessie);
        if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text);
        return JSON.parse(r.result.value ?? "null") as T;
      } catch (e) { b.wereld = undefined; if (doet && sloot(e)) return { ok: true } as T; this.leeft(); if (keer >= 4) throw e; await slaap(200 * (keer + 1)); } // de pagina ververste er net onder vandaan
    }
  }
  stand = () => this.robot<Stand>("stand");
  async ga(url: string) {
    const b = this.leeft(), r = await this.lijn.stuur<{ errorText?: string }>("Page.navigate", { url }, b.sessie, 45_000); this.leeft();
    // Een pdf als adres: dan is er geen pagina, maar wel een bestand.
    if (r.errorText && r.errorText !== "net::ERR_ABORTED") throw new Mis("website", r.errorText);
  }
  async terug() { const b = this.leeft(), h = await this.lijn.stuur<{ currentIndex: number; entries: { id: number }[] }>("Page.getNavigationHistory", {}, b.sessie), e = h.entries[h.currentIndex - 1]; if (e) await this.lijn.stuur("Page.navigateToHistoryEntry", { entryId: e.id }, b.sessie); }
  /** Wachten tot de pagina binnen is en niet meer verandert. */
  async rust(ms = 15_000): Promise<Stand> {
    const eind = Date.now() + ms; let vorig = -1, stil = 0;
    for (;;) {
      const s = await this.stand(); stil = s.klaar && s.maat === vorig ? stil + 1 : 0; vorig = s.maat;
      if (stil >= 2 || Date.now() > eind) return s; await slaap(250);
    }
  }
  async tik(x: number, y: number) {
    // Een vraag van de website ("Weet je het zeker?") houdt de tik op tot er een antwoord is.
    const b = this.leeft(), m = (type: string, extra = {}) => this.lijn.stuur("Input.dispatchMouseEvent", { type, x, y, ...extra }, b.sessie, 330_000);
    await m("mouseMoved"); await this.paar(() => m("mousePressed", { button: "left", clickCount: 1 }), () => m("mouseReleased", { button: "left", clickCount: 1 }));
  }
  /** Indrukken en loslaten. Ging het venster daardoor dicht, dan is het gelukt en valt er niets meer los te laten. */
  private async paar(neer: () => Promise<unknown>, los: () => Promise<unknown>) {
    try { await neer(); } catch (e) { if (sloot(e)) return; throw e; }
    await los().catch((e) => { if (!(e instanceof VensterDicht)) throw e; });
  }
  async rol(x: number, y: number, dy: number) { await this.lijn.stuur("Input.dispatchMouseEvent", { type: "mouseWheel", x, y, deltaX: 0, deltaY: dy }, this.leeft().sessie); }
  /** Typen in het veld waar de muis net op tikte, in plaats van wat er stond. */
  async typ(tekst: string, wis = true) {
    const s = this.leeft().sessie; if (wis) await this.toets("a", 2);
    await this.lijn.stuur("Input.insertText", { text: tekst }, s);
  }
  async toets(key: string, modifiers = 0) {
    const s = this.leeft().sessie, code = { Enter: 13, Backspace: 8, Tab: 9, a: 65 }[key] ?? 0, o = { key, code: key === "a" ? "KeyA" : key, windowsVirtualKeyCode: code, modifiers, ...(key === "Enter" ? { text: "\r" } : {}), ...(modifiers ? { commands: ["selectAll"] } : {}) };
    await this.paar(() => this.lijn.stuur("Input.dispatchKeyEvent", { type: key === "Enter" ? "keyDown" : "rawKeyDown", ...o }, s, 330_000), () => this.lijn.stuur("Input.dispatchKeyEvent", { type: "keyUp", ...o, text: undefined }, s));
  }

  /** Waar je bent ingelogd: alleen van de websites die in beeld waren, niet van advertenties en meetbureaus. */
  async sessie(): Promise<Sessie> {
    const b = this.leeft(), mag = new Set([...this.bezocht].map(hoofddomein)), { cookies } = await this.lijn.stuur<{ cookies: Koekje[] }>("Storage.getCookies");
    const opslag = { ...this.opslag };
    const r = await this.lijn.stuur<{ result: { value?: string } }>("Runtime.evaluate", { returnByValue: true, expression: "JSON.stringify([location.origin, { l: { ...localStorage }, s: { ...sessionStorage } }])" }, b.sessie).catch(() => null);
    if (r?.result.value && r.result.value.length < 300_000) { const [van, wat] = JSON.parse(r.result.value) as [string, Sessie["opslag"][string]]; if (/^https?:/.test(van)) opslag[van] = wat; }
    return { opslag, koekjes: cookies.filter((k) => mag.has(hoofddomein(k.domain.replace(/^\./, "")))).map(({ name, value, domain, path: p, expires, httpOnly, secure, session, sameSite, partitionKey }) => ({ name, value, domain, path: p, expires, httpOnly, secure, session, ...(sameSite ? { sameSite } : {}), ...(partitionKey ? { partitionKey } : {}) })) };
  }
  hosts = () => [...new Set([...this.bezocht].map(hoofddomein))];

  async stop(): Promise<void> {
    if (this.gestopt) return; this.gestopt = true; clearInterval(this.klok); this.lijn.sluit();
    // De hele groep: de browser bestaat uit een paar programma's.
    if (this.proc.pid) { const weg = this.proc.exitCode !== null || this.proc.signalCode ? Promise.resolve() : new Promise<void>((k) => { this.proc.once("exit", () => k()); }); try { process.kill(-this.proc.pid, "SIGKILL"); } catch { /* al weg */ } await Promise.race([weg, slaap(3_000)]); }
    await this.poort.sluit().catch(() => {}); fs.rmSync(this.map, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
  }
}
/** Resten van een cloud die midden in een taak stopte. */
export function ruimResten() { if (fs.existsSync(bron.map())) fs.rmSync(bron.map(), { recursive: true, force: true }); }
