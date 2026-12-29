import crypto from "node:crypto";
import type { FastifyReply, FastifyRequest } from "fastify";
import { config } from "./config.js";
import { db, getSetting, setSetting } from "./db.js";
import { OWNER_ID, getUser, userRow, type User } from "./users.js";
import { appNaam, regels, SESSION_DAYS, type Sessie } from "./inlogregels.js";
import { HERHAAL, maakSlot } from "./slot.js";
import { runtime } from "./cluster/runtime.js";
import { kiesPostvak } from "./postvakken/toegang.js";
import { BINNEN, binnenVan } from "./platform/binnen.js";
import { teMakkelijk } from "./security/wachtwoord.js";

declare module "fastify" {
  interface FastifyRequest {
    /** Ingelogde gebruiker (gezet door requireAuth). */
    userId?: number;
    /** De mens achter dit verzoek. Alleen bij mail kan userId een extra postvak zijn (src/postvakken/toegang.ts). */
    personId?: number;
    sessionId?: string;
  }
}

export function hashPassword(password: string, soort = runtime.nieuwSlot() ? "scrypt5" : "scrypt"): string { return maakSlot(password, soort); }

export function verifyPassword(password: string, stored: string): boolean {
  const [scheme, saltHex, hashHex] = stored.split("$");
  if (!Object.hasOwn(HERHAAL, scheme)) return false;
  const expected = Buffer.from(hashHex, "hex");
  const actual = crypto.scryptSync(password, Buffer.from(saltHex, "hex"), expected.length, { N: 16384, r: 8, p: HERHAAL[scheme] });
  return crypto.timingSafeEqual(expected, actual);
}

const reken = (password: string, salt: Buffer, p: number) => new Promise<Buffer>((ok, mis) => crypto.scrypt(password, salt, 64, { N: 16384, r: 8, p }, (e, h) => (e ? mis(e) : ok(h))));
/**
 * Voor het inloggen: rekent buiten de hoofdlus, zodat de cloud ondertussen doorwerkt. Altijd even zwaar, ook bij een oude hash of een onbekende
 * naam: anders verraadt de snelheid welke namen bestaan.
 */
export async function klopt(password: string, stored: string | undefined): Promise<boolean> {
  const [scheme, saltHex, hashHex] = (stored ?? "").split("$"), p = Object.hasOwn(HERHAAL, scheme) ? HERHAAL[scheme] : 0;
  const actual = p ? await reken(password, Buffer.from(saltHex, "hex"), p) : null;
  if (p < 5) await reken(password, crypto.randomBytes(16), 5 - p);
  const expected = Buffer.from(p ? hashHex : "", "hex");
  return !!actual && expected.length === actual.length && crypto.timingSafeEqual(expected, actual);
}
/** Na goed inloggen: bewaar het wachtwoord in de nieuwe vorm. Je blijft overal ingelogd. */
export async function sterker(userId: number, password: string, stored: string) {
  if (!stored.startsWith("scrypt$") || !runtime.nieuwSlot()) return;
  const salt = crypto.randomBytes(16), nieuw = `scrypt5$${salt.toString("hex")}$${(await reken(password, salt, 5)).toString("hex")}`;
  if (userId === OWNER_ID) db.prepare("UPDATE settings SET value = ? WHERE key = 'password_hash' AND value = ?").run(nieuw, stored);
  else db.prepare("UPDATE users SET password_hash = ? WHERE id = ? AND password_hash = ?").run(nieuw, userId, stored);
}
/** Eén inlogpoging tegelijk: de rem hieronder telt eerst de vorige, dus duizend pogingen tegelijk komen er niet langs. */
let beurt: Promise<unknown> = Promise.resolve();
export const omDeBeurt = <T>(doe: () => Promise<T>): Promise<T> => { const p = beurt.then(doe); beurt = p.catch(() => {}); return p; };

export function checkPasswordRules(password: string) {
  if (password.length < 10) throw new Error("Wachtwoord moet minimaal 10 tekens zijn.");
  if (password.length > 1024) throw new Error("Wachtwoord is te lang.");
  if (teMakkelijk(password)) throw new Error("Dit wachtwoord is te makkelijk te raden. Neem bijvoorbeeld vier losse woorden achter elkaar.");
}

/** Wachtwoord van de eigenaar (zoals altijd in settings). */
export function setPassword(password: string) {
  checkPasswordRules(password);
  const passwordHash = hashPassword(password);
  db.transaction(() => {
    if (getSetting("password_hash")) setSetting("owner_session_gen", String(Number(getSetting("owner_session_gen") ?? 0) + 1));
    setSetting("password_hash", passwordHash);
  }).immediate();
}

