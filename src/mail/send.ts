import crypto from "node:crypto";
import fs from "node:fs";
import nodemailer from "nodemailer";
import { config } from "../config.js";
import { getSetting } from "../db.js";
import { OWNER_ID, getUser, listUsers, recipientUser, wegwerpadres } from "../users.js";
import { extraAdressen, extraDomein, wieHeeft } from "../domeinen/index.js";
import { postvakOpAdres } from "../postvakken/toegang.js";
import { assertMailOut } from "./slot.js";
import { verstuur } from "./streng.js";
import { weg } from "./bestemming.js"; import { eisVan, nietVeilig } from "./mtasts.js";
import { vertaalBericht } from "../taal/berichten.js";
import { taalVoor } from "../taal/gebruiker.js";
import { mailSettings, ownAddress } from "./instellingen.js";

export interface OutgoingMail {
  to: string[];
  cc?: string[];
  bcc?: string[];
  subject: string;
  text: string;
  html?: string;
  inReplyTo?: string;
  references?: string[];
  /** Met een `cid` is het een plaatje in de opmaak en geen losse bijlage. */
  attachments?: { filename: string; content: Buffer; contentType?: string; cid?: string }[];
  headers?: Record<string, string>;
  /** Wordt pas dan verstuurd; dat is ook de datum die de ontvanger ziet. */
  sendAt?: number;
  /** Antwoord op een uitnodiging (iCalendar, METHOD:REPLY). */
  calendarReply?: string;
  /** Uitnodiging of afzegging voor gasten. */
  calendar?: { method: "REQUEST" | "CANCEL"; content: string };
  /** Automatisch bericht: geen kopie in Verzonden. */
  auto?: boolean;
  /** Een ander adres van jezelf als afzender (src/domeinen). */
  van?: string;
  /** Wie dit verstuurt vanuit een gedeeld postvak, of namens een ander (src/machtigen). */
  by?: number;
  /** Bij een uitnodiging uit een agenda die `by` voor een ander bijhoudt. */
  soort?: "agenda";
  /** Zoals je het schreef, zonder de ondertekening van het bedrijf (src/ondertekening). */
  voor?: { text: string; html?: string; ondertekening: true; cid: string };
}

/**
 * Afzender en relay per gebruiker. De eigenaar gebruikt de instellingen van de cloud (ook "versturen via Gmail").
 * Een extra gebruiker verstuurt altijd vanaf zijn eigen adres, en nooit via de Gmail-koppeling van de eigenaar:
 * dan via de relay van vóór die koppeling.
 * `van`: een extra adres van diezelfde gebruiker (src/domeinen); dat gaat ook bij de eigenaar nooit via Gmail.
 */
export function senderFor(userId: number, van?: string): { from: string; relay: string } {
  const s = mailSettings(), extra = van && extraAdressen(userId).find((a) => a === van.toLowerCase());
  if (van && !extra && van.toLowerCase() !== getUser(userId)?.address && !(userId === OWNER_ID && van.toLowerCase() === envelopeFrom(s.from).toLowerCase())) throw Object.assign(new Error("Vanaf dit adres kun je niet versturen"), { statusCode: 400 });
  if (userId === OWNER_ID && !extra) return s;
  const u = getUser(userId);
  if (!u?.address) throw Object.assign(new Error("Vanuit dit postvak kun je niet versturen"), { statusCode: 400 });
  let relay = s.relay;
  const prev = getSetting("gmail_prev_send");
  if (prev !== undefined) { try { relay = (JSON.parse(prev) as { relay?: string | null }).relay ?? config.smtpRelay; } catch { relay = config.smtpRelay; } }
  const adres = extra || u.address, display = u.name ? `"${u.name.replace(/["\\\r\n]/g, "")}" <${adres}>` : adres;
  return { from: display, relay };
}

export function envelopeFrom(from: string) {
  const m = /<([^>]+)>/.exec(from);
  return m ? m[1] : from;
}

