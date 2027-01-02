import { regels } from "../inlogregels.js";
import crypto from "node:crypto";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { db, setSetting } from "../db.js";
import { config } from "../config.js";
import { slotsleutel } from "../slotsleutel.js";
import { createToken, passwordHashOf, requireAuth, setSessionCookie, uid, verifyPassword } from "../auth.js";
import { getUser, OWNER_ID } from "../users.js";
import { seal, open } from "../cluster/crypto.js";
import { base32Encode, otpauthUri, verifyTotp } from "./totp.js";
import { object, string } from "../apiContract.js";
import { checkRateLimit } from "./rateLimit.js";
import { apparaat, noteer, waarschuw, type Soort } from "./logboek.js";
import { mailOutOpen, setMailOut } from "../mail/slot.js";
import { mailClientsAvailable } from "../mail/certificaat.js";
import QRCode from "qrcode";
import { appleProfileRoutes, profileTicket } from "./appleProfile.js";
import { linksOn, setLinks } from "../bestanden/linksaan.js";
import { dicht, sluit } from "../toestellen/index.js";

type Mfa = { user_id: number; secret: string | null; pending: string | null; last_step: number; recovery: string; updated: number };
const key = () => slotsleutel("mfa");
const encrypt = (s: Buffer, userId: number) => seal(key(), s, `mfa:${userId}`).toString("base64");
const decrypt = (s: string, userId: number) => open(key(), Buffer.from(s, "base64"), `mfa:${userId}`);
const hash = (s: string) => crypto.createHash("sha256").update(s).digest("hex");
const mfa = (id: number) => db.prepare("SELECT * FROM user_mfa WHERE user_id = ?").get(id) as Mfa | undefined;
export const hasMfa = (id: number) => !!mfa(id)?.secret;

/** TOTP counters and recovery codes are consumed transactionally, including after failover. */
export function secondFactor(id: number, code: string) {
  return db.transaction(() => {
    const row = mfa(id);
    if (!row?.secret) return true;
    const step = verifyTotp(decrypt(row.secret, id), code, row.last_step);
    if (step !== null) { db.prepare("UPDATE user_mfa SET last_step = ?, updated = ? WHERE user_id = ?").run(step, Date.now(), id); return true; }
    const recovery = JSON.parse(row.recovery) as string[];
    const candidate = hash(code.trim().toLowerCase());
    const at = recovery.findIndex((x) => x.length === candidate.length && crypto.timingSafeEqual(Buffer.from(x), Buffer.from(candidate)));
    if (at < 0) return false;
    recovery.splice(at, 1);
    db.prepare("UPDATE user_mfa SET recovery = ?, updated = ? WHERE user_id = ?").run(JSON.stringify(recovery), Date.now(), id);
    return true;
  })();
}

export function revokeAll(id: number) {
  db.transaction(() => {
    if (id === OWNER_ID) setSetting("owner_session_gen", String(getUser(id)!.sessionGen + 1));
    else db.prepare("UPDATE users SET session_gen = session_gen + 1, updated = ? WHERE id = ?").run(Date.now(), id);
    db.prepare("UPDATE auth_sessions SET revoked = 1 WHERE user_id = ?").run(id);
    db.prepare("DELETE FROM app_credentials WHERE user_id = ?").run(id);
  })();
}