/** Wachtwoord van een willekeurige gebruiker. Bij een extra gebruiker worden ook zijn andere sessies ongeldig. */
export function setUserPassword(userId: number, password: string, opts: { keepSessions?: boolean } = {}) {
  checkPasswordRules(password);
  if (userId === OWNER_ID) return setPassword(password);
  db.prepare(`UPDATE users SET password_hash = ?, status = CASE WHEN status = 'invited' THEN 'active' ELSE status END,
    invite_hash = NULL, invite_expires = NULL, session_gen = session_gen + ?, updated = ? WHERE id = ?`)
    .run(hashPassword(password), opts.keepSessions ? 0 : 1, Date.now(), userId);
}

export function passwordHashOf(userId: number): string | undefined {
  if (userId === OWNER_ID) return getSetting("password_hash");
  return userRow(userId)?.password_hash ?? undefined;
}

function sign(payload: string): string {
  return crypto.createHmac("sha256", config.sessionSecret).update(payload).digest("base64url");
}

/**
 * Token = expiry.user-generation.session.signature. Old formats remain readable until the generation changes.
 * Bruikbaar als cookie én als Bearer-token. Het eerste deel is altijd de verlooptijd (de app leest die).
 */
export function createToken(user: Pick<User, "id" | "sessionGen"> = getUser(OWNER_ID)!, label = "Browser of app"): string {
  const exp = String(Date.now() + SESSION_DAYS * 864e5);
  const who = `${user.id}-${user.sessionGen}`;
  if (runtime.featuresBlocked()) {
    if (user.id === 1 && OWNER_ID === 1 && !user.sessionGen) return `${exp}.${sign(exp)}`;
    return `${exp}.${who}.${sign(`${exp}.${who}`)}`;
  }
  const id = crypto.randomBytes(16).toString("hex");
  const payload = `${exp}.${who}.${id}`;
  db.prepare("INSERT INTO auth_sessions (id,user_id,generation,created,expires,last_used,label) VALUES (?,?,?,?,?,?,?)")
    .run(id, user.id, user.sessionGen, Date.now(), Number(exp), Date.now(), (appNaam(label) ?? label).slice(0, 120));
  return `${payload}.${sign(payload)}`;
}

/** Geeft het gebruikers-id van een geldig token, of null. */
export function tokenUser(token: string | undefined): number | null {
  if (!token) return null;
  if (token.startsWith(BINNEN)) { const id = binnenVan(token); return id !== undefined && getUser(id)?.status === "active" ? id : null; }
  const parts = token.split(".");
  const exp = parts[0];
  let payload: string, sig: string, who: string | null = null;
  if (parts.length === 2) { payload = exp; sig = parts[1]; }
  else if (parts.length === 3) { who = parts[1]; payload = `${exp}.${who}`; sig = parts[2]; }
  else if (parts.length === 4 && /^[0-9a-f]{32}$/.test(parts[2])) { who = parts[1]; payload = parts.slice(0, 3).join("."); sig = parts[3]; }
  else return null;
  if (!exp || !sig || !/^[A-Za-z0-9_-]{43}$/.test(sig)) return null;
  const good = sign(payload);
  if (sig.length !== good.length || !crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(good))) return null;
  if (!(Number(exp) > Date.now())) return null;
  if (who === null) return OWNER_ID === 1 && getUser(1)!.sessionGen === 0 ? 1 : null; // van vóór er gebruikers waren: toen was er alleen gebruiker 1
  const m = /^(\d+)-(\d+)$/.exec(who);
  if (!m) return null;
  const id = Number(m[1]);
  const r = getUser(id);
  if (!r || r.status !== "active" || r.sessionGen !== Number(m[2]) || regels.gasten.verlopen(id)) return null;
  if (parts.length === 4) {
    const s = db.prepare("SELECT user_id,generation,expires,revoked FROM auth_sessions WHERE id = ?").get(parts[2]) as { user_id: number; generation: number; expires: number; revoked: number } | undefined;
    if (!s || s.revoked || s.user_id !== id || s.generation !== r.sessionGen || s.expires <= Date.now()) return null;
  }
  // Korter ingelogd blijven geldt ook voor wie al was ingelogd.
  const dagen = regels.eisen.dagen(id);
  return dagen < SESSION_DAYS && Number(exp) - (SESSION_DAYS - dagen) * 864e5 <= Date.now() ? null : id;
}

