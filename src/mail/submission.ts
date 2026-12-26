import crypto from "node:crypto";
import fs from "node:fs";
import { SMTPServer } from "smtp-server";
import { simpleParser, type AddressObject } from "mailparser";
import { config } from "../config.js";
import { runtime } from "../cluster/runtime.js";
import { visitorKey } from "../net.js";
import { geblokkeerd, strafpunt } from "../security/blokkade.js";
import { perBezoeker } from "../security/verbindingen.js";
import { checkRateLimit } from "../security/rateLimit.js";
import { mailLogin } from "../security/appCredentials.js";
import { getUser, OWNER_ID } from "../users.js";
import { extraAdressen } from "../domeinen/index.js";
import { mailSettings, ownAddress, senderFor, signPrepared } from "./send.js";
import { enqueuePrepared, processOutbox } from "./outbox.js";
import { IMAP_FEATURE } from "./imap/server.js";

/**
 * Versturen vanuit een mailprogramma (Thunderbird, Apple Mail, Outlook, K-9/FairEmail): SMTP met inloggen
 * via een app-wachtwoord, versleuteld op poort 465. Het bericht gaat door hetzelfde postvak uit als mail uit
 * de app (met DKIM-handtekening en bewaren in Verzonden). Alleen je eigen adres als afzender.
 */

const addressOf = (s: string) => (/<([^<>]+)>/.exec(s)?.[1] ?? s).trim().toLowerCase();

/** Adressen waarmee deze gebruiker mag versturen. */
export function allowedSenders(userId: number): Set<string> {
  const out = new Set<string>();
  const u = getUser(userId);
  if (u?.address) out.add(u.address.toLowerCase());
  if (u?.address) out.add(addressOf(senderFor(userId).from));
  for (const a of extraAdressen(userId)) out.add(a);
  if (userId === OWNER_ID) { out.add(addressOf(mailSettings().from)); out.add(addressOf(ownAddress())); }
  out.delete("");
  return out;
}

const who = (user: unknown) => String(user).split(":").map(Number) as [number, number];
const fail = (message: string, responseCode: number) => Object.assign(new Error(message), { responseCode });
const list = (a: AddressObject | AddressObject[] | undefined) => (Array.isArray(a) ? a : a ? [a] : []).flatMap((o) => o.value).map((v) => v.address ?? "").filter(Boolean);

/** Zet een bericht uit een mailprogramma klaar. Gebruikt door de SMTP-server en de tests. */
export async function submitRaw(userId: number, envelopeFrom: string, rcpts: string[], input: Buffer, by = userId) {
  const allowed = allowedSenders(userId);
  if (!allowed.has(envelopeFrom.toLowerCase())) throw fail("Gebruik je eigen adres als afzender", 553);
  // Bcc hoort niet in het bericht zelf; de ontvangers staan in de envelop.
  let raw = Buffer.from(input.toString("latin1").replace(/^Bcc:.*(?:\r?\n[ \t].*)*\r?\n/im, ""), "latin1");
  const m = await simpleParser(raw, { skipHtmlToText: true, skipTextToHtml: true, skipImageLinks: true });
  const from = m.from?.value[0]?.address?.toLowerCase() ?? "";
  if (!allowed.has(from)) throw fail("Gebruik je eigen adres als afzender (Van)", 553);
  let messageId = m.messageId;
  if (!messageId) {
    messageId = `<${crypto.randomUUID()}@${config.hostname}>`;
    raw = Buffer.concat([Buffer.from(`Message-ID: ${messageId}\r\n`), raw]);
  }
  if (!m.date) raw = Buffer.concat([Buffer.from(`Date: ${new Date().toUTCString()}\r\n`), raw]);
  const fromHeader = m.headers.get("from") as AddressObject | undefined;
  const signed = await signPrepared(raw, fromHeader?.text ?? from);
  const queued = await enqueuePrepared(signed, { from: fromHeader?.text ?? from, to: list(m.to), cc: list(m.cc), subject: m.subject ?? "", by: by !== userId ? by : undefined }, rcpts, messageId, userId);
  void processOutbox(queued.id).catch((e) => console.error("Postvak uit:", (e as Error).message));
  return queued;
}