function dkimOptions(from = mailSettings().from) {
  const domainName = envelopeFrom(from).split("@")[1];
  // Alleen ondertekenen voor je eigen domeinen (niet als je via Gmail met je Gmail-adres verstuurt).
  if (!domainName || (domainName.toLowerCase() !== ownAddress().split("@")[1]?.toLowerCase() && !extraDomein(domainName))) return undefined;
  const fromDb = getSetting("dkim_private");
  if (fromDb) return { domainName, keySelector: getSetting("dkim_selector") || config.dkimSelector, privateKey: fromDb };
  if (!config.dkimKeyFile || !fs.existsSync(config.dkimKeyFile)) return undefined;
  return { domainName, keySelector: config.dkimSelector, privateKey: fs.readFileSync(config.dkimKeyFile, "utf8") };
}

/**
 * "Naam <adres>" als losse naam en adres. Een tekst leest de mailbouwer streng: een naam met een @ erin, zoals Outlook die vaak meestuurt
 * ('piet@voorbeeld.nl' <piet@voorbeeld.nl>), geldt dan niet als adres en die ontvanger valt weg.
 */
export function naamEnAdres(tekst: string): { name: string; address: string } {
  const m = /^(.*)<([^<>]+)>$/s.exec(tekst.trim());
  return m ? { name: m[1].trim().replace(/^"(.*)"$/s, (_, naam: string) => naam.replace(/\\(.)/g, "$1")), address: m[2].trim() } : { name: "", address: tekst.trim() };
}

