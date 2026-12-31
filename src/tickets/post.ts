/**
 * Tickets per mail. Een loket kan één postvak hebben: wie daarheen mailt, heeft een ticket. En wat het loket antwoordt gaat per mail terug, als mail naar buiten aan staat.
 *
 * - We lezen alleen wat na het aanzetten in de inbox van dat postvak komt, nooit Spam, en nooit het postvak van een mens. De mail zelf blijft gewoon staan.
 * - Automatische berichten, nieuwsbrieven en foutmeldingen worden geen ticket. Zo praten twee computers nooit eindeloos met elkaar.
 * - Een antwoord hoort bij een ticket als het in hetzelfde gesprek zit, of als het nummer in het onderwerp staat en het adres klopt. Anders is het een nieuw ticket.
 * - Alleen een bewezen echte afzender telt als iemand met een account. Anders kon iedereen namens een collega melden of antwoorden: een afzender is zo verzonnen.
 * - Staat mail naar buiten uit (src/mail/slot.ts), dan gaat er niets weg en blijft er ook niets klaarstaan voor later. Het antwoord staat dan alleen op de eigen pagina.
 */
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { domain } from "../adres.js";
import { uploadDir } from "../bestanden/store.js";
import { ensureLocal, leesLokaal } from "../blobs.js";
import { runtime } from "../cluster/runtime.js";
import { db } from "../db.js";
import { bijlageNaam } from "../mail/bijlagen.js";
import { GEEN_BEELD } from "../mail/beelden.js";
import { mailEvents } from "../mail/events.js";
import { leesBericht } from "../mail/lezen.js";
import { enqueueMail } from "../mail/outbox.js";
import { automatisch, ROBOT } from "../mail/robot.js";
import { mailOutOpen } from "../mail/slot.js";
import { zonderHerhaling } from "../mail/herhaling.js";
import { kanVersturen, postvak } from "../postvakken/toegang.js";
import { vertaalBericht } from "../taal/berichten.js";
import { mensen } from "../team/mensen.js";
import { recipientUser } from "../users.js";
import { spoolUpload } from "../work.js";
import { behandelt, BUITEN, isOpen, loket, rij, ticketsAan, type Loket, type Ticket } from "./basis.js";
import { bewaarder, buitenDicht, buitenVan, goedAdres, hangBuiten, klantBij, loketBuiten, maakBuiten, MAX_BESTAND, past, tokenVan, TICKET_PAD, type Buiten, type Los, type LoketBuiten } from "./buiten.js";
import { maakTicket, melderZegt, naRegel, schrijfRegel, zegIets } from "./opslag.js";

const DAG = 864e5, OUD = 14 * DAG, MAX_BIJ = 10;
interface Bericht { id: number; user_id: number; message_id: string | null; thread_key: string | null; folder: string; from_addr: string | null; from_name: string | null; subject: string | null; body_text: string | null; raw_path: string | null; date: number }
const alleLoketten = () => (db.prepare("SELECT b.loket FROM ticket_loket_buiten b JOIN ticket_loketten l ON l.id = b.loket WHERE l.weg = 0 AND b.postvak IS NOT NULL").pluck().all() as number[]).map((id) => ({ l: loket(id)!, b: loketBuiten(id) })).filter(({ b }) => !!postvak(b.postvak!));

