/**
 * Tickets van mensen zonder account: een klant, een bewoner, een leverancier. Ze melden iets met de link van een loket (paginas.ts), op hun klantpagina, of met een mail
 * (post.ts); of iemand achter het loket vult het in terwijl hij ze aan de telefoon heeft.
 *
 * - Zo'n ticket heeft geen `melder`; wie het is staat in ticket_buiten. Alles wat hij zelf schrijft is een regel zonder `wie`, met `buiten` erbij.
 * - Elk ticket heeft een eigen pagina met een geheime link. Daar staat alleen wat voor de melder is: nooit een notitie, en niet wie er achter het loket zit.
 * - Alles begint dicht: de eigenaar zet het per loket open, en links naar buiten moeten aan staan (src/bestanden/linksaan.ts).
 */
import crypto from "node:crypto";
import { addFile, childByName, createFolder } from "../bestanden/store.js";
import { linksVan, sha } from "../bestanden/linkslot.js";
import { isPlaatje } from "../bestanden/plaatjes.js";
import { runtime } from "../cluster/runtime.js";
import { FEATURES } from "../cluster/updates.js";
import { db } from "../db.js";
import { slotsleutel } from "../slotsleutel.js";
import { OWNER_ID } from "../users.js";
import { behandelaars, BUITEN, fout, isOpen, keuzes, loket, loketten, rij, ticketsAan, ticketsDicht, type Loket, type Stand, type Ticket } from "./basis.js";
import { maakTicket, type Nieuw } from "./opslag.js";

export const BUITEN_FEATURE = "ticketsbuiten-v1";
FEATURES.push(BUITEN_FEATURE);
export const buitenDicht = () => ticketsDicht() ?? (runtime.featureMissing(BUITEN_FEATURE) ? "Je servers worden nog bijgewerkt. Klanten kunnen iets melden zodra alle dataservers de nieuwste versie draaien." : null);

// ───────── Wat een loket openzet ─────────
export interface LoketBuiten { loket: number; link: number; token: string | null; uitleg: string; keuzes: number[]; bijlagen: number; klantpagina: number; postvak: number | null; post_sinds: number | null; post_vanaf: number | null; antwoord: number; bevestig: number }
type Ruw = Omit<LoketBuiten, "keuzes"> & { keuzes: string };
const DICHT: Omit<LoketBuiten, "loket"> = { link: 0, token: null, uitleg: "", keuzes: [], bijlagen: 1, klantpagina: 0, postvak: null, post_sinds: null, post_vanaf: null, antwoord: 1, bevestig: 0 };
const lees = (r: Ruw): LoketBuiten => ({ ...r, keuzes: JSON.parse(r.keuzes) as number[] });
export const loketBuiten = (id: number): LoketBuiten => { const r = db.prepare("SELECT * FROM ticket_loket_buiten WHERE loket = ?").get(id) as Ruw | undefined; return r ? lees(r) : { loket: id, ...DICHT }; };
export const nieuwAdres = () => crypto.randomBytes(16).toString("base64url");
export type LoketVraag = Pick<LoketBuiten, "uitleg" | "keuzes" | "postvak"> & Record<"link" | "bijlagen" | "klantpagina" | "antwoord" | "bevestig", boolean>;
/** Een ander postvak begint opnieuw: mail die er al stond blijft gewoon mail. */
export function zetLoketBuiten(id: number, v: LoketVraag, nu = Date.now()) {
  const was = loketBuiten(id), zelfde = v.postvak === was.postvak, over = keuzes().filter((k) => k.loket === id && v.keuzes.includes(k.id)).map((k) => k.id);
  db.prepare("INSERT OR REPLACE INTO ticket_loket_buiten (loket, link, token, uitleg, keuzes, bijlagen, klantpagina, postvak, post_sinds, post_vanaf, antwoord, bevestig, gewijzigd) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)")
    .run(id, Number(v.link), was.token ?? (v.link || v.klantpagina ? nieuwAdres() : null), v.uitleg.trim(), JSON.stringify(over), Number(v.bijlagen), Number(v.klantpagina), v.postvak,
      v.postvak === null ? null : zelfde ? was.post_sinds : nu, v.postvak === null ? null : zelfde ? was.post_vanaf : (db.prepare("SELECT MAX(id) FROM messages").pluck().get() as number | null) ?? 0, Number(v.antwoord), Number(v.bevestig), nu);
}
/** Een ander adres voor het formulier: het oude werkt dan meteen niet meer. */
export const anderAdres = (id: number) => db.prepare("UPDATE ticket_loket_buiten SET token = ?, gewijzigd = ? WHERE loket = ?").run(nieuwAdres(), Date.now(), id);
/** Mogen er nu mensen van buiten bij? De links horen bij de cloud zelf, dus de regels voor de eigenaar tellen. */
export const paginasAan = () => ticketsAan(OWNER_ID) && linksVan(OWNER_ID);
export const loketOpAdres = (token: string) => { const r = /^[\w-]{22}$/.test(token) && paginasAan() ? db.prepare("SELECT * FROM ticket_loket_buiten WHERE token = ?").get(token) as Ruw | undefined : undefined, l = r && loket(r.loket); return r && l && !l.weg ? { l, b: lees(r) } : null; };

