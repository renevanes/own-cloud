import { db } from "../db.js";
import { magVerzoek } from "../machtigen/stand.js";

/**
 * Extra en gedeelde postvakken.
 *
 * Een postvak is een rij in `users` zonder wachtwoord (dus niemand kan erop inloggen), met in `postvakken` wat voor postvak
 * het is en in `postvak_leden` wie erin mag. Daardoor werkt alles wat per gebruiker is opgeslagen (mappen, labels, regels,
 * handtekening, opslag, mail aannemen) vanzelf ook voor een postvak, op oudere servers net zo goed.
 *
 * "adres" = een eigen adres in deze cloud (info@…). "kopie" = mail die uit een ander postvak wordt gekopieerd (Outlook,
 * Gmail); daar komt niets rechtstreeks binnen en je kunt er niet mee versturen.
 *
 * Alleen verzoeken onder /api/mail/ kunnen namens een postvak lopen: requireAuth zet dan req.userId op het postvak, en
 * req.personId blijft de mens. Alle andere onderdelen (agenda, foto's, bestanden, beheer) zien altijd de mens.
 */
export const POSTVAKKEN_FEATURE = "postvakken-v1";
/** "groep" = een groep zonder adres (src/groepen): die heeft geen mail en staat niet tussen de postvakken. */
export type PostvakSoort = "adres" | "kopie" | "groep";
export interface Postvak { id: number; kind: PostvakSoort; address: string | null; name: string; localpart: string | null }

const SELECT = "SELECT p.user_id AS id, p.kind, p.address, u.name, u.localpart FROM postvakken p JOIN users u ON u.id = p.user_id";
/** Een groep waarvan elk lid de mail in zijn eigen postvak krijgt (src/groepen/post.ts), heeft een leeg postvak: dat staat niet in de lijst. */
const ZICHTBAAR = "p.kind != 'groep' AND NOT EXISTS (SELECT 1 FROM groep_post g WHERE g.user_id = p.user_id AND g.hoe = 'ieder' AND NOT EXISTS (SELECT 1 FROM messages m WHERE m.user_id = p.user_id))";
export const postvak = (id: number) => db.prepare(`${SELECT} WHERE p.user_id = ?`).get(id) as Postvak | undefined;
export const allePostvakken = () => db.prepare(`${SELECT} WHERE ${ZICHTBAAR} ORDER BY p.kind, u.name COLLATE NOCASE, p.user_id`).all() as Postvak[];
export const postvakkenVan = (person: number) =>
  db.prepare(`${SELECT} JOIN postvak_leden l ON l.postvak_id = p.user_id WHERE l.user_id = ? AND ${ZICHTBAAR} ORDER BY p.kind, u.name COLLATE NOCASE, p.user_id`).all(person) as Postvak[];
export const isLid = (postvakId: number, person: number) => !!db.prepare("SELECT 1 FROM postvak_leden l JOIN postvakken p ON p.user_id = l.postvak_id WHERE l.postvak_id = ? AND l.user_id = ?").get(postvakId, person);
/** Het eigen postvak eerst, dan de extra postvakken waar deze persoon in mag. */
export const mijnPostvakken = (person: number) => [person, ...postvakkenVan(person).map((p) => p.id)];
/** Een postvak met een adres in deze cloud kan versturen; een kopie van elders niet. */
export const kanVersturen = (id: number) => postvak(id)?.kind !== "kopie";
export const postvakOpAdres = (localpart: string) =>
  db.prepare(`${SELECT} WHERE p.kind = 'adres' AND u.localpart = ?`).get(localpart) as Postvak | undefined;

/** Het postvak waar de kopie van dit adres eerder al in kwam. */
export const postvakVoor = (address: string) => db.prepare("SELECT user_id FROM postvakken WHERE kind = 'kopie' AND address = ?").pluck().get(address) as number | undefined;

/** Wie een melding krijgt van nieuwe mail: bij een postvak iedereen die erin mag en meldingen aan heeft. */
export function wieMelden(userId: number): number[] {
  if (!postvak(userId)) return [userId];
  return db.prepare("SELECT user_id FROM postvak_leden WHERE postvak_id = ? AND notify = 1").pluck().all(userId) as number[];
}

/**
 * In wiens postvak loopt dit verzoek? Uit ?postvak=<nummer>, of uit het bericht of de bijlage in het adres. Dat kan ook het postvak van
 * een ander mens zijn, als die jou dat toestaat (src/machtigen). `methode` null: een programma met een sleutel mag dat niet.
 * null = dit postvak bestaat niet voor deze persoon. Niet toegelaten berichten blijven van de persoon zelf, en die vindt ze niet.
 */
export function kiesPostvak(person: number, url: string, methode: string | null = null): number | null {
  const [path, query = ""] = url.split("?", 2);
  if (!path.startsWith("/api/mail/")) return person;
  const namens = (ander: number) => methode !== null && !postvak(ander) && magVerzoek(ander, person, methode, path);
  const item = /^\/api\/mail\/(messages|attachments)\/(\d{1,15})(?:\/|$)/.exec(path);
  if (item) {
    const owner = db.prepare(item[1] === "messages" ? "SELECT user_id FROM messages WHERE id = ?" : "SELECT m.user_id FROM attachments a JOIN messages m ON m.id = a.message_id WHERE a.id = ?").pluck().get(Number(item[2])) as number | undefined;
    return owner !== undefined && owner !== person && (isLid(owner, person) || namens(owner)) ? owner : person;
  }
  const asked = new URLSearchParams(query).get("postvak");
  if (!asked || asked === "alle" || Number(asked) === person) return person;
  return /^\d{1,15}$/.test(asked) && (isLid(Number(asked), person) || namens(Number(asked))) ? Number(asked) : null;
}