/** Welke sessie dit was, ook als hij is verlopen of ingetrokken. Zo hoort een afgesloten toestel dat het zichzelf moet wissen. */
export function sessieVan(token: string | undefined): Sessie | null {
  const m = /^(\d+\.(\d+)-\d+\.([0-9a-f]{32}))\.([A-Za-z0-9_-]{43})$/.exec(token ?? "");
  return m && crypto.timingSafeEqual(Buffer.from(m[4]), Buffer.from(sign(m[1]))) ? { id: m[3], user: Number(m[2]) } : null;
}

/**
 * De sessie uit het koekje telt alleen bij een verzoek van onze eigen pagina's. Voor de browser zijn alle clouds onder één domein (vanes.eigen.voorbeeld.nl
 * en jansen.eigen.voorbeeld.nl) dezelfde site, dus `sameSite` houdt een verzoek van de een bij de ander niet tegen. Een gewone link openen mag wel.
 * Een browser die niet zegt waar het vandaan komt (van vóór 2023), en een programma, houden wat ze hadden.
 */
function vanEigenPagina(req: FastifyRequest): boolean {
  const van = req.headers["sec-fetch-site"];
  return !van || van === "same-origin" || van === "none" || (req.headers["sec-fetch-mode"] === "navigate" && (req.method === "GET" || req.method === "HEAD"));
}

export function tokenFrom(req: FastifyRequest): string | undefined {
  const h = req.headers.authorization;
  if (h?.startsWith("Bearer ")) return h.slice(7);
  return vanEigenPagina(req) ? req.cookies?.session : undefined;
}

export async function requireAuth(req: FastifyRequest, reply: FastifyReply) {
  const id = tokenUser(tokenFrom(req));
  if (id === null) return reply.code(401).send({ error: "Niet ingelogd", ...regels.toestellen.stand(req, sessieVan(tokenFrom(req))) });
  if (regels.gasten.is(id) && !regels.gasten.mag(req)) return reply.code(403).send({ error: "Daar kun je als gast niet bij" });
  if (regels.eisen.dicht(id, req.method, req.url)) return reply.code(403).send({ error: "Stel eerst de tweede inlogstap in. Dat staat bij Beveiliging.", tweedeStap: true });
  const appUit = regels.rechten.dicht(id, req.method, req.routeOptions.url ?? req.url);
  if (appUit) return reply.code(403).send({ error: "Deze app staat voor jou uit. De eigenaar van de cloud kan dat veranderen.", appUit });
  const box = kiesPostvak(id, req.url, tokenFrom(req)?.startsWith(BINNEN) ? null : req.method);
  if (box === null) return reply.code(404).send({ error: "Dit postvak bestaat niet meer, of je hebt er geen toegang meer toe" });
  req.userId = box;
  req.personId = id;
  const parts = tokenFrom(req)!.split(".");
  if (parts.length === 4) req.sessionId = parts[2];
  if (req.sessionId && runtime.isLeader() && !runtime.featuresBlocked()) {
    db.prepare("UPDATE auth_sessions SET last_used=? WHERE id=? AND last_used<?").run(Date.now(), req.sessionId, Date.now() - 5 * 60_000);
  }
}

/** Alleen voor de eigenaar: beheer van de cloud, servers, domein en gebruikers. */
export async function requireOwner(req: FastifyRequest, reply: FastifyReply) {
  if (req.userId === undefined) {
    const r = await requireAuth(req, reply);
    if (r) return r;
  }
  if (req.userId !== OWNER_ID) return reply.code(403).send({ error: "Dit kan alleen de eigenaar van de cloud." });
}

/** Ingelogde gebruiker van dit verzoek (na requireAuth). */
export function uid(req: FastifyRequest): number {
  if (req.userId === undefined) throw Object.assign(new Error("Niet ingelogd"), { statusCode: 401 });
  return req.userId;
}

/** De ingelogde mens, ook als het verzoek over een extra postvak gaat. */
export const persoon = (req: FastifyRequest): number => req.personId ?? uid(req);

export function setSessionCookie(reply: FastifyReply, token: string) {
  reply.setCookie("session", token, {
    httpOnly: true,
    sameSite: "strict",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: SESSION_DAYS * 86400,
  });
  regels.toestellen.koppel(reply.request, reply, sessieVan(token));
}

const trusted = new Set<string>();
/** Vanaf dit netwerk is al eens goed ingelogd bij deze gebruiker. */
export const vertrouwd = (userId: number, visitor: string) => trusted.has(`${userId}:${visitor}`);
export function vertrouw(userId: number, visitor: string) {
  if (trusted.size >= 1000) trusted.delete(trusted.values().next().value!);
  trusted.add(`${userId}:${visitor}`);
}

