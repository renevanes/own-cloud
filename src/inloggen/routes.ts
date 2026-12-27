/** Inloggen en uitloggen. */
import type { FastifyInstance } from "fastify";
import { hasExtraUsers, findLogin, getUser, OWNER_ID, userByInvite, mailDomain } from "../users.js";
import { telefoonKan } from "../security/telefoon.js";
import { knoppen } from "./bedrijf.js";
import { VERSION } from "../version.js";
import { visitorKey } from "../net.js";
import { getSetting, db } from "../db.js";
import { strafpunt } from "../security/blokkade.js";
import { noteer, ingelogd } from "../security/logboek.js";
import { regels } from "../inlogregels.js";
import { hasMfa, secondFactor, revokeAll } from "../security/account.js";
import { isOnderhoud, onderhoudSessie } from "../security/onderhoud.js";
import { runtime } from "../cluster/runtime.js";
import { checkRateLimit } from "../security/rateLimit.js";
import { omDeBeurt, vertrouwd, passwordHashOf, klopt, vertrouw, createToken, sessieVan, setSessionCookie, sterker, tokenFrom, tokenUser, setUserPassword } from "../auth.js";
import type { FastifyRequest } from "fastify";
import { bijwerkStand } from "../cluster/bijwerkstand.js";

// Eenvoudige rem op inlogpogingen.
const attempts = new Map<string, { n: number; until: number; expires: number }>();
// Ook een rem per account, voor wie vanaf veel adressen tegelijk raadt. Waar al eens goed is ingelogd blijft inloggen dan kunnen.
const ACCOUNT_FAILS = 50;
const accountFails = new Map<number, { n: number; expires: number }>();
// Een naam die niet bestaat telt net zo, anders verraadt het antwoord welke namen er wel zijn.
const vreemdFails = new Map<string, { n: number; expires: number }>();
const naamVan = (login: string) => login.toLowerCase().replace(`@${mailDomain()}`, "").slice(0, 320);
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
    const dicht = regels.toestellen.zelfInloggen(req, user.id);
    if (dicht.afgesloten) return reply.code(401).send({ error: "Dit apparaat is afgesloten. Log opnieuw in met je wachtwoord.", ...dicht });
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
    regels.toestellen.uitgelogd(sessieVan(token));
    reply.clearCookie("session", { path: "/" });
    return { ok: true };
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