// ───────── Wie het meldde ─────────
export interface Buiten { ticket_id: number; via: "link" | "klant" | "mail" | "hand"; naam: string; mail: string; telefoon: string; klant_id: string | null; taal: "nl" | "en"; token_hash: string | null; nummer: number; geopend: number | null; verdacht: number; gemaild: number }
export interface Wie { naam: string; mail: string; telefoon?: string; klant?: string | null; via: Buiten["via"]; taal?: "nl" | "en"; verdacht?: boolean }
export const buitenVan = (id: number) => db.prepare("SELECT * FROM ticket_buiten WHERE ticket_id = ?").get(id) as Buiten | undefined;

/** Het geheime deel van iemands pagina. Het volgt uit de sleutel van de cloud, zodat je de link later nog eens kunt geven; bewaard wordt alleen de hash. */
const token = (id: number, nummer: number) => crypto.createHmac("sha256", slotsleutel("ticketlink")).update(`${id}:${nummer}`).digest("base64url");
/** null: de link is gestopt, of niet meer te maken omdat de cloud een nieuwe sleutel kreeg. Een ander adres kan dan altijd. */
export const tokenVan = (b: Pick<Buiten, "ticket_id" | "nummer" | "token_hash">) => { const t = token(b.ticket_id, b.nummer); return b.token_hash === sha(t) ? t : null; };
export function zetPagina(id: number, aan: boolean) { const b = buitenVan(id)!, n = b.nummer + 1; db.prepare("UPDATE ticket_buiten SET token_hash = ?, nummer = ?, geopend = NULL WHERE ticket_id = ?").run(aan ? sha(token(id, n)) : null, n, id); }

const DAG = 864e5;
/** Zo lang na het sluiten kan iemand zijn pagina nog openen. */
export const NA = 30 * DAG;
export const paginaWerkt = (t: Pick<Ticket, "stand" | "gesloten">, nu = Date.now()) => t.stand !== "dicht" || (t.gesloten ?? 0) > nu - NA;
export function opPagina(tok: string): { t: Ticket; b: Buiten } | null {
  const b = /^[\w-]{43}$/.test(tok) && paginasAan() ? db.prepare("SELECT * FROM ticket_buiten WHERE token_hash = ?").get(sha(tok)) as Buiten | undefined : undefined, t = b && rij(b.ticket_id);
  return b && t && paginaWerkt(t) ? { t, b } : null;
}
export const TICKET_PAD = "/d/ticket", MELD_PAD = "/d/melden";

/** Alleen als precies één klant dit adres heeft, van iemand achter dit loket. Bij twijfel kiest een mens. */
export function klantBij(l: Loket, mail: string): string | null {
  const adres = mail.toLowerCase(), domein = `@${adres.split("@")[1] ?? ""}`, wie = behandelaars(l).join(",") || "-1";
  const r = db.prepare(`SELECT DISTINCT k.id, a.value = ? AS precies FROM klanten k, json_each(k.adressen) a WHERE k.user_id IN (${wie}) AND lower(a.value) IN (?, ?) ORDER BY precies DESC LIMIT 5`).all(adres, adres, domein) as { id: string; precies: number }[];
  const goed = r.filter((x) => x.precies === r[0].precies); return goed.length === 1 ? goed[0].id : null;
}
/** Een klant kiezen mag alleen wie hem zelf ziet. */
export const klantVan = (ik: number, id: string | null | undefined) => (id && db.prepare("SELECT 1 FROM klanten WHERE id = ? AND user_id = ?").get(id, ik) ? id : null);

