import type { FastifyInstance } from "fastify";
import { requireAuth, uid } from "../auth.js";
import { integer, list, object, string } from "../apiContract.js";
import { mailVast } from "../bewaartermijn/vast.js";
import { leesLokaal } from "../blobs.js";
import { runtime } from "../cluster/runtime.js";
import { db, getSetting, setSetting } from "../db.js";
import { getUser } from "../users.js";
import { kanVersturen } from "../postvakken/toegang.js";
import { haalOp, veiligAdres } from "../veiligophalen.js";
import { enqueueMail } from "./outbox.js";
import { mailOutOpen } from "./slot.js";
import { forgetSnooze } from "./snooze.js";

/**
 * Nieuwsbrieven afmelden en afzenders blokkeren.
 *
 * Een nieuwsbrief zegt zelf hoe je je afmeldt, in de kopregels List-Unsubscribe (RFC 2369) en List-Unsubscribe-Post (RFC 8058).
 * Ontbreken die, dan zoeken we de afmeldlink onderaan de tekst. Dat lezen gebeurt op de achtergrond, ook voor de mail van het
 * afgelopen jaar. Er gaat pas iets naar de afzender als jij op Afmelden tikt.
 *
 * Mail van een geblokkeerde afzender gaat gelezen naar de prullenbak (mail/regels.ts), dus zonder melding en terug te halen.
 */
export const NIEUWS_FEATURE = "nieuwsbrieven-v1";
const mag = () => !runtime.featuresBlocked() && !runtime.featureMissing(NIEUWS_FEATURE);
const fout = (tekst: string, statusCode = 400) => Object.assign(new Error(tekst), { statusCode });
function eis() { if (!mag()) throw fout("Je servers worden nog bijgewerkt. Dit kan zodra alle dataservers de nieuwste versie draaien.", 409); }

// ───────── Herkennen ─────────

export interface Afmelden { web: string | null; mail: string | null; klik: boolean }
const isWeb = (s: string) => { try { return s.length <= 4000 && !!veiligAdres(s); } catch { return false; } };

/** De kopregels van een bericht, met vervolgregels aan elkaar. */
function kop(raw: Buffer): Map<string, string> {
  const grens = raw.subarray(0, 256 * 1024).toString("latin1"), eind = grens.search(/\r?\n\r?\n/), uit = new Map<string, string>();
  for (const regel of (eind < 0 ? grens : grens.slice(0, eind)).replace(/\r?\n[ \t]+/g, " ").split(/\r?\n/)) {
    const i = regel.indexOf(":"); if (i > 0) { const naam = regel.slice(0, i).toLowerCase(); if (!uit.has(naam)) uit.set(naam, regel.slice(i + 1).trim()); }
  }
  return uit;
}
const AFMELD = /afmeld|uitschrijv|schrijf (?:je|u) uit|unsubscri|opt[- ]?out/i;
/** De laatste link in de tekst die over afmelden gaat. */
function linkIn(html: string): string | null {
  let gevonden: string | null = null;
  for (const stuk of html.slice(-300_000).split(/<a\s/i).slice(1)) {
    const adres = /^[^>]{0,2000}?href\s*=\s*["'](https?:\/\/[^"'<>\s]+)["']/i.exec(stuk.slice(0, 6000))?.[1]; if (!adres) continue;
    const begin = stuk.indexOf(">") + 1, eind = stuk.search(/<\/a/i);
    if (AFMELD.test(stuk.slice(begin, Math.min(eind < 0 ? begin + 300 : eind, begin + 2000)))) gevonden = adres.replace(/&amp;/g, "&");
  }
  return gevonden && isWeb(gevonden) ? gevonden : null;
}
export function afmeldenUit(raw: Buffer, html: string | null): Afmelden | null {
  const k = kop(raw), lijst = (k.get("list-unsubscribe") ?? "").slice(0, 20_000), manieren = [...lijst.matchAll(/<([^<>]+)>/g)].map((m) => m[1].replace(/\s/g, ""));
  const web = manieren.find((m) => /^https?:/i.test(m) && isWeb(m)) ?? null, mail = manieren.find((m) => /^mailto:[^@?]+@[^@?]+/i.test(m) && m.length <= 2000) ?? null;
  if (web || mail) return { web, mail, klik: !!web && /List-Unsubscribe\s*=\s*One-Click/i.test(k.get("list-unsubscribe-post") ?? "") };
  // Een antwoord of doorgestuurde nieuwsbrief is er zelf geen.
  if (!html || k.has("in-reply-to") || k.has("references") || /^\s*(?:re|fw|fwd|antw|doorst)\s*:/i.test(k.get("subject") ?? "")) return null;
  const link = linkIn(html);
  return link ? { web: link, mail: null, klik: false } : null;
}

