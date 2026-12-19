import crypto from "node:crypto";
import dns from "node:dns/promises";
import fs from "node:fs";
import nodemailer from "nodemailer";
import { config } from "../config.js";
import { storeRawMessage } from "./store.js";
import { getSetting } from "../db.js";
import { OWNER_ID, getUser } from "../users.js";

export interface OutgoingMail {
  to: string[];
  cc?: string[];
  bcc?: string[];
  subject: string;
  text: string;
  html?: string;
  inReplyTo?: string;
  references?: string[];
  attachments?: { filename: string; content: Buffer; contentType?: string }[];
}

/** Instellingen uit de app gaan voor omgevingsvariabelen. */
export function mailSettings() {
  return {
    from: getSetting("mail_from") || config.mailFrom,
    relay: getSetting("mail_relay") ?? config.smtpRelay,
  };
}

/**
 * Je eigen adres (met je eigen domein). Verstuur je tijdelijk via Gmail, dan is mail_from het
 * Gmail-adres; het eigen adres staat dan apart bewaard, zodat DNS en controles bij je domein blijven.
 */
export function ownAddress(): string {
  return getSetting("gmail_own_from") || mailSettings().from;
}

/**
 * Afzender en relay per gebruiker. De eigenaar gebruikt de instellingen van de cloud (ook "versturen via Gmail").
 * Een extra gebruiker verstuurt altijd vanaf zijn eigen adres, en nooit via de Gmail-koppeling van de eigenaar:
 * dan via de relay van vóór die koppeling.
 */
export function senderFor(userId: number): { from: string; relay: string } {
  const s = mailSettings();
  if (userId === OWNER_ID) return s;
  const u = getUser(userId);
  if (!u?.address) throw new Error("Onbekende gebruiker");
  let relay = s.relay;
  const prev = getSetting("gmail_prev_send");
  if (prev !== undefined) { try { relay = (JSON.parse(prev) as { relay?: string | null }).relay ?? config.smtpRelay; } catch { relay = config.smtpRelay; } }
  const display = u.name ? `"${u.name.replace(/["\\\r\n]/g, "")}" <${u.address}>` : u.address;
  return { from: display, relay };
}

function envelopeFrom(from: string) {
  const m = /<([^>]+)>/.exec(from);
  return m ? m[1] : from;
}

function dkimOptions(from = mailSettings().from) {
  const domainName = envelopeFrom(from).split("@")[1];
  // Alleen ondertekenen voor je eigen domein (niet als je via Gmail met je Gmail-adres verstuurt).
  if (domainName?.toLowerCase() !== ownAddress().split("@")[1]?.toLowerCase()) return undefined;
  const fromDb = getSetting("dkim_private");
  if (fromDb) return { domainName, keySelector: getSetting("dkim_selector") || config.dkimSelector, privateKey: fromDb };
  if (!config.dkimKeyFile || !fs.existsSync(config.dkimKeyFile)) return undefined;
  return { domainName, keySelector: config.dkimSelector, privateKey: fs.readFileSync(config.dkimKeyFile, "utf8") };
}

/** Stelt het bericht samen (met DKIM-handtekening als er een sleutel is). */
export async function compose(mail: OutgoingMail, from: string, messageId = `<${crypto.randomUUID()}@${config.hostname}>`): Promise<Buffer> {
  const builder = nodemailer.createTransport({ streamTransport: true, buffer: true, newline: "windows" });
  const info = await builder.sendMail({
    from,
    to: mail.to,
    cc: mail.cc,
    bcc: mail.bcc,
    subject: mail.subject,
    text: mail.text,
    html: mail.html,
    inReplyTo: mail.inReplyTo,
    references: mail.references,
    attachments: mail.attachments,
    messageId,
    dkim: dkimOptions(from),
  });
  return info.message as Buffer;
}

