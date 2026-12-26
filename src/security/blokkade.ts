import crypto from "node:crypto";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { db } from "../db.js";
import { privateIp, visitorKey } from "../net.js";
import { OWNER_ID } from "../users.js";
import { noteer } from "./logboek.js";

/**
 * Wie blijft aankloppen, komt er een tijd helemaal niet meer in. De limieten per onderdeel (inloggen, agenda, mailprogramma)
 * remmen één soort poging; dit telt ze bij elkaar op. Ook wie bekende lekken van andere software zoekt, zoals /wp-login.php
 * of /.env, krijgt punten: die adressen bestaan hier niet en een gewone bezoeker vraagt ze nooit op.
 *
 * Wie in de app of browser al is ingelogd merkt niets van een blokkade van zijn netwerk. Hetzelfde foute wachtwoord telt één keer, zodat een
 * telefoon met een oud wachtwoord je thuisnetwerk niet blokkeert. Alles staat in het geheugen: opnieuw starten wist het.
 */
export const DREMPEL = 15, SCAN_PUNTEN = 8, VENSTER_MS = 6 * 3600e3, MAX_BEZOEKERS = 5000;
const EERSTE_MS = 3600e3, LANGSTE_MS = 24 * 3600e3;

interface Bezoeker { punten: number; sinds: number; keer: number; tot: number; gezien: Set<string>; ip: string }
const bezoekers = new Map<string, Bezoeker>();
const zout = crypto.randomBytes(16);

const SCAN = /\.(?:php\d?|phtml|aspx?|jspx?|cgi|env|git|sql|bak|ini|ya?ml)(?:[/.?]|$)|^\/(?:\.(?!well-known)|wp-|wordpress|phpmyadmin|pma\/|cgi-bin|vendor\/|actuator|boaform|hnap1|solr\/|_ignition|telescope|server-status|manager\/html)/i;
/** Hier staan namen van je eigen bestanden in het adres; die mogen gerust op .php eindigen. */
const EIGEN = /^\/(?:api|dav|d|ical)(?:\/|$)/;
export const isScan = (url: string) => { const p = url.split("?")[0]; return !EIGEN.test(p) && SCAN.test(p); };

/** Andere servers van je cloud sturen verzoeken door en mogen dus nooit geblokkeerd raken. */
function vrij(ip: string) {
  if (privateIp(ip)) return true;
  const v4 = ip.replace(/^::ffff:(?=\d+\.)/i, "");
  try { return !!db.prepare("SELECT 1 FROM nodes WHERE status!='removed' AND (ipv4=? OR ipv6=?)").get(v4, v4); } catch { return false; }
}

/** `poging`: wat er geprobeerd is; hetzelfde nog een keer telt niet mee. */
export function strafpunt(ip: string, punten = 1, poging?: string, now = Date.now()) {
  const key = visitorKey(ip);
  let b = bezoekers.get(key);
  if (b && b.tot <= now && now - Math.max(b.sinds, b.tot) > (b.keer ? LANGSTE_MS : VENSTER_MS)) b = undefined;
  if (!b) {
    if (vrij(ip)) return;
    bezoekers.delete(key);
    if (bezoekers.size >= MAX_BEZOEKERS) bezoekers.delete(bezoekers.keys().next().value!);
    b = { punten: 0, sinds: now, keer: 0, tot: 0, gezien: new Set(), ip }; bezoekers.set(key, b);
  }
  if (poging !== undefined) {
    // Er zit een geprobeerd wachtwoord in, misschien een echt met een typefout: nooit leesbaar of snel te raden bewaren.
    const h = crypto.scryptSync(poging, zout, 12, { N: 1024, r: 8, p: 1 }).toString("base64url");
    if (b.gezien.has(h)) return;
    if (b.gezien.size < 100) b.gezien.add(h);
  }
  b.punten += punten;
  if (b.punten < DREMPEL || b.tot > now) return;
  b.tot = now + Math.min(LANGSTE_MS, EERSTE_MS * 4 ** b.keer);
  Object.assign(b, { keer: b.keer + 1, punten: 0, sinds: now });
  noteer(OWNER_ID, "geblokkeerd", { ip, detail: b.keer > 1 ? `${b.keer}e keer` : "" }, now);
}

export const geblokkeerd = (ip: string, now = Date.now()) => (bezoekers.get(visitorKey(ip))?.tot ?? 0) > now;
export const blokkades = (now = Date.now()) => [...bezoekers.values()].filter((b) => b.tot > now).map((b) => ({ ip: b.ip, tot: b.tot })).sort((a, b) => b.tot - a.tot);
export function deblokkeer() { bezoekers.clear(); }

/** Zoveel verzoeken per minuut mag een bezoeker doen die niet is ingelogd; een gedeelde map met foto's past daar ruim in. */
export const PER_MINUUT = 600;
const tellers = new Map<string, { n: number; tot: number }>();
export function teDruk(ip: string, now = Date.now()): boolean {
  if (privateIp(ip)) return false;
  const key = visitorKey(ip);
  let t = tellers.get(key);
  if (!t || t.tot <= now) {
    if (tellers.size >= MAX_BEZOEKERS) { for (const [k, v] of tellers) if (v.tot <= now) tellers.delete(k); if (tellers.size >= MAX_BEZOEKERS) tellers.delete(tellers.keys().next().value!); }
    t = { n: 0, tot: now + 60_000 }; tellers.set(key, t);
  }
  return ++t.n > PER_MINUUT;
}

export function installBlokkade(app: FastifyInstance, ingelogd: (req: FastifyRequest) => boolean) {
  app.addHook("onRequest", async (req, reply) => {
    if (isScan(req.url)) {
      strafpunt(req.ip, SCAN_PUNTEN);
      return reply.code(404).send({ error: "Niet gevonden" });
    }
    if (teDruk(req.ip) && !ingelogd(req)) return reply.code(429).header("Retry-After", "60").send({ error: "Te veel verzoeken achter elkaar. Probeer het over een minuut opnieuw." });
    if (geblokkeerd(req.ip) && !ingelogd(req)) return reply.code(429).header("Retry-After", "3600").send({ error: "Vanaf dit netwerk zijn te veel verkeerde pogingen gedaan. Probeer het later opnieuw." });
  });
}