const JAAR = 366 * 86400_000, STAND = "nieuwsbrieven_gelezen";
let bezig = false;
/** Leest nieuwe mail, en daarna terug tot een jaar geleden. Geeft hoeveel berichten er bekeken zijn. */
export async function leesNieuwsbrieven(budget = 2000): Promise<number> {
  if (bezig || !runtime.isLeader() || !mag()) return 0;
  bezig = true;
  try {
    const hoogste = (db.prepare("SELECT MAX(id) FROM messages").pluck().get() as number | null) ?? 0;
    const s = JSON.parse(getSetting(STAND) ?? "null") as { hoog: number; laag: number } | null, stand = s ? { hoog: Math.min(s.hoog, hoogste), laag: s.laag } : { hoog: hoogste, laag: hoogste + 1 };
    if (s && stand.hoog === hoogste && !stand.laag) return 0;
    const eind = Date.now() + budget, zet: [number, number, Afmelden][] = []; let n = 0;
    // Zoeken gaat helemaal uit de index. De datum staat in de tabel achter de tekst van het bericht: na een grote import las dit alle mail in één keer,
    // en stond de cloud zo lang stil dat de andere server het overnam, waarna het daar opnieuw begon.
    const WELKE = "SELECT id FROM messages INDEXED BY messages_folder_date WHERE folder NOT IN ('sent','drafts','spam') AND date > ?";
    const bericht = db.prepare("SELECT id, user_id, raw_path, body_html FROM messages WHERE id = ?");
    const lees = async (id: number) => {
      n++;
      const r = bericht.get(id) as { id: number; user_id: number; raw_path: string | null; body_html: string | null } | undefined;
      if (!r) return;
      const raw = r.raw_path ? await leesLokaal(r.raw_path, { stil: true }).catch(() => null) : null, a = raw && afmeldenUit(raw, r.body_html);
      if (a) zet.push([r.id, r.user_id, a]);
    };
    const sinds = Date.now() - JAAR, stap = 200;
    let klaar = true;
    for (const id of db.prepare(`${WELKE} AND id > ? ORDER BY id LIMIT ${stap}`).pluck().all(sinds, stand.hoog) as number[]) { if (Date.now() > eind) { klaar = false; break; } await lees(id); stand.hoog = id; }
    if (klaar && n < stap) {
      stand.hoog = hoogste;
      const oud = db.prepare(`${WELKE} AND id < ? ORDER BY id DESC LIMIT ${stap}`).pluck().all(sinds, stand.laag) as number[];
      if (!oud.length) stand.laag = 0;
      for (const id of oud) { if (Date.now() > eind) break; await lees(id); stand.laag = id; }
    }
    if (!runtime.isLeader()) return 0;
    db.transaction(() => {
      // Alleen als het bericht er nog is.
      const erin = db.prepare("INSERT OR REPLACE INTO mail_lijst (message_id,user_id,web,mail,klik) SELECT id,user_id,?,?,? FROM messages WHERE id=? AND user_id=?");
      for (const [id, wie, a] of zet) erin.run(a.web, a.mail, Number(a.klik), id, wie);
      setSetting(STAND, JSON.stringify(stand));
    })();
    return n;
  } finally { bezig = false; }
}

// ───────── Per afzender ─────────

type Lijst = { web: string | null; mail: string | null; klik: number };
/** Hoe afmelden hier gaat: "klik" doet de cloud, "web" opent een pagina, "mail" stuurt een bericht (alleen als mail naar buiten aanstaat). */
const manier = (l: Lijst, userId: number) => (l.klik ? "klik" : l.web ? "web" : l.mail && mailOutOpen() && kanVersturen(userId) ? "mail" : null);
const schoon = (adres: string) => adres.trim().toLowerCase();

