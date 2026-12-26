import crypto from "node:crypto";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { config } from "./config.js";
import { db, getSetting, setSetting } from "./db.js";
import { OWNER_ID, getUser, findLogin, hasExtraUsers, mailDomain, userByInvite, userRow, type User } from "./users.js";
import { regels, SESSION_DAYS } from "./inlogregels.js";
import { hasMfa, secondFactor, revokeAll } from "./security/account.js";
import { runtime } from "./cluster/runtime.js";
import { bijwerkStand } from "./cluster/bijwerkstand.js";
import { visitorKey } from "./net.js";
import { checkRateLimit } from "./security/rateLimit.js";
import { VERSION } from "./version.js";
import { ingelogd, noteer } from "./security/logboek.js";
import { isOnderhoud, onderhoudSessie } from "./security/onderhoud.js";
import { strafpunt } from "./security/blokkade.js";
import { kiesPostvak } from "./postvakken/toegang.js";
import { inEenKeer } from "./momentopname.js";
import { gebruik, onderdelenAan, schermenVan, uitbreidbaar } from "./gebruik/index.js";
import { overMij } from "./mij.js";
import { heeftRecht } from "./rollen/index.js";
import { indelingNu } from "./indeling.js";
import { taalGezien, taalKeuze } from "./taal/gebruiker.js";
import { telefoonKan } from "./security/telefoon.js";
import { knoppen } from "./inloggen/bedrijf.js";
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

/**
 * scrypt met N=16384, r=8. "scrypt$" heeft p=1 (tot en met december 2026), "scrypt5$" heeft p=5, zoals OWASP het nu als ondergrens noemt.
 * Allebei blijven te lezen; bij het inloggen gaat een oude over naar de nieuwe. Wanneer de nieuwe mag: src/sloten.ts.
 */
const HERHAAL: Record<string, number> = { scrypt: 1, scrypt5: 5 };
export function hashPassword(password: string, soort = runtime.nieuwSlot() ? "scrypt5" : "scrypt"): string {
  const salt = crypto.randomBytes(16);
  const hash = crypto.scryptSync(password, salt, 64, { N: 16384, r: 8, p: HERHAAL[soort] });
  return `${soort}$${salt.toString("hex")}$${hash.toString("hex")}`;
}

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
async function klopt(password: string, stored: string | undefined): Promise<boolean> {
  const [scheme, saltHex, hashHex] = (stored ?? "").split("$"), p = Object.hasOwn(HERHAAL, scheme) ? HERHAAL[scheme] : 0;
  const actual = p ? await reken(password, Buffer.from(saltHex, "hex"), p) : null;
  if (p < 5) await reken(password, crypto.randomBytes(16), 5 - p);
  const expected = Buffer.from(p ? hashHex : "", "hex");
  return !!actual && expected.length === actual.length && crypto.timingSafeEqual(expected, actual);
}
/** Na goed inloggen: bewaar het wachtwoord in de nieuwe vorm. Je blijft overal ingelogd. */
async function sterker(userId: number, password: string, stored: string) {
  if (!stored.startsWith("scrypt$") || !runtime.nieuwSlot()) return;
  const salt = crypto.randomBytes(16), nieuw = `scrypt5$${salt.toString("hex")}$${(await reken(password, salt, 5)).toString("hex")}`;
  if (userId === OWNER_ID) db.prepare("UPDATE settings SET value = ? WHERE key = 'password_hash' AND value = ?").run(nieuw, stored);
  else db.prepare("UPDATE users SET password_hash = ? WHERE id = ? AND password_hash = ?").run(nieuw, userId, stored);
}
/** Eén inlogpoging tegelijk: de rem hieronder telt eerst de vorige, dus duizend pogingen tegelijk komen er niet langs. */
let beurt: Promise<unknown> = Promise.resolve();
const omDeBeurt = <T>(doe: () => Promise<T>): Promise<T> => { const p = beurt.then(doe); beurt = p.catch(() => {}); return p; };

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
    .run(id, user.id, user.sessionGen, Date.now(), Number(exp), Date.now(), label.slice(0, 120));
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

export function tokenFrom(req: FastifyRequest): string | undefined {
  const h = req.headers.authorization;
  if (h?.startsWith("Bearer ")) return h.slice(7);
  return req.cookies?.session;
}

export async function requireAuth(req: FastifyRequest, reply: FastifyReply) {
  const id = tokenUser(tokenFrom(req));
  if (id === null) return reply.code(401).send({ error: "Niet ingelogd" });
  if (regels.gasten.is(id) && !regels.gasten.mag(req)) return reply.code(403).send({ error: "Daar kun je als gast niet bij" });
  if (regels.eisen.dicht(id, req.method, req.url)) return reply.code(403).send({ error: "Stel eerst de tweede inlogstap in. Dat staat bij Beveiliging.", tweedeStap: true });
  const box = kiesPostvak(id, req.url);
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
}