export function startSubmissionServer(opts: { port?: number; host?: string; insecureForTests?: boolean } = {}) {
  const port = opts.port ?? config.submissionPort;
  const certFile = process.env.TLS_CERT_FILE, keyFile = process.env.TLS_KEY_FILE;
  const haveTls = !!certFile && !!keyFile && fs.existsSync(certFile) && fs.existsSync(keyFile);
  if (!haveTls && !opts.insecureForTests) { console.log("📭 Versturen vanuit mailprogramma's staat uit: nog geen certificaat"); return null; }
  const read = () => ({ cert: fs.readFileSync(certFile!), key: fs.readFileSync(keyFile!) });
  const past = perBezoeker(15);
  /** Klopt het app-wachtwoord van deze verbinding nog? Ingetrokken of overal uitgelogd geldt ook voor wie nog verbonden is. */
  const magNog = new WeakMap<object, () => boolean>();
  const server = new SMTPServer({
    name: config.hostname,
    banner: "Eigen Cloud verzenden",
    secure: haveTls && !opts.insecureForTests,
    ...(haveTls && !opts.insecureForTests ? read() : {}),
    allowInsecureAuth: !!opts.insecureForTests,
    disabledCommands: ["STARTTLS"],
    authMethods: ["PLAIN", "LOGIN"],
    size: config.maxMessageBytes,
    logger: false,
    maxClients: 50,
    socketTimeout: 120_000,
    onConnect(session, cb) { cb(geblokkeerd(session.remoteAddress) ? fail("Te veel verkeerde pogingen, probeer het later", 421) : past.erbij(session, session.remoteAddress) ? undefined : fail("Te veel verbindingen tegelijk", 421)); },
    onClose(session) { past.dicht(session); },
    onAuth(auth, session, cb) {
      try { checkRateLimit(`submit:${visitorKey(session.remoteAddress)}`, 20); } catch { return cb(fail("Te veel pogingen, probeer het later", 454)); }
      if (runtime.featureMissing(IMAP_FEATURE)) return cb(fail("Werkt na de update van alle servers", 454));
      if (runtime.enabled && !runtime.isLeader()) return cb(fail("Even niet beschikbaar, probeer het zo opnieuw", 454));
      const found = mailLogin(auth.username ?? "", auth.password ?? "");
      if (!found) strafpunt(session.remoteAddress, 1, `mail|${auth.username}|${auth.password}`);
      if (!found) return setTimeout(() => cb(fail("Gebruik je mailadres en een app-wachtwoord met recht op mail", 535)), 500);
      magNog.set(session, () => { const nu = mailLogin(auth.username ?? "", auth.password ?? ""); return nu?.id === found.id && nu.person === found.person; });
      cb(null, { user: `${found.id}:${found.person}` });
    },
    onMailFrom(address, session, cb) {
      const [id] = who(session.user);
      if (!magNog.get(session)?.()) return cb(fail("Je hebt geen toegang meer tot dit postvak", 535));
      if (!allowedSenders(id).has(address.address.toLowerCase())) return cb(fail("Gebruik je eigen adres als afzender", 553));
      cb();
    },
    onRcptTo(_address, session, cb) {
      if (session.envelope.rcptTo.length >= 100) return cb(fail("Te veel ontvangers", 452));
      cb();
    },
    onData(stream, session, cb) {
      const chunks: Buffer[] = []; let size = 0;
      stream.on("data", (c: Buffer) => { size += c.length; if (size <= config.maxMessageBytes) chunks.push(c); });
      stream.on("end", () => {
        if (stream.sizeExceeded || size > config.maxMessageBytes) return cb(fail("Bericht te groot", 552));
        submitRaw(who(session.user)[0], session.envelope.mailFrom ? session.envelope.mailFrom.address : "", session.envelope.rcptTo.map((r) => r.address), Buffer.concat(chunks), who(session.user)[1])
          .then(() => cb(null, "In het postvak uit gezet"))
          .catch((e) => cb(fail((e as Error).message, (e as { responseCode?: number; statusCode?: number }).responseCode ?? ((e as { statusCode?: number }).statusCode === 413 ? 552 : 451))));
      });
    },
  });
  if (haveTls && !opts.insecureForTests) {
    const t = setInterval(() => { try { server.updateSecureContext(read()); } catch { /* volgende keer */ } }, 12 * 3600_000); t.unref();
  }
  server.on("error", (e) => console.error("Verzend-SMTP-fout:", e.message));
  server.listen(port, opts.host ?? "0.0.0.0", () => console.log(`📤 Versturen vanuit mailprogramma's op poort ${port}`));
  return server;
}