/** Stelt het bericht samen (met DKIM-handtekening als er een sleutel is). */
export async function compose(mail: OutgoingMail & { sender?: string }, from: string, messageId = `<${crypto.randomUUID()}@${config.hostname}>`): Promise<Buffer> {
  const builder = nodemailer.createTransport({ streamTransport: true, buffer: true, newline: "windows" });
  const info = await builder.sendMail({
    from: naamEnAdres(from),
    sender: mail.sender && naamEnAdres(mail.sender),
    to: mail.to.map(naamEnAdres),
    cc: mail.cc?.map(naamEnAdres),
    bcc: mail.bcc?.map(naamEnAdres),
    subject: mail.subject,
    text: mail.text,
    html: mail.html,
    inReplyTo: mail.inReplyTo,
    references: mail.references,
    date: mail.sendAt ? new Date(mail.sendAt) : undefined,
    attachments: mail.attachments?.map((a) => (a.cid ? { ...a, contentDisposition: "inline" as const } : a)),
    headers: mail.headers,
    icalEvent: mail.calendarReply ? { method: "REPLY", content: mail.calendarReply } : mail.calendar,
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

/** Er kwam nooit verbinding tot stand (bijv. poort 25 dicht): het bericht is dus zeker niet aangekomen en mag later opnieuw. */
export function neverConnected(e: unknown): boolean {
  const err = e as Error & { code?: string; syscall?: string; notSent?: boolean };
  return !!err.notSent || ["EDNS", "ENOTFOUND", "EAI_AGAIN", "ECONNREFUSED"].includes(err.code ?? "") || err.syscall === "connect"
    || (err.code === "ETIMEDOUT" && ["Connection timeout", "Greeting never received"].includes(err.message));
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
    let mxs = (await weg.mx(domain).catch(() => [])).sort((a, b) => a.priority - b.priority).map((m) => m.exchange);
    if (!mxs.length) mxs = [domain];
    // Vraagt dit domein zelf om een veilige verbinding, dan alleen zo, en alleen bij de servers die het noemt.
    const eis = await eisVan(domain), onveilig = () => nietVeilig(domain);
    let ok = false;
    let lastError: Error | undefined;
    // Elke server op elk van zijn adressen. Is een server niet te vinden, dan gaat dat als fout de lijst in en komt de volgende.
    const plekken: { host: string; adres: string | null; fout?: Error }[] = [];
    for (const host of mxs) try { if (eis && !eis.mag(host)) throw onveilig(); plekken.push(...(await weg.bestemmingen(host)).map((adres) => ({ host, adres }))); } catch (e) { plekken.push({ host, adres: null, fout: e as Error }); }
    for (const { host, adres, fout } of plekken) {
      try {
        if (!adres) throw fout;
        const delivered = await verstuur({ ...weg.naarAdres(host, adres), name: config.hostname, secure: false, connectionTimeout: 20000 }, { envelope: { from: envelopeFrom(from), to: rcpts }, raw }, eis ? onveilig : undefined);
        if (!delivered.accepted?.length) throw Object.assign(new Error("Ontvanger niet geaccepteerd"), { responseCode: 550 });
        ok = true;
        break;
      } catch (e) {
        const error = e as Error & { responseCode?: number; code?: string };
        // A disconnect may follow acceptance of DATA. Only an explicit rejection or
        // a failure before connecting makes trying another MX safe.
        if (!error.responseCode && !neverConnected(error)) throw e;
        lastError = error;
        errors.push(`${host}: ${(e as Error).message}`);
      }
    }
    if (!ok) throw Object.assign(lastError ?? new Error(), { notSent: !(lastError as { responseCode?: number } | undefined)?.responseCode, message: `Aflevering aan ${domain} mislukt — ${errors.join("; ")}` });
  }
}

export async function sendMail(mail: OutgoingMail, userId = OWNER_ID): Promise<number | null> {
  const { enqueueMail, processOutbox } = await import("./outbox.js");
  const queued = await enqueueMail(mail, userId);
  await processOutbox(queued.id);
  const { db } = await import("../db.js");
  return (db.prepare("SELECT sent_id FROM mail_outbox WHERE id=?").get(queued.id) as { sent_id: number | null }).sent_id;
}

/**
 * Mail aan jezelf of aan een andere gebruiker van deze cloud gaat meteen in de mailbox: die hoeft het internet niet op, en
 * komt dus ook aan als de MX nog niet goed staat of poort 25 dicht zit. Alleen adressen die hier echt bestaan: een
 * onbekend adres op je domein kan bij een andere mailserver horen. Naast Gmail komt je mail nog bij Google binnen.
 */
export async function isLocalRecipient(recipient: string): Promise<boolean> {
  const { gmailMode } = await import("../health.js");
  if (gmailMode() === "naast") return false;
  const [local, domainName] = recipient.toLowerCase().split("@");
  const name = local.replace(/\+.*$/, "");
  if (wieHeeft(recipient) !== undefined) return recipientUser(recipient) !== null;
  return config.mailDomains.includes(domainName) && (!!wegwerpadres(local)?.aan || !!postvakOpAdres(name) || listUsers().some((u) => u.status !== "disabled" && u.localpart === name));
}

async function deliverLocal(raw: Buffer, recipient: string, door: number): Promise<boolean> {
  if (!(await isLocalRecipient(recipient))) return false;
  const { deliverInbound, withEnvelope } = await import("./inbound.js");
  try { await deliverInbound(withEnvelope(raw, [recipient]), { local: true, door }); }
  // Niets is de deur uit en opslaan is herhaalbaar: gewoon later nog eens.
  catch (e) { throw Object.assign(e as Error, { responseCode: 451 }); }
  return true;
}

export async function deliverPrepared(raw: Buffer, recipient: string, from: string, userId: number) {
  if (await deliverLocal(raw, recipient, userId)) return;
  assertMailOut();
  const relay = senderFor(userId).relay;
  if (!relay) return deliverDirect(raw, [recipient], from);
  const result = await verstuur(relay, { envelope: { from: envelopeFrom(from), to: [recipient] }, raw });
  if (!result.accepted?.length) throw Object.assign(new Error("Ontvanger niet geaccepteerd"), { responseCode: 550 });
}

/** Systeemmelding (bijv. gezondheidsalarm) naar een extern adres. Wordt niet in 'Verzonden' bewaard. */
export async function sendNotice(to: string, subject: string, text: string) {
  assertMailOut();
  const taal = taalVoor(OWNER_ID); // deze berichten gaan alleen naar de eigenaar
  subject = vertaalBericht(taal, subject);
  text = text.split("\n").map((r) => r.replace(/[^\s✕✓!].*$/, (zin) => vertaalBericht(taal, zin, { los: true }))).join("\n");
  const builder = nodemailer.createTransport({ streamTransport: true, buffer: true, newline: "windows" });
  const info = await builder.sendMail({ from: { name: "Eigen Cloud", address: envelopeFrom(mailSettings().from) }, to, subject, text, messageId: `<${crypto.randomUUID()}@${config.hostname}>`, dkim: dkimOptions() });
  const raw = info.message as Buffer;
  const { relay: relayUrl, from } = mailSettings();
  if (relayUrl) await verstuur(relayUrl, { envelope: { from, to: [to] }, raw });
  else await deliverDirect(raw, [to]);
}