// Eenvoudige rem op inlogpogingen.
const attempts = new Map<string, { n: number; until: number; expires: number }>();
// Ook een rem per account, voor wie vanaf veel adressen tegelijk raadt. Waar al eens goed is ingelogd blijft inloggen dan kunnen.
const ACCOUNT_FAILS = 50;
const accountFails = new Map<number, { n: number; expires: number }>();
// Een naam die niet bestaat telt net zo, anders verraadt het antwoord welke namen er wel zijn.
const vreemdFails = new Map<string, { n: number; expires: number }>();
const naamVan = (login: string) => login.toLowerCase().replace(`@${mailDomain()}`, "").slice(0, 320);
const trusted = new Set<string>();
/** Vanaf dit netwerk is al eens goed ingelogd bij deze gebruiker. */
export const vertrouwd = (userId: number, visitor: string) => trusted.has(`${userId}:${visitor}`);
export function vertrouw(userId: number, visitor: string) {
  if (trusted.size >= 1000) trusted.delete(trusted.values().next().value!);
  trusted.add(`${userId}:${visitor}`);
}

/** Wordt de cloud nu bijgewerkt? Alleen dan staat het in het antwoord. Hoe ver hij is, ziet alleen wie is ingelogd; welke servers, alleen de eigenaar. */
function wordtBijgewerkt(req: FastifyRequest) {
  const wie = tokenUser(tokenFrom(req)), stand = bijwerkStand(wie === OWNER_ID);
  return stand ? (wie === null ? true : stand) : undefined;
}