/** Voor een geopend bericht: is het een nieuwsbrief, en wat weten we van de afzender. */
export function nieuwsbriefVan(userId: number, id: number, adres: string | null) {
  const l = db.prepare("SELECT web, mail, klik FROM mail_lijst WHERE message_id=?").get(id) as Lijst | undefined;
  const a = db.prepare("SELECT geblokkeerd, afgemeld FROM mail_afzender WHERE user_id=? AND adres=?").get(userId, adres ?? "") as { geblokkeerd: number | null; afgemeld: number | null } | undefined;
  return { nieuwsbrief: l ? { manier: manier(l, userId), web: l.klik ? null : l.web } : null, geblokkeerd: !!a?.geblokkeerd, afgemeld: a?.afgemeld ?? null };
}
/** Leeg als deze gebruiker niemand blokkeert. */
export const geblokkeerd = (userId: number) => new Set(mag() ? db.prepare("SELECT adres FROM mail_afzender WHERE user_id=? AND geblokkeerd IS NOT NULL").pluck().all(userId) as string[] : []);
export function deblokkeer(userId: number, adres: string) {
  if (!mag()) return;
  db.prepare("UPDATE mail_afzender SET geblokkeerd=NULL WHERE user_id=? AND adres=?").run(userId, schoon(adres));
  db.prepare("DELETE FROM mail_afzender WHERE user_id=? AND geblokkeerd IS NULL AND afgemeld IS NULL").run(userId);
}

/** Naar de prullenbak, met waar elk bericht vandaan kwam zodat het terug kan. */
function ruimOp(userId: number, adres: string, alleenLijst: boolean) {
  const alle = db.prepare(`SELECT id, folder FROM messages WHERE user_id=? AND lower(from_addr)=lower(?) AND from_addr=? AND folder IN ('inbox'${alleenLijst ? ",'archive'" : ""}) AND is_starred=0
    ${alleenLijst ? "AND id IN (SELECT message_id FROM mail_lijst WHERE user_id=messages.user_id)" : ""} ORDER BY id DESC LIMIT 5000`).all(userId, adres, adres) as { id: number; folder: "inbox" | "archive" }[];
  const weg = db.prepare("UPDATE messages SET folder='trash' WHERE id=?"), vast = mailVast(userId, alle.map((r) => r.id)), rijen = alle.filter((r) => !vast.has(r.id));
  for (const r of rijen) { weg.run(r.id); forgetSnooze(r.id); }
  return { inbox: rijen.filter((r) => r.folder === "inbox").map((r) => r.id), archive: rijen.filter((r) => r.folder === "archive").map((r) => r.id) };
}

async function meldAf(userId: number, id: number) {
  const m = db.prepare("SELECT m.from_addr, m.from_name, l.web, l.mail, l.klik FROM messages m JOIN mail_lijst l ON l.message_id=m.id WHERE m.id=? AND m.user_id=?").get(id, userId) as (Lijst & { from_addr: string | null; from_name: string | null }) | undefined;
  if (!m) throw fout("Bij dit bericht staat niet hoe je je afmeldt. Je kunt de afzender wel blokkeren.", 404);
  const hoe = manier(m, userId);
  if (hoe === "klik") {
    const r = await haalOp(m.web!, { formulier: "List-Unsubscribe=One-Click", max: 1024 ** 2, tijd: 15_000 }).catch(() => null);
    if (!r || r.status < 200 || r.status >= 300) throw fout("Afmelden lukte niet bij de afzender. Probeer het later nog eens, of blokkeer de afzender.", 409);
  } else if (hoe === "mail") {
    const u = new URL(m.mail!), naar = decodeURIComponent(u.pathname);
    if (!/^[^\s,;<>"]+@[^\s,;<>"]+$/.test(naar)) throw fout("Het adres om je af te melden klopt niet. Je kunt de afzender wel blokkeren.");
    await enqueueMail({ to: [naar], subject: (u.searchParams.get("subject") ?? "unsubscribe").replace(/[\r\n]/g, " ").slice(0, 500), text: (u.searchParams.get("body") ?? "unsubscribe").slice(0, 2000), auto: true }, userId);
  } else if (!hoe) throw fout("Afmelden kan hier alleen met een mail, en mail naar buiten staat uit. Je kunt de afzender wel blokkeren.", 409);
  // "web": de pagina is op het toestel geopend, hier onthouden we alleen dat je je hebt afgemeld.
  const adres = schoon(m.from_addr ?? "");
  if (adres) db.prepare("INSERT INTO mail_afzender (user_id,adres,naam,afgemeld) VALUES (?,?,?,?) ON CONFLICT(user_id,adres) DO UPDATE SET afgemeld=excluded.afgemeld").run(userId, adres, (m.from_name ?? "").slice(0, 200), Date.now());
  return { ok: true, manier: hoe };
}