/** Ondertekent een kant-en-klaar bericht (uit een mailprogramma) met DKIM, als er een sleutel is. */
export async function signPrepared(raw: Buffer, from: string): Promise<Buffer> {
  const dkim = dkimOptions(from);
  if (!dkim) return raw;
  const builder = nodemailer.createTransport({ streamTransport: true, buffer: true, newline: "windows" });
  const info = await builder.sendMail({ raw, envelope: { from: envelopeFrom(from), to: ["x@invalid"] }, dkim });
  return info.message as Buffer;
}

/** Aflevering rechtstreeks bij de MX-server van elk ontvangend domein. */
export async function deliverDirect(raw: Buffer, recipients: string[], from = mailSettings().from) {
  const byDomain = new Map<string, string[]>();
  for (const r of recipients) {
    const d = r.split("@")[1].toLowerCase();
    byDomain.set(d, [...(byDomain.get(d) ?? []), r]);
  }
  const errors: string[] = [];
  for (const [domain, rcpts] of byDomain) {
    let mxs = (await dns.resolveMx(domain).catch(() => [])).sort((a, b) => a.priority - b.priority).map((m) => m.exchange);
    if (!mxs.length) mxs = [domain];
    let ok = false;
    let lastError: Error | undefined;
    for (const host of mxs) {
      try {
        const t = nodemailer.createTransport({ host, port: 25, name: config.hostname, secure: false, tls: { rejectUnauthorized: false }, connectionTimeout: 20000 });
        const delivered = await t.sendMail({ envelope: { from: envelopeFrom(from), to: rcpts }, raw });
        if (!delivered.accepted?.length) throw Object.assign(new Error("Ontvanger niet geaccepteerd"), { responseCode: 550 });
        ok = true;
        break;
      } catch (e) {
        const error = e as Error & { responseCode?: number; code?: string };
        // A disconnect may follow acceptance of DATA. Only an explicit rejection or
        // a failure before connecting makes trying another MX safe.
        if (!error.responseCode && !["EDNS", "ENOTFOUND", "EAI_AGAIN", "ECONNREFUSED"].includes(error.code ?? "")) throw e;
        lastError = error;
        errors.push(`${host}: ${(e as Error).message}`);
      }
    }
    if (!ok) throw Object.assign(lastError ?? new Error(), { message: `Aflevering aan ${domain} mislukt — ${errors.join("; ")}` });
  }
}

export async function sendMail(mail: OutgoingMail, userId = OWNER_ID): Promise<number | null> {
  const { enqueueMail, processOutbox } = await import("./outbox.js");
  const queued = await enqueueMail(mail, userId);
  await processOutbox(queued.id);
  const { db } = await import("../db.js");
  return (db.prepare("SELECT sent_id FROM mail_outbox WHERE id=?").get(queued.id) as { sent_id: number | null }).sent_id;
}

export async function deliverPrepared(raw: Buffer, recipient: string, from: string, userId: number) {
  const relay = senderFor(userId).relay;
  if (!relay) return deliverDirect(raw, [recipient], from);
  const result = await nodemailer.createTransport(relay).sendMail({ envelope: { from: envelopeFrom(from), to: [recipient] }, raw });
  if (!result.accepted?.length) throw Object.assign(new Error("Ontvanger niet geaccepteerd"), { responseCode: 550 });
}

/** Systeemmelding (bijv. gezondheidsalarm) naar een extern adres. Wordt niet in 'Verzonden' bewaard. */
export async function sendNotice(to: string, subject: string, text: string) {
  const builder = nodemailer.createTransport({ streamTransport: true, buffer: true, newline: "windows" });
  const info = await builder.sendMail({ from: `Eigen Cloud <${mailSettings().from}>`, to, subject, text, messageId: `<${crypto.randomUUID()}@${config.hostname}>`, dkim: dkimOptions() });
  const raw = info.message as Buffer;
  const { relay: relayUrl, from } = mailSettings();
  if (relayUrl) await nodemailer.createTransport(relayUrl).sendMail({ envelope: { from, to: [to] }, raw });
  else await deliverDirect(raw, [to]);
}