/** Bij het binnenkomen is te zien of de afzender echt is; daarna niet meer. Daarom schrijven we het dan op. */
mailEvents.on("binnen", (id: number, is: (van: string) => boolean | null) => {
  if (buitenDicht()) return; const m = db.prepare("SELECT m.from_addr FROM messages m JOIN ticket_loket_buiten b ON b.postvak = m.user_id WHERE m.id = ?").get(id) as { from_addr: string | null } | undefined; if (!m) return;
  const e = is((m.from_addr ?? "").toLowerCase()); db.prepare("INSERT OR IGNORE INTO ticket_mails (message_id, echt, bekeken, tijd) VALUES (?,?,0,?)").run(id, e === null ? null : Number(e), Date.now());
});
let gepland = false, bezig: Promise<void> | null = null;
/** Meteen na wat er nu loopt, en nooit twee keer tegelijk. */
function plan() { if (gepland) return; gepland = true; setImmediate(() => { gepland = false; void postRonde().catch((e) => console.error("tickets per mail:", (e as Error).message)); }); }
mailEvents.on("new", (wie: number[]) => { if (wie.length && db.prepare(`SELECT 1 FROM ticket_loket_buiten WHERE postvak IN (${wie.map(Number).join(",")})`).get()) plan(); });
naRegel.push((id) => { if (db.prepare("SELECT 1 FROM ticket_buiten WHERE ticket_id = ?").get(id)) plan(); });

/** Elke paar minuten, en meteen als er iets binnenkomt of iemand antwoordt. */
export async function postRonde(nu = Date.now()) {
  while (bezig) await bezig; if (!runtime.isLeader() || !ticketsAan() || buitenDicht()) return;
  bezig = (async () => { for (const { l, b } of alleLoketten()) for (const m of nieuw(b, nu)) await verwerk(l, b, m, nu).catch((e) => { console.error("ticket uit mail:", (e as Error).message); }); await stuurUit(nu); })();
  try { await bezig; } finally { bezig = null; }
}
const nieuw = (b: LoketBuiten, nu: number) => db.prepare(`SELECT id, user_id, message_id, thread_key, folder, from_addr, from_name, subject, body_text, raw_path, date FROM messages WHERE user_id = ? AND folder IN ('inbox','sent') AND date >= ? AND id > ? AND NOT EXISTS (SELECT 1 FROM ticket_mails g WHERE g.message_id = messages.id AND g.bekeken = 1) ORDER BY id LIMIT 100`)
  .all(b.postvak, Math.max((b.post_sinds ?? nu) - DAG, nu - OUD), b.post_vanaf ?? 0) as Bericht[];
const bekeken = (m: Bericht, ticket: number | null, nu: number) => db.prepare("INSERT INTO ticket_mails (message_id, ticket_id, tijd) VALUES (?,?,?) ON CONFLICT (message_id) DO UPDATE SET ticket_id = excluded.ticket_id, bekeken = 1, tijd = excluded.tijd").run(m.id, ticket, nu);
/** Net opgeslagen, maar nog niet opgeschreven of de afzender klopt: dan de volgende ronde. */
const vers = new Set<number>();
const PER_ADRES = 20;
/** Te veel van één adres, of te veel bij dit loket: dan blijft het gewoon mail. */
function vol(l: Loket, van: string, nu: number) {
  const n = db.prepare("SELECT COUNT(*) FROM ticket_buiten b JOIN tickets t ON t.id = b.ticket_id WHERE b.mail = ? AND b.via = 'mail' AND t.gemaakt > ?").pluck().get(van, nu - DAG) as number;
  if (n < PER_ADRES) try { past(l, nu); return false; } catch { /* het hele loket zit vol */ }
  console.warn(`Tickets: er kwam zoveel mail bij loket ${l.id} dat een bericht geen ticket is geworden. Het staat nog in het postvak.`); return true;
}