export function accountSecurityRoutes(app: FastifyInstance) {
  app.addHook("preHandler", requireAuth);
  app.addHook("preHandler", async (req) => { if (["POST", "PUT"].includes(req.method)) checkRateLimit(`security:${uid(req)}`); });
  const sensitive = object({ password: string(1024), code: string(100) }, ["password"]);
  const confirm = (id: number, b: { password?: string; code?: string }) => {
    const stored = passwordHashOf(id);
    return !!stored && verifyPassword(b.password ?? "", stored) && secondFactor(id, b.code ?? "");
  };
  const log = (req: FastifyRequest, soort: Soort, detail = "") => noteer(uid(req), soort, { ip: req.ip, ua: req.headers["user-agent"], detail });
  const fresh = (id: number, reply: Parameters<typeof setSessionCookie>[0]) => {
    const token = createToken(getUser(id)!); setSessionCookie(reply, token); return token;
  };
  app.get("/api/security", async (req) => {
    const row = mfa(uid(req));
    return { wachtwoord: !!passwordHashOf(uid(req)), mfa: !!row?.secret, mfaNodig: regels.eisen.nodig(uid(req)), recoveryCodes: row ? (JSON.parse(row.recovery) as string[]).length : 0,
      sessions: db.prepare("SELECT id,label,created,last_used AS lastUsed,expires FROM auth_sessions WHERE user_id = ? AND revoked = 0 AND generation = ? AND expires > ? ORDER BY created DESC").all(uid(req), getUser(uid(req))!.sessionGen, Date.now())
        .map((s: any) => ({ ...s, current: s.id === req.sessionId })),
      credentials: db.prepare("SELECT id,label,scopes,created,expires FROM app_credentials WHERE user_id = ? AND generation = ? AND expires > ?").all(uid(req), getUser(uid(req))!.sessionGen, Date.now()),
      mailClients: { host: config.hostname, imapPort: 993, smtpPort: 465, available: mailClientsAvailable() } };
  });
  app.delete<{ Params: { id: string } }>("/api/security/sessions/:id", async (req, reply) => {
    const r = db.prepare("UPDATE auth_sessions SET revoked = 1 WHERE id = ? AND user_id = ?").run(req.params.id, uid(req));
    if (!r.changes) return reply.code(404).send({ error: "Niet gevonden" });
    log(req, "uitgelogd", "Eén apparaat");
    return { ok: true };
  });
  /** Mail naar buiten aan of uit. Aanzetten vraagt het wachtwoord: een gestolen sessie is dan niet genoeg om te spammen. */
  app.post<{ Body: { open: boolean; password?: string; code?: string } }>("/api/security/mail-out", {
    schema: { body: object({ open: { type: "boolean" }, password: string(1024), code: string(100) }, ["open"]) },
  }, async (req, reply) => {
    const id = uid(req);
    if (id !== OWNER_ID) return reply.code(403).send({ error: "Dit kan alleen de eigenaar van de cloud." });
    if (req.body.open && !confirm(id, req.body)) return reply.code(400).send({ error: "Controleer je wachtwoord en tweede inlogcode" });
    setMailOut(req.body.open);
    log(req, req.body.open ? "mail-open" : "mail-dicht");
    return { ok: true, open: mailOutOpen() };
  });
  /** Bestanden delen met een link, ook voor mensen zonder account. Uitzetten sluit meteen alle links. */
  app.post<{ Body: { open: boolean; password?: string; code?: string } }>("/api/security/file-links", {
    schema: { body: object({ open: { type: "boolean" }, password: string(1024), code: string(100) }, ["open"]) },
  }, async (req, reply) => {
    const id = uid(req);
    if (id !== OWNER_ID) return reply.code(403).send({ error: "Dit kan alleen de eigenaar van de cloud." });
    if (req.body.open && !confirm(id, req.body)) return reply.code(400).send({ error: "Controleer je wachtwoord en tweede inlogcode" });
    setLinks(req.body.open);
    log(req, req.body.open ? "links-open" : "links-dicht");
    return { ok: true, open: linksOn() };
  });
  /**
   * `sleutels`: ook passkeys en telefoons die inloggen goedkeuren. Anders kan wie er zelf een toevoegde gewoon terugkomen. Alleen als het
   * scherm dat vooraf heeft verteld, en nooit bij wie geen wachtwoord heeft: die zou er zelf niet meer in kunnen.
   * `wissen`: sluit de andere toestellen ook af (src/toestellen). Zonder dat logt de app op een telefoon zichzelf gewoon weer in.
   */
  app.post<{ Body?: { sleutels?: boolean; wissen?: boolean } }>("/api/security/sessions/revoke-others", async (req, reply) => {
    const id = uid(req), ook = req.body?.sleutels === true && !!passwordHashOf(id);
    db.transaction(() => {
      if (req.body?.wissen === true && !dicht()) sluit(id, id, undefined, req.sessionId);
      revokeAll(id);
      if (ook) for (const tabel of ["passkeys", "telefoon_sleutels"]) db.prepare(`DELETE FROM ${tabel} WHERE user_id = ?`).run(id);
    })();
    log(req, "uitgelogd", ook ? "Alle andere apparaten, app-wachtwoorden, passkeys en telefoons" : "Alle andere apparaten en app-wachtwoorden");
    return { ok: true, sleutels: ook, token: fresh(id, reply) };
  });
  app.post<{ Body: { password: string; code?: string } }>("/api/security/mfa/enrol", { schema: { body: sensitive } }, async (req, reply) => {
    const id = uid(req);
    if (!confirm(id, req.body)) return reply.code(400).send({ error: "Controleer je wachtwoord en tweede inlogcode" });
    const secret = crypto.randomBytes(20);
    db.prepare("INSERT INTO user_mfa (user_id,pending,updated) VALUES (?,?,?) ON CONFLICT(user_id) DO UPDATE SET pending=excluded.pending,updated=excluded.updated")
      .run(id, encrypt(secret, id), Date.now());
    const text = base32Encode(secret);
    const uri = otpauthUri("Eigen Cloud", getUser(id)!.address, text);
    return { secret: text, uri, qr: await QRCode.toDataURL(uri) };
  });
  app.post<{ Body: { code: string } }>("/api/security/mfa/confirm", { schema: { body: object({ code: string(6) }, ["code"]) } }, async (req, reply) => {
    const id = uid(req), row = mfa(id);
    if (!row?.pending || Date.now() - row.updated > 10 * 60_000) return reply.code(400).send({ error: "Begin opnieuw met instellen" });
    const step = verifyTotp(decrypt(row.pending, id), req.body.code, -1);
    if (step === null) return reply.code(400).send({ error: "Die code klopt niet" });
    const codes = Array.from({ length: 10 }, () => crypto.randomBytes(8).toString("hex"));
    db.transaction(() => {
      db.prepare("UPDATE user_mfa SET secret=pending,pending=NULL,last_step=?,recovery=?,updated=? WHERE user_id=?").run(step, JSON.stringify(codes.map(hash)), Date.now(), id);
      revokeAll(id);
    })();
    log(req, "tweestap-aan");
    return { ok: true, recoveryCodes: codes, token: fresh(id, reply) };
  });
  app.post<{ Body: { password: string; code?: string } }>("/api/security/mfa/disable", { schema: { body: sensitive } }, async (req, reply) => {
    const id = uid(req);
    if (regels.eisen.nodig(id)) return reply.code(403).send({ error: "De tweede inlogstap is in deze cloud verplicht" });
    if (!confirm(id, req.body)) return reply.code(400).send({ error: "Controleer je wachtwoord en tweede inlogcode" });
    db.transaction(() => { db.prepare("DELETE FROM user_mfa WHERE user_id = ?").run(id); revokeAll(id); })();
    log(req, "tweestap-uit");
    waarschuw(id, "De tweede inlogstap staat uit", `De tweede inlogstap van je cloud is uitgezet met ${apparaat(req.headers["user-agent"])}. Inloggen kan nu met alleen je wachtwoord.`);
    return { ok: true, token: fresh(id, reply) };
  });
  /** Nieuwe herstelcodes, zonder de authenticator-app opnieuw in te stellen. De oude codes werken daarna niet meer. */
  app.post<{ Body: { password: string; code?: string } }>("/api/security/mfa/recovery", { schema: { body: sensitive } }, async (req, reply) => {
    const id = uid(req);
    if (!hasMfa(id)) return reply.code(400).send({ error: "De tweede inlogstap staat nog uit" });
    if (!confirm(id, req.body)) return reply.code(400).send({ error: "Controleer je wachtwoord en tweede inlogcode" });
    const codes = Array.from({ length: 10 }, () => crypto.randomBytes(8).toString("hex"));
    db.prepare("UPDATE user_mfa SET recovery = ?, updated = ? WHERE user_id = ?").run(JSON.stringify(codes.map(hash)), Date.now(), id);
    log(req, "herstelcodes");
    return { ok: true, recoveryCodes: codes };
  });
  app.post<{ Body: { password: string; code?: string; label: string; scopes: string[] } }>("/api/security/credentials", {
    schema: { body: object({ password: string(1024), code: string(100), label: string(80), scopes: { type: "array", minItems: 1, maxItems: 4, uniqueItems: true, items: { enum: ["caldav", "carddav", "mail", "bestanden"] } } }, ["password", "label", "scopes"]) },
  }, async (req, reply) => {
    const id = uid(req);
    if (!confirm(id, req.body)) return reply.code(400).send({ error: "Controleer je wachtwoord en tweede inlogcode" });
    const token = `app-${crypto.randomBytes(32).toString("base64url")}`;
    const credentialId = crypto.randomUUID();
    db.prepare("INSERT INTO app_credentials VALUES (?,?,?,?,?,?,?,?)").run(credentialId, id, hash(token), req.body.label, JSON.stringify(req.body.scopes), Date.now(), Date.now() + 365 * 864e5, getUser(id)!.sessionGen);
    log(req, "app-bij", req.body.label);
    return { id: credentialId, password: token, username: getUser(id)!.address };
  });
  /** iPhone/iPad: maakt een app-wachtwoord en een downloadlink (5 minuten) voor een configuratieprofiel. */
  app.post<{ Body: { password: string; code?: string; label?: string; mail?: boolean; webclip?: boolean } }>("/api/security/apple-profile", {
    schema: { body: object({ password: string(1024), code: string(100), label: string(80), mail: { type: "boolean" }, webclip: { type: "boolean" } }, ["password"]) },
  }, async (req, reply) => {
    const id = uid(req);
    if (!confirm(id, req.body)) return reply.code(400).send({ error: "Controleer je wachtwoord en tweede inlogcode" });
    const mail = req.body.mail !== false && mailClientsAvailable();
    const scopes = ["caldav", "carddav", ...(mail ? ["mail"] : [])];
    const token = `app-${crypto.randomBytes(32).toString("base64url")}`;
    const credentialId = crypto.randomUUID();
    const label = req.body.label?.trim() || "iPhone of iPad";
    db.prepare("INSERT INTO app_credentials VALUES (?,?,?,?,?,?,?,?)").run(credentialId, id, hash(token), label, JSON.stringify(scopes), Date.now(), Date.now() + 365 * 864e5, getUser(id)!.sessionGen);
    log(req, "app-bij", label);
    const ticket = profileTicket({ u: id, c: credentialId, s: token, p: { mail, caldav: true, carddav: true, webclip: req.body.webclip !== false } });
    return { id: credentialId, mail, url: `/api/security/apple-profile?t=${ticket}` };
  });
  appleProfileRoutes(app);
  app.delete<{ Params: { id: string } }>("/api/security/credentials/:id", async (req, reply) => {
    const r = db.prepare("DELETE FROM app_credentials WHERE id = ? AND user_id = ?").run(req.params.id, uid(req));
    if (r.changes) log(req, "app-weg");
    return r.changes ? { ok: true } : reply.code(404).send({ error: "Niet gevonden" });
  });
}