const adresBody = object({ adres: string(320), naam: string(200) }, ["adres"]);
export function nieuwsbriefRoutes(app: FastifyInstance) {
  app.addHook("preHandler", requireAuth);
  app.get("/api/mail/nieuwsbrieven", async (req) => {
    const me = uid(req);
    if (!mag()) return { lijst: [], bezig: false, geblokkeerd: [] };
    const rijen = db.prepare(`SELECT m.from_addr AS adres, m.from_name AS naam, m.id, MAX(m.date) AS laatste, COUNT(*) AS aantal, SUM(m.is_read=0) AS ongelezen, SUM(m.folder IN ('inbox','archive') AND m.is_starred=0) AS op, l.web, l.mail, l.klik, a.afgemeld
      FROM mail_lijst l JOIN messages m ON m.id=l.message_id LEFT JOIN mail_afzender a ON a.user_id=m.user_id AND a.adres=m.from_addr
      WHERE l.user_id=? AND m.folder NOT IN ('trash','spam') AND m.from_addr<>'' AND a.geblokkeerd IS NULL GROUP BY m.from_addr ORDER BY aantal DESC, laatste DESC LIMIT 300`).all(me) as (Lijst & Record<string, unknown>)[];
    return {
      lijst: rijen.map(({ web, mail, klik, ...r }) => ({ ...r, manier: manier({ web, mail, klik }, me), web: klik ? null : web })),
      bezig: (JSON.parse(getSetting(STAND) ?? '{"laag":1}') as { laag: number }).laag > 0,
      geblokkeerd: db.prepare("SELECT adres, naam, geblokkeerd AS sinds FROM mail_afzender WHERE user_id=? AND geblokkeerd IS NOT NULL ORDER BY geblokkeerd DESC").all(me),
    };
  });
  app.post<{ Params: { id: string } }>("/api/mail/messages/:id/afmelden", async (req) => { eis(); return meldAf(uid(req), Number(req.params.id)); });
  app.post<{ Body: { adres: string } }>("/api/mail/nieuwsbrieven/opruimen", { schema: { body: adresBody } }, async (req) => { eis(); return { ok: true, weg: db.transaction(() => ruimOp(uid(req), schoon(req.body.adres), true))() }; });
  app.post<{ Body: { adres: string; naam?: string } }>("/api/mail/geblokkeerd", { schema: { body: adresBody } }, async (req) => {
    eis();
    const me = uid(req), adres = schoon(req.body.adres), ik = getUser(me);
    if (!/^[^\s@]+@[^\s@]+$/.test(adres)) throw fout("Dit bericht heeft geen geldig afzenderadres");
    if (ik?.address === adres) throw fout("Dit ben je zelf");
    if (geblokkeerd(me).size >= 2000) throw fout("Je kunt hooguit 2000 afzenders blokkeren");
    return { ok: true, weg: db.transaction(() => {
      db.prepare("INSERT INTO mail_afzender (user_id,adres,naam,geblokkeerd) VALUES (?,?,?,?) ON CONFLICT(user_id,adres) DO UPDATE SET geblokkeerd=excluded.geblokkeerd").run(me, adres, (req.body.naam ?? "").trim(), Date.now());
      return ruimOp(me, adres, false);
    })() };
  });
  // Weer toelaten, en wat bij het blokkeren of opruimen is weggehaald terugzetten.
  const ids = list(integer(1), 5000);
  app.post<{ Body: { adres?: string; inbox?: number[]; archive?: number[] } }>("/api/mail/geblokkeerd/terug", { schema: { body: object({ adres: string(320), inbox: ids, archive: ids }) } }, async (req) => {
    eis();
    const me = uid(req), terug = db.prepare("UPDATE messages SET folder=? WHERE id=? AND user_id=? AND folder='trash'");
    db.transaction(() => {
      if (req.body.adres) deblokkeer(me, req.body.adres);
      for (const map of ["inbox", "archive"] as const) for (const id of req.body[map] ?? []) terug.run(map, id, me);
    })();
    return { ok: true };
  });
}