const NUMMER = /\[Ticket (\d{1,12})\]/i;
/** Bij welk ticket hoort dit bericht? Uit hetzelfde gesprek, of met het nummer in het onderwerp van iemand die bij dat ticket hoort. */
function hoortBij(m: Bericht, van: string, lid: number | null = null): Ticket | null {
  const id = m.thread_key ? db.prepare("SELECT g.ticket_id FROM ticket_mails g JOIN messages o ON o.id = g.message_id WHERE o.user_id = ? AND o.thread_key = ? AND g.ticket_id IS NOT NULL ORDER BY g.message_id DESC LIMIT 1").pluck().get(m.user_id, m.thread_key) as number | undefined : undefined;
  if (id !== undefined) return rij(id) ?? null; const nr = Number(NUMMER.exec(m.subject ?? "")?.[1]); if (!nr) return null;
  const t = rij(nr), b = t && buitenVan(nr); return t && (m.folder === "sent" ? !!b : b ? b.mail === van : t.melder !== null && t.melder === lid) ? t : null;
}
/** Iemand met een account in deze cloud meldt gewoon als zichzelf. */
const lidOp = (adres: string) => { const id = recipientUser(adres); return id !== null && mensen().some((x) => x.id === id) ? id : null; };
const titelVan = (m: Bericht) => (m.subject ?? "").replace(NUMMER, "").replace(/^\s*((re|fwd?|antw|doorst|betr)\s*:\s*)+/i, "").replace(/\s+/g, " ").trim().slice(0, 200) || (m.body_text ?? "").trim().split("\n")[0].slice(0, 80) || "(geen onderwerp)";

async function verwerk(l: Loket, b: LoketBuiten, m: Bericht, nu: number) {
  if (m.folder === "sent") return verstuurd(m, nu);
  const van = goedAdres(m.from_addr ?? ""), ruw = m.raw_path ? await leesLokaal(m.raw_path, { stil: true }).catch(() => null) : null;
  // Zonder afzender is er niemand om te helpen, en op een computer hoeft niemand te antwoorden.
  if (!van || van === postvak(m.user_id)?.address?.toLowerCase() || ROBOT.test(van.split("@")[0]) || (ruw && automatisch(await leesBericht(ruw)))) return void bekeken(m, null, nu);
  const wieZegt = lidOp(van), stand = db.prepare("SELECT echt FROM ticket_mails WHERE message_id = ?").get(m.id) as { echt: number | null } | undefined; if (wieZegt !== null && !stand && !vers.has(m.id)) return void vers.add(m.id); vers.delete(m.id);
  // Zegt iemand een collega te zijn en is dat niet bewezen, dan staat zijn adres erbij en niet de naam die hij opgeeft.
  const lid = stand?.echt === 1 ? wieZegt : null, zijnNaam = (wieZegt === null && m.from_name) || van, t = hoortBij(m, van, lid), dicht = t?.stand === "dicht", dir = uploadDir(), vrij: (() => void)[] = [], los: Los[] = [];
  try {
    for (const a of db.prepare(`SELECT a.filename, a.path FROM attachments a WHERE a.message_id = ? AND a.size <= ? AND ${GEEN_BEELD} ORDER BY a.id LIMIT ?`).all(m.id, MAX_BESTAND, MAX_BIJ) as { filename: string | null; path: string }[]) {
      const bron = await ensureLocal(a.path, { stil: true }); if (!bron) throw new Error("een bijlage is nu niet beschikbaar"); // dan straks nog eens
      const tmp = path.join(dir, String(los.length)), { release, ...r } = await spoolUpload(fs.createReadStream(bron), tmp, bewaarder(l), { voor: "post" }); vrij.push(release); if (r.size) los.push({ tmp, naam: bijlageNaam(a.filename), ...r });
    }
    const nieuwe = db.transaction((): Ticket | null => {
      const heel = (m.body_text ?? "").trim(), tekst = (t && !dicht ? zonderHerhaling(heel) : heel).slice(0, 20_000);
      if (t && !dicht) {
        const eigen = buitenVan(t.id), wie = eigen ? BUITEN : lid !== null && (t.melder === lid || behandelt(lid, t)) ? lid : null;
        if (wie !== null) {
          // Een ander adres in hetzelfde gesprek: een collega van de klant. Dan staat zijn eigen naam erbij.
          const extra = eigen && eigen.mail !== van ? { naam: zijnNaam } : {};
          if (wie === BUITEN && t.stand === "opgelost" && tekst) melderZegt(BUITEN, t.id, "open", tekst, nu, extra); else zegIets(wie, t.id, tekst, false, nu, true, extra);
          if (los.length) hangBuiten(t, los, db.prepare("SELECT MAX(id) FROM ticket_regels WHERE ticket_id = ? AND soort = 'antwoord'").pluck().get(t.id) as number); bekeken(m, t.id, nu); return null;
        }
      }
      if (lid === null && vol(l, van, nu)) { bekeken(m, null, nu); return null; }
      const dingen = [{ soort: "mail", id: String(m.id) }, ...(t ? [{ soort: "tickets", id: String(t.id) }] : [])], n = { titel: titelVan(m), tekst, dingen };
      const x = lid !== null ? maakTicket(lid, { ...n, loket: l.id }, { bron: "mail" }, nu) : maakBuiten(l, { naam: zijnNaam, mail: van, klant: klantBij(l, van), via: "mail" }, n, { nu });
      hangBuiten(x, los, null); bekeken(m, x.id, nu); return lid === null ? x : null;
    })();
    if (nieuwe && b.bevestig && stand?.echt === 1) await zegOntvangen(nieuwe, l, b, m, nu);
  } finally { for (const f of vrij) f(); fs.rmSync(dir, { recursive: true, force: true }); }
}

