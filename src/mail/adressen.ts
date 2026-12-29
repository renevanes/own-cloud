import type { FastifyInstance } from "fastify";
import { simpleParser, type AddressObject } from "mailparser";
import { db, getSetting } from "../db.js";
import { persoon, requireAuth, uid } from "../auth.js";
import { object, string } from "../apiContract.js";
import { leesLokaal } from "../blobs.js";
import { ernaast } from "../leesdraad.js";
import { OWNER_ID, getUser, recipientUser, wegwerpadres } from "../users.js";
import { postvak } from "../postvakken/toegang.js";
import { contactAccessSql } from "../contacten/boeken.js";
import { detailsVan } from "../contacten/kaart.js";
import { senderFor } from "./send.js";
import { ROBOT } from "./robot.js";
import { plat } from "../plat.js";
import { mailgroepen } from "../groepen/post.js";

/** Aan wie een antwoord gaat, en welke adressen je tijdens het typen krijgt aangeboden. */
interface Addr { name: string; address: string }
const parse = (json: string | null): Addr[] => { try { return JSON.parse(json || "[]") as Addr[]; } catch { return []; } };
const bare = (from: string) => (/<([^<>]+)>/.exec(from)?.[1] ?? from).trim().toLowerCase();

/** Zoals het in het veld Aan komt: tekens die daar iets betekenen gaan uit de naam. */
export function formatAddress(a: Addr): string {
  const name = (a.name ?? "").replace(/[",;<>\\\r\n]+/g, " ").replace(/\s+/g, " ").trim();
  return name && name.toLowerCase() !== a.address.toLowerCase() ? `${name} <${a.address}>` : a.address;
}

/** Alle adressen waarop deze gebruiker zelf mail krijgt: ook met een +toevoeging, en het gekoppelde Gmail-adres. */
export function isMine(userId: number) {
  const box = postvak(userId);
  if (box?.kind === "kopie") return (address: string) => address === box.address?.toLowerCase();
  const own = new Set([getUser(userId)?.address.toLowerCase(), bare(senderFor(userId).from), ...(userId === OWNER_ID ? [getSetting("gmail_address")?.toLowerCase()] : [])].filter(Boolean));
  return (address: string) => own.has(address) || own.has(address.replace(/\+[^@]*@/, "@")) || recipientUser(address) === userId || wegwerpadres(address.split("@")[0])?.user_id === userId;
}

function unique(list: Addr[], seen = new Set<string>()): Addr[] {
  return list.filter((a) => a.address && !seen.has(a.address.toLowerCase()) && !!seen.add(a.address.toLowerCase()));
}

type Row = { from_addr: string | null; from_name: string | null; to_addrs: string | null; cc_addrs: string | null; raw_path: string | null };
function split(m: Row, userId: number, replyTo: Addr[] = []) {
  const mine = isMine(userId), sender = { name: m.from_name ?? "", address: m.from_addr ?? "" };
  const to = parse(m.to_addrs), cc = parse(m.cc_addrs);
  // Antwoord je op je eigen bericht, dan is het voor de mensen aan wie je schreef.
  const others = to.filter((a) => !mine(a.address));
  const reply = mine(sender.address) && others.length ? others : replyTo.length ? replyTo : [sender];
  const seen = new Set<string>(), first = unique(reply, seen);
  return { reply: first, to: [...first, ...unique(others, seen)], cc: unique(cc.filter((a) => !mine(a.address)), seen) };
}

/** Heeft "Allen beantwoorden" zin bij dit bericht? */
export function hasOthers(m: Row, userId: number): boolean {
  const s = split(m, userId);
  return s.to.length + s.cc.length > s.reply.length;
}

/** Het adres waarop de afzender antwoord wil (Reply-To); dat staat alleen in het originele bericht. */
async function replyToOf(rawPath: string | null): Promise<Addr[]> {
  const raw = rawPath ? await leesLokaal(rawPath, { stil: true }) : null;
  if (!raw) return [];
  const end = raw.indexOf("\r\n\r\n");
  const m = await simpleParser(end < 0 ? raw : raw.subarray(0, end + 4));
  return ((m.replyTo as AddressObject | undefined)?.value ?? []).flatMap((v) => v.group ?? [v]).filter((v) => /^[^\s@<>,;]+@[^\s@<>,;]+$/.test(v.address ?? "")).map((v) => ({ name: v.name ?? "", address: v.address!.toLowerCase() }));
}

/** Contacten eerst, dan mensen aan wie je schreef (vaakst eerst), dan mensen die jou schreven. */
export async function suggest(userId: number, q: string, limit = 6, person = userId): Promise<string[]> {
  const words = plat(q).split(/\s+/).filter(Boolean);
  if (!words.length) return [];
  const mine = isMine(userId);
  const matches = (a: Addr) => { const hay = plat(`${a.name} ${a.address}`); return words.every((w) => hay.startsWith(w) || hay.includes(" " + w) || a.address.toLowerCase().includes(w)); };
  const contacts = (db.prepare(`SELECT name, email AS address FROM contacts c WHERE ${contactAccessSql("c")} AND email != '' ORDER BY name COLLATE NOCASE`).all(person, person) as Addr[]).filter(matches);
  const written = new Map<string, Addr & { n: number }>();
  // Naast de cloud: bij elke letter die je typt gaat dit langs je laatste drieduizend berichten.
  for (const r of await ernaast<Row>("SELECT to_addrs, cc_addrs FROM messages WHERE user_id=? AND folder='sent' ORDER BY date DESC LIMIT 1000").all(userId))
    for (const a of [...parse(r.to_addrs), ...parse(r.cc_addrs)]) {
      const known = written.get(a.address);
      if (known) { known.n++; known.name ||= a.name; } else written.set(a.address, { ...a, n: 1 });
    }
  const sent = [...written.values()].filter(matches).sort((a, b) => b.n - a.n);
  const received = (await ernaast<Addr>(`SELECT from_name AS name, from_addr AS address FROM (SELECT from_name, from_addr FROM messages WHERE user_id=? AND folder='inbox' ORDER BY date DESC LIMIT 2000)
    WHERE from_addr IS NOT NULL GROUP BY from_addr ORDER BY COUNT(*) DESC`).all(userId)).filter((a) => matches(a) && !ROBOT.test(a.address.split("@")[0]));
  // Stoppen zodra er genoeg zijn: of een adres van jezelf is, kost per adres een paar vragen aan de database.
  const uit: string[] = [], eigen = new Set(contacts);
  for (const a of unique([...contacts, ...sent, ...received])) { if (uit.length >= limit) break; if (eigen.has(a) || !mine(a.address)) uit.push(formatAddress(a)); }
  return uit;
}

/** Met wie deze persoon al mailde of wie in de contacten staat, in kleine letters. Alleen de laatste paar duizend; wie er niet in staat vraag je na met `oudeOntvanger`. */
export async function bekenden(userId: number, person = userId): Promise<Set<string>> {
  const uit = new Set((db.prepare(`SELECT lower(email) FROM contacts c WHERE ${contactAccessSql("c")} AND email != ''`).pluck().all(person, person) as string[]));
  for (const r of await ernaast<Row>("SELECT to_addrs, cc_addrs FROM messages WHERE user_id=? AND folder='sent' ORDER BY date DESC LIMIT 3000").all(userId)) for (const a of [...parse(r.to_addrs), ...parse(r.cc_addrs)]) uit.add(a.address.toLowerCase());
  for (const a of await ernaast<string>("SELECT DISTINCT lower(from_addr) FROM (SELECT from_addr FROM messages WHERE user_id=? AND folder='inbox' ORDER BY date DESC LIMIT 2000) WHERE from_addr IS NOT NULL").pluck<string>().all(userId)) uit.add(a);
  return uit;
}
/** Mailde dit adres ooit iets wat je niet weggooide, of ging er iets naartoe via Bcc? */
export async function oudeOntvanger(userId: number, adres: string): Promise<boolean> {
  return !!db.prepare("SELECT 1 FROM messages WHERE user_id = ? AND lower(from_addr) = ? AND folder NOT IN ('spam', 'trash') LIMIT 1").get(userId, adres)
    || !!await ernaast("SELECT 1 FROM mail_delivery d JOIN mail_outbox o ON o.id = d.outbox_id WHERE o.user_id = ? AND lower(d.address) = ? AND d.status = 'sent' LIMIT 1").get(userId, adres);
}

/** De groepen uit je contacten, met van iedereen het eerste adres: zo mail je een hele groep in één keer. */
export function groepen(person: number): { naam: string; adressen: string[] }[] {
  const uit = new Map<string, { naam: string; adressen: string[] }>();
  for (const c of db.prepare(`SELECT name, email AS address, vcard FROM contacts c WHERE ${contactAccessSql("c")} AND email != '' AND vcard LIKE '%CATEGORIES%' ORDER BY name COLLATE NOCASE`).all(person, person) as (Addr & { vcard: string })[])
    for (const naam of detailsVan(c.vcard).groepen) { const k = naam.toLowerCase(), g = uit.get(k) ?? { naam, adressen: [] }; g.adressen.push(formatAddress(c)); uit.set(k, g); }
  return [...uit.values()].sort((a, b) => a.naam.localeCompare(b.naam, "nl"));
}

export function adressenRoutes(app: FastifyInstance) {
  app.addHook("preHandler", requireAuth);
  app.get<{ Querystring: { q: string } }>("/api/mail/addresses", { schema: { querystring: object({ q: string(200) }, ["q"]) } }, async (req) => suggest(uid(req), req.query.q, 6, persoon(req)));
  app.get("/api/mail/groepen", async (req) => [...mailgroepen(persoon(req)), ...groepen(persoon(req))]);
  app.get<{ Params: { id: string } }>("/api/mail/messages/:id/recipients", async (req, reply) => {
    const me = uid(req);
    const m = db.prepare("SELECT from_addr, from_name, to_addrs, cc_addrs, raw_path FROM messages WHERE id=? AND user_id=?").get(req.params.id, me) as Row | undefined;
    if (!m) return reply.code(404).send({ error: "Bericht niet gevonden" });
    const s = split(m, me, await replyToOf(m.raw_path));
    return { reply: s.reply.map(formatAddress), all: { to: s.to.map(formatAddress), cc: s.cc.map(formatAddress) } };
  });
}
