/**
 * De voordeur voor mailprogramma's: lezen (993) en versturen (465).
 *
 * Met twee dataservers achter één naam komt een mailprogramma geregeld bij de reserve uit, en die mag niets wijzigen. De reserve geeft zo'n
 * verbinding daarom door aan de hoofdcloud. Hij kijkt er niet in: de versleuteling loopt van het programma tot de hoofdcloud, die hetzelfde
 * soort certificaat heeft. Ervoor zet hij één regel met het adres van de bezoeker, ondertekend, zodat limieten en blokkades voor de bezoeker
 * tellen en niemand van buiten zo'n regel kan maken.
 *
 * Een mailprogramma stuurt altijd zelf de eerste bytes (het begin van TLS). Die lezen we om te zien of zo'n regel erbij zit.
 */
import crypto from "node:crypto";
import net from "node:net";
import { FEATURES } from "../cluster/updates.js";
import { runtime } from "../cluster/runtime.js";
import { config } from "../config.js";
import { geblokkeerd } from "../security/blokkade.js";
import { perBezoeker } from "../security/verbindingen.js";
import { door } from "../stroom.js";

export const VOORDEUR_FEATURE = "mail-voordeur-v1";
FEATURES.push(VOORDEUR_FEATURE);

const MERK = "EIGEN-DOOR ", REGEL_MAX = 200, EERSTE_MS = 15_000, GELDIG_MS = 5 * 60_000, MAX_DOOR = 400;
const teken = (poort: number, ip: string, op: string) => crypto.createHmac("sha256", config.sessionSecret).update(`voordeur:${poort}:${ip}:${op}`).digest("base64url");
export const maakRegel = (poort: number, ip: string, op = String(Date.now())) => `${MERK}${ip} ${op} ${teken(poort, ip, op)}\r\n`;
/** Het adres van de bezoeker, of null als de regel niet van een server van deze cloud komt. */
export function leesRegel(poort: number, regel: string, nu = Date.now()): string | null {
  const [ip = "", op = "", sig = "", rest] = regel.slice(MERK.length).trimEnd().split(" ");
  if (rest !== undefined || !net.isIP(ip) || !(Math.abs(nu - Number(op)) < GELDIG_MS)) return null;
  const a = Buffer.from(sig), b = Buffer.from(teken(poort, ip, op));
  return a.length === b.length && crypto.timingSafeEqual(a, b) ? ip : null;
}

/** Leest het begin van een verbinding. Wat van het programma zelf is, gaat terug; de regel van de andere server niet. */
function begin(sock: net.Socket, poort: number): Promise<{ ip: string; door: boolean } | null> {
  return new Promise((klaar) => {
    let buf = Buffer.alloc(0);
    const uit = (r: { ip: string; door: boolean } | null) => { sock.off("readable", lees); sock.off("close", weg); sock.setTimeout(0); sock.off("timeout", weg); klaar(r); };
    const weg = () => uit(null);
    const lees = () => {
      for (let c: Buffer | null; (c = sock.read() as Buffer | null) !== null;) buf = Buffer.concat([buf, c]);
      if (!buf.length) return;
      const merk = buf.subarray(0, MERK.length).toString("latin1");
      if (!MERK.startsWith(merk)) { sock.unshift(buf); return uit({ ip: sock.remoteAddress ?? "", door: false }); }
      const eind = buf.indexOf("\n");
      if (eind < 0) { if (buf.length > REGEL_MAX) weg(); return; } // de rest van de regel komt nog
      const ip = leesRegel(poort, buf.subarray(0, eind + 1).toString("latin1")), rest = buf.subarray(eind + 1);
      if (rest.length) sock.unshift(rest);
      uit(ip ? { ip, door: true } : null);
    };
    sock.on("readable", lees); sock.on("close", weg); sock.setTimeout(EERSTE_MS, weg);
  });
}

/** De hoofdcloud, als dat een andere server is die dit ook kent. */
function hoofd(): string | null {
  if (!runtime.enabled || runtime.isLeader() || runtime.featureMissing(VOORDEUR_FEATURE)) return null;
  try { return new URL(runtime.leaderApiUrl() ?? "").hostname.replace(/^\[|\]$/g, "") || null; } catch { return null; }
}

export interface Voordeur { server: net.Server; close: () => void }
/** Luistert op `poort`. `binnen` krijgt elke verbinding die hier hoort, met het adres van wie er echt aanklopt. */
export function openVoordeur(o: { poort: number; host?: string; naam: string; binnen: (sock: net.Socket, ip: string) => void; ronde?: number }): Voordeur {
  const doorgegeven = new Map<net.Socket, string>(), hier = new Set<net.Socket>(), past = perBezoeker(40), stil = perBezoeker(40); // stil: nog niets gezegd
  const server = net.createServer(async (sock) => {
    sock.on("error", () => {}); // een programma dat ineens weg is, is geen fout
    const echt = sock.remoteAddress ?? "";
    if (geblokkeerd(echt) || !stil.erbij(sock, echt)) return void sock.destroy();
    const b = await begin(sock, (server.address() as net.AddressInfo | null)?.port ?? o.poort);
    stil.dicht(sock);
    if (!b || sock.destroyed) return void sock.destroy();
    const doel = b.door ? null : hoofd(); // nooit twee keer door: tijdens een wissel wijzen twee servers soms naar elkaar
    if (!doel) { hier.add(sock); sock.on("close", () => hier.delete(sock)); return o.binnen(sock, b.ip); }
    if (doorgegeven.size >= MAX_DOOR || !past.erbij(sock, b.ip)) return void sock.destroy();
    doorgegeven.set(sock, doel);
    const poort = (server.address() as net.AddressInfo).port, naar = net.connect({ host: doel, port: poort, timeout: 10_000 });
    sock.on("close", () => { doorgegeven.delete(sock); past.dicht(sock); naar.destroySoon(); });
    naar.on("error", () => sock.destroy()); naar.on("close", () => sock.destroySoon()); // eerst nog afgeven wat er al was
    naar.once("timeout", () => naar.destroy());
    naar.once("connect", () => {
      naar.setTimeout(0); naar.setNoDelay(true); sock.setNoDelay(true); naar.setKeepAlive(true, 60_000); sock.setKeepAlive(true, 60_000);
      naar.write(maakRegel(poort, b.ip)); door(sock, naar); door(naar, sock);
    });
  });
  // Is een andere server de hoofdcloud geworden, dan verbinden programma's opnieuw en komen ze daar uit. Even wachten: een korte aarzeling telt niet.
  let anders = 0;
  const timer = setInterval(() => {
    const doel = hoofd();
    for (const [s, was] of doorgegeven) if (doel !== was && (doel || runtime.isLeader())) s.destroy();
    if (!doel) anders = 0; else if (++anders >= 2) for (const s of hier) s.destroy();
  }, o.ronde ?? 5000);
  timer.unref(); server.on("close", () => clearInterval(timer));
  server.maxConnections = 1000;
  server.on("error", (e) => console.error(`${o.naam}:`, e.message));
  server.listen(o.poort, o.host ?? "0.0.0.0");
  return { server, close: () => { clearInterval(timer); server.close(); for (const s of [...hier, ...doorgegeven.keys()]) s.destroy(); } };
}
