import { simpleParser, type AddressObject } from "mailparser";
import { db } from "../db.js";
import { getUser } from "../users.js";
import type { SenderCheck } from "./afzender.js";
import { awayActive, gemakBlocked, mailPrefs } from "./gemak.js";
import { enqueueMail } from "./outbox.js";
import { isLocalRecipient, senderFor } from "./send.js";
import { mailOutOpen } from "./slot.js";

/**
 * Afwezigheidsbericht. Het mag nooit een bron van spam of een maillus worden (RFC 3834):
 *
 * - Alleen op mail die in de inbox komt, van één echte afzender, en met jouw adres in Aan of Cc.
 * - Nooit op automatische mail, mailinglijsten, nieuwsbrieven, foutmeldingen of noreply-adressen.
 * - Van buiten alleen als de afzender bewezen echt is (DMARC of SPF). Anders kan iemand met een vals afzenderadres
 *   jouw cloud berichten laten sturen naar mensen die nergens om vroegen.
 * - Hooguit één keer per week per afzender en hooguit 50 per dag, bovenop de gewone limiet voor mail naar buiten.
 * - Staat mail naar buiten uit, dan gaat er niets naar buiten en blijft er ook niets klaarstaan voor later.
 * - Het antwoord noemt zichzelf automatisch (Auto-Submitted), dus een andere cloud antwoordt er niet weer op.
 */
const WEEK = 7 * 864e5;
export const AWAY_PER_DAY = 50;
export const ROBOT = /^(no[-_.]?reply|do[-_.]?not[-_.]?reply|mailer-daemon|postmaster|bounces?|notifications?|newsletters?|nieuwsbrief|news|root|daemon|list|owner|request)([-_+.=].*)?$|[-_.](noreply|no-reply|bounces?|owner|request)$/i;

export interface Inbound { sender: SenderCheck; envelopeSender?: string; /** Van een ingelogde gebruiker van deze cloud. */ local?: boolean }

const addresses = (a: AddressObject | AddressObject[] | undefined) => (Array.isArray(a) ? a : a ? [a] : []).flatMap((o) => o.value)
  .flatMap((v) => (v.group ? v.group : [v])).map((v) => (v.address ?? "").toLowerCase()).filter(Boolean);
const addressOf = (s: string) => (/<([^<>]+)>/.exec(s)?.[1] ?? s).trim().toLowerCase();
const domainOf = (address: string) => address.split("@")[1]?.toLowerCase() ?? "";

/** Is dit bericht bewezen van dit adres? */
export function genuine(from: string, m: Inbound): boolean {
  if (m.local) return true;
  if (m.sender.status !== "ok" || m.sender.spam) return false;
  if (m.sender.dmarc === "pass") return true;
  return (m.sender.dmarc === null || m.sender.dmarc === "none") && m.sender.spf === "pass" && domainOf(m.envelopeSender ?? "") === domainOf(from);
}

/** Zet zo nodig een afwezigheidsbericht klaar. Geeft terug of dat gebeurde. */
export async function replyAway(raw: Buffer, userId: number, inbound: Inbound, now = Date.now()): Promise<boolean> {
  const prefs = mailPrefs(userId);
  if (!awayActive(prefs, now) || gemakBlocked()) return false;
  const me = getUser(userId);
  if (me?.status !== "active" || !me.address) return false;

  const m = await simpleParser(raw, { skipHtmlToText: true, skipTextToHtml: true, skipImageLinks: true });
  const header = (name: string) => m.headerLines.filter((h) => h.key === name).map((h) => h.line.slice(h.line.indexOf(":") + 1).trim().toLowerCase());
  const senders = addresses(m.from), from = senders[0] ?? "";
  if (senders.length !== 1 || !/^[^\s@<>,;]+@[^\s@<>,;]+\.[^\s@<>,;]+$/.test(from) || [me.address.toLowerCase(), addressOf(senderFor(userId).from)].includes(from) || ROBOT.test(from.split("@")[0])) return false;
  if (header("auto-submitted").some((v) => !v.startsWith("no")) || header("precedence").some((v) => /bulk|junk|list|auto/.test(v))) return false;
  if (header("x-auto-response-suppress").some((v) => /all|oof|autoreply/.test(v)) || header("return-path").some((v) => v === "<>")) return false;
  if (m.headerLines.some((h) => /^(list-|x-autoreply|x-autorespond|x-loop|feedback-id)/.test(h.key))) return false;
  const plain = (a: string) => a.replace(/\+[^@]*@/, "@");
  if (![...addresses(m.to), ...addresses(m.cc)].some((a) => plain(a) === me.address.toLowerCase())) return false;
  if (!genuine(from, inbound)) return false;
  if (!mailOutOpen() && !(await isLocalRecipient(from))) return false;

  // Eerst vastleggen, dan pas klaarzetten: bij een storing krijgt iemand liever geen antwoord dan twee.
  const first = db.transaction(() => {
    db.prepare("DELETE FROM mail_away_log WHERE user_id=? AND sent<=?").run(userId, now - WEEK);
    if (db.prepare("SELECT 1 FROM mail_away_log WHERE user_id=? AND address=?").get(userId, from)) return false;
    if ((db.prepare("SELECT COUNT(*) AS n FROM mail_away_log WHERE user_id=? AND sent>?").get(userId, now - 864e5) as { n: number }).n >= AWAY_PER_DAY) return false;
    db.prepare("INSERT INTO mail_away_log (user_id,address,sent) VALUES (?,?,?)").run(userId, from, now);
    return true;
  })();
  if (!first) return false;
  await enqueueMail({
    to: [from], subject: `Automatisch antwoord: ${(m.subject ?? "").slice(0, 200)}`.trim(), text: prefs.away_text,
    inReplyTo: m.messageId, references: m.messageId ? [m.messageId] : undefined, auto: true,
    headers: { "Auto-Submitted": "auto-replied", "X-Auto-Response-Suppress": "All" },
  }, userId);
  return true;
}
