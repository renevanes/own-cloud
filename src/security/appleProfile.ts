import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import sharp from "sharp";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { db } from "../db.js";
import { config } from "../config.js";
import { getUser } from "../users.js";
import { seal, open } from "../cluster/crypto.js";

/**
 * Configuratieprofiel voor iPhone en iPad (.mobileconfig): zet mail (IMAP + SMTP), agenda (CalDAV), contacten (CardDAV)
 * en de webapp op het startscherm in één keer in de apps van Apple. Het profiel bevat een eigen app-wachtwoord
 * (zichtbaar en in te trekken bij Beveiliging), dus nooit het inlogwachtwoord van de cloud.
 *
 * De download gaat in twee stappen, zodat Safari het profiel zelf kan openen: een POST (met wachtwoord) maakt het
 * app-wachtwoord en een versleuteld kaartje dat vijf minuten geldig is; een gewone GET met dat kaartje levert het bestand.
 * Het kaartje is versleuteld met de sessiesleutel, dus het werkt op elke server van het cluster en lekt niets in logs.
 */

const here = path.dirname(fileURLToPath(import.meta.url));
const key = () => crypto.createHash("sha256").update(`apple-profile:${config.sessionSecret}`).digest();
const TICKET_MS = 5 * 60_000;

export type ProfileParts = { mail: boolean; caldav: boolean; carddav: boolean; webclip: boolean };
export interface ProfileInput {
  userId: number; name: string; address: string; password: string; host: string; port: number; mailHost: string;
  credentialId: string; parts: ProfileParts; icon?: Buffer;
}

const xml = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
type Plist = string | number | boolean | Buffer | Plist[] | { [k: string]: Plist };
function plist(v: Plist, indent = ""): string {
  const i = indent + "  ";
  if (typeof v === "string") return `${indent}<string>${xml(v)}</string>`;
  if (typeof v === "number") return `${indent}<integer>${Math.round(v)}</integer>`;
  if (typeof v === "boolean") return `${indent}<${v}/>`;
  if (Buffer.isBuffer(v)) return `${indent}<data>${v.toString("base64")}</data>`;
  if (Array.isArray(v)) return `${indent}<array>\n${v.map((x) => plist(x, i)).join("\n")}\n${indent}</array>`;
  return `${indent}<dict>\n${Object.entries(v).map(([k, x]) => `${i}<key>${xml(k)}</key>\n${plist(x, i)}`).join("\n")}\n${indent}</dict>`;
}

/** Vaste UUID's per gebruiker en cloud: een nieuw profiel vervangt het oude op de iPhone in plaats van er een naast te zetten. */
function stableUuid(...parts: (string | number)[]) {
  const h = crypto.createHash("sha256").update(parts.join("\u0000")).digest();
  h[6] = (h[6] & 0x0f) | 0x50; h[8] = (h[8] & 0x3f) | 0x80;
  const x = h.subarray(0, 16).toString("hex").toUpperCase();
  return `${x.slice(0, 8)}-${x.slice(8, 12)}-${x.slice(12, 16)}-${x.slice(16, 20)}-${x.slice(20)}`;
}