const sleutel = (regel: number) => `ticket:${regel}`, hash = (s: string) => crypto.createHash("sha256").update(s).digest("hex");
/** Antwoordde iemand gewoon vanuit Mail, dan staat het ook in het ticket. Wat Tickets zelf verstuurde staat er al. */
function verstuurd(m: Bericht, nu: number) {
  const t = hoortBij(m, ""), o = db.prepare("SELECT request_hash, mail FROM mail_outbox WHERE sent_id = ?").get(m.id) as { request_hash: string; mail: string } | undefined; if (!t || !o) return void bekeken(m, null, nu);
  const eigen = (db.prepare("SELECT id FROM ticket_regels WHERE ticket_id = ?").pluck().all(t.id) as number[]).some((id) => hash(sleutel(id)) === o.request_hash) || o.request_hash === hash(`ontvangen:${t.id}`), door = (JSON.parse(o.mail) as { by?: number }).by, tekst = zonderHerhaling((m.body_text ?? "").trim()).slice(0, 20_000);
  db.transaction(() => { if (!eigen && door && tekst) { if (behandelt(door, t)) zegIets(door, t.id, tekst, false, nu, false, { mail: "zelf" }); else schrijfRegel(t.id, "antwoord", door, tekst, { mail: "zelf" }, nu); } bekeken(m, t.id, nu); })();
}

// ───────── Naar buiten ─────────
export type MailStand = "aan" | "uit" | "dicht" | "geen";
/** Gaat een antwoord ook per mail? `geen`: dit loket heeft geen postvak om vanaf te sturen. */
export const mailStand = (l: LoketBuiten): MailStand => (l.postvak === null || !postvak(l.postvak) || !kanVersturen(l.postvak) ? "geen" : !l.antwoord ? "uit" : mailOutOpen() ? "aan" : "dicht");
const taal = (b: Buiten) => (s: string) => vertaalBericht(b.taal === "en" ? "en" : "nl", s, { los: true });
const onder = (t: Ticket, b: Buiten, l: Loket) => { const z = taal(b), d = domain(), tok = tokenVan(b); return [l.naam, `${z("Ticket")} ${t.id}: ${t.titel}`, ...(d && tok ? [`${z("Alles over je melding staat hier, en je kunt er ook reageren:")} https://cloud.${d}${TICKET_PAD}/${tok}`] : [])].join("\n"); };
/** Waar het antwoord op aansluit, zodat het bij de klant in hetzelfde gesprek komt. */
const vorige = (id: number, box: number) => db.prepare("SELECT m.message_id FROM ticket_mails g JOIN messages m ON m.id = g.message_id WHERE g.ticket_id = ? AND m.user_id = ? AND m.message_id IS NOT NULL ORDER BY m.id DESC LIMIT 1").pluck().get(id, box) as string | undefined;
const brief = (t: Ticket, b: Buiten, l: Loket, box: number, tekst: string) => { const op = vorige(t.id, box); return { to: [b.mail], subject: `[Ticket ${t.id}] ${t.titel}`, text: `${tekst}\n\n${onder(t, b, l)}`, ...(op ? { inReplyTo: op, references: [op] } : {}) }; };