export function authRoutes(app: FastifyInstance) {
  /** Voor het inlogscherm: is er meer dan één gebruiker (dan ook om je adres vragen)? */
  app.get("/api/login/info", async (req) => ({ multiUser: hasExtraUsers(), telefoon: telefoonKan(), bedrijf: knoppen(), version: VERSION(), bijwerken: wordtBijgewerkt(req) }));

  app.post<{ Body: { password?: string; user?: string; email?: string; code?: string } }>("/api/login", (req, reply) => omDeBeurt(async () => {
    const visitor = visitorKey(req.ip);
    const previous = attempts.get(visitor);
    const a = previous && previous.expires > Date.now() ? previous : undefined;
    if (a && a.until > Date.now()) return reply.code(429).send({ error: "Te veel pogingen, probeer het later opnieuw." });
    const login = String(req.body?.user ?? req.body?.email ?? "").trim();
    // Zonder naam of adres: de eigenaar (zoals voorheen, met alleen een wachtwoord).
    const user = login ? findLogin(login) : getUser(OWNER_ID);
    if (user?.id === OWNER_ID && !getSetting("password_hash")) return reply.code(503).send({ error: "Nog geen wachtwoord ingesteld. Draai: npm run set-password" });
    const failed = user ? accountFails.get(user.id) : vreemdFails.get(naamVan(login));
    const recent = failed && failed.expires > Date.now() ? failed : undefined;
    if (recent && recent.n >= ACCOUNT_FAILS && !(user && vertrouwd(user.id, visitor))) return reply.code(429).send({ error: "Er is te vaak een verkeerd wachtwoord geprobeerd. Probeer het over een uur opnieuw, of log in met een passkey." });
    const ua = String(req.headers["user-agent"] ?? "");
    const fail = (error: string, extra: Record<string, unknown> = {}) => {
      // Alleen de vraag om de tweede code is nog geen mislukte poging.
      if (!extra.mfaRequired || req.body.code) {
        strafpunt(req.ip, 1, `login|${login}|${req.body?.password ?? ""}|${req.body?.code ?? ""}`);
        noteer(user?.id ?? OWNER_ID, "mislukt", { ip: req.ip, ua, detail: extra.mfaRequired ? "Wachtwoord goed, tweede code fout" : user ? "" : "Onbekende naam" });
      }
      const n = (a?.n ?? 0) + 1;
      if (attempts.size >= 5000) attempts.delete(attempts.keys().next().value!);
      const telling = { n: (recent?.n ?? 0) + 1, expires: recent?.expires ?? Date.now() + 3600e3 };
      if (user) accountFails.set(user.id, telling);
      else {
        if (vreemdFails.size >= 5000) vreemdFails.delete(vreemdFails.keys().next().value!);
        vreemdFails.set(naamVan(login), telling);
      }
      attempts.set(visitor, { n, until: n >= 5 ? Date.now() + 15 * 60e3 : 0, expires: Date.now() + 15 * 60e3 });
      return reply.code(401).send({ error, ...extra });
    };
    const stored = user ? passwordHashOf(user.id) : undefined;
    const password = String(req.body?.password ?? "");
    // Ook bij een onbekende naam rekenen: anders verraadt de snelheid van het antwoord welke namen bestaan.
    if (!(await klopt(password, stored)) || !user || !stored || !password) return fail(login ? "Onjuist adres of wachtwoord" : "Onjuist wachtwoord");
    // Tijdens het rekenen kan het wachtwoord veranderd zijn: dan geldt het oude niet meer.
    if (passwordHashOf(user.id) !== stored) return fail(login ? "Onjuist adres of wachtwoord" : "Onjuist wachtwoord");
    if (user.status === "disabled") return reply.code(403).send({ error: "Je account is uitgeschakeld. Vraag de eigenaar van de cloud om hulp." });
    if (user.status !== "active") return fail("Onjuist adres of wachtwoord");
    if (regels.gasten.verlopen(user.id)) return reply.code(403).send({ error: "Je toegang als gast is voorbij. Vraag wie je uitnodigde om te verlengen." });
    if (hasMfa(user.id) && !secondFactor(user.id, req.body.code ?? "")) {
      return fail("Vul de code uit je authenticator-app of een herstelcode in.", { mfaRequired: true });
    }
    attempts.delete(visitor);
    vertrouw(user.id, visitor);
    const token = createToken(user, String(req.headers["user-agent"] ?? "Browser of app"));
    setSessionCookie(reply, token);
    // Onderhoud is geen teken dat jij er zelf was: ook de aanvraag van een nabestaande loopt dan gewoon door.
    if (user.id === OWNER_ID && isOnderhoud(req.headers["x-eigen-onderhoud"])) { onderhoudSessie(user.id, token.split(".")[2]); noteer(user.id, "onderhoud", { ua }); }
    else ingelogd(user.id, { ip: req.ip, ua, sessie: token.split(".")[2] });
    await sterker(user.id, password, stored).catch((e) => console.error("wachtwoord sterker bewaren:", e.message));
    return { token };
  }));

  app.post("/api/logout", async (req, reply) => {
    const token = tokenFrom(req);
    if (tokenUser(token) !== null && token?.split(".").length === 4) db.prepare("UPDATE auth_sessions SET revoked = 1 WHERE id = ?").run(token.split(".")[2]);
    else if (!runtime.featuresBlocked()) { const id = tokenUser(token); if (id !== null) revokeAll(id); }
    reply.clearCookie("session", { path: "/" });
    return { ok: true };
  });

  app.get("/api/me", { preHandler: requireAuth }, async (req) => {
    const u = getUser(uid(req))!;
    taalGezien(u.id, req);
    const cloudInstance = crypto.createHmac("sha256", config.sessionSecret).update("offline-cache-identity").digest("hex").slice(0, 32);
    return { ok: true, version: VERSION(), mailFrom: u.address, taal: taalKeuze(u.id), indeling: indelingNu(u.id), tweedeStap: regels.eisen.wacht(persoon(req)) ?? undefined, user: { id: u.id, name: u.name, address: u.address, owner: u.owner, costs: heeftRecht(u.id, "kosten") || getSetting("cost_show_users") === "1", logboek: heeftRecht(u.id, "logboek"), gebruik: gebruik(), ...inEenKeer(() => ({ onderdelen: onderdelenAan(u.id), uitbreidingen: schermenVan(u.id), uitbreidbaar: uitbreidbaar(u.id) })), ...overMij(u.id, persoon(req)), klant: u.owner && !!getSetting("dienst_report"), ...(u.owner ? {} : { eigenaar: { naam: getUser(OWNER_ID)?.name ?? "", adres: getUser(OWNER_ID)?.address ?? "" } }), sessionGeneration: u.sessionGen, cloudInstance } };
  });

  // ───────── Uitnodiging: wachtwoord kiezen via een eenmalige link ─────────

  const expired = "Deze uitnodiging is verlopen of al gebruikt. Vraag de eigenaar om een nieuwe.";
  app.get<{ Params: { code: string } }>("/api/invite/:code", async (req, reply) => {
    const r = userByInvite(req.params.code);
    if (!r) return reply.code(404).send({ error: expired });
    const u = getUser(r.id)!;
    return { name: u.name, address: u.address || regels.gasten.wie(u.id).gast?.email };
  });

  app.post<{ Params: { code: string }; Body: { password?: string } }>("/api/invite/:code", async (req, reply) => {
    checkRateLimit(`invite:${visitorKey(req.ip)}`, 30);
    const r = userByInvite(req.params.code);
    if (!r) return reply.code(404).send({ error: expired });
    try { setUserPassword(r.id, String(req.body?.password ?? "")); } catch (e) { return reply.code(400).send({ error: (e as Error).message }); }
    const u = getUser(r.id)!;
    const token = createToken(u, String(req.headers["user-agent"] ?? "Browser of app"));
    setSessionCookie(reply, token);
    noteer(u.id, "wachtwoord", { ip: req.ip, ua: req.headers["user-agent"], detail: "Gekozen via de uitnodiging" });
    ingelogd(u.id, { ip: req.ip, ua: req.headers["user-agent"], sessie: token.split(".")[2] });
    return { ok: true, token, user: { id: u.id, name: u.name, address: u.address } };
  });
}