export function appleProfile(p: ProfileInput): string {
  const id = (kind: string) => `nl.eigencloud.${p.host}.${p.userId}.${kind}`;
  const uuid = (kind: string) => stableUuid(p.host, p.userId, kind);
  const payload = (type: string, kind: string, name: string, body: Record<string, Plist>) => ({
    PayloadType: type, PayloadVersion: 1, PayloadIdentifier: id(kind), PayloadUUID: uuid(kind), PayloadDisplayName: name, ...body,
  });
  const base = `https://${p.host}${p.port === 443 ? "" : `:${p.port}`}`;
  const principal = `${base}/dav/principals/${p.userId}/`;
  const content: Record<string, Plist>[] = [];
  if (p.parts.mail) content.push(payload("com.apple.mail.managed", "mail", "Mail", {
    EmailAccountDescription: `Eigen Cloud (${p.address})`, EmailAccountName: p.name, EmailAccountType: "EmailTypeIMAP", EmailAddress: p.address,
    IncomingMailServerAuthentication: "EmailAuthPassword", IncomingMailServerHostName: p.mailHost, IncomingMailServerPortNumber: 993,
    IncomingMailServerUseSSL: true, IncomingMailServerUsername: p.address, IncomingPassword: p.password,
    OutgoingMailServerAuthentication: "EmailAuthPassword", OutgoingMailServerHostName: p.mailHost, OutgoingMailServerPortNumber: 465,
    OutgoingMailServerUseSSL: true, OutgoingMailServerUsername: p.address, OutgoingPasswordSameAsIncomingPassword: true,
    PreventMove: false, SMIMEEnabled: false, allowMailDrop: false,
  }));
  if (p.parts.caldav) content.push(payload("com.apple.caldav.account", "caldav", "Agenda", {
    CalDAVAccountDescription: "Eigen Cloud agenda", CalDAVHostName: p.host, CalDAVPort: p.port, CalDAVUseSSL: true,
    CalDAVUsername: p.address, CalDAVPassword: p.password, CalDAVPrincipalURL: principal,
  }));
  if (p.parts.carddav) content.push(payload("com.apple.carddav.account", "carddav", "Contacten", {
    CardDAVAccountDescription: "Eigen Cloud contacten", CardDAVHostName: p.host, CardDAVPort: p.port, CardDAVUseSSL: true,
    CardDAVUsername: p.address, CardDAVPassword: p.password, CardDAVPrincipalURL: principal,
  }));
  if (p.parts.webclip) content.push(payload("com.apple.webClip.managed", "webclip", "Eigen Cloud op het beginscherm", {
    Label: "Eigen Cloud", URL: `${base}/`, FullScreen: true, IsRemovable: true, Precomposed: true,
    ...(p.icon ? { Icon: p.icon } : {}),
  }));
  const top = {
    PayloadType: "Configuration", PayloadVersion: 1, PayloadIdentifier: id("profiel"), PayloadUUID: uuid("profiel"),
    PayloadDisplayName: `Eigen Cloud – ${p.address}`, PayloadOrganization: "Eigen Cloud", PayloadRemovalDisallowed: false,
    PayloadDescription: "Zet je mail, agenda en contacten van Eigen Cloud in de apps van je iPhone of iPad. Het profiel bevat een eigen app-wachtwoord dat je in Eigen Cloud bij Beveiliging kunt intrekken.",
    ConsentText: { default: `Dit profiel gebruikt het app-wachtwoord "${p.credentialId.slice(0, 8)}". Verwijder je het profiel, trek dan ook dat wachtwoord in bij Beveiliging.` },
    PayloadContent: content,
  };
  return `<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">\n<plist version="1.0">\n${plist(top)}\n</plist>\n`;
}

let iconCache: Promise<Buffer | undefined> | undefined;
/** Het app-icoon als PNG (iOS kent geen SVG-iconen voor het beginscherm). */
export function touchIcon(): Promise<Buffer | undefined> {
  iconCache ??= sharp(fs.readFileSync(path.resolve(here, "../../web/icon.svg")), { density: 300 })
    .resize(180, 180).flatten({ background: "#2563eb" }).png().toBuffer().catch(() => undefined);
  return iconCache;
}

type Ticket = { u: number; c: string; s: string; p: ProfileParts; e: number };
export function profileTicket(t: Omit<Ticket, "e">): string {
  return seal(key(), JSON.stringify({ ...t, e: Date.now() + TICKET_MS }), `apple-profile:${t.u}`).toString("base64url");
}
export function readTicket(ticket: string, userId: number): Ticket | null {
  try {
    const t = JSON.parse(open(key(), Buffer.from(ticket, "base64url"), `apple-profile:${userId}`).toString()) as Ticket;
    return t.u === userId && t.e > Date.now() ? t : null;
  } catch { return null; }
}

/** Host en poort waarop deze gebruiker de cloud nu bereikt (achter de proxy altijd HTTPS). */
export function publicHost(req: FastifyRequest): { host: string; port: number } {
  const host = (req.hostname || config.hostname).replace(/:\d+$/, "");
  const port = Number(/:(\d+)$/.exec(req.headers.host ?? "")?.[1] ?? 443);
  return { host, port: Number.isInteger(port) && port > 0 && port < 65536 && port !== 80 ? port : 443 };
}

export function appleProfileRoutes(app: FastifyInstance) {
  /** Download van het profiel met het kaartje uit POST /api/security/apple-profile (ingelogd, dus met sessiecookie). */
  app.get<{ Querystring: { t?: string } }>("/api/security/apple-profile", async (req, reply) => {
    const userId = req.userId!;
    const t = readTicket(String(req.query.t ?? ""), userId);
    if (!t) return reply.code(410).type("text/plain; charset=utf-8").send("Deze downloadlink is verlopen. Maak in Eigen Cloud bij Beveiliging een nieuw iPhone-profiel.");
    const user = getUser(userId);
    if (!user || !db.prepare("SELECT 1 FROM app_credentials WHERE id=? AND user_id=? AND generation=?").get(t.c, userId, user.sessionGen))
      return reply.code(410).type("text/plain; charset=utf-8").send("Het app-wachtwoord van dit profiel is ingetrokken. Maak een nieuw iPhone-profiel.");
    const { host, port } = publicHost(req);
    const body = appleProfile({ userId, name: user.name || user.address, address: user.address, password: t.s, host, port, mailHost: config.hostname,
      credentialId: t.c, parts: t.p, icon: t.p.webclip ? await touchIcon() : undefined });
    return reply.header("Content-Type", "application/x-apple-aspen-config").header("Cache-Control", "no-store")
      .header("Content-Disposition", `attachment; filename="eigen-cloud.mobileconfig"`).send(body);
  });
}