const schoon = (s: string, max: number) => s.replace(/[\p{C}<>]/gu, " ").replace(/\s+/g, " ").trim().slice(0, max);
export const goedAdres = (s: string) => { const m = s.trim().toLowerCase(); return m.length <= 200 && /^[^\s@<>,;"]+@[^\s@<>,;"]+\.[^\s@<>,;"]+$/.test(m) ? m : ""; };
/** Een ticket voor iemand zonder account. `door`: wie achter het loket het invulde. */
export function maakBuiten(l: Loket, w: Wie, n: Omit<Nieuw, "loket" | "voor">, { door = BUITEN, sleutel, nu = Date.now() }: { door?: number; sleutel?: string; nu?: number } = {}): Ticket {
  const naam = schoon(w.naam, 100) || w.mail || schoon(w.telefoon ?? "", 40); if (!naam) throw fout(400, "Vul een naam in");
  return db.transaction(() => {
    const er = sleutel ? db.prepare("SELECT id FROM tickets WHERE sleutel = ?").pluck().get(sleutel) as number | undefined : undefined; if (er) return rij(er)!;
    const t = maakTicket(door, { ...n, loket: l.id }, { bron: w.via === "hand" ? "" : w.via, sleutel, buiten: { naam, stil: w.verdacht } }, nu);
    db.prepare("INSERT INTO ticket_buiten (ticket_id, via, naam, mail, telefoon, klant_id, taal, token_hash, nummer, verdacht) VALUES (?,?,?,?,?,?,?,?,0,?)").run(t.id, w.via, naam, goedAdres(w.mail), schoon(w.telefoon ?? "", 40), w.klant ?? null, w.taal ?? "nl", sha(token(t.id, 0)), Number(!!w.verdacht));
    if (w.klant) db.prepare("INSERT OR IGNORE INTO ticket_dingen (ticket_id, soort, ding) VALUES (?,'klanten',?)").run(t.id, w.klant);
    return t;
  })();
}
export function wijzigWie(id: number, w: { naam: string; mail: string; telefoon: string; klant: string | null }) {
  const naam = schoon(w.naam, 100), mail = w.mail.trim() ? goedAdres(w.mail) : ""; if (!naam) throw fout(400, "Vul een naam in"); if (w.mail.trim() && !mail) throw fout(400, "Dit mailadres klopt niet");
  db.transaction(() => { db.prepare("UPDATE ticket_buiten SET naam = ?, mail = ?, telefoon = ?, klant_id = ? WHERE ticket_id = ?").run(naam, mail, schoon(w.telefoon, 40), w.klant, id); if (w.klant) db.prepare("INSERT OR IGNORE INTO ticket_dingen (ticket_id, soort, ding) VALUES (?,'klanten',?)").run(id, w.klant); db.prepare("UPDATE tickets SET gewijzigd = ? WHERE id = ?").run(Date.now(), id); })();
}

// ───────── Zodat niemand je cloud kan vullen ─────────
const linksIn = (s: string) => (s.match(/https?:|www\./gi) ?? []).length;
/** Binnen vier tellen ingevuld, of vol links: dan komt het wel binnen, maar krijgt niemand er een melding van. */
export const lijktSpam = (tekst: string, ms: number) => ms < 4000 || linksIn(tekst) > 3;
const PER_DAG = 100, MAX_OPEN = 500;
export function past(l: Loket, nu = Date.now()) {
  const tel = (w: string, ...p: unknown[]) => db.prepare(`SELECT COUNT(*) FROM tickets t JOIN ticket_buiten b ON b.ticket_id = t.id WHERE t.loket = ? AND b.via <> 'hand' AND ${w}`).pluck().get(l.id, ...p) as number;
  if (tel("t.gemaakt>?", nu - DAG) >= PER_DAG || tel("t.stand IN ('nieuw','bezig','wacht','extern')") >= MAX_OPEN) throw fout(429, "Er is al veel binnengekomen. Probeer het morgen nog eens, of neem contact op.");
}

// ───────── Bestanden ─────────
export const MAX_BESTAND = 25e6, MAX_KEER = 5, MAX_TICKET = 40;
export interface Los { tmp: string; naam: string; size: number; sha256: string }
/** Bij wie de bestanden staan: de eerste achter het loket. Zo komt er nooit iets van een loket met een eigen groep bij de eigenaar terecht. */
export const bewaarder = (l: Loket) => { const b = behandelaars(l); return b.includes(OWNER_ID) || !b.length ? OWNER_ID : Math.min(...b); };
export const erbij = (id: number) => MAX_TICKET - (db.prepare("SELECT COUNT(*) FROM ticket_bijlagen b LEFT JOIN ticket_regels r ON r.id = b.regel_id WHERE b.ticket_id = ? AND (b.regel_id IS NULL OR r.wie IS NULL)").pluck().get(id) as number);
/** Zet wat iemand meestuurde in de map Tickets en hangt het eraan. Aanroepen binnen een transactie. */
export function hangBuiten(t: Ticket, los: Los[], regel: number | null) {
  if (!los.length) return; const wie = bewaarder(loket(t.loket)!), er = childByName(wie, null, "Tickets"), map = (er?.is_folder ? er : createFolder(wie, null, "Tickets")).id;
  for (const b of los.slice(0, erbij(t.id))) { const f = addFile(b.tmp, { owner: wie, parent: map, name: b.naam, size: b.size, sha256: b.sha256, buiten: true }).file; db.prepare("INSERT INTO ticket_bijlagen (ticket_id, regel_id, van, soort, ding, naam, grootte, kijk, intern) VALUES (?,?,?,'bestand',?,?,?,?,0)").run(t.id, regel, wie, f.id, f.name, f.size ?? 0, isPlaatje(f) ? "beeld" : ""); }
}

// ───────── Voor de klantpagina ─────────
/** Een handtekening onder de klant in de link naar het formulier, zodat niemand een ander kan invullen. */
const teken = (...delen: unknown[]) => crypto.createHmac("sha256", slotsleutel("ticketlink")).update(JSON.stringify(delen)).digest("base64url").slice(0, 27);
export const klantCode = (klant: string) => `${klant}.${teken("klant", klant)}`;
export const leesKlant = (s = "") => { const id = s.slice(0, s.lastIndexOf(".")); return id && s === klantCode(id) ? id : null; };
/** Een tijdstip met een nummer erbij: wie twee keer op de knop tikt, krijgt maar één ticket. */
export const stempel = (loket_: number, nr: string = crypto.randomUUID(), nu = Date.now()) => `${nr}.${nu}.${teken("begin", loket_, nr, nu)}`;
export const leesStempel = (loket_: number, s = "") => { const [nr, ms] = s.split("."); return nr && s === stempel(loket_, nr, Number(ms)) && Date.now() - Number(ms) < DAG ? { nr, ms: Number(ms) } : null; };

export const VOORHEM: Record<Stand, string> = { nieuw: "We hebben je melding ontvangen", bezig: "We zijn ermee bezig", wacht: "We wachten op jouw antwoord", extern: "We wachten op iemand anders", opgelost: "Opgelost", dicht: "Afgesloten" };
/** Wat er op de pagina van een klant staat: zijn eigen meldingen, en waar hij iets nieuws kan melden. Alleen van loketten die de eigenaar daarvoor openzette. */
export function voorKlant(klant: string): { items: { titel: string; stand: string; open: boolean; op: number; adres: string }[]; melden: { naam: string; adres: string }[] } {
  if (!paginasAan() || buitenDicht()) return { items: [], melden: [] };
  const open = loketten().map((l) => ({ l, b: loketBuiten(l.id) })).filter(({ b }) => b.klantpagina && b.token); if (!open.length) return { items: [], melden: [] };
  const rijen = db.prepare(`SELECT t.*, b.nummer, b.token_hash FROM ticket_buiten b JOIN tickets t ON t.id = b.ticket_id WHERE b.klant_id = ? AND b.verdacht = 0 AND t.loket IN (${open.map(({ l }) => l.id).join(",")}) ORDER BY t.gemaakt DESC LIMIT 50`).all(klant) as (Ticket & Pick<Buiten, "nummer" | "token_hash">)[];
  return { items: rijen.filter((t) => paginaWerkt(t)).flatMap((t) => { const tok = tokenVan({ ...t, ticket_id: t.id }); return tok ? [{ titel: t.titel, stand: VOORHEM[t.stand], open: isOpen(t.stand), op: t.gemaakt, adres: `${TICKET_PAD}/${tok}` }] : []; }), melden: open.map(({ l, b }) => ({ naam: l.naam, adres: `${MELD_PAD}/${b.token}?klant=${encodeURIComponent(klantCode(klant))}` })) };
}