async function stuurUit(nu: number) {
  const rijen = db.prepare("SELECT r.id, r.ticket_id, r.soort, r.wie, r.tekst, r.gegevens, r.tijd FROM ticket_buiten b JOIN ticket_regels r ON r.ticket_id = b.ticket_id AND r.id > b.gemaild ORDER BY r.id LIMIT 500").all() as { id: number; ticket_id: number; soort: string; wie: number | null; tekst: string; gegevens: string; tijd: number }[];
  for (const r of rijen) {
    const b = buitenVan(r.ticket_id)!, t = rij(r.ticket_id)!, l = loket(t.loket)!, lb = loketBuiten(l.id), g = JSON.parse(r.gegevens) as { buiten?: number; mail?: string; oplossing?: string }, tekst = r.soort === "antwoord" ? r.tekst : r.soort === "stap" ? g.oplossing ?? "" : "";
    if (tekst && !g.buiten && !g.mail && b.mail && !b.verdacht && r.tijd > nu - DAG && mailStand(lb) === "aan") {
      const z = taal(b), uit = await enqueueMail({ ...brief(t, b, l, lb.postvak!, r.soort === "stap" ? `${tekst}\n\n${z("We hebben dit op opgelost gezet. Is het nog niet goed? Antwoord dan op deze mail.")}` : tekst), by: r.wie || undefined }, lb.postvak!, sleutel(r.id)).then(() => "ja", (e: Error) => { console.warn(`ticket ${t.id} niet gemaild: ${e.message}`); return "mis"; });
      db.prepare("UPDATE ticket_regels SET gegevens = ? WHERE id = ?").run(JSON.stringify({ ...g, mail: uit }), r.id);
    }
    db.prepare("UPDATE ticket_buiten SET gemaild = ? WHERE ticket_id = ? AND gemaild < ?").run(r.id, r.ticket_id, r.id);
  }
}
/** Een korte bevestiging, alleen aan een bewezen echte afzender en hooguit drie per dag, zodat niemand via jouw cloud een ander kan bestoken. */
async function zegOntvangen(t: Ticket, l: Loket, lb: LoketBuiten, m: Bericht, nu: number) {
  const b = buitenVan(t.id)!; if (!b.mail || !mailOutOpen() || lb.postvak === null || !kanVersturen(lb.postvak) || !isOpen(t.stand)) return;
  if ((db.prepare("SELECT COUNT(*) FROM ticket_buiten b JOIN tickets t ON t.id = b.ticket_id WHERE b.mail = ? AND t.gemaakt > ?").pluck().get(b.mail, nu - DAG) as number) > 3) return;
  await enqueueMail({ ...brief(t, b, l, m.user_id, taal(b)("We hebben je mail ontvangen en kijken ernaar.")), auto: true, headers: { "Auto-Submitted": "auto-replied", "X-Auto-Response-Suppress": "All" } }, lb.postvak, `ontvangen:${t.id}`).catch((e: Error) => console.warn(`bevestiging van ticket ${t.id} niet gemaild: ${e.message}`));
}
/** Elk uur: van mail die al weg is hoeven we niets te onthouden. */
export const ruimPost = () => { if (runtime.isLeader()) db.prepare("DELETE FROM ticket_mails WHERE tijd < ? AND NOT EXISTS (SELECT 1 FROM messages m WHERE m.id = ticket_mails.message_id)").run(Date.now() - 30 * DAG); };
