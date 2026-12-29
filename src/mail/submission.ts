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
import { volgInlog } from "../security/mailverbinding.js";
import { getUser, OWNER_ID } from "../users.js";
import { extraAdressen } from "../domeinen/index.js";
import { senderFor, signPrepared } from "./send.js";
import { enqueuePrepared, processOutbox } from "./outbox.js";
import { IMAP_FEATURE } from "./imap/server.js";
import { openVoordeur } from "./voordeur.js";
import { mailSettings, ownAddress } from "./instellingen.js";
import { kijkNa, oordeel } from "../lekken/mail.js";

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
  // Bcc hoort niet in het bericht zelf; de ontvangers staan in de envelop. Alleen in de kopregels: in de tekst mag dat woord gewoon staan.
  const tekst = input.toString("latin1"), leeg = /\n\r?\n/.exec(tekst), grens = leeg ? leeg.index + 1 : tekst.length;
  let raw = Buffer.from(tekst.slice(0, grens).replace(/^Bcc:[^\n]*(?:\n[ \t][^\n]*)*(?:\n|$)/gim, "") + tekst.slice(grens), "latin1");
  const m = await simpleParser(raw, { skipHtmlToText: true, skipTextToHtml: true, skipImageLinks: true });
  // Precies één afzender, en die ben jij: met een tweede erbij zou een bericht van een ander kunnen lijken.
  const van = m.headerLines.filter((h) => h.key === "from"), afzenders = list(m.from), from = afzenders[0]?.toLowerCase() ?? "";
  if (van.length !== 1 || afzenders.length !== 1 || m.from?.value.length !== 1 || !allowed.has(from)) throw fail("Gebruik je eigen adres als afzender (Van)", 553);
  // Een mailprogramma kan niets vragen: hier geldt alleen wat bij Regels op Tegenhouden staat.
  const zichtbaar = [...list(m.to), ...list(m.cc)], zien = new Set(zichtbaar.map((a) => a.toLowerCase()));
  const nee = oordeel(await kijkNa(by, userId, { aan: zichtbaar, bcc: rcpts.filter((r) => !zien.has(r.toLowerCase())), subject: m.subject ?? "", text: m.text ?? "", html: typeof m.html === "string" ? m.html : undefined,
    bijlagen: m.attachments.map((a) => ({ filename: a.filename ?? "bijlage", content: a.content })) }, { vragen: false }), undefined);
  if (nee) throw fail(nee.error, 550);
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
  if (!haveTls && !opts.insecureForTests) return null;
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
    useProxy: !opts.insecureForTests, // de regel met het adres van de bezoeker, die de voordeur er altijd voor zet
    onConnect(session, cb) { cb(geblokkeerd(session.remoteAddress) ? fail("Te veel verkeerde pogingen, probeer het later", 421) : past.erbij(session, session.remoteAddress) ? undefined : fail("Te veel verbindingen tegelijk", 421)); },
    onClose(session) { past.dicht(session); },
    onAuth(auth, session, cb) {
      try { checkRateLimit(`submit:${visitorKey(session.remoteAddress)}`, 20); } catch { return cb(fail("Te veel pogingen, probeer het later", 454)); }
      if (runtime.featureMissing(IMAP_FEATURE)) return cb(fail("Werkt na de update van alle servers", 454));
      if (runtime.enabled && !runtime.isLeader()) return cb(fail("Even niet beschikbaar, probeer het zo opnieuw", 454));
      const found = mailLogin(auth.username ?? "", auth.password ?? "");
      if (!found) strafpunt(session.remoteAddress, 1, `mail|${auth.username}|${auth.password}`);
      if (!found) return setTimeout(() => cb(fail("Gebruik je mailadres en een app-wachtwoord met recht op mail", 535)), 500);
      magNog.set(session, volgInlog(found.id, found.person));
      cb(null, { user: `${found.id}:${found.person}` });
    },
    onMailFrom(address, session, cb) {
      const [id] = who(session.user);
      if (!magNog.get(session)?.()) return cb(fail("Log opnieuw in", 421));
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
  const klaar = () => console.log(`📤 Versturen vanuit mailprogramma's op poort ${port}`);
  if (opts.insecureForTests) { server.listen(port, opts.host ?? "0.0.0.0", klaar); return server; }
  const voor = openVoordeur({ poort: port, host: opts.host, naam: "Verzend-SMTP-fout", binnen: (sock, ip) => {
    const adres = ip.replace(/^::ffff:(?=\d+\.)/i, "");
    sock.unshift(Buffer.from(`PROXY ${adres.includes(":") ? "TCP6" : "TCP4"} ${adres} ${sock.localAddress ?? "-"} ${sock.remotePort ?? 0} ${port}\r\n`));
    server.server.emit("connection", sock);
  } });
  voor.server.on("listening", klaar);
  return { server: voor.server, close: voor.close };
}
